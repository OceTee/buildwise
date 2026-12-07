import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { uuidv7 } from '@bw/domain';
import { one, type Sql } from '../db/database.js';
import { eventPublished } from './background.js';
import { currentCorrelationId } from './observability.js';

// ---------------------------------------------------------------- errors (spec §15.3 envelope)
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: Record<string, unknown>, public fieldErrors?: { path: string; message: string }[]) {
    super(message);
  }
}
export const notFound = (what = 'Resource') => new ApiError(404, 'NOT_FOUND', `${what} not found.`);
/** The row, or a 404 naming `what` when there is none. */
export const found = <T>(row: T | null | undefined, what?: string): T => { if (!row) throw notFound(what); return row; };
export const forbidden = (m = 'You do not have permission for this action.') => new ApiError(403, 'FORBIDDEN', m);
export const unauthorized = () => new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
export const badRequest = (code: string, m: string, fieldErrors?: { path: string; message: string }[]) => new ApiError(400, code, m, undefined, fieldErrors);
export const conflict = (code: string, m: string, details?: Record<string, unknown>) => new ApiError(409, code, m, details);
export const unprocessable = (code: string, m: string, details?: Record<string, unknown>) => new ApiError(422, code, m, details);
export const tooMany = (m: string, retryAfter: number) => new ApiError(429, 'RATE_LIMITED', m, { retryAfter });

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

/** Compares a computed signature with a given one in constant time. */
export function safeEqual(expected: string, given: string): boolean {
  const a = Buffer.from(expected), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- audit (append-only, hash-chained, §20.4)
export async function audit(sql: Sql, e: { actorUserId: string | null; action: string; targetType: string; targetId: string; reason?: string | null; metadata?: Record<string, unknown> }) {
  // Serialise writers so the chain never forks; the app role may append but not update audit rows, so a
  // transaction-scoped advisory lock is used instead of a row lock.
  await sql.query(`select pg_advisory_xact_lock(727274)`);
  // audit_last_hash() is security definer: signed-in users append entries but cannot read the log (016).
  const prev = await one<{ hash: string | null }>(sql, `select audit_last_hash() as hash`);
  const id = uuidv7();
  const body = JSON.stringify({ id, ...e, at: new Date().toISOString() });
  const prevHash = prev?.hash ?? 'genesis';
  await sql.query(
    `insert into audit_events (id, actor_user_id, action, target_type, target_id, reason, metadata, prev_hash, hash) values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
    [id, e.actorUserId, e.action, e.targetType, e.targetId, e.reason ?? null, JSON.stringify(e.metadata ?? {}), prevHash, sha256(prevHash + body)],
  );
}
/** `audit` with its fields in their usual order (an absent metadata or reason is left out, as before). */
export const auditAs = (sql: Sql, actorUserId: string | null, action: string, targetType: string, targetId: string, metadata?: Record<string, unknown>, reason?: string | null) =>
  audit(sql, { actorUserId, action, targetType, targetId, reason, metadata });

// ---------------------------------------------------------------- outbox (facts, written in the business transaction)
export type EventType =
  | 'PhoneVerified' | 'ListingSubmitted' | 'ListingPublished' | 'ListingRejected' | 'ListingExpired' | 'ListingClosed' | 'ListingBlocked'
  | 'ListingReported' | 'ContactRevealed' | 'QuoteRequested' | 'QuoteRequestAnswered' | 'MessageSent' | 'SellerReviewPublished'
  | 'PromotionPurchased' | 'PromotionActivated' | 'PromotionPaused' | 'PromotionExpired' | 'SellerRestricted' | 'SellerRestrictionLifted'
  | 'AppealDecided' | 'SavedSearchMatched'
  | 'ProjectCreated' | 'MembershipChanged' | 'DocumentRevisionIssued' | 'DocumentRevisionSuperseded' | 'RfiRaised' | 'RfiAnswered'
  | 'EstimateSubmitted' | 'EstimateReviewAssigned' | 'EstimateInformationRequired' | 'EstimateIssued' | 'EstimateAccepted' | 'PaymentRecorded' | 'RateObserved'
  | 'RfqCreated' | 'RfqPublished' | 'RfqRevised' | 'RfqClosed' | 'RfqCancelled' | 'RfqNoAward' | 'ProviderInvited' | 'QuoteDeclined' | 'QuoteSubmitted' | 'QuoteWithdrawn'
  | 'ClarificationRaised' | 'AwardMade' | 'OrderConfirmed' | 'OrderCancelled' | 'OrderDisputed' | 'AssistedSourcingRequested'
  | 'OrderResumed' | 'OrderPartiallyFulfilled' | 'OrderFulfilled' | 'OrderClosed' | 'DeliveryScheduled' | 'DeliveryRescheduled' | 'DeliveryDispatched'
  | 'DeliveryArrived' | 'DeliveryReceived' | 'DeliveryCancelled' | 'InspectionRecorded' | 'DiscrepancyRaised' | 'DiscrepancyAnswered' | 'DiscrepancyResolved'
  | 'ReturnRequested' | 'ReturnDecided' | 'ReturnCollected' | 'SupplierInvoiceSubmitted' | 'SupplierInvoiceMatched' | 'SupplierInvoiceDecided' | 'SupplierInvoiceWithdrawn'
  | 'PaymentAcknowledged'
  | 'CaseOpened' | 'CaseSafetyPaged' | 'CaseUpdated' | 'CaseDecided' | 'CaseAppealed' | 'CaseFinal' | 'TransactionReviewSubmitted' | 'TransactionReviewPublished' | 'TransactionReviewRemoved'
  | 'TenderCreated' | 'TenderOpened' | 'TenderQuestionAsked' | 'TenderClarificationPublished' | 'MilestonesSet' | 'MilestoneChanged' | 'VariationSubmitted' | 'VariationApproved'
  | 'QuoteExpired' | 'SmsCapReached' | 'ProjectInvitationSent' | 'WaitlistJoined' | 'ProductPurchased';

/**
 * Writes an event in the business transaction, tagged with the correlation id of the request or worker cycle that wrote
 * it; a request's events are dispatched right after it commits.
 */
export async function publish(sql: Sql, type: EventType, payload: Record<string, unknown>) {
  const id = uuidv7();
  await sql.query(`insert into outbox (event_id, event_type, payload, correlation_id) values ($1, $2, $3::jsonb, $4)`, [id, type, JSON.stringify(payload), currentCorrelationId()]);
  eventPublished(id);
}

/** Each named person once, skipping blanks. */
const people = (userIds: (string | null | undefined)[]) => new Set(userIds.filter(Boolean) as string[]);

export async function notify(sql: Sql, userIds: (string | null | undefined)[], n: { kind: string; title: string; body: string; link?: string | null }) {
  for (const u of people(userIds)) {
    await sql.query(`insert into notifications (id, user_id, kind, title, body, link) values ($1, $2, $3, $4, $5, $6)`, [uuidv7(), u, n.kind, n.title, n.body, n.link ?? null]);
  }
}

/**
 * One unread notification per person and group (a chat thread, say): a new one, or the unread one updated with the
 * new title and body and its count raised. Returns the count per person, so 1 means "this is the first unread".
 */
export async function notifyCoalesced(sql: Sql, userIds: (string | null | undefined)[], group: string, n: { kind: string; title: (count: number) => string; body: string; link?: string | null }): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const u of people(userIds)) {
    const r = await one<{ count: number }>(sql, `select app_notify_coalesced($1, $2, $3, $4, $5, $6, $7, $8) as count`,
      [uuidv7(), u, n.kind, n.title(1), n.title(1000001).replace('1000001', '{n}'), n.body, n.link ?? null, group]);
    out.set(u, Number(r!.count));
  }
  return out;
}

/** Marks a person's unread notification for a group read (they opened the thread it stands for). */
export async function readGroup(sql: Sql, userId: string, group: string) {
  await sql.query(`update notifications set read_at = now() where user_id = $1 and group_key = $2 and read_at is null`, [userId, group]);
}

// ---------------------------------------------------------------- object storage
/**
 * Object storage behind one interface: local disk in development and tests, Vercel Blob (private store) when
 * deployed. Keys are opaque paths such as `photos/{id}/card.webp` or `quarantine/{revisionId}`.
 */
export interface Storage {
  kind: 'local' | 'blob';
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  read(key: string): Promise<Buffer | null>;
  stream(key: string): Promise<{ body: NodeJS.ReadableStream; contentType: string | null } | null>;
  exists(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
  /** A short-lived URL the browser can PUT the file to directly, or null when uploads go through the API. */
  directUploadUrl(key: string, maxBytes: number, ttlSeconds: number): Promise<string | null>;
}

export function createLocalStorage(dir: string): Storage {
  const safe = (key: string) => {
    const p = resolve(dir, key);
    if (!p.startsWith(resolve(dir))) throw new Error('Invalid storage key');
    return p;
  };
  return {
    kind: 'local',
    async put(key, data) { const p = safe(key); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); },
    async read(key) { const p = safe(key); return existsSync(p) ? readFileSync(p) : null; },
    async stream(key) { const p = safe(key); return existsSync(p) ? { body: createReadStream(p), contentType: null } : null; },
    async exists(key) { return existsSync(safe(key)); },
    async remove(key) { rmSync(safe(key), { force: true }); },
    async directUploadUrl() { return null; },
  };
}

/**
 * Vercel Blob, private store. Authenticates with OIDC on Vercel (BLOB_STORE_ID) or BLOB_READ_WRITE_TOKEN elsewhere.
 * Browser uploads use presigned PUT URLs, so large drawings never pass through a function.
 */
export async function createBlobStorage(): Promise<Storage> {
  // Loaded with the first file, not at start-up (it is half a second of a cold start, and most requests touch no file).
  let loading: Promise<typeof import('@vercel/blob')> | null = null;
  const load = () => (loading ??= import('@vercel/blob').catch((e) => { loading = null; throw e; }));
  const opts = { access: 'private' as const };
  return {
    kind: 'blob',
    async put(key, data, contentType) {
      await (await load()).put(key, data, { ...opts, contentType, addRandomSuffix: false, allowOverwrite: true });
    },
    async read(key) {
      const r = await (await load()).get(key, { ...opts, useCache: false });
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      return Buffer.from(await new Response(r.stream).arrayBuffer());
    },
    async stream(key) {
      const r = await (await load()).get(key, opts);
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      const { Readable } = await import('node:stream');
      return { body: Readable.fromWeb(r.stream as never), contentType: r.blob.contentType ?? null };
    },
    async exists(key) {
      try { return !!(await (await load()).head(key)); } catch { return false; }
    },
    async remove(key) { await (await load()).del(key).catch(() => undefined); },
    async directUploadUrl(key, maxBytes, ttlSeconds) {
      const validUntil = Date.now() + ttlSeconds * 1000;
      const blob = await load();
      const token = await blob.issueSignedToken({ pathname: key, operations: ['put'], maximumSizeInBytes: maxBytes, validUntil });
      const { presignedUrl } = await blob.presignUrl(token, { operation: 'put', pathname: key, access: 'private', maximumSizeInBytes: maxBytes, addRandomSuffix: false, allowOverwrite: true, validUntil });
      return presignedUrl;
    },
  };
}

// ---------------------------------------------------------------- signed, short-lived file tokens (§7.5, §12.3)
// Uploads and downloads go through tokens issued after a policy check. With S3-compatible storage these become
// presigned URLs; the local adapter serves them from the API.
export interface FileToken { op: 'upload' | 'download'; key: string; exp: number; maxBytes?: number; mime?: string; name?: string; ref?: string }

export function signFileToken(secret: string, t: Omit<FileToken, 'exp'>, ttlSec: number): string {
  const body = Buffer.from(JSON.stringify({ ...t, exp: Math.floor(Date.now() / 1000) + ttlSec })).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

export function verifyFileToken(secret: string, token: string, op: FileToken['op']): FileToken | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  if (!safeEqual(createHmac('sha256', secret).update(body).digest('base64url'), sig)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, 'base64url').toString()) as FileToken;
    return t.op === op && t.exp > Date.now() / 1000 ? t : null;
  } catch { return null; }
}

/** File type from magic bytes, never from the extension (§12.2). */
export function sniffType(b: Buffer): string | null {
  const starts = (sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (starts([0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  if (starts([0x50, 0x4b, 0x03, 0x04])) return 'application/zip';            // xlsx, docx (OOXML) or zip
  if (starts([0x41, 0x43, 0x31, 0x30])) return 'image/vnd.dwg';               // AC10xx
  if (b.toString('latin1', 0, 4) === 'ISO-') return 'application/x-step';    // IFC
  const text = b.toString('utf8', 0, Math.min(b.length, 512));
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0e-\x1f]/.test(text)) return null;
  return /^\s*0\s*\r?\nSECTION/.test(text) ? 'image/vnd.dxf' : text.includes(',') ? 'text/csv' : null;
}

/** Malware scan adapter. Development detects the EICAR test signature only; production plugs in a real scanner. */
export interface Scanner { scan(data: Buffer): Promise<{ clean: boolean; signature?: string }> }
export const devScanner: Scanner = {
  async scan(data) {
    return data.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? { clean: false, signature: 'EICAR-Test-File' } : { clean: true };
  },
};

// ---------------------------------------------------------------- photo pipeline (§3.16)
export const PHOTO_SIZES = { thumb: 320, card: 640, full: 1280 } as const;
export type PhotoSize = keyof typeof PHOTO_SIZES;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export class PhotoError extends Error {}

/** sharp (a native image library) loads on first use, not on every cold start: most requests never touch an image. */
let sharpLoading: Promise<typeof import('sharp').default> | null = null;
export const loadSharp = () => (sharpLoading ??= import('sharp').then((m) => m.default, (e) => { sharpLoading = null; throw e; }));

/**
 * Decodes the upload (rejecting anything that isn't a real image), strips EXIF/GPS and device metadata by
 * re-encoding, produces WebP sizes and a 64-bit difference hash for reused-photo detection.
 */
export async function processPhoto(input: Buffer): Promise<{ sizes: Record<PhotoSize, Buffer>; width: number; height: number; dhash: string }> {
  if (input.length > MAX_PHOTO_BYTES) throw new PhotoError('Photos must be 10 MB or smaller.');
  const sharp = await loadSharp();
  let meta;
  try {
    meta = await sharp(input, { limitInputPixels: 40_000_000 }).metadata();
  } catch {
    throw new PhotoError('That file is not a supported image (JPEG, PNG, WebP or HEIC).');
  }
  if (!meta.width || !meta.height || !['jpeg', 'png', 'webp', 'heif', 'avif'].includes(meta.format ?? '')) throw new PhotoError('That file is not a supported image (JPEG, PNG, WebP or HEIC).');
  if (meta.width < 200 || meta.height < 200) throw new PhotoError('Photos must be at least 200 × 200 pixels.');
  const base = sharp(input).rotate(); // apply orientation, then metadata is dropped on re-encode
  const sizes = {} as Record<PhotoSize, Buffer>;
  for (const [name, w] of Object.entries(PHOTO_SIZES) as [PhotoSize, number][]) {
    sizes[name] = await base.clone().resize({ width: w, height: w, fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
  }
  const px = await sharp(input).rotate().greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (px[y * 9 + x]! > px[y * 9 + x + 1]! ? 1n : 0n);
  return { sizes, width: meta.width, height: meta.height, dhash: bits.toString(16).padStart(16, '0') };
}

// ---------------------------------------------------------------- SMS / email adapter (dev writes to a file)
/** `live` is true for a real provider; the stand-ins (outbox file, log line) leave it unset. */
export interface MessageChannel { live?: boolean; send(to: string, text: string, kind: 'otp' | 'notification'): Promise<void> }

export function createFileChannel(outboxDir: string, name: 'sms' | 'email'): MessageChannel {
  return {
    async send(to, text, kind) {
      mkdirSync(outboxDir, { recursive: true });
      appendFileSync(join(outboxDir, `${name}.jsonl`), JSON.stringify({ at: new Date().toISOString(), to, kind, text }) + '\n');
    },
  };
}

/** Deployed without an SMS/email provider (staging): log that a message was sent, never its content. */
export function createLogChannel(name: 'sms' | 'email'): MessageChannel {
  return { async send(to, _text, kind) { console.log(`[${name}] ${kind} message to ${to.slice(0, 4)}…${to.slice(-3)} (no provider connected)`); } };
}

export const newOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

// ---------------------------------------------------------------- hosted checkout adapter (dev provider)
/**
 * Promotion purchases go through a provider's hosted checkout (§3.13). The dev adapter simulates the provider:
 * the web shows a test checkout page and the "provider" calls our webhook with an HMAC signature.
 * A real provider adapter implements the same two functions.
 */
export function signWebhook(secret: string, body: string, ts = Math.floor(Date.now() / 1000)): string {
  return `t=${ts},v1=${createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}`;
}

export function verifyWebhook(secret: string, header: string | undefined, rawBody: string, toleranceSec = 300): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=') as [string, string]));
  const ts = Number(parts.t);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > toleranceSec || !parts.v1) return false;
  return safeEqual(createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex'), parts.v1);
}
