import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { PAID_PRODUCT_CODES, getMarket, isPaidProductCode, parseUnitCosts } from '@bw/domain';
import { createPgDatabase, createPgliteDatabase } from './db/database.js';
import { createBlobStorage, createLocalStorage } from './platform/platform.js';

/** A comma-separated variable as a list (blank entries dropped). */
const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** Gemini's free-tier text models, fastest capable first. The flash models are often busy (503); the lighter ones behind them usually answer. */
export const DEFAULT_GEMINI_TEXT_MODELS = 'gemini-3.8-flash,gemini-3.6-flash,gemini-3-flash-preview,gemini-3.5-flash-lite,gemini-3.1-flash-lite';
/** For judging designs (the AI architect), a stronger model first. */
export const DEFAULT_GEMINI_REVIEW_MODELS = 'gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3-flash-preview,gemini-3.5-flash-lite';

const ROOT = resolve(import.meta.dirname, '../../..');
/** Local data lives outside the repository: the Next.js dev server watches the monorepo, and database writes there trigger recompiles. */
const DATA_DIR = process.env.DATA_DIR ? resolve(ROOT, process.env.DATA_DIR) : join(homedir(), '.buildwise', 'dev');

export type DesignerSpec = { kind: 'gemini'; apiKey: string; model: string } | { kind: 'anthropic'; apiKey: string; model: string };
type Limits = { perMinute: number; perDay: number };
type AiSpec = { kind: 'none' } | { kind: 'anthropic' | 'gemini'; apiKey: string; model: string };

export interface Config {
  /** `staging`: deployed with production rules, but sign-in codes shown and payments simulated. */
  env: 'development' | 'test' | 'staging' | 'production';
  storage: 'local' | 'blob';
  messages: 'file' | 'log';
  port: number;
  databaseUrl?: string;
  pgliteDir: string | null;           // null = in-memory (tests)
  authSecret: string;
  /** Sent by the web server so the API trusts its forwarded client IP and device headers. */
  internalSecret: string;
  /** Dev/test only: OTP codes are returned in the response. */
  exposeOtp: boolean;
  /** Staff TOTP (§19.1): `required` when deployed and in tests; `off` by default in development so the seed runs. */
  staffMfa: 'required' | 'off';
  /** PAYMENTS_ENABLED: off by default when deployed until the launch gate (no charging in the public beta). */
  paymentsOn: boolean;
  /** PAID_PRODUCTS: products for sale (also needs payments on and a price approved in the pack). */
  paidProducts: string[];
  /** TEST_APPROVED_PRICES (development and tests): treat these working prices as approved. */
  testApprovedPrices: string[];
  /** Development and tests: show the current authenticator code on the two-step page. */
  exposeStaffCode: boolean;
  publicWebUrl: string;
  publicApiUrl: string;
  storageDir: string;
  outboxDir: string;
  marketId: string;
  checkoutWebhookSecret: string;
  /** Requests per IP per minute: everything, search and listing pages, signed files and uploads, the health check. */
  rateLimit: { perMinute: number; browsePerMinute: number; filesPerMinute: number; healthPerMinute: number };
  /** Bearer secret for `/v1/internal/cron` and the detailed `/health`. Required when deployed. */
  cronSecret: string | null;
  /** `dev` knows only the EICAR test file: production refuses it, staging warns. */
  malwareScanner: 'dev';
  runWorkerInProcess: boolean;
  dispatchAfterCommit: boolean;
  /** Seconds between catch-up runs of timed work after requests (default 60 without an in-process worker; 0 = off). */
  catchUpSeconds?: number;
  /** Development/test only. */
  otpLimitPerHour?: number;
  /** Development/test only: the shortest RFQ and tender response window, so e2e reaches a real deadline. */
  minResponseMinutes?: number;
  assistantPerMinute: number;
  assistantDailyLimit: number;
  /** AI limits per IP per minute and in total per day (cached answers do not count). */
  architectLimits: Limits;
  builderLimits: Limits;
  renderLimits: Limits;
  designerLimits: Limits;
  dreamLimits: Limits;
  referencesLimits: Limits & { uploadsPerDay: number };
  /** Default: info when deployed, warn in development. */
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  /** MAINTENANCE_MODE=on: every write answers 503 MAINTENANCE; reads keep working. */
  maintenance: { on: boolean; message: string };
  degradedMessage: string | null;
  /** /health/details thresholds. */
  alerts: { outboxMinutes: number; workerHours: number };
  /** Daily encrypted backups; `secret` is BACKUP_KEY, else AUTH_SECRET when deployed (a key is derived from it). */
  backups: { on: boolean; secret: string | null; keySource: 'BACKUP_KEY' | 'AUTH_SECRET' | 'development'; keepDays: number; alertHours: number };
  /** WAITLIST_SHEET_URL (an Apps Script /exec URL): sign-ups are forwarded there by the outbox dispatcher. */
  waitlistSheetUrl: string | null;
  eventsPerMinute: number;
  /** For the launch page's cost per design: AI_UNIT_COSTS_USD ("designer=0.9,critique=0.2") and HOSTING_MONTHLY_USD. */
  launchCosts: { aiUnitCostsUsd: Record<string, number>; hostingMonthlyUsd: number | null };
  errorTracking: { kind: 'none' } | { kind: 'sentry'; dsn: string; environment: string; release?: string; sampleRate: number };
  /** `postgres` is shared by every serverless instance. */
  rateLimitStore: 'memory' | 'postgres';
  /** Real providers; `none` keeps the development stand-in or BuildWise's own engine and assistant. */
  providers: {
    sms: { kind: 'none' } | { kind: 'twilio'; accountSid: string; authToken: string; from: string } | { kind: 'termii'; apiKey: string; senderId: string; baseUrl: string };
    email: { kind: 'none' } | { kind: 'resend'; apiKey: string; from: string };
    payments: { kind: 'dev' } | { kind: 'paystack'; secretKey: string };
    architect: AiSpec;
    builder: AiSpec;
    brain?: { kind: 'none' } | { kind: 'gemini'; apiKey: string; model: string };
    render: { kind: 'none' } | { kind: 'openai'; apiKey: string; model: string };
    /** Tried in order. */
    designer: { kind: 'none' } | DesignerSpec | { kind: 'chain'; list: DesignerSpec[] };
    /** `designer`: the chain's first model that can see. */
    critique?: { kind: 'designer' } | { kind: 'gemini'; apiKey: string; model: string };
    /** Checked by Claude when ARCHITECT_PROVIDER=anthropic. */
    dream?: { kind: 'none' } | { kind: 'gemini'; apiKey: string; model: string } | { kind: 'openai'; apiKey: string; model: string };
    references?: { kind: 'none' } | { kind: 'gemini'; apiKey: string; model: string; exaApiKey: string | null };
    /** Paystack needs an email; buyers who signed up by phone get one at this domain. */
    receiptEmailDomain: string;
  };
}

/** A provider's settings, in order; each must be present once the provider is chosen. */
function need<N extends string[]>(provider: string, ...names: N): { [K in keyof N]: string } {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length) throw new Error(`${provider} is selected but ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not set`);
  return names.map((n) => process.env[n]!) as { [K in keyof N]: string };
}

/** A provider variable's value (else `fallback`) picks one of `choices`, given "NAME=value"; any other value is refused. */
function pick<T>(name: string, fallback: string, choices: Record<string, (provider: string) => T>): T {
  const kind = process.env[name] || fallback, kinds = Object.keys(choices);
  if (!Object.hasOwn(choices, kind)) throw new Error(`Unknown ${name} "${kind}" (use ${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)})`);
  return choices[kind]!(`${name}=${kind}`);
}
const none = () => ({ kind: 'none' as const });
/** An AI provider's key and model (`modelVar`, else `model`). */
const ai = <K extends string>(kind: K, keyVar: string, model: string) => (provider: string, modelVar: string, fallback = model) =>
  ({ kind, apiKey: need(provider, keyVar)[0], model: process.env[modelVar] || fallback });
const claude = ai('anthropic', 'ANTHROPIC_API_KEY', 'claude-opus-5-5');
const gemini = ai('gemini', 'GEMINI_API_KEY', DEFAULT_GEMINI_TEXT_MODELS);
const openai = ai('openai', 'OPENAI_API_KEY', 'gpt-image-1.5');

export function loadProviders(): Config['providers'] {
  type P = Config['providers'];
  const sms = pick<P['sms']>('SMS_PROVIDER', 'none', {
    twilio: (p) => {
      const [accountSid, authToken, from] = need(p, 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM');
      return { kind: 'twilio', accountSid, authToken, from };
    },
    termii: (p) => {
      const [apiKey, senderId] = need(p, 'TERMII_API_KEY', 'TERMII_SENDER_ID');
      return { kind: 'termii', apiKey, senderId, baseUrl: process.env.TERMII_BASE_URL || 'https://v3.api.termii.com' };
    },
    none,
  });
  const email = pick<P['email']>('EMAIL_PROVIDER', 'none', {
    resend: (p) => { const [apiKey, from] = need(p, 'RESEND_API_KEY', 'EMAIL_FROM'); return { kind: 'resend', apiKey, from }; },
    none,
  });
  const payments = pick<P['payments']>('PAYMENT_PROVIDER', 'dev', {
    paystack: (p) => ({ kind: 'paystack', secretKey: need(p, 'PAYSTACK_SECRET_KEY')[0] }), dev: () => ({ kind: 'dev' }),
  });
  const architect = pick<P['architect']>('ARCHITECT_PROVIDER', 'none', {
    anthropic: (p) => claude(p, 'ARCHITECT_MODEL'), gemini: (p) => gemini(p, 'ARCHITECT_MODEL', DEFAULT_GEMINI_REVIEW_MODELS), none,
  });
  const builder = pick<P['builder']>('BUILDER_AI_PROVIDER', 'none', {
    anthropic: (p) => claude(p, 'BUILDER_AI_MODEL'), gemini: (p) => gemini(p, 'BUILDER_AI_MODEL'), none,
  });
  const brain = pick<NonNullable<P['brain']>>('ASSISTANT_PROVIDER', 'none', { gemini: (p) => gemini(p, 'ASSISTANT_MODEL'), none });
  const references = pick<NonNullable<P['references']>>('REFERENCES_PROVIDER', 'none', {
    gemini: (p) => ({ ...gemini(p, 'REFERENCES_MODEL'), exaApiKey: process.env.EXA_API_KEY?.trim() || null }), none,
  });
  const render = pick<P['render']>('RENDER_PROVIDER', 'none', { openai: (p) => openai(p, 'RENDER_MODEL'), none });
  // DESIGNER_PROVIDER: anthropic | gemini | none, or a chain such as "anthropic,gemini" (first answer wins).
  const specs: DesignerSpec[] = list(process.env.DESIGNER_PROVIDER || 'none').filter((k) => k !== 'none').map((k) => {
    if (k === 'anthropic') return claude('DESIGNER_PROVIDER=anthropic', 'DESIGNER_CLAUDE_MODEL');
    if (k === 'gemini') return gemini('DESIGNER_PROVIDER=gemini', 'DESIGNER_MODEL');
    throw new Error(`Unknown DESIGNER_PROVIDER "${k}" (use anthropic, gemini, a comma-separated chain of them, or none)`);
  });
  const designer: P['designer'] = specs.length === 0 ? { kind: 'none' } : specs.length === 1 ? specs[0]! : { kind: 'chain', list: specs };
  const critique = pick<NonNullable<P['critique']>>('CRITIQUE_PROVIDER', 'designer', {
    designer: () => ({ kind: 'designer' }), gemini: (p) => gemini(p, 'CRITIQUE_MODEL', process.env.DESIGNER_MODEL || DEFAULT_GEMINI_REVIEW_MODELS),
  });
  const dream = pick<NonNullable<P['dream']>>('DREAM_PROVIDER', 'none', {
    gemini: (p) => gemini(p, 'DREAM_MODEL', 'gemini-nano-banana-2.1,gemini-3.1-flash-image,gemini-3.1-flash-lite-image'),
    openai: (p) => openai(p, 'DREAM_MODEL'), none,
  });
  const providers = { sms, email, payments, architect, builder, brain, render, designer, critique, dream, references, receiptEmailDomain: process.env.RECEIPT_EMAIL_DOMAIN || 'receipts.kolenest.invalid' };
  // PAID_AI=off: refuse to start with any AI job on a paid provider, so a free-tier setup cannot drift back to one.
  const paid = paidAiJobs(providers);
  if ((process.env.PAID_AI ?? '').toLowerCase() === 'off' && paid.length) throw new Error(`PAID_AI=off, but these AI jobs are set to paid providers: ${paid.join('; ')}. Set them to gemini or none.`);
  return providers;
}

/**
 * The AI jobs that would make paid calls (Claude, OpenAI, Gemini image models). A job set to gemini never falls back
 * to Claude; on quota, timeout or failure BuildWise's own assistant and engine answer.
 */
export function paidAiJobs(p: Config['providers']): string[] {
  const designers = p.designer.kind === 'chain' ? p.designer.list.map((d) => d.kind) : [p.designer.kind];
  const dream = p.dream && p.dream.kind !== 'none';
  return ([
    [p.builder.kind === 'anthropic', 'builder chat (anthropic)'],
    [p.architect.kind === 'anthropic', 'architect review (anthropic)'],
    [designers.includes('anthropic'), 'designer (anthropic first in its chain)'],
    [(p.critique?.kind ?? 'designer') === 'designer' && designers.includes('anthropic'), '3D critique (the designer chain, anthropic)'],
    [p.render.kind === 'openai', 'photoreal render (openai)'],
    [dream, `dream renders (${p.dream?.kind} image model)`],
    [dream && p.architect.kind === 'anthropic', 'dream checker (anthropic)'],
  ] as const).filter(([on]) => on).map(([, job]) => job);
}

export const DEFAULT_MAINTENANCE_MESSAGE = 'Kọ́léNest is under maintenance. You can browse, but changes are paused for a short while.';
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;

/** A number variable (an empty value reads as 0). */
const num = (name: string, fallback: number) => Number(process.env[name] ?? fallback);
/** A number variable, or undefined when unset or empty. */
const optionalNum = (name: string) => (process.env[name] ? Number(process.env[name]) : undefined);
/** A switch: the variable (else `fallback`) equals `yes`. */
const flag = (name: string, fallback: string, yes = 'true') => (process.env[name] ?? fallback) === yes;
/** `<PREFIX>_PER_MINUTE` and `<PREFIX>_DAILY_LIMIT`. */
const aiLimits = (prefix: string, perMinute: number, perDay: number) =>
  ({ perMinute: num(`${prefix}_PER_MINUTE`, perMinute), perDay: num(`${prefix}_DAILY_LIMIT`, perDay) });
/** A directory variable, relative to the repository root, else a folder of the local data directory. */
const dir = (name: string, sub: string) => (process.env[name] ? resolve(ROOT, process.env[name]) : join(DATA_DIR, sub));

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const e = process.env, raw = e.NODE_ENV;
  // Unknown values ("staging", "prod") get the production checks; unset means local development.
  const env: Config['env'] = e.APP_ENV === 'staging' ? 'staging' : raw === 'development' || raw === 'test' || raw === 'production' ? raw : raw ? 'production' : 'development';
  const deployed = env === 'staging' || env === 'production', local = !deployed;
  const providers = overrides.providers ?? loadProviders();
  const scanner = e.MALWARE_SCANNER || 'dev';
  if (scanner !== 'dev') throw new Error(`Unknown MALWARE_SCANNER "${scanner}" (only dev is available; a real scanner is still to be connected)`);
  const level = e.LOG_LEVEL;
  if (level && !(LOG_LEVELS as readonly string[]).includes(level)) throw new Error(`Unknown LOG_LEVEL "${level}" (use ${LOG_LEVELS.join(', ')})`);
  const cfg: Config = {
    env,
    storage: (e.STORAGE as Config['storage']) ?? (e.BLOB_STORE_ID || e.BLOB_READ_WRITE_TOKEN ? 'blob' : 'local'),
    messages: e.VERCEL ? 'log' : 'file',
    port: num('PORT', 4000),
    databaseUrl: e.DATABASE_URL || undefined,
    pgliteDir: e.PGLITE_DIR ?? join(DATA_DIR, 'pglite'),
    authSecret: e.AUTH_SECRET ?? 'dev-only-auth-secret-change-me-0123456789abcdef',
    internalSecret: e.INTERNAL_API_SECRET ?? 'dev-only-internal-secret',
    // Codes are shown on screen only while no SMS provider is connected (local development and staging).
    exposeOtp: flag('EXPOSE_OTP', env === 'production' || providers.sms.kind !== 'none' ? 'false' : 'true'),
    staffMfa: (e.STAFF_MFA as Config['staffMfa']) ?? (env === 'development' ? 'off' : 'required'),
    paymentsOn: flag('PAYMENTS_ENABLED', local ? 'on' : 'off', 'on'),
    exposeStaffCode: local,
    paidProducts: list(e.PAID_PRODUCTS),
    testApprovedPrices: list(e.TEST_APPROVED_PRICES),
    publicWebUrl: e.PUBLIC_WEB_URL ?? 'http://localhost:3000',
    publicApiUrl: e.PUBLIC_API_URL ?? `http://localhost:${e.PORT ?? 4000}`,
    storageDir: dir('STORAGE_DIR', 'objects'),
    outboxDir: dir('OUTBOX_DIR', 'outbox'),
    marketId: e.MARKET_PACK ?? 'demo-2026.1',
    checkoutWebhookSecret: e.CHECKOUT_WEBHOOK_SECRET ?? 'dev-only-checkout-webhook-secret',
    rateLimit: {
      perMinute: num('RATE_LIMIT_PER_MINUTE', 600), browsePerMinute: num('BROWSE_PER_MINUTE', 120),
      filesPerMinute: num('FILES_PER_MINUTE', 120), healthPerMinute: num('HEALTH_PER_MINUTE', 60),
    },
    cronSecret: e.CRON_SECRET || null,
    malwareScanner: scanner,
    runWorkerInProcess: flag('RUN_WORKER_IN_PROCESS', 'true'),
    dispatchAfterCommit: flag('DISPATCH_AFTER_COMMIT', 'true'),
    catchUpSeconds: optionalNum('CATCH_UP_SECONDS'),
    otpLimitPerHour: optionalNum('OTP_LIMIT_PER_HOUR'),
    minResponseMinutes: optionalNum('MIN_RESPONSE_MINUTES'),
    assistantPerMinute: num('ASSISTANT_PER_MINUTE', 30),
    assistantDailyLimit: num('ASSISTANT_DAILY_LIMIT', 1000),
    architectLimits: aiLimits('ARCHITECT', 3, 300),
    builderLimits: aiLimits('BUILDER_AI', 8, 2000),
    renderLimits: aiLimits('RENDER', 2, 100),
    designerLimits: aiLimits('DESIGNER', 3, 200),
    dreamLimits: aiLimits('DREAM', 4, 200),
    referencesLimits: { ...aiLimits('REFERENCES', 4, 200), uploadsPerDay: num('REFERENCE_UPLOADS_DAILY_LIMIT', 300) },
    logLevel: (level || (deployed ? 'info' : 'warn')) as Config['logLevel'],
    maintenance: { on: /^(on|true|1)$/i.test(e.MAINTENANCE_MODE ?? ''), message: (e.MAINTENANCE_MESSAGE || DEFAULT_MAINTENANCE_MESSAGE).slice(0, 300) },
    degradedMessage: e.DEGRADED_MESSAGE ? e.DEGRADED_MESSAGE.slice(0, 300) : null,
    alerts: { outboxMinutes: num('OUTBOX_ALERT_MINUTES', 10), workerHours: num('WORKER_ALERT_HOURS', 26) },
    backups: {
      on: flag('BACKUPS', deployed ? 'on' : 'off', 'on'),
      secret: e.BACKUP_KEY || (deployed ? e.AUTH_SECRET || null : 'dev-only-backup-key'),
      keySource: e.BACKUP_KEY ? 'BACKUP_KEY' : deployed ? 'AUTH_SECRET' : 'development',
      keepDays: Math.max(1, num('BACKUP_KEEP_DAYS', 14)),
      alertHours: num('BACKUP_ALERT_HOURS', 26),
    },
    errorTracking: e.SENTRY_DSN
      ? { kind: 'sentry', dsn: e.SENTRY_DSN, environment: e.SENTRY_ENVIRONMENT || env, release: e.SENTRY_RELEASE || e.VERCEL_GIT_COMMIT_SHA || e.VERCEL_DEPLOYMENT_ID || undefined, sampleRate: Math.min(1, Math.max(0, num('SENTRY_SAMPLE_RATE', 1))) }
      : { kind: 'none' },
    rateLimitStore: (e.RATE_LIMIT_STORE as Config['rateLimitStore']) ?? (deployed ? 'postgres' : 'memory'),
    // Tests never forward to the Sheet: a test that wants it passes the URL (and a fake fetch) itself.
    waitlistSheetUrl: env === 'test' ? null : e.WAITLIST_SHEET_URL?.trim() || null,
    eventsPerMinute: num('EVENTS_PER_MINUTE', 60),
    launchCosts: {
      aiUnitCostsUsd: parseUnitCosts(e.AI_UNIT_COSTS_USD),
      hostingMonthlyUsd: e.HOSTING_MONTHLY_USD && Number.isFinite(Number(e.HOSTING_MONTHLY_USD)) ? Number(e.HOSTING_MONTHLY_USD) : null,
    },
    providers,
    ...overrides,
  };
  getMarket(cfg.marketId); // fail fast on an unknown pack
  for (const code of [...cfg.paidProducts, ...cfg.testApprovedPrices]) if (!isPaidProductCode(code)) throw new Error(`Unknown paid product "${code}" (PAID_PRODUCTS / TEST_APPROVED_PRICES): ${PAID_PRODUCT_CODES.join(', ')}`);
  const refuse = (bad: unknown, message: string) => { if (bad) throw new Error(message); };
  if (deployed) {
    for (const [k, v] of Object.entries({ AUTH_SECRET: cfg.authSecret, INTERNAL_API_SECRET: cfg.internalSecret, CHECKOUT_WEBHOOK_SECRET: cfg.checkoutWebhookSecret })) refuse(v.includes('dev-only'), `Set ${k} in production`);
    refuse(!cfg.databaseUrl, 'DATABASE_URL is required in production');
    refuse(cfg.backups.secret?.includes('dev-only'), 'Set BACKUP_KEY (or AUTH_SECRET) to a real secret for backups when deployed');
    refuse(cfg.env === 'production' && cfg.exposeOtp, 'EXPOSE_OTP must be false in production');
    refuse(cfg.otpLimitPerHour !== undefined, 'OTP_LIMIT_PER_HOUR is for development and tests only');
    refuse(cfg.minResponseMinutes !== undefined, 'MIN_RESPONSE_MINUTES is for development and tests only');
    refuse(cfg.testApprovedPrices.length, 'TEST_APPROVED_PRICES is for development and tests only: approve prices in the market pack');
    refuse(!cfg.cronSecret, 'Set CRON_SECRET when deployed: scheduled work and the detailed health view need it');
    for (const [k, v] of Object.entries({ CRON_SECRET: cfg.cronSecret!, INTERNAL_API_SECRET: cfg.internalSecret })) {
      if (v.length < 32) console.warn(`[buildwise] ${k} is shorter than 32 characters; use a long random value (openssl rand -hex 32).`);
    }
    refuse(cfg.staffMfa !== 'required', 'STAFF_MFA must be required when deployed: staff sessions need a second factor');
    refuse(cfg.exposeStaffCode, 'Staff authenticator codes are shown only in development and tests');
    refuse(cfg.rateLimitStore !== 'postgres', 'RATE_LIMIT_STORE must be postgres when deployed: serverless instances do not share memory');
    refuse(cfg.waitlistSheetUrl && !cfg.waitlistSheetUrl.startsWith('https://'), 'WAITLIST_SHEET_URL must be an https:// address (the Apps Script web app URL)');
  }
  if (cfg.env === 'production') {
    refuse(cfg.providers.sms.kind === 'none', 'Production needs an SMS provider for sign-in codes (SMS_PROVIDER)');
    // Taking payment needs the real provider; with payments switched off (the beta) none is needed.
    refuse(cfg.paymentsOn && cfg.providers.payments.kind !== 'paystack', 'Production needs a payment provider (PAYMENT_PROVIDER) when payments are on');
    refuse(cfg.providers.payments.kind === 'paystack' && cfg.providers.payments.secretKey.startsWith('sk_test_'), 'PAYSTACK_SECRET_KEY is a test key; production needs the live key');
  }
  if (deployed && cfg.malwareScanner === 'dev') {
    // TODO(security): connect a real scanner (a ClamAV daemon or a scanning API) as a new kind in createScanner().
    refuse(cfg.env === 'production', 'MALWARE_SCANNER=dev only detects the EICAR test file; production needs a real scanner');
    console.warn('[buildwise] MALWARE_SCANNER=dev: uploaded documents are only checked for the EICAR test file. Connect a real scanner before production.');
  }
  return cfg;
}

/** The configured database: Postgres at DATABASE_URL, else the embedded one. */
export const openDatabase = (c: Config) => (c.databaseUrl ? createPgDatabase(c.databaseUrl) : createPgliteDatabase(c.pgliteDir));
/** The configured file storage: Vercel Blob, else a local folder. */
export const openStorage = async (c: Config) => (c.storage === 'blob' ? createBlobStorage() : createLocalStorage(c.storageDir));
