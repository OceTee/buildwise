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
