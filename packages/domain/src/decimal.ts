/** Fixed-point decimals (spec §8.4–8.5): NUMERIC(18,6) quantities as bigint scaled by 10^6, never binary floating point. */
export const SCALE = 1_000_000n;
const DP = 6;

/** Parses "12", "12.5", "-0.25", "1,250.75" into a scaled bigint; null if invalid or more than 6 decimals. */
export function parseDec(input: string | number | bigint): bigint | null {
  if (typeof input === 'bigint') return input * SCALE;
  const s = String(input).replace(/[,\s]/g, '');
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = m[3] ?? '';
  if (frac.length > DP) return null;
  const v = BigInt(m[2]!) * SCALE + BigInt((frac + '0'.repeat(DP)).slice(0, DP) || '0');
  return m[1] ? -v : v;
}

const abs = (n: bigint) => (n < 0n ? -n : n);

/** Scaled bigint → canonical decimal string without trailing zeros ("12.5", "3"). */
export function formatDec(v: bigint, maxDp = DP): string {
  const a = abs(v);
  const frac = String(a % SCALE).padStart(DP, '0').slice(0, maxDp).replace(/0+$/, '');
  return `${v < 0n ? '-' : ''}${a / SCALE}${frac ? `.${frac}` : ''}`;
}

/** Round half away from zero of n / d, both bigint. */
export function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError('division by zero');
  const ad = abs(d), q = (abs(n) * 2n + ad) / (ad * 2n);
  return (n < 0n) !== (d < 0n) ? -q : q;
}

/** a × b for two scaled decimals, result scaled. */
export const mulDec = (a: bigint, b: bigint) => divRound(a * b, SCALE);

/** Scaled decimal × percentage (a plain number with up to 4 dp), result scaled. */
export const pctOf = (v: bigint, pct: number) => divRound(v * BigInt(Math.round(pct * 10_000)), 1_000_000n);

/** Number → scaled decimal (for geometry results computed in floating point and then fixed). */
export const decFromNumber = (n: number) => BigInt(Math.round(n * 1_000_000));

/** Integer minor-unit helpers shared by quotes, invoices, milestones and estimates. */
export const sumMinor = <T>(xs: readonly T[], f: (x: T) => bigint) => xs.reduce((s, x) => s + f(x), 0n);
export const max0 = (n: bigint) => (n < 0n ? 0n : n);
export const minBig = (a: bigint, b: bigint) => (a < b ? a : b);

/** Lines plus delivery, each taxed at its own rate, in minor units. */
export function taxedTotals(lines: readonly { amount: bigint; taxRatePct: number }[], deliveryMinor: bigint, deliveryTaxRatePct: number) {
  const linesMinor = sumMinor(lines, (l) => l.amount);
  const taxMinor = sumMinor(lines, (l) => pctOf(l.amount, l.taxRatePct)) + pctOf(deliveryMinor, deliveryTaxRatePct);
  return { linesMinor, deliveryMinor, taxMinor, grossMinor: linesMinor + deliveryMinor + taxMinor };
}
