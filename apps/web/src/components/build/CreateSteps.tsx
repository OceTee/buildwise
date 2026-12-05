'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Check, Crown, Home, LandPlot, Leaf, MapPin, Plus, Sparkles, Wand2 } from 'lucide-react';
import {
  BUILDING_FAMILIES, BUILDING_TYPES, BUILDING_TYPE_KEYS, FT, TASTES, TASTE_KEYS, PRIORITIES, PRIORITY_KEYS, chooseTaste, describePreferences, purposeQuestion, tasteBrief, isHouse, validPlot,
  type BuildingFamily, type BuildingType, type DesignBrief, type FinishBand, type DesignConfig, type Plot, type ProjectRecord, type Taste, type Purpose,
} from '@bw/domain';
import { fmtMinor } from './planning-ui';
import { Nav, StepHead, type StepRef } from './ui';
import { TYPE_ICON } from './type-icons';
import { FitHelp, RoomPicker } from './RoomPicker';

/** An icon for each taste, as on the taste cards. */
const TASTE_ICON: Record<Taste, typeof Home> = { simple: Home, modern: Sparkles, tropical: Leaf, grand: Crown };

const PRESETS: { label: string; w: number; d: number; unit: 'ft' | 'm' }[] = [
  { label: '50 × 100 ft (full plot)', w: 50, d: 100, unit: 'ft' },
  { label: '60 × 120 ft', w: 60, d: 120, unit: 'ft' },
  { label: '100 × 100 ft (two plots)', w: 100, d: 100, unit: 'ft' },
  { label: '30 × 60 ft (half plot)', w: 30, d: 60, unit: 'ft' },
  { label: '30 × 40 m', w: 30, d: 40, unit: 'm' },
];

// ---------------------------------------------------------------- 1. what

/** Step 1: what to build, picked from pictures (or described in a sentence, which picks for you). */
export function WhatStep({ stepRef, kicker, type, purpose, onPurpose, onPick, onDescribe }: {
  stepRef: StepRef; kicker: string; type: BuildingType | null; purpose: Purpose | null; onPurpose: (p: Purpose) => void; onPick: (t: BuildingType) => void; onDescribe: (text: string) => void;
}) {
  const [family, setFamily] = useState<BuildingFamily>(type ? BUILDING_TYPES[type].family : 'home');
  const [text, setText] = useState('');
  const types = BUILDING_TYPE_KEYS.filter((t) => BUILDING_TYPES[t].family === family);
  const purposeOptions = type && purposeQuestion(type);
  return (
    <div className="stack">
      <StepHead stepRef={stepRef} kicker={kicker} title="What are you building?">Pick one. Kọ́léNest does the designing: you only choose the plot, the size and a few extras. Published plans from architects are offered alongside, to check build rights with the publisher.</StepHead>
      <div className="segs family-tabs" role="tablist" aria-label="Kinds of building">
        {(Object.keys(BUILDING_FAMILIES) as BuildingFamily[]).map((f) => (
          <button key={f} type="button" role="tab" aria-selected={family === f} className={`seg${family === f ? ' on' : ''}`} onClick={() => setFamily(f)}>{BUILDING_FAMILIES[f].label}</button>
        ))}
      </div>
      <ul className="plain type-grid" aria-label={BUILDING_FAMILIES[family].label}>
        {types.map((t) => {
          const Icon = TYPE_ICON[t];
          const info = BUILDING_TYPES[t];
          const floors = info.storeys.min === info.storeys.max ? `${info.storeys.min} storey` : `${info.storeys.min}–${info.storeys.max} storeys`;
          return (
            <li key={t}>
              <button type="button" className={`type-card${type === t ? ' on' : ''}`} aria-pressed={type === t} onClick={() => onPick(t)}>
                <span className="type-icon" aria-hidden="true"><Icon size={26} /></span>
                <strong>{info.label}</strong>
                <span className="small muted">{info.blurb}</span>
                <span className="small type-floors">{floors}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {purposeOptions && <fieldset className="field">
        <legend className="label">{purposeOptions.question}</legend>
        <div className="chips">{purposeOptions.options.map(({ key, label }) => (
          <button type="button" key={key} className="chip" aria-pressed={purpose === key} onClick={() => onPurpose(key)}>{label}</button>
        ))}</div>
      </fieldset>}
      <details className="describe">
        <summary className="small">Or describe it in a sentence</summary>
        <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onDescribe(text.trim()); }}>
          <div className="field grow">
            <label htmlFor="describe" className="sr-only">Describe what you want to build</label>
            <input id="describe" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="e.g. a 4-storey hotel with 40 rooms on a 100 by 120 ft plot" />
          </div>
          <button type="submit" className="btn" disabled={!text.trim()}><Wand2 size={16} aria-hidden="true" /> Use this</button>
        </form>
      </details>
      <p className="small muted">Want to hear first when the full app opens in your area? <Link href="/waitlist">Join the waitlist</Link>.</p>
    </div>
  );
}

// ---------------------------------------------------------------- 2. where

/** Step 2: the land (size, shown to scale) and where it is. */
export function WhereStep({ stepRef, kicker, plot, unit, setUnit, setPlot, project, setProject, onBack, onNext }: {
  stepRef: StepRef; kicker: string; plot: Plot | null; unit: 'ft' | 'm'; setUnit: (u: 'ft' | 'm') => void; setPlot: (p: Plot | null) => void;
  project: ProjectRecord; setProject: (f: (p: ProjectRecord) => ProjectRecord) => void; onBack: () => void; onNext: () => void;
}) {
  const k = unit === 'ft' ? FT : 1;
  const [w, setW] = useState(plot ? String(+(plot.widthM / k).toFixed(1)) : '');
  const [d, setD] = useState(plot ? String(+(plot.depthM / k).toFixed(1)) : '');
  const apply = (ws: string, ds: string, u = unit) => {
    const kk = u === 'ft' ? FT : 1;
    const p = { widthM: +(Number(ws) * kk).toFixed(2), depthM: +(Number(ds) * kk).toFixed(2) };
    setPlot(ws && ds && validPlot(p) ? p : null);
  };
  const setLoc = (key: keyof ProjectRecord['location'], v: string) => setProject((p) => ({ ...p, location: { ...p.location, [key]: v } }));
  return (
    <div className="stack">
      <StepHead stepRef={stepRef} kicker={kicker} title="Where will it stand?">The width along the road and the depth. Your land appears in 3D, to scale, as you type.</StepHead>
      <div className="chips" role="group" aria-label="Common plot sizes">
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="chip" onClick={() => { setUnit(p.unit); setW(String(p.w)); setD(String(p.d)); apply(String(p.w), String(p.d), p.unit); }}>{p.label}</button>
        ))}
      </div>
      <fieldset className="unit-toggle">
        <legend className="sr-only">Units</legend>
        {(['ft', 'm'] as const).map((u) => (
          <label key={u} className={`seg${unit === u ? ' on' : ''}`}>
            <input type="radio" name="unit" value={u} checked={unit === u} onChange={() => {
              const conv = (v: string) => (v ? String(+((Number(v) * (unit === 'ft' ? FT : 1)) / (u === 'ft' ? FT : 1)).toFixed(1)) : v);
              const nw = conv(w); const nd = conv(d);
              setUnit(u); setW(nw); setD(nd); apply(nw, nd, u);
            }} />{u === 'ft' ? 'Feet' : 'Metres'}
          </label>
        ))}
      </fieldset>
      <div className="row">
        <div className="field">
          <label htmlFor="plot-w">Width (frontage), {unit}</label>
          <input id="plot-w" inputMode="decimal" value={w} onChange={(e) => { setW(e.target.value); apply(e.target.value, d); }} placeholder={unit === 'ft' ? '50' : '15'} />
        </div>
        <div className="field">
          <label htmlFor="plot-d">Depth, {unit}</label>
          <input id="plot-d" inputMode="decimal" value={d} onChange={(e) => { setD(e.target.value); apply(w, e.target.value); }} placeholder={unit === 'ft' ? '100' : '30'} />
        </div>
      </div>
      {plot && <p className="small muted" role="status">{plot.widthM} m × {plot.depthM} m = {(plot.widthM * plot.depthM).toFixed(0)} m² ({((plot.widthM * plot.depthM) / (FT * FT)).toFixed(0)} sq ft)</p>}
      <div className="row wrap">
        <div className="field">
          <label htmlFor="loc-city" className="small"><MapPin size={13} aria-hidden="true" /> Town or city (optional)</label>
          <input id="loc-city" value={project.location.city} maxLength={60} onChange={(e) => setLoc('city', e.target.value)} placeholder="e.g. Ibadan" />
        </div>
        <div className="field">
          <label htmlFor="loc-state" className="small">State, province or region (optional)</label>
          <input id="loc-state" value={project.location.state} maxLength={60} onChange={(e) => setLoc('state', e.target.value)} placeholder="e.g. Oyo" />
        </div>
        <div className="field">
          <label htmlFor="loc-country" className="small">Country (optional)</label>
          <input id="loc-country" value={project.location.country} maxLength={60} onChange={(e) => setLoc('country', e.target.value)} />
        </div>
      </div>
      <p className="small muted">Leave location blank to use worldwide design references.</p>
      <button type="button" className="chip" aria-pressed={project.preferences.plotUnknown} onClick={() => {
        setW(''); setD(''); setPlot(null);
        setProject((p) => ({ ...p, preferences: { ...p.preferences, plotUnknown: true } }));
      }}>I don’t know my plot size yet</button>
      <Nav onBack={onBack} onNext={onNext} next="Next: make it yours" disabled={!plot && !project.preferences.plotUnknown} />
    </div>
  );
}

// ---------------------------------------------------------------- 3. make it yours

const FINISHES: { key: FinishBand; label: string; blurb: string }[] = [
  { key: 'basic', label: 'Basic', blurb: 'Simple, durable finishes' },
  { key: 'standard', label: 'Standard', blurb: 'Good tiles, fittings and ceilings' },
  { key: 'premium', label: 'Premium', blurb: 'High-end finishes and fittings' },
];

/** Step 3: the few choices that matter for this kind of building, then "Design it for me". */
export function YoursStep({ stepRef, kicker, plot, cfg, brief, setBrief, project, setProject, currency, fit, onBack, onGenerate }: {
  stepRef: StepRef; kicker: string; plot: Plot | null; cfg: DesignConfig; brief: DesignBrief; setBrief: (patch: Partial<DesignBrief>) => void;
  project: ProjectRecord; setProject: (f: (p: ProjectRecord) => ProjectRecord) => void; currency: string;
  fit: { count: number; checking?: boolean; /** AI can draw what the engine has no layout for. */ ai?: boolean };
  onBack: () => void; onGenerate: () => void;
}) {
  const house = isHouse(brief.type);
  const pickTaste = (taste: Taste, tasteChosenForMe = false) => {
    setBrief(tasteBrief(taste, project.decisions.some((d) => d.topic === 'roof' && d.status === 'confirmed')));
    setProject((p) => ({ ...p, preferences: { ...p.preferences, taste, tasteChosenForMe } }));
  };
  const setBudget = (minor: number | null) => setProject((p) => ({ ...p, budget: { ...p.budget, amountMinor: minor } }));
  const toMinor = (s: string) => (s.trim() === '' ? null : Math.max(0, Math.round(Number(s.replace(/[^\d.]/g, '')) * 100)));
  return (
    <div className="stack">
      <StepHead stepRef={stepRef} kicker={kicker} title="Make it yours">{[project.location.city, describePreferences(project.preferences)].filter(Boolean).join(' · ') || 'Choose the rooms you need and the look you like.'}</StepHead>
      <RoomPicker brief={brief} setBrief={setBrief} />
      <h2 className="step-sub">The look</h2>
      <div className="taste-cards" role="group" aria-label="How it should feel">
        {TASTE_KEYS.map((key) => {
          const Icon = TASTE_ICON[key]; const on = project.preferences.taste === key;
          return (
            <button key={key} type="button" className={`taste-card${on ? ' on' : ''}`} aria-pressed={on} onClick={() => pickTaste(key)}>
              <span className="taste-head"><Icon size={22} aria-hidden="true" /><strong>{TASTES[key].label}</strong>{on && <span className="taste-tick" aria-hidden="true"><Check size={13} /></span>}</span>
              <span className="taste-swatches">{TASTES[key].swatches.map((c) => <span key={c.name} title={c.name} style={{ background: c.hex }}><span className="sr-only">{c.name}</span></span>)}</span>
              <span className="small muted">{TASTES[key].blurb}</span>
            </button>
          );
        })}
      </div>
      <p className="row wrap small" style={{ margin: 0 }}>
        <button className="btn btn-small btn-ghost" type="button" aria-pressed={project.preferences.tasteChosenForMe} onClick={() => pickTaste(chooseTaste(brief.type, project.preferences.purpose), true)}><Wand2 size={15} aria-hidden="true" /> Choose for me</button>
        {project.preferences.tasteChosenForMe && project.preferences.taste && <span className="muted" role="status">Kọ́léNest chose {TASTES[project.preferences.taste].label} for {project.preferences.purpose === 'tenants' ? 'a building to let' : 'this brief'}. Pick another any time.</span>}
      </p>
      <fieldset className="field priority-field">
        <legend className="label">Optional <span className="muted">(choose any)</span></legend>
        <div className="chips">{PRIORITY_KEYS.map((key) => { const on = project.preferences.priorities.includes(key); return <button key={key} type="button" aria-pressed={on} title={PRIORITIES[key].blurb} className={`chip${on ? ' on' : ''}`} onClick={() => setProject((p) => {
          const priorities = p.preferences.priorities;
          return { ...p, preferences: { ...p.preferences, priorities: priorities.includes(key) ? priorities.filter((it) => it !== key) : [...priorities, key] } };
        })}>{on ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} {PRIORITIES[key].label}</button>; })}</div>
      </fieldset>
      <details className="checklist stack"><summary><strong>Budget and finish</strong> <span className="small muted">optional</span></summary>
      <div className="brief-grid">
        <div className="field">
          <label htmlFor="budget" className="label">Budget ({currency}, optional)</label>
          <input id="budget" inputMode="numeric" value={project.budget.amountMinor === null ? '' : String(Math.round(project.budget.amountMinor / 100))} onChange={(e) => setBudget(toMinor(e.target.value))} placeholder="e.g. 80000000" />
          {project.budget.amountMinor !== null && <span className="small muted">{fmtMinor(project.budget.amountMinor, currency)}</span>}
        </div>
        <fieldset className="field">
          <legend className="label">Finish level</legend>
          <div className="segs">
            {FINISHES.map((f) => <label key={f.key} className={`seg${project.budget.finish === f.key ? ' on' : ''}`} title={f.blurb}><input type="radio" name="finish" checked={project.budget.finish === f.key} onChange={() => setProject((p) => ({ ...p, budget: { ...p.budget, finish: f.key } }))} />{f.label}</label>)}
          </div>
        </fieldset>
      </div>

      </details>
      {!fit.count && !fit.checking && plot && house && <FitHelp plot={plot} brief={brief} cfg={cfg} setBrief={setBrief} />}
      <div className="generate-bar card-inset">
        <p className="small" role="status" style={{ margin: 0 }}>
          {project.preferences.plotUnknown ? 'Preliminary concepts will use an example plot. Fit on your land is unverified.'
            : fit.checking ? 'Checking that these rooms fit your land…' : !fit.count ? (fit.ai ? 'Kọ́léNest has no ready layout for this land: AI will draw one and Kọ́léNest will check it.' : 'This brief needs more space.') : 'Review several concept options before choosing your design.'}
        </p>
        <div className="build-nav">
          <button type="button" className="btn btn-ghost" onClick={onBack}>Back</button>
          <button type="button" className="btn btn-primary btn-big" onClick={onGenerate} disabled={(!fit.count && !fit.ai && !fit.checking) || !project.preferences.taste}><LandPlot size={18} aria-hidden="true" /> Place it on your land</button>
        </div>
      </div>
    </div>
  );
}
