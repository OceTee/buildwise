'use client';
import { useEffect, useRef, useState } from 'react';
import { Eye, Minus, Plus, Send, Sparkles, Undo2, X } from 'lucide-react';
import { Formatted, type Chat } from './ChatPanel';

/** What the last message did to the plan, and the ways to take it further or back. */
export interface RoomActions {
  name: string; estimate: string; busy: boolean;
  undo: () => void; more: () => void; less: () => void; show: () => void;
}
/** When the words fit several rooms: which one is meant. */
export interface RoomChoice { options: { id: string; name: string }[]; pick: (id: string) => void }

export function ChangeButtons({ change, choice }: { change: RoomActions | null; choice: RoomChoice | null }) {
  if (choice) return (
    <div className="chips" role="group" aria-label="Which room?">
      {choice.options.slice(0, 10).map((o) => <button key={o.id} type="button" className="chip" onClick={() => choice.pick(o.id)}>{o.name}</button>)}
    </div>
  );
  if (!change) return null;
  return (
    <div className="chips" role="group" aria-label={`Change to ${change.name}`}>
      <button type="button" className="chip" disabled={change.busy} onClick={change.more}><Plus size={13} aria-hidden="true" /> A little more</button>
      <button type="button" className="chip" disabled={change.busy} onClick={change.less}><Minus size={13} aria-hidden="true" /> A little less</button>
      <button type="button" className="chip" disabled={change.busy} onClick={change.undo}><Undo2 size={13} aria-hidden="true" /> Undo {change.name}</button>
      <button type="button" className="chip" onClick={change.show}><Eye size={13} aria-hidden="true" /> Show me</button>
    </div>
  );
}

/**
 * The message box, always in reach on the design pages: ask anything, or say what to change in your own words
 * ("bathroom 2 a bit bigger"). Room changes are made on the plan at once, with what they cost and a way back.
 */
export function AskBar({ chat, busy, ask, change, choice, estimate, examples }: {
  chat: Chat[]; busy: boolean; ask: (m: string) => Promise<unknown>; change: RoomActions | null; choice: RoomChoice | null;
  /** The estimate as it stands. */
  estimate: string; examples: string[];
}) {
  const [msg, setMsg] = useState(''); const [open, setOpen] = useState(false); const [sent, setSent] = useState(0);
  const log = useRef<HTMLDivElement>(null); const box = useRef<HTMLInputElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [chat.length, busy, open]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc);
  }, [open]);
  const send = (m: string) => { if (!m.trim() || busy) return; setMsg(''); setOpen(true); setSent((n) => n + 1); void ask(m.trim()); };
  const recent = sent ? chat.slice(-Math.min(6, sent * 2)) : chat.slice(-2);
  return (
    <section className={`askbar${open ? ' open' : ''}`} aria-label="Ask or change">
      {open && (
        <div className="askbar-panel">
          <div className="askbar-head">
            <span className="small"><strong>Estimate</strong> {estimate}{change?.estimate ? <span className="askbar-delta"> {change.estimate}</span> : null}</span>
            <button type="button" className="icon-btn" aria-label="Hide messages" onClick={() => { setOpen(false); box.current?.focus(); }}><X size={16} aria-hidden="true" /></button>
          </div>
          <div className="askbar-log" ref={log} aria-live="polite" tabIndex={0} role="log" aria-label="Messages">
            {recent.length === 0 && (
              <>
                <p className="small muted">Say it the way you would to your architect. Room sizes change on the plan at once, with the new estimate; everything else is answered.</p>
                <div className="chips" role="group" aria-label="Try one">{examples.map((x) => <button key={x} type="button" className="chip" disabled={busy} onClick={() => send(x)}>{x}</button>)}</div>
              </>
            )}
            {recent.map((c, i) => <div key={chat.length - recent.length + i} className={`bubble ${c.from}`}><span className="sr-only">{c.from === 'you' ? 'You:' : 'Builder AI:'} </span>{c.from === 'assistant' ? <Formatted text={c.text} /> : <p>{c.text}</p>}</div>)}
            {!busy && <ChangeButtons change={change} choice={choice} />}
            {busy && <p className="bubble assistant muted">Working it out…</p>}
          </div>
        </div>
      )}
      <form className="askbar-form" onSubmit={(e) => { e.preventDefault(); send(msg); }}>
        <Sparkles size={18} aria-hidden="true" />
        <label htmlFor="askbar-msg" className="sr-only">Ask, or say what to change</label>
        <input id="askbar-msg" ref={box} value={msg} onFocus={() => setOpen(true)} onChange={(e) => setMsg(e.target.value)} placeholder="Ask, or say “bathroom 2 a bit bigger”" autoComplete="off" maxLength={2000} enterKeyHint="send" />
        <button className="btn btn-primary" type="submit" disabled={busy || !msg.trim()} aria-label="Send message"><Send size={16} aria-hidden="true" /></button>
      </form>
    </section>
  );
}
