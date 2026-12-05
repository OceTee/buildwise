'use client';

import dynamic from 'next/dynamic';
import { Component, useState, type ReactNode } from 'react';
import type { SceneProps } from './Scene';
import { PaperPlan } from './paper-plan';

const Scene = dynamic(() => import('./Scene'), { ssr: false, loading: () => <div className="scene-loading">Preparing the 3D view…</div> });

/** Whether this device can draw 3D at all (WebGL). Checked once; a failure later is caught by the boundary below. */
let gl: boolean | null = null;
export function canDraw3d(): boolean {
  if (gl !== null) return gl;
  if (typeof document === 'undefined') return true;
  try { const c = document.createElement('canvas'); const ctx = c.getContext('webgl2') ?? c.getContext('webgl'); gl = !!ctx; (ctx as WebGLRenderingContext | null)?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { gl = false; }
  return gl;
}

/** A flat view instead of the 3D one: the plan of the ground floor, or the plot and its building lines. */
function Flat({ plot, setbacks, design }: Pick<SceneProps, 'plot' | 'setbacks' | 'design'>) {
  if (design) return <div className="scene-flat"><PaperPlan design={design} storey={0} /></div>;
  const pad = Math.max(plot.widthM, plot.depthM) * 0.06;
  return (
    <div className="scene-flat">
      <svg viewBox={`${-pad} ${-pad} ${plot.widthM + 2 * pad} ${plot.depthM + 2 * pad}`} role="img" aria-label={`Plan of a ${plot.widthM} m by ${plot.depthM} m plot, with the building lines dashed.`}>
        <rect width={plot.widthM} height={plot.depthM} fill="#cfe0b8" stroke="#4d6b3a" strokeWidth={pad / 6} />
        <rect x={setbacks.side} y={setbacks.rear} width={Math.max(0, plot.widthM - 2 * setbacks.side)} height={Math.max(0, plot.depthM - setbacks.front - setbacks.rear)} fill="none" stroke="#c2410c" strokeWidth={pad / 8} strokeDasharray={`${pad / 2} ${pad / 3}`} />
        <text x={plot.widthM / 2} y={plot.depthM + pad * 0.8} fontSize={pad * 0.7} textAnchor="middle">Street · {plot.widthM} m</text>
      </svg>
    </div>
  );
}

class Boundary extends Component<{ fallback: ReactNode; onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch() { this.props.onFail(); }
  override render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/**
 * The 3D view where the device can draw it; otherwise, or if drawing fails, a 2D plan in its place, with a plain line
 * saying why. A device problem never takes the page down or blames the connection.
 */
export default function SafeScene(props: SceneProps) {
  const [failed, setFailed] = useState(false);
  const flat = (
    <>
      <Flat plot={props.plot} setbacks={props.setbacks} design={props.design} />
      <p className="small muted scene-flat-note">This device cannot show the 3D view, so here is the plan instead.</p>
    </>
  );
  if (failed || !canDraw3d()) return flat;
  return <Boundary fallback={flat} onFail={() => setFailed(true)}><Scene {...props} /></Boundary>;
}
