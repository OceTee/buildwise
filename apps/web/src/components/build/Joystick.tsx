'use client';
import { useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { WalkInput } from './scene/walk';

const R = 44;
/** A thumb stick for walking: up and down walk, left and right step sideways. Pushed to the edge it is a full pace. */
export function Joystick({ input }: { input: RefObject<WalkInput> }) {
  const [at, setAt] = useState({ x: 0, y: 0 }); const id = useRef<number | null>(null); const base = useRef<HTMLDivElement>(null);
  const put = (x: number, y: number) => {
    const L = Math.hypot(x, y), k = L > R ? R / L : 1; const sx = x * k, sy = y * k; setAt({ x: sx, y: sy });
    const dead = (v: number) => (Math.abs(v) < 0.14 ? 0 : v);
    input.current.side = dead(sx / R); input.current.forward = dead(-sy / R); window.dispatchEvent(new Event('bw-walk'));
  };
  const from = (e: PointerEvent) => { const q = base.current!.getBoundingClientRect(); put(e.clientX - q.left - q.width / 2, e.clientY - q.top - q.height / 2); };
  const end = (e: PointerEvent) => { if (e.pointerId !== id.current) return; id.current = null; put(0, 0); };
  return (
    <div ref={base} className="vw-stick" role="group" tabIndex={0} aria-label="Walk: push up to walk forward, down to walk back, sideways to step sideways. On a keyboard use the arrow keys, and Q and E to turn."
      onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); id.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); from(e); }}
      onPointerMove={(e) => { if (e.pointerId === id.current) from(e); }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
      <span className="vw-knob" style={{ transform: `translate(${at.x}px, ${at.y}px)` }} aria-hidden="true" />
    </div>
  );
}
