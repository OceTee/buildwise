import { BUILDING_TYPE_KEYS, isHouse, type BuildingType } from '@bw/domain';
import { many, one } from '../db/database.js';
import type { Services } from '../http/route.js';
import { discoverPlanningSources, referenceRegion } from './build-sources.js';
import { heartbeat } from './ops.js';
import { findPublishedPlans } from './plan-library.js';
import { learnReferences, queryKeyOf, type ReferenceBrief } from './references.js';

/**
 * The weekly library job (PROMPT.md 5.4 and 7): the only place Kọ́léNest searches the web (Exa). It keeps a library of
 * plan patterns, design references, planning sources and architects' published plans for common briefs, refreshing
 * each about once a week, a few at a time; requests read only what it stored. Run from the worker cycle (and so the
 * daily cron), at most every `EVERY_HOURS`, within a time budget, so it fits a serverless function.
 */
export const LIBRARY = { refreshDays: 7, everyHours: 3, perRun: 12, budgetMs: 200_000 };
const TASTES = ['simple', 'modern', 'tropical', 'grand'] as const;
/** Planning sources are kept for the main Nigerian cities; elsewhere a person checks with their local authority. */
export const PLANNING_PLACES = [
  { city: 'Lagos', state: 'Lagos', country: 'Nigeria' }, { city: 'Abuja', state: 'FCT', country: 'Nigeria' }, { city: 'Port Harcourt', state: 'Rivers', country: 'Nigeria' },
  { city: 'Ibadan', state: 'Oyo', country: 'Nigeria' }, { city: 'Abeokuta', state: 'Ogun', country: 'Nigeria' }, { city: 'Enugu', state: 'Enugu', country: 'Nigeria' },
  { city: 'Kano', state: 'Kano', country: 'Nigeria' }, { city: 'Benin City', state: 'Edo', country: 'Nigeria' },
];
const HOUSES: { type: 'bungalow' | 'duplex'; storeys: number; beds: number[] }[] = [{ type: 'bungalow', storeys: 1, beds: [2, 3, 4, 5] }, { type: 'duplex', storeys: 2, beds: [3, 4, 5, 6] }];

/** The keys the library keeps, each with the search that refreshes it. */
export function libraryGrid(s: Services, web: typeof fetch = fetch): { kind: 'patterns' | 'sources' | 'plans'; key: string; run: () => Promise<unknown> }[] {
  const exa = process.env.EXA_API_KEY?.trim() ?? '';
  const out: ReturnType<typeof libraryGrid> = [];
  for (const h of HOUSES) for (const bedrooms of h.beds) for (const taste of [null, ...TASTES]) {
    const b: ReferenceBrief = { type: h.type, storeys: h.storeys, bedrooms, taste, priorities: [] };
    out.push({ kind: 'patterns', key: queryKeyOf(b), run: () => learnReferences(s, b) });
  }
  for (const type of BUILDING_TYPE_KEYS) for (const region of ['west-africa', 'worldwide'] as const) {
    const location = region === 'worldwide' ? { city: '', state: '', country: 'International' } : undefined;
    out.push({ kind: 'sources', key: sourcesKey(type, region), run: () => discoverPlanningSources(location, exa, web, { type }) });
  }
  for (const place of PLANNING_PLACES) out.push({ kind: 'sources', key: planningKey(place.city), run: () => discoverPlanningSources(place, exa, web) });
  for (const type of BUILDING_TYPE_KEYS) for (const taste of TASTES) {
    const house = HOUSES.find((h) => h.type === type);
    for (const bedrooms of house ? house.beds : [3]) {
      const q = { type, taste, bedrooms, storeys: house?.storeys ?? 2, priorities: [], features: [], study: false, openKitchen: false, aiOnly: false, purpose: null };
      out.push({ kind: 'plans', key: plansKey(type, taste, house ? bedrooms : null), run: () => findPublishedPlans(q, exa, web) });
    }
  }
  return out;
}
export const sourcesKey = (type: string, region: 'west-africa' | 'worldwide') => `refs|${type}|${region}`;
export const planningKey = (city: string) => `planning|${city.toLowerCase()}`;
export const plansKey = (type: string, taste: string, bedrooms: number | null) => `${type}|${taste}${bedrooms ? `|${bedrooms}` : ''}`;

/** One run: the keys most overdue, a few at a time. Returns what it did. */
export async function runLibraryJob(s: Services, opts: { force?: boolean; perRun?: number; fetch?: typeof fetch } = {}): Promise<Record<string, number>> {
  if (!process.env.EXA_API_KEY?.trim() && !opts.force) return { skipped: 1 };
  const last = await s.db.tx({ kind: 'system' }, (sql) => one<{ at: Date }>(sql, `select at from ops_heartbeats where name = 'library_job'`));
  if (!opts.force && last && Date.now() - new Date(last.at).getTime() < LIBRARY.everyHours * 3600_000) return { skipped: 1 };
  await s.db.tx({ kind: 'system' }, (sql) => heartbeat(sql, 'library_job', { started: true }));
  const grid = libraryGrid(s, opts.fetch);
  const tried = new Map((await s.db.tx({ kind: 'system' }, (sql) => many<{ kind: string; key: string; attempted_at: Date }>(sql,
    `select 'patterns' as kind, query_key as key, max(created_at) as attempted_at from plan_patterns group by query_key
     union all select kind, key, attempted_at from library_cache`))).map((r) => [`${r.kind}:${r.key}`, new Date(r.attempted_at).getTime()]));
  const due = grid.filter((g) => (tried.get(`${g.kind}:${g.key}`) ?? 0) < Date.now() - LIBRARY.refreshDays * 86_400_000)
    .sort((a, b) => (tried.get(`${a.kind}:${a.key}`) ?? 0) - (tried.get(`${b.kind}:${b.key}`) ?? 0)).slice(0, opts.perRun ?? LIBRARY.perRun);
  const started = Date.now(); const out: Record<string, number> = { due: due.length, stored: 0, failed: 0 };
  for (const g of due) {
    if (Date.now() - started > LIBRARY.budgetMs) break;
    let payload: unknown = null;
    try { payload = await g.run(); } catch { payload = null; }
    const ok = g.kind === 'patterns' ? !!payload && 'stored' in (payload as object) : Array.isArray(payload);
    out[ok ? 'stored' : 'failed']!++;
    if (g.kind === 'patterns') continue; // stored by learnReferences itself
    await s.db.tx({ kind: 'system' }, (sql) => sql.query(
      `insert into library_cache (kind, key, payload, attempted_at, refreshed_at) values ($1, $2, $3::jsonb, now(), case when $4 then now() end)
       on conflict (kind, key) do update set attempted_at = now(), payload = coalesce(excluded.payload, library_cache.payload), refreshed_at = coalesce(excluded.refreshed_at, library_cache.refreshed_at)`,
      [g.kind, g.key, ok ? JSON.stringify(payload) : null, ok]));
  }
  await s.db.tx({ kind: 'system' }, (sql) => heartbeat(sql, 'library_job', out));
  return out;
}

/** What a request reads: a stored payload, or null when the library has none yet. */
export async function stored<T>(s: Services, kind: 'sources' | 'plans', keys: string[]): Promise<T | null> {
  for (const key of keys) {
    const row = await s.db.tx({ kind: 'system' }, (sql) => one<{ payload: T | null }>(sql, `select payload from library_cache where kind = $1 and key = $2 and payload is not null`, [kind, key]));
    if (row?.payload) return row.payload;
  }
  return null;
}

/** The stored design references for a building, from Nigeria and West Africa unless the land is elsewhere. */
export function referenceKeys(type: BuildingType | string, country?: string) {
  return [sourcesKey(type, referenceRegion(country ? { city: '', state: '', country } : undefined)), sourcesKey(type, 'west-africa')];
}
export const housePlans = (type: string) => isHouse(type as BuildingType);
