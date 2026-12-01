'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiFailure, errorText } from './client';

/**
 * Runs an action from a button or form: busy while it runs, its message shown after, the page refreshed when it works.
 * `stepUp`: the staff page to come back to when the action needs a fresh two-step code.
 */
export function useRun(stepUp?: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; code?: boolean } | null>(null);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setMsg(null);
    try { const t = await fn(); if (t) setMsg({ ok: true, text: t }); router.refresh(); return true; }
    catch (e) { setMsg({ ok: false, text: errorText(e), code: !!stepUp && e instanceof ApiFailure && e.code === 'STEP_UP_REQUIRED' }); return false; } finally { setBusy(false); }
  };
  const status = (
    <div role="status" aria-live="polite">
      {msg && <p className={`small notice ${msg.ok ? 'notice-good' : 'notice-bad'}`} style={{ margin: 0 }}>{msg.text}{msg.code && <> <a href={`/account/two-step?next=${stepUp}`}>Enter a code</a></>}</p>}
    </div>
  );
  return { busy, run, status, router };
}
