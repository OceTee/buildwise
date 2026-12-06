import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BUILDING_TYPES, isBuildingType } from '@bw/domain';
import { clientOf, type Services } from '../http/route.js';
import { badRequest, tooMany } from '../platform/platform.js';
import { TASTE_KEYS } from './ai-route.js';
import { PLANNING_PLACES, planningKey, referenceKeys, stored } from './library-job.js';

export const planningLocation = z.object({ city: z.string().trim().max(60).default(''), state: z.string().trim().max(60).default(''), country: z.string().trim().max(60).default('') });
export const planningScope = (location?: z.infer<typeof planningLocation>) => location?.country && (location.city || location.state) ? 'local' as const : 'global' as const;
type Focus = { type?: string; taste?: string | null };
/** Design references come from Nigeria and West Africa unless the land is in another country. */
export const referenceRegion = (location?: z.infer<typeof planningLocation>) => (!location?.country || /^(nigeria|ng)$/i.test(location.country.trim()) ? 'west-africa' as const : 'worldwide' as const);

/** An Exa client whose requests never follow redirects (the package is loaded only when a search runs). */
export async function exaClient(token: string, fetchSource: typeof fetch, timeout = 12_000) {
  const { default: Exa } = await import('exa-js');
  return new Exa(token, { timeout, fetch: (input, init) => fetchSource(input, { ...init, redirect: 'error' }) });
}

/** A search result's link as plain https with no credentials or fragment, else null. */
export function httpsLink(raw: string): URL | null {
  let link: URL;
  try { link = new URL(raw); } catch { return null; }
  if (link.protocol !== 'https:' || link.username || link.password) return null;
  link.hash = '';
  return link;
}

const webSearchResponse = z.object({
  results: z.array(z.object({
    title: z.string().nullish(),
    url: z.string(),
    highlights: z.array(z.string()).nullish(),
  })),
});

export async function discoverPlanningSources(location: z.infer<typeof planningLocation> | undefined, token: string, fetchSource: typeof fetch = fetch, focus?: Focus) {
  const place = planningScope(location) === 'local' && location ? [location.city, location.state, location.country].filter(Boolean).join(', ') : '';
  const type = focus?.type === 'duplex' ? 'two-storey single-family house'
    : isBuildingType(focus?.type) ? BUILDING_TYPES[focus.type].label : 'building';
  const taste = TASTE_KEYS.find((key) => key === focus?.taste);
  const result = await (await exaClient(token, fetchSource)).search(
    place ? `Prefer a specific primary or official answer page. Current planning, zoning, building code and permit documents for ${place}.`
      : referenceRegion(location) === 'west-africa'
        ? `Contemporary ${taste ? taste + ' ' : ''}${type} projects in Nigeria and West Africa (Lagos, Abuja, Port Harcourt, Ibadan, Accra) with floor plans, distinct footprints, arrival sequences and well-used outdoor space.`
        : `International contemporary ${taste ? taste + ' ' : ''}${type} architectural case studies with floor plans, distinct footprints, arrival sequences and well-used outdoor space.`,
    {
      contents: { highlights: true },
      objective: place
        ? 'Find the authority and applicable rules for evaluating a building concept. Rank current legislation and planning-authority documents first. Exclude general commentary and pull passages identifying the jurisdiction, applicable edition, zoning and permit requirements.'
        : referenceRegion(location) === 'west-africa' ? 'Find completed projects by architects working in Nigeria and West Africa, with published drawings. Prefer architects’ project pages. Extract the layout, site relationship and circulation decisions. Exclude listings, sales pages and generic inspiration boards.' : 'Find transferable planning ideas from completed projects across several countries. Prefer architects’ project pages and case studies with published drawings. Extract the layout, site relationship and circulation decisions. Exclude generic image galleries.',
    },
  );
  const data = webSearchResponse.parse(result);
  const links = new Map<string, { title: string; url: string; host: string; excerpt: string | null }>();
  for (const result of data.results) {
    const link = httpsLink(result.url);
    if (!link) continue;
    const excerpt = result.highlights?.find((value) => value.trim())?.replace(/\s+/g, ' ').trim().slice(0, 400) ?? null;
    if (!links.has(link.href) || (!links.get(link.href)?.excerpt && excerpt)) {
      links.set(link.href, { title: result.title?.trim().slice(0, 180) || link.hostname, url: link.href, host: link.hostname, excerpt });
    }
  }
  return [...links.values()].slice(0, 8);
}

/**
 * Design references or planning sources for a building, from what the weekly library job stored (`library-job.ts`):
 * a request never searches the web.
 */
export async function reviewPlanningSources(s: Services, location?: z.infer<typeof planningLocation>, focus?: Focus) {
  const status = { geometry: 'unverified' as const, scope: planningScope(location), region: referenceRegion(location) };
  const place = status.scope === 'local' && location ? PLANNING_PLACES.find((p) => p.city.toLowerCase() === location.city.toLowerCase() || p.state.toLowerCase() === location.state.toLowerCase()) : undefined;
  const keys = place ? [planningKey(place.city)] : referenceKeys(focus?.type ?? 'bungalow', location?.country);
  const candidates = await stored<Awaited<ReturnType<typeof discoverPlanningSources>>>(s, 'sources', keys);
  return candidates ? { ...status, sourceStatus: 'discovered' as const, candidates } : { ...status, sourceStatus: 'not_stored' as const };
}

export function registerBuildSources(app: FastifyInstance, s: Services) {
  app.get('/v1/build/sources', async (req, reply) => {
    const client = clientOf(req, s);
    const wait = await s.limiter.hit(`build-sources:${client.ip}`, 20);
    if (wait) throw tooMany('Try checking the sources again shortly.', wait);
    const parsed = planningLocation.extend({ type: z.string().max(30).optional(), taste: z.string().max(12).optional() }).safeParse(req.query ?? {});
    if (!parsed.success) throw badRequest('VALIDATION_FAILED', 'Check the project location.');

    reply.header('cache-control', 'private, no-store');
    return reviewPlanningSources(s, parsed.data, parsed.data);
  });
}
