/** Small arithmetic and list helpers every module uses. */
export const r1 = (n: number) => Math.round(n * 10) / 10;
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const round = (n: number, dp = 3) => { const k = 10 ** dp; return Math.round(n * k) / k; };
export const sumOf = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
export const areaOf = (r: { w: number; d: number }) => r.w * r.d;
export const inflate = <T extends { x: number; y: number; w: number; d: number }>(r: T, by: number) => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, d: r.d + 2 * by });
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "a, b, c and 3 more". */
export const listed = (xs: string[], max: number) => (xs.length > max ? `${xs.slice(0, max).join(', ')} and ${xs.length - max} more` : xs.join(', '));
/** Distinct values, first occurrence order. */
export const unique = <T>(xs: Iterable<T>) => [...new Set(xs)];
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
/** The messages whose condition holds, in order: a validation table of `[problem?, message]` rows. */
export const failing = (checks: [boolean, string][]) => checks.filter(([bad]) => bad).map(([, message]) => message);
/** A worked step of a calculation (`CalcStep`), keys in their usual order. */
export const step = (label: string, value: number, unit: string, how: string) => ({ label, value, unit, how });
/** Adds to a running total in a map. */
export const bump = <K>(m: Map<K, number>, k: K, by = 1) => m.set(k, (m.get(k) ?? 0) + by);
/** Appends to a list in a map, starting the list at the first value. */
export const pushTo = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); return m; };
/** Takes the first match out of a list, or null. */
export const takeOut = <T>(xs: T[], pred: (x: T) => boolean): T | null => { const i = xs.findIndex(pred); return i >= 0 ? xs.splice(i, 1)[0]! : null; };
/** Removes an item from a list: `splice(indexOf)`, so the item must be in it. */
export const dropFrom = <T>(xs: T[], x: T) => { xs.splice(xs.indexOf(x), 1); };
