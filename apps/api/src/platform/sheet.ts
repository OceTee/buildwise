/**
 * The waitlist's Google Sheet, kept as an export of the `waitlist` table. The Apps Script web app (sheet.gs) takes
 * one JSON sign-up per POST and appends it to its Builders or Sellers tab, ignoring a number it already has. Only
 * the server posts to it (the outbox dispatcher, after the sign-up is committed); the browser never does.
 */
export interface WaitlistSheet {
  /** False when WAITLIST_SHEET_URL is not set: nothing is forwarded. */
  live: boolean;
  send(row: Record<string, string>): Promise<void>;
}

export const noSheet: WaitlistSheet = { live: false, send: async () => undefined };

export function createWaitlistSheet(url: string | null, fetchImpl: typeof fetch = fetch, timeoutMs = 20_000): WaitlistSheet {
  if (!url) return noSheet;
  return {
    live: true,
    async send(row) {
      // Apps Script answers a POST with a redirect to the result, which fetch follows. text/plain keeps it a simple request.
      const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify(row), redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`waitlist sheet answered ${res.status}`);
      const text = await res.text();
      let out: { ok?: boolean; error?: string } | null = null;
      try { out = JSON.parse(text); } catch { /* not JSON: an Apps Script error page */ }
      if (!out || out.ok !== true) throw new Error(`waitlist sheet refused the row${out?.error ? ` (${String(out.error).slice(0, 40)})` : ''}`);
    },
  };
}
