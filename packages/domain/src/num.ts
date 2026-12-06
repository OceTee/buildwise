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
