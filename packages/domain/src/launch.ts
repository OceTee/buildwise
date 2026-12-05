import { scanText } from './listings';
import type { MarketPack } from './market';

/**
 * The pre-launch waitlist and the launch gate (owner-only). Sign-ups come from the public `/waitlist` page and are
 * kept in our own database; the Google Sheet the page used to post to stays as an export the server forwards to.
 * The fields, the two tabs and the checks follow the sheet's Apps Script (`sheet.gs`: `COLUMNS`, `ROLES`, its
 * duplicate check by phone per tab, its honeypot and its formula guard), so both copies hold the same rows.
 */

export const WAITLIST_ROLES = ['builder', 'materials', 'plant', 'trade', 'professional'] as const;
export type WaitlistRole = (typeof WAITLIST_ROLES)[number];
export const WAITLIST_ROLE_LABELS: Record<WaitlistRole, string> = {
  builder: 'Planning to build', materials: 'Selling building materials', plant: 'Offering plant hire', trade: 'A tradesperson', professional: 'An architect, engineer or surveyor',
};
export type WaitlistTab = 'builders' | 'sellers';
export const waitlistTab = (role: WaitlistRole): WaitlistTab => (role === 'builder' ? 'builders' : 'sellers');

/** The sheet's columns per tab (sheet.gs `COLUMNS`), in its order: what is forwarded and what the CSV export holds. */
export const WAITLIST_COLUMNS = {
  builders: ['received_at', 'name', 'phone', 'email', 'country', 'state', 'town', 'building', 'land', 'start', 'plan', 'heard', 'page', 'referrer'],
  sellers: ['received_at', 'role', 'name', 'phone', 'email', 'country', 'state', 'town', 'business', 'offers', 'areas', 'channels', 'heard', 'page', 'referrer'],
} as const satisfies Record<WaitlistTab, readonly string[]>;

export const WAITLIST_COUNTRIES = ['Nigeria', 'Ghana', 'United Kingdom', 'United States', 'Canada', 'Ireland', 'South Africa', 'Kenya', 'United Arab Emirates', 'Germany', 'Other'] as const;
export const NIGERIAN_STATES = ['Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT (Abuja)', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'] as const;
export const WAITLIST_BUILDING_TYPES = ['Bungalow', 'Duplex', 'Terrace houses', 'Block of flats', 'Shops or plaza', 'Office building', 'Mixed-use', 'Warehouse', 'Hotel', 'Event centre', 'School', 'Clinic or hospital', 'Church or mosque', 'Not sure yet'] as const;
export const WAITLIST_OFFERS: Record<Exclude<WaitlistRole, 'builder'>, { legend: string; items: readonly string[] }> = {
  materials: { legend: 'What do you sell?', items: ['Cement and blocks', 'Rods and steel', 'Sand and granite', 'Roofing', 'Doors and windows', 'Tiles and finishes', 'Plumbing', 'Electrical', 'Paint', 'Tools', 'Wood and boards'] },
  plant: { legend: 'What do you hire out?', items: ['Tipper', 'Excavator', 'Concrete mixer', 'Crane', 'Scaffolding', 'Water tanker', 'Generator'] },
  trade: { legend: 'What is your trade?', items: ['Bricklayer', 'Carpenter', 'Iron bender', 'Plumber', 'Electrician', 'Tiler', 'Painter', 'POP and ceilings', 'Welder'] },
  professional: { legend: 'What is your profession?', items: ['Architect', 'Structural engineer', 'Quantity surveyor', 'Land surveyor', 'Builder or contractor', 'Services engineer'] },
};
export const WAITLIST_CHANNELS = ['Shop or yard', 'WhatsApp', 'Jiji', 'Instagram or Facebook', 'Word of mouth'] as const;
export const WAITLIST_LAND = ['I have land', "I'm buying land", 'Not yet'] as const;
export const WAITLIST_START = ['Within 3 months', 'In 3 to 12 months', 'Later or not sure'] as const;
export const WAITLIST_PLAN = ['Yes, I have a drawing', 'No, I need a design'] as const;

/** Longest stored text per field, as the sheet's `clean_` (500). */
export const WAITLIST_TEXT_MAX = 500;

/** A value a spreadsheet would run as a formula (=, +, -, @, or a tab/return first) gets a leading apostrophe, as sheet.gs does. */
export function neutraliseFormula(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

/** Control characters out, whitespace collapsed, length capped, formulas neutralised. */
export function cleanWaitlistText(v: unknown, max = WAITLIST_TEXT_MAX): { text: string; formula: boolean } {
  // eslint-disable-next-line no-control-regex
  const base = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  const text = neutraliseFormula(base);
  return { text, formula: text !== base };
}

/**
 * The number as the sheet keeps it (digits and a leading +), and a key for the duplicate check: international
 * digits without + or 00, a Nigerian 0803… written as 234803…. Null when there are not 10 to 15 digits.
 */
export function waitlistPhone(raw: unknown, country: string): { phone: string; key: string } | null {
  const phone = String(raw ?? '').replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  let digits = phone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  if (!phone.startsWith('+')) {
    if (digits.startsWith('00')) digits = digits.slice(2);
    else if (country === 'Nigeria' && digits.length === 11 && digits.startsWith('0')) digits = `234${digits.slice(1)}`;
    else if (country === 'Nigeria' && digits.length === 10 && !digits.startsWith('0')) digits = `234${digits}`;
  }
  return { phone, key: digits };
}

/** The page someone joined from, as a path plus its utm_* parameters only (nothing else from the address is kept). */
export function waitlistPagePath(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  try {
    const u = new URL(url, 'https://kolenest.invalid');
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) if (/^utm_(source|medium|campaign|content|term)$/.test(k)) keep.set(k, v.slice(0, 60));
    const path = u.pathname.replace(/[^\w\-/.~%]/g, '').slice(0, 200);
    if (!path.startsWith('/')) return null;
    const q = keep.toString();
    return q ? `${path}?${q}` : path;
  } catch {
    return null;
  }
}

/** Only the host of the referring page. */
export function referrerHost(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.slice(0, 120) : null;
  } catch {
    return null;
  }
}

/** Where a sign-up came from, for growth by source: utm_source, else what they said they heard from, else the referring site. */
export function waitlistSource(input: { page?: string | null; heard?: string | null; referrer?: string | null }): string {
  const utm = (() => { try { return new URL(input.page ?? '', 'https://kolenest.invalid').searchParams.get('utm_source'); } catch { return null; } })();
  const norm = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/^'/, '').replace(/[^\p{L}\p{N} .&-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return norm(utm) || norm(input.heard) || (input.referrer ? `site: ${norm(input.referrer)}` : '') || 'not said';
}

/** One key per town however it was typed ("  ikorodu", "Ikorodu."), for counting by city. */
export function townKey(town: string | null | undefined): string {
  return (town ?? '').toLowerCase().replace(/^'/, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export interface WaitlistInput {
  role?: unknown; name?: unknown; phone?: unknown; email?: unknown; country?: unknown; state?: unknown; town?: unknown;
  building?: unknown; land?: unknown; start?: unknown; plan?: unknown; business?: unknown; offers?: unknown; areas?: unknown; channels?: unknown;
  heard?: unknown; page?: unknown; referrer?: unknown; consent?: unknown; website?: unknown;
}
export interface WaitlistEntry {
  tab: WaitlistTab; role: WaitlistRole; name: string; phone: string; phoneKey: string; email: string; country: string; state: string; town: string;
  building: string; land: string; start: string; plan: string; business: string; offers: string; areas: string; channels: string;
  heard: string; page: string | null; referrer: string | null; source: string; flags: string[];
}
export type WaitlistRead = { kind: 'bot' } | { kind: 'invalid'; errors: { path: string; message: string }[] } | { kind: 'ok'; entry: WaitlistEntry };

/** "a; b; c" from a list of ticked boxes, keeping only the allowed ones (as the page joins them). */
function picks(v: unknown, allowed: readonly string[]): string {
  const list = Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(';') : [];
  return [...new Set(list.map((x) => x.trim()).filter((x) => allowed.includes(x)))].join('; ');
}
const oneOf = (v: unknown, allowed: readonly string[]) => (typeof v === 'string' && allowed.includes(v) ? v : '');

/**
 * Reads a sign-up as the page and the sheet check it: a filled honeypot (`website`) is a bot and is dropped quietly;
 * role, name (2+ letters), a WhatsApp number (10–15 digits), a valid email if given, the state in Nigeria or a town
 * elsewhere, a business name and at least one offer for sellers, and consent. Any country is allowed. Free text is
 * cleaned (formulas neutralised); links and scam phrases are flagged for the owner, not refused.
 */
export function readWaitlistSignup(input: WaitlistInput, pack: Pick<MarketPack, 'scamPhrases' | 'prohibitedTerms' | 'restrictedTerms' | 'paymentTerms'>): WaitlistRead {
  if (typeof input.website === 'string' ? input.website.trim() : input.website) return { kind: 'bot' };
  const errors: { path: string; message: string }[] = [];
  const flags = new Set<string>();
  const text = (v: unknown, max = WAITLIST_TEXT_MAX) => { const c = cleanWaitlistText(v, max); if (c.formula) flags.add('formula'); return c.text; };

  const role = (WAITLIST_ROLES as readonly unknown[]).includes(input.role) ? (input.role as WaitlistRole) : null;
  if (!role) errors.push({ path: 'role', message: 'Choose what describes you.' });
  const seller = role !== null && role !== 'builder';
  const name = text(input.name, 120);
  if (name.replace(/^'/, '').length < 2) errors.push({ path: 'name', message: 'Please enter your name.' });
  const countryRaw = text(input.country, 60);
  const country = countryRaw.replace(/^'/, '') === countryRaw ? countryRaw : '';
  if (country.length < 2) errors.push({ path: 'country', message: 'Please choose or type your country.' });
  const phone = waitlistPhone(input.phone, country);
  if (!phone) errors.push({ path: 'phone', message: 'Please enter a WhatsApp number we can reach.' });
  const email = cleanWaitlistText(input.email, 120).text.toLowerCase();
  if (email && !/^[^\s@'=+]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push({ path: 'email', message: 'That email address does not look right.' });
  const nigeria = country === 'Nigeria';
  const state = nigeria ? oneOf(input.state, NIGERIAN_STATES) : '';
  if (nigeria && !state) errors.push({ path: 'state', message: 'Please choose your state.' });
  const town = text(input.town, 80);
  if (!nigeria && !town) errors.push({ path: 'town', message: 'Please enter your town or city.' });
  const business = seller ? text(input.business, 160) : '';
  if (seller && !business) errors.push({ path: 'business', message: 'Please enter your business name.' });
  const offers = seller && role ? picks(input.offers, WAITLIST_OFFERS[role as Exclude<WaitlistRole, 'builder'>].items) : '';
  if (seller && !offers) errors.push({ path: 'offers', message: 'Please tick at least one thing you offer.' });
  if (input.consent !== true) errors.push({ path: 'consent', message: 'Please tick the box so we can contact you.' });
  if (errors.length || !role || !phone) return { kind: 'invalid', errors };

  const heard = text(input.heard, 200);
  const areas = seller ? text(input.areas, 300) : '';
  const page = waitlistPagePath(input.page);
  const referrer = referrerHost(input.referrer);
  for (const f of scanText([name, town, business, areas, heard].join('\n'), pack)) {
    if (f.code === 'contact_details_in_text' && f.detail === 'link') flags.add('link');
    else if (f.code === 'scam_signals') flags.add('scam_signals');
    else if (f.code === 'payment_instructions') flags.add('payment_instructions');
  }
  return {
    kind: 'ok',
    entry: {
      tab: waitlistTab(role), role, name, phone: phone.phone, phoneKey: phone.key, email, country, state, town,
      building: seller ? '' : picks(input.building, WAITLIST_BUILDING_TYPES),
      land: seller ? '' : oneOf(input.land, WAITLIST_LAND), start: seller ? '' : oneOf(input.start, WAITLIST_START), plan: seller ? '' : oneOf(input.plan, WAITLIST_PLAN),
      business, offers, areas, channels: seller ? picks(input.channels, WAITLIST_CHANNELS) : '',
      heard, page, referrer, source: waitlistSource({ page, heard, referrer }), flags: [...flags].sort(),
    },
  };
}

// ---------------------------------------------------------------- launch gate

/** What the owner sets targets for on `/moderation/launch`. A target's place is a country or a town key; '' is the total. */
export const LAUNCH_METRICS = ['builders_country', 'builders_city', 'sellers_city', 'live_sellers_city'] as const;
export type LaunchMetric = (typeof LAUNCH_METRICS)[number];
export const LAUNCH_METRIC_LABELS: Record<LaunchMetric, string> = {
  builders_country: 'Builders on the waitlist, by country',
  builders_city: 'Builders on the waitlist, by city',
  sellers_city: 'Sellers on the waitlist, by city',
  live_sellers_city: 'Sellers with live listings, by city',
};
export const targetPlace = (metric: LaunchMetric, place: string) => (metric === 'builders_country' ? place.trim().toLowerCase().replace(/\s+/g, ' ') : townKey(place));

export interface LaunchCount { place: string; label: string; n: number }
/** Counts set against the owner's targets: every counted place, plus targets for places with nobody yet. */
export function againstTargets(counts: LaunchCount[], targets: { place: string; target: number }[]): (LaunchCount & { target: number | null; met: boolean | null })[] {
  const byPlace = new Map(targets.map((t) => [t.place, t.target]));
  const rows = counts.map((c) => { const t = byPlace.get(c.place) ?? null; return { ...c, target: t, met: t == null ? null : c.n >= t }; });
  for (const t of targets) if (t.place && !counts.some((c) => c.place === t.place)) rows.push({ place: t.place, label: t.place, n: 0, target: t.target, met: false });
  return rows.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------- journey analytics

/** The only journey events counted: names from this list, an anonymous daily session, nothing personal. */
export const JOURNEY_EVENTS = ['visit', 'design_started', 'options_seen', 'design_kept', 'materials_list_reached', 'quote_requested'] as const;
export type JourneyEvent = (typeof JOURNEY_EVENTS)[number];
export const JOURNEY_EVENT_LABELS: Record<JourneyEvent, string> = {
  visit: 'Visited the home page', design_started: 'Started a design', options_seen: 'Saw design options', design_kept: 'Chose a design',
  materials_list_reached: 'Reached the materials list', quote_requested: 'Sent a quote request',
};

/** "designer=0.9, critique=0.2" (AI_UNIT_COSTS_USD) → per-call costs; anything unreadable is left out. */
export function parseUnitCosts(text: string | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of (text ?? '').split(',')) {
    const m = /^\s*([a-z_:-]+)\s*=\s*(\d+(?:\.\d+)?)\s*$/i.exec(part);
    if (m) out[m[1]!.toLowerCase()] = Number(m[2]);
  }
  return out;
}

export interface RunningCost {
  days: number;
  lines: { kind: string; calls: number; unitCost: number | null; cost: number | null }[];
  aiCost: number; hosting: number | null; total: number; designsStarted: number; perDesign: number | null;
  /** AI kinds called in the window with no unit cost set: the total leaves them out. */
  missing: string[];
}
/**
 * Running cost per design, as an estimate: AI calls per kind (from `ai_usage`) times the unit costs the owner set,
 * plus the monthly hosting figure prorated to the window, divided by the designs started in it.
 */
export function runningCost(i: { usage: { kind: string; calls: number }[]; unitCosts: Record<string, number>; hostingMonthly: number | null; days: number; designsStarted: number }): RunningCost {
  const lines = i.usage.filter((u) => u.calls > 0).map((u) => {
    const unit = i.unitCosts[u.kind] ?? null;
    return { kind: u.kind, calls: u.calls, unitCost: unit, cost: unit == null ? null : round2(unit * u.calls) };
  }).sort((a, b) => a.kind.localeCompare(b.kind));
  const aiCost = round2(lines.reduce((t, l) => t + (l.cost ?? 0), 0));
  const hosting = i.hostingMonthly == null ? null : round2((i.hostingMonthly * i.days) / 30);
  const total = round2(aiCost + (hosting ?? 0));
  return { days: i.days, lines, aiCost, hosting, total, designsStarted: i.designsStarted, perDesign: i.designsStarted > 0 ? round2(total / i.designsStarted) : null, missing: lines.filter((l) => l.unitCost == null).map((l) => l.kind) };
}
const round2 = (n: number) => Math.round(n * 100) / 100;

/** CSV with every cell quoted when needed and formulas neutralised, so opening it in a spreadsheet runs nothing. */
export function toCsv(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const cell = (v: unknown) => {
    const s = neutraliseFormula(v == null ? '' : v instanceof Date ? v.toISOString() : String(v));
    return /[",\n\r]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
