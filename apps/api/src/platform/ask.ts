/** Busy or failing models: try the next one in the chain. */
const RETRY_NEXT = new Set([429, 500, 502, 503, 504]);

/**
 * One call to a model's API, and its JSON answer. Null when it did not answer; `retry` says another model may.
 * Keys, prompts and images are never logged: warnings carry the name, the HTTP status and the error code only.
 */
export async function askModel(o: { name: string; url: string; headers: Record<string, string>; body: BodyInit; timeoutMs: number; fetch: typeof globalThis.fetch; warn: (m: string) => void }): Promise<{ body: any; retry: false } | { body: null; retry: boolean }> {
  let res: Response;
  try {
    res = await o.fetch(o.url, { method: 'POST', headers: o.headers, body: o.body, signal: AbortSignal.timeout(o.timeoutMs) });
  } catch (err) {
    o.warn(`${o.name} request failed (${(err as Error)?.name ?? 'error'})`);
    return { body: null, retry: true };
  }
  const raw = await res.text().catch(() => '');
  let body: any = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { /* not JSON */ }
  if (res.ok) return { body: body ?? {}, retry: false };
  const code = [body?.error?.code, body?.error?.status].find((x) => typeof x === 'string')?.slice(0, 40) ?? 'unknown';
  o.warn(`${o.name} HTTP ${res.status} (${code})`);
  return { body: null, retry: RETRY_NEXT.has(res.status) };
}

/** What a model adapter is configured with. `fetch` is injectable for tests; the key is never logged. */
export interface ModelSettings {
  apiKey: string;
  /** One model or a comma-separated chain, best first. */
  model: string;
  fetch?: typeof globalThis.fetch;
  baseUrl?: string;
  timeoutMs?: number;
  /** Short warnings: the model, HTTP status and error code only. */
  warn?: (m: string) => void;
}
/** OpenAI's image adapters choose their own model when none is set. */
export type OpenAiSettings = Omit<ModelSettings, 'model'> & { model?: string };

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const OPENAI_BASE = 'https://api.openai.com/v1';
export const geminiHeaders = (apiKey: string) => ({ 'x-goog-api-key': apiKey, 'content-type': 'application/json' });

/** What every model adapter takes with defaults filled in: the fetch, the base URL (no trailing slash), the warning sink. */
export function apiOf(cfg: Pick<ModelSettings, 'fetch' | 'baseUrl' | 'warn'>, defaultBase: string) {
  return { fetch: cfg.fetch ?? globalThis.fetch, base: (cfg.baseUrl ?? defaultBase).replace(/\/$/, ''), warn: cfg.warn ?? ((m: string) => console.warn(m)) };
}

/** A comma-separated model chain, best first. */
export const modelChain = (model: string) => model.split(',').map((m) => m.trim()).filter(Boolean);

/** Asks each model in turn until one answers: `next` hands over to the following model, null stops the chain. */
export async function firstAnswer<T>(models: string[], once: (model: string) => Promise<T | 'next' | null>): Promise<T | null> {
  for (const m of models) {
    const r = await once(m);
    if (r !== 'next') return r;
  }
  return null;
}
