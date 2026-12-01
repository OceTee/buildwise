import { bends, toGround, turnAt, type Design } from '@bw/domain';
import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react';
import { FurnitureSymbol, type PlanFrame } from './plan-symbols';

type Pt = [number, number];
/**
 * A floor plan drawn straight, bent onto the ground (round and triangular houses): every line, wall and hatch follows the
 * shape; furniture and words keep their own shape and only move and turn.
 */
export function bentPlan(d: Design, f: PlanFrame, node: ReactNode): ReactNode {
  const s = d.shape; if (!bends(s)) return node;
  const plan = (px: number, py: number): Pt => { const x0 = f.X(0), y0 = f.Y(0); return [(px - x0) / f.k, (y0 - py) / f.k]; };
  const move = (px: number, py: number): Pt => { const [x, y] = plan(px, py); const [gx, gy] = toGround(s, x, y); return [f.X(gx), f.Y(gy)]; };
  const curved = s.kind === 'round';
  const line = (a: Pt, b: Pt): Pt[] => { const n = curved ? Math.max(1, Math.ceil(Math.abs(a[0] - b[0]) / (0.35 * f.k))) : 1; return Array.from({ length: n + 1 }, (_, i) => move(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n)); };
  const d2 = (pts: Pt[]) => pts.map((p, i) => `${i ? 'L' : 'M'} ${p[0].toFixed(3)} ${p[1].toFixed(3)}`).join(' ');
  const num = (v: unknown) => Number(v ?? 0);
  const rigid = (px: number, py: number, turn: boolean, n: ReactNode, key?: string | number | null) => { const [x, y] = move(px, py); const a = turn ? (-turnAt(s, plan(px, py)[0]) * 180) / Math.PI : 0; return <g key={key} transform={`translate(${x.toFixed(3)} ${y.toFixed(3)}) rotate(${a.toFixed(3)}) translate(${(-px).toFixed(3)} ${(-py).toFixed(3)})`}>{n}</g>; };
  const path = (src: string): string => {
    const t = src.match(/[MLHVAZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []; let out = ''; let i = 0; let cur: Pt = [0, 0], first: Pt = [0, 0]; let cmd = '';
    const n = () => Number(t[i++]); const seg = (to: Pt) => { out += ' ' + d2(line(cur, to)).replace(/^M [^L]*/, ''); cur = to; };
    while (i < t.length) {
      if (/[MLHVAZ]/i.test(t[i]!)) cmd = t[i++]!.toUpperCase();
      if (cmd === 'M') { cur = [n(), n()]; first = cur; const m = move(...cur); out += ` M ${m[0].toFixed(3)} ${m[1].toFixed(3)}`; cmd = 'L'; } else if (cmd === 'L') seg([n(), n()]); else if (cmd === 'H') seg([n(), cur[1]]); else if (cmd === 'V') seg([cur[0], n()]);
      else if (cmd === 'A') {
        const r = n(); n(); n(); n(); const sweep = n(); const to: Pt = [n(), n()]; const dx = to[0] - cur[0], dy = to[1] - cur[1], q = Math.hypot(dx, dy); const h = Math.sqrt(Math.max(0, r * r - (q * q) / 4)); const sg = sweep ? 1 : -1;
        const c: Pt = [(cur[0] + to[0]) / 2 - (sg * h * dy) / (q || 1), (cur[1] + to[1]) / 2 + (sg * h * dx) / (q || 1)]; const a0 = Math.atan2(cur[1] - c[1], cur[0] - c[0]); let da = Math.atan2(to[1] - c[1], to[0] - c[0]) - a0; if (sweep && da < 0) da += 2 * Math.PI; if (!sweep && da > 0) da -= 2 * Math.PI;
        for (let k = 1; k <= 8; k++) { const m = move(c[0] + r * Math.cos(a0 + (da * k) / 8), c[1] + r * Math.sin(a0 + (da * k) / 8)); out += ` L ${m[0].toFixed(3)} ${m[1].toFixed(3)}`; } cur = to;
      } else if (cmd === 'Z') { seg(first); out += ' Z'; } else i++;
    }
    return out.trim();
  };
  const bend = (n: ReactNode): ReactNode => {
    if (Array.isArray(n)) return n.map(bend);
    if (!isValidElement(n)) return n;
    const el = n as ReactElement<Record<string, unknown>>; const { type, key } = el; const p = el.props as Record<string, unknown> & { children?: ReactNode };
    if (type === FurnitureSymbol) { const it = p.item as { x: number; y: number; w: number; d: number }; return rigid(f.X(it.x + it.w / 2), f.Y(it.y + it.d / 2), true, n, key); }
    if (typeof type === 'function') return <Fragment key={key}>{bend((type as (q: unknown) => ReactNode)(p))}</Fragment>;
    if ((type as unknown) === Fragment) return <Fragment key={key}>{Children.map(p.children, bend)}</Fragment>;
    const { children, ...rest } = p; const keep = rest as Record<string, unknown>;
    if (type === 'defs') return n;
    if (type === 'g') { if (typeof p['data-at'] === 'string') { const [x, y] = (p['data-at'] as string).split(',').map(Number) as Pt; return rigid(x, y, false, n, key); } return <g key={key} {...keep}>{Children.map(children, bend)}</g>; }
    if (type === 'rect') { const { x, y, width, height, rx: _rx, ...o } = keep; const X = num(x), Y = num(y), W = num(width), H = num(height); return <path key={key} {...o} d={`${d2([...line([X, Y], [X + W, Y]), ...line([X + W, Y + H], [X, Y + H])])} Z`} />; }
    if (type === 'line') { const { x1, y1, x2, y2, ...o } = keep; return <path key={key} fill="none" {...o} d={d2(line([num(x1), num(y1)], [num(x2), num(y2)]))} />; }
    if (type === 'path') return <path key={key} {...keep} d={path(String(keep.d ?? ''))} />;
    if (type === 'polygon' || type === 'polyline') { const pts = String(keep.points ?? '').trim().split(/\s+/).map((q) => q.split(',').map(Number) as Pt); const { points: _p, ...o } = keep; return <path key={key} {...o} d={`${d2(pts.map((q) => move(...q)))}${type === 'polygon' ? ' Z' : ''}`} />; }
    if (type === 'circle' || type === 'ellipse') { const [x, y] = move(num(keep.cx), num(keep.cy)); const T = type as 'circle'; return <T key={key} {...keep} cx={x} cy={y} />; }
    if (type === 'text') return rigid(num(keep.x), num(keep.y), false, n, key);
    return n;
  };
  return bend(node);
}
