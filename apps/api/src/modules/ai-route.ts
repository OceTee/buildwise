import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { one } from '../db/database.js';
import { clientOf, type Services } from '../http/route.js';
import { ApiError, badRequest } from '../platform/platform.js';
import { isPng } from '../platform/render.js';
import { recordAiOutcome } from './ops.js';

/** Routes that call a model are registered with `app.post`, so no database transaction waits on it. What they share: */

/** Fields the build routes share: the choices a person makes, a plot size and a place. */
export const TASTE_KEYS = ['simple', 'modern', 'tropical', 'grand'] as const;
export const PRIORITY_KEYS = ['garden', 'privacy', 'host'] as const;
export const PURPOSE_KEYS = ['family', 'tenants', 'both', 'own', 'community', 'exploring'] as const;
export const plotField = z.object({ widthM: z.number(), depthM: z.number() });
/** Town or state (letters only; no other personal details). */
export const placeField = z.string().trim().max(80).regex(/^[\p{L}\p{M} ,.'-]*$/u);

export const PNG_DATA_URL = 'data:image/png;base64,';
/** The PNG inside a data URL of at most `maxDataUrl` characters; anything else is refused with `message`. */
export function pngFrom(dataUrl: string, maxDataUrl: number, message: string) {
  const png = Buffer.from(dataUrl.slice(PNG_DATA_URL.length), 'base64');
  if (png.length > Math.floor((maxDataUrl - PNG_DATA_URL.length) * 3 / 4) || !isPng(png)) throw badRequest('NOT_PNG', message);
  return png;
}

/** The caller, within the ordinary request limit. */
export async function aiClient(req: FastifyRequest, reply: FastifyReply, s: Services) {
  const client = clientOf(req, s);
  const wait = await s.limiter.hit(`ip:${client.ip}`, s.config.rateLimit.perMinute);
  if (wait) { reply.header('retry-after', String(wait)); throw new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.'); }
  return client;
}
/** The checked request body. */
export function aiBody<T extends z.ZodType>(req: FastifyRequest, schema: T, message = 'Check the form.'): z.output<T> {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) throw badRequest('VALIDATION_FAILED', message, parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.') || 'body', message: i.message })));
  return parsed.data;
}
/** Counts one more call of `kind` today; true when that goes past the ceiling. */
export async function overCeiling(s: Services, kind: string, perDay: number) {
  const used = await s.db.tx({ kind: 'system' }, (sql) => one<{ n: number }>(sql,
    `insert into ai_usage (day, kind, n) values (current_date, $1, 1) on conflict (day, kind) do update set n = ai_usage.n + 1 returning n`, [kind]));
  return (used?.n ?? 0) > perDay;
}
/** True when `key` is over its per-minute limit, or else when this call passes today's ceiling for `kind`. */
export async function overLimits(s: Services, key: string, kind: string, limits: { perMinute: number; perDay: number }) {
  return !!(await s.limiter.hit(key, limits.perMinute)) || overCeiling(s, kind, limits.perDay);
}
/** The answer when no model was asked or none answered: the browser keeps what it has. */
export const noModel = <R extends string>(reason: R) => ({ source: 'none' as const, reason });

/** Asks a model: a failure is logged as `failed` and answers null; either way the outcome is recorded for /v1/status. */
export async function askModel<T>(s: Services, log: { warn(o: object, m: string): void }, kind: string, failed: string,
  call: () => Promise<T>, answered: (x: T | null) => boolean = (x) => !!x): Promise<T | null> {
  let out: T | null = null;
  try { out = await call(); } catch (err) { log.warn({ err: String(err) }, failed); }
  const ok = answered(out);
  await recordAiOutcome(s, kind, ok, ok ? undefined : 'no answer');
  return out;
}
