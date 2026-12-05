'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Wand2, Loader2, Box, Check, FileText, Moon, Ruler, Sparkles, Sun, Trees } from 'lucide-react';
import {
  BUILDING_TYPES, CONCEPT_NOTICE, COMMON_PLOTS, DNA_WORDS, layoutDna, mainBedrooms, PRIORITIES, PURPOSES, TASTES, DEFAULT_DESIGN_CONFIG, DEFAULT_LANDSCAPE, DEFAULT_PLANNING_CONFIG, DEFAULT_PROJECT, STARTING_BRIEF, ROOF_FINISHES, ROOF_OPTIONS,
  applyAiReview, applyEdits, projectKey, applyFinishes, billOfMaterials, chooseTaste, findDesign, choiceKey, ideaOf, leaningFor, conceptTitle, designConcept, shapedBy, tasteBrief, designFromLayout, designKey, generateDesigns, isBuildingType, isHouse, landscapeMaterials, normaliseBrief,
  normaliseLandscape, normaliseProject, planLandscape, planProject, recordDecision, suggestedParking, validPlot, conceptMetrics, normalisePattern, nudge, nudgeHouse, readFollowUp, readRoomRequests,
  type AiArchitectReview, type AiLayout, type BuildingType, type Design, type DesignBrief, type DesignConfig, type DesignEdit, type FinishChanges, type Overrides, type LandscapeOptions,
  type Leaning, type LearnedLeanings, type PlanningConfig, type PlanPattern, type Plot, type ProjectRecord, type PreferenceReading, type RemixOption, type FittedPage, type HouseRequest, type RoomRequest,
} from '@bw/domain';
import { call, errorText } from '@/lib/client';
import { track } from '@/lib/track';
import { softwareGl } from '@/lib/gpu';
import { engine, warmEngine } from '@/lib/engine';
import type { ViewerMode } from './Viewer';
import type { View } from './Scene';
import { Nav, StepHead } from './ui';
import { AskBar, ChangeButtons, type RoomActions, type RoomChoice } from './AskBar';
import { ChatPanel, type Chat, type RevisionProposal } from './ChatPanel';
import { WhatStep, WhereStep, YoursStep } from './CreateSteps';
import { ConceptCard, GeneratingPanel, OverviewTab, type GenTask, type PlanCard } from './DesignReveal';
import { PlaceOnLand, ResizeLayout } from './ResizeLayout';
import { PaperPlan, PaperSheet } from './paper-plan';
import { fmtCompact } from './planning-ui';
import { LocalRequirements, type SourceReview } from './LocalRequirements';
import { useDark } from '@/lib/use-dark';

// Each page of the flow arrives when it is needed (and is fetched ahead of need once the page is quiet).
const LATER = {
  viewer: () => import('./Viewer'), place: () => import('./PlaceStep'), edit: () => import('./EditStep'), outdoor: () => import('./OutdoorStep'), systems: () => import('./SystemsStep'),
  budget: () => import('./BudgetStep'), materials: () => import('./MaterialsSteps'), record: () => import('./RecordStep'), dream: () => import('./DreamGallery'), upload: () => import('./InspirationUpload'),
};
const loading = () => <p className="muted small" role="status">Opening…</p>;
const Viewer = dynamic(() => LATER.viewer().then((m) => m.Viewer), { ssr: false, loading: () => <div className="scene-loading">Preparing the 3D view…</div> });
const PlaceStep = dynamic(() => LATER.place().then((m) => m.PlaceStep), { ssr: false, loading });
const EditStep = dynamic(() => LATER.edit().then((m) => m.EditStep), { ssr: false, loading });
const OutdoorStep = dynamic(() => LATER.outdoor().then((m) => m.OutdoorStep), { ssr: false, loading });
const SystemsStep = dynamic(() => LATER.systems().then((m) => m.SystemsStep), { ssr: false, loading });
const BudgetStep = dynamic(() => LATER.budget().then((m) => m.BudgetStep), { ssr: false, loading });
const MaterialsStep = dynamic(() => LATER.materials().then((m) => m.MaterialsStep), { ssr: false, loading });
const BuyStep = dynamic(() => LATER.materials().then((m) => m.BuyStep), { ssr: false, loading });
const RecordStep = dynamic(() => LATER.record().then((m) => m.RecordStep), { ssr: false, loading });
const DreamGallery = dynamic(() => LATER.dream().then((m) => m.DreamGallery), { ssr: false });
const InspirationUpload = dynamic(() => LATER.upload().then((m) => m.InspirationUpload), { ssr: false });
/** Runs when the page has nothing better to do. */
function whenQuiet(f: () => void): () => void {
  const ric = (window as { requestIdleCallback?: (f: () => void, o: { timeout: number }) => number }).requestIdleCallback;
  const id = ric ? ric(f, { timeout: 4000 }) : window.setTimeout(f, 1500);
  return () => { if (ric) window.cancelIdleCallback(id); else window.clearTimeout(id); };
}

import Scene from './SafeScene';

/**
 * The build flow. Three short choices (what, where, how big), then "Design it for me": BuildWise lays out and checks
 * the options, the AI architect (when connected) picks and presents the best, and the person lands on their design
 * with everything worked out: 3D, drawings, systems, costs, materials and where to buy. The chat answers
 * questions; changes go through the controls.
 */
type CreateStep = 'what' | 'where' | 'yours' | 'place';
type Tab = 'overview' | 'adjust' | 'outdoors' | 'systems' | 'budget' | 'materials' | 'buy' | 'record';
type Step = CreateStep | 'generating' | 'reveal' | Tab;
const CREATE: { key: CreateStep; label: string }[] = [{ key: 'what', label: 'What' }, { key: 'where', label: 'Where' }, { key: 'yours', label: 'Make it yours' }, { key: 'place', label: 'Place it' }];
const TABS: { key: Tab; label: string }[] = [
  { key: 'overview', label: 'Overview' }, { key: 'adjust', label: 'Adjust rooms' }, { key: 'outdoors', label: 'Outdoors' },
  { key: 'systems', label: 'Cooling, water, power' }, { key: 'budget', label: 'Cost' }, { key: 'materials', label: 'Materials' },
  { key: 'buy', label: 'Where to buy' }, { key: 'record', label: 'Project record' },
];
const isTab = (s: Step): s is Tab => TABS.some((t) => t.key === s);
/** Steps saved by the older, longer wizard, mapped onto this one. */
const OLD_STEPS: Record<string, Step> = { land: 'where', plan: 'where', brief: 'yours', site: 'yours', designs: 'overview', edit: 'adjust' };

const STORE_KEY = 'bw-build-v1';
const NO_DESIGNS: Design[] = [];
const QUESTIONS = ['Why is it laid out this way?', 'What will it cost to run each month?', 'Is solar worth it here?', 'Who do I hire next, and in what order?'];

/** A brief the assistant read from someone's words: what it set, so later hand corrections can teach it. */
interface Pending { messageId: string; briefAfter: DesignBrief }
interface Saved {
  step: Step; plot: Plot | null; unit: 'ft' | 'm'; brief: DesignBrief; picked: boolean; designId: string | null; chat: Chat[];
  /** The person's edits per design (see designKey), and their landscape. */
  edits: Record<string, DesignEdit[]>; /** Materials they changed, per design. */ finishes: Record<string, FinishChanges>; /** Their own figures for things in the scene. */ matter: Record<string, Overrides>; landscape: LandscapeOptions | null;
  project: ProjectRecord;
  /** Layouts the AI designer composed for this plot and brief (they cannot be regenerated, so they are kept). */
  aiLayouts: { key: string; preferencesKey?: string; layouts: AiLayout[]; /** The first of them the person drew themselves in the Design Studio. */ own?: boolean } | null;
  /** New concepts: the solver's seed for this set, and the ids already shown (never offered again). */
  ideas?: { seed: number; seen: string[] };
  /** Plans or houses the person uploaded, read into patterns (the pictures are not kept). */
  inspiration?: PlanPattern[];
  /** Patterns read from plans on the web for this brief (see refsKey). */
  refs?: { key: string; patterns: PlanPattern[] } | null;
  /** The pages of the options gallery shown so far: each a seed, and the option it leans towards. */
  gallery?: { seed: number; likeId?: string; web?: boolean; /** What had been learned when the page was drawn, so it stays as it was. */ lean?: Leaning }[];
}
/** A fresh seed: every Design it for me, and every request for new ideas, starts from a different one. */
const newSeed = () => Math.floor(Math.random() * 1_000_000_000);
function load(): Partial<Saved> & { step?: string } {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Partial<Saved>; } catch { return {}; }
}
function save(s: Saved) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* private mode: the flow still works */ }
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** A town or state the architect may see: letters and simple punctuation only. */
const placeOf = (p: ProjectRecord) => [p.location.city, p.location.state].map((x) => x.trim()).filter(Boolean).join(', ').replace(/[^\p{L}\p{M} ,.'-]/gu, '').slice(0, 80);

const NO_FINISHES: FinishChanges = {};
const NO_OVERRIDES: Overrides = {};

export function BuildWizard({ initialMessage, initialType, initialPlan }: { initialMessage: string | null; initialType?: string | null; initialPlan?: string | null }) {
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState<Step>('what');
  const [plot, setPlot] = useState<Plot | null>(null);
  const [unit, setUnit] = useState<'ft' | 'm'>('ft');
  const [brief, setBrief] = useState<DesignBrief>(() => normaliseBrief(STARTING_BRIEF));
  const [picked, setPicked] = useState(false);
  const [designId, setDesignId] = useState<string | null>(null);
  const [chat, setChat] = useState<Chat[]>([]);
  const [cfg, setCfg] = useState<DesignConfig>(DEFAULT_DESIGN_CONFIG);
  const [edits, setEdits] = useState<Record<string, DesignEdit[]>>({});
  const [finishes, setFinishes] = useState<Record<string, FinishChanges>>({});
  const [matter, setMatter] = useState<Record<string, Overrides>>({});
  const [landscapeOpts, setLandscapeOpts] = useState<LandscapeOptions | null>(null);
  const [project, setProject] = useState<ProjectRecord>(DEFAULT_PROJECT);
  const [planningCfg, setPlanningCfg] = useState<PlanningConfig>(DEFAULT_PLANNING_CONFIG);
  const [currency, setCurrency] = useState('NGN');
  const [builderOn, setBuilderOn] = useState(false);
  const [architectOn, setArchitectOn] = useState(false);
  const [renderOn, setRenderOn] = useState(false);
  const [dreamOn, setDreamOn] = useState(false);
  const [designerOn, setDesignerOn] = useState(false);
  const learned = useRef<LearnedLeanings>({});
  /** What the designer changed after looking at the 3D model of its design (shown with the concept). */
  const [aiLayouts, setAiLayouts] = useState<Saved['aiLayouts']>(null);
  const [ideas, setIdeas] = useState<NonNullable<Saved['ideas']>>(() => ({ seed: newSeed(), seen: [] }));
  // The patterns the options are remixed from, beyond BuildWise's library: uploads, and plans read on the web.
  const [inspiration, setInspiration] = useState<PlanPattern[]>([]);
  const [refs, setRefs] = useState<Saved['refs']>(null);
  const [refsOn, setRefsOn] = useState(false);
  const [refsSearch, setRefsSearch] = useState(false);
  const [gallery, setGallery] = useState<NonNullable<Saved['gallery']>>([]);
  const pending = useRef<Pending[]>([]);
  const [view, setView] = useState<View>('outside');
  const [facing, setFacing] = useState<'street' | 'garden'>('street');
  const dark = useDark();
  const stepRef = useRef<HTMLHeadingElement>(null);
  const [dusk, setDusk] = useState(false);
  const [animateReveal, setAnimateReveal] = useState(false);
  const [compare, setCompare] = useState(false);
  const capture = useRef<(() => string | null) | null>(null);

  // Restore a build in progress, and read the market's design rules.
  useEffect(() => {
    const s = load();
    if (s.plot && validPlot(s.plot)) setPlot(s.plot);
    if (s.unit) setUnit(s.unit);
    // A brief from before the rule keeps shared bathrooms only where the person chose them or has a design.
    // Every bedroom has its own toilet unless the person said otherwise: a brief saved before that rule takes it up while
    // the person is still choosing. A design already kept is left as it was (changing its brief would change the design).
    const choosingStill = !s.designId || ['what', 'where', 'yours', 'place'].includes(String(s.step));
    if (s.brief) setBrief(normaliseBrief({ ...s.brief, ...(choosingStill && !s.project?.briefSource?.allEnsuite ? STARTING_BRIEF : {}) }));
    setPicked(!!s.picked || !!s.designId);
    if (s.designId) { autoPick.current = false; setDesignId(s.designId); }
    if (s.chat) setChat(s.chat.slice(-12));
    if (s.edits && typeof s.edits === 'object') setEdits(s.edits);
    if (s.finishes && typeof s.finishes === 'object') setFinishes(s.finishes);
    if (s.matter && typeof s.matter === 'object') setMatter(s.matter);
    if (s.landscape) setLandscapeOpts(normaliseLandscape(s.landscape));
    if (s.project) setProject(normaliseProject(s.project));
    if (s.aiLayouts && Array.isArray(s.aiLayouts.layouts)) setAiLayouts(s.aiLayouts);
    if (s.ideas && Number.isFinite(s.ideas.seed) && Array.isArray(s.ideas.seen)) setIdeas({ seed: s.ideas.seed, seen: s.ideas.seen.filter((x) => typeof x === 'string').slice(-80) });
    // Saved patterns are checked again, as anything read back from storage is.
    const again = (xs: unknown) => (Array.isArray(xs) ? xs.map((x) => normalisePattern(x, (x as PlanPattern)?.source ?? { kind: 'upload' })).filter((x): x is PlanPattern => !!x) : []);
    if (Array.isArray(s.inspiration)) setInspiration(again(s.inspiration).slice(0, 3));
    if (s.refs && typeof s.refs.key === 'string') setRefs({ key: s.refs.key, patterns: again(s.refs.patterns).slice(0, 30) });
    if (Array.isArray(s.gallery)) setGallery(s.gallery.filter((g) => Number.isFinite(g?.seed)).slice(0, 8));
    const st = s.step ? (OLD_STEPS[s.step] ?? s.step) as Step : null;
    if (st && !initialMessage && !initialType && !initialPlan) setStep(st === 'generating' ? (s.designId ? 'overview' : 'yours') : st);
    setReady(true);
    call<{ design: DesignConfig; planning?: PlanningConfig; currency?: string; architect?: { connected: boolean }; builderAi?: { connected: boolean }; render?: { connected: boolean }; designer?: { connected: boolean }; dream?: { connected: boolean }; references?: { connected: boolean; search?: boolean }; leanings?: LearnedLeanings }>('/v1/build/config').then((c) => {
      setCfg(c.design); if (c.leanings) learned.current = c.leanings; if (c.planning) setPlanningCfg(c.planning); if (c.currency) setCurrency(c.currency);
      setArchitectOn(!!c.architect?.connected); setBuilderOn(!!c.builderAi?.connected); setRenderOn(!!c.render?.connected); setDesignerOn(!!c.designer?.connected); setDreamOn(!!c.dream?.connected); setRefsOn(!!c.references?.connected); setRefsSearch(!!c.references?.search);
    }).catch(() => undefined);
  }, [initialMessage, initialType]);
  useEffect(() => { if (ready) save({ step, plot, unit, brief, picked, designId, chat, edits, finishes, matter, landscape: landscapeOpts, project, aiLayouts, ideas, inspiration, refs, gallery }); }, [ready, step, plot, unit, brief, picked, designId, chat, edits, landscapeOpts, project, aiLayouts, ideas, inspiration, refs, gallery]);

  // While the person is still choosing (what, where, make it yours) only the count of designs that fit is shown: work
  // it out from deferred copies of the plot and brief, so a click paints first and the count follows a frame later.
  const choosing = CREATE.some((c) => c.key === step);
  const deferredPlot = useDeferredValue(plot); const deferredBrief = useDeferredValue(brief);
  const genPlot = choosing ? deferredPlot : plot; const genBrief = choosing ? deferredBrief : brief;
  const drawnHere = useMemo(() => {
    if (!genPlot) return { designs: [] as Design[], notes: [] as string[] };
    const g = generateDesigns(genPlot, genBrief, cfg);
    // A bungalow that does not fit is not answered with a two-storey house: the page says so and offers it.
    return isHouse(genBrief.type) ? { ...g, designs: g.designs.filter((d) => d.storeys === genBrief.storeys) } : g;
  }, [genPlot, genBrief, cfg]);
  // The layout families have nothing (every bedroom ensuite, say): the house solver may, so it is asked, away from the page.
  const [rescue, setRescue] = useState<{ plot: Plot; brief: DesignBrief; design: Design | null } | null>(null);
  useEffect(() => {
    if (!genPlot || drawnHere.designs.length || !isHouse(genBrief.type)) return;
    let live = true;
    void engine('fit', { plot: genPlot, brief: genBrief, cfg }).then((design) => { if (live) setRescue({ plot: genPlot, brief: genBrief, design }); }).catch(() => undefined);
    return () => { live = false; };
  }, [genPlot, genBrief, cfg, drawnHere]);
  const rescued = rescue && rescue.plot === genPlot && rescue.brief === genBrief ? rescue : null;
  const generated = useMemo(() => (!drawnHere.designs.length && rescued?.design ? { designs: [rescued.design], notes: [] } : drawnHere), [drawnHere, rescued]);
  // What comes next is fetched while the page is quiet, so it opens at once.
  useEffect(() => {
    if (!ready) return;
    return whenQuiet(() => {
      warmEngine();
      if (step === 'yours') void LATER.place();
      if (step === 'reveal') { void LATER.viewer(); void import('./Scene'); }
      if (isTab(step)) for (const f of [LATER.edit, LATER.outdoor, LATER.systems, LATER.budget, LATER.record]) void f();
    });
  }, [ready, step]);
  const place = placeOf(project);
  const { purpose, taste, priorities, plotUnknown } = project.preferences;
  const generationPreferences = { purpose, taste, priorities: [...priorities].sort(), plotUnknown, budgetMinor: project.budget.amountMinor || null, finish: project.budget.finish };
  const preferencesKey = JSON.stringify(generationPreferences);

  // The AI architect, when the server has one: it re-ranks the designs, writes the notes and presents the best as a
  // concept. The engine's ranking and concept stand until (and unless) its review arrives for this plot and brief.
  const aiKey = plot ? JSON.stringify({ plot, brief, place }) : '';
  const [ai, setAi] = useState<{ key: string; review: AiArchitectReview } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const aiFlight = useRef<{ key: string; p: Promise<AiArchitectReview | null> } | null>(null);
  const askArchitect = useCallback((): Promise<AiArchitectReview | null> => {
    if (!architectOn || !plot || !generated.designs.length) return Promise.resolve(null);
    if (ai?.key === aiKey) return Promise.resolve(ai.review);
    if (aiFlight.current?.key === aiKey) return aiFlight.current.p;
    const key = aiKey;
    setAiBusy(true);
    const p = call<{ source: 'ai' | 'engine' } & Partial<AiArchitectReview>>('/v1/build/architect', { body: { plot, brief, ...(place ? { location: place } : {}) } })
      .then((r) => {
        if (r.source !== 'ai' || !r.order || !r.reviews) return null;
        const review: AiArchitectReview = { overview: r.overview ?? '', order: r.order, reviews: r.reviews, ...(r.concept ? { concept: r.concept } : {}) };
        setAi({ key, review });
        return review;
      })
      .catch(() => null)
      .finally(() => { if (aiFlight.current?.key === key) aiFlight.current = null; setAiBusy(false); });
    aiFlight.current = { key, p };
    return p;
  }, [architectOn, plot, brief, place, aiKey, ai, generated.designs.length]);
  const aiNow = ai && ai.key === aiKey ? ai.review : null;
  // Landing on a design (after a reload, say) without the architect's review: ask for it.
  useEffect(() => { if (isTab(step) && architectOn && plot && !aiNow && !(aiLayouts?.key === aiKey)) void askArchitect(); }, [step, architectOn, aiKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Designs the AI designer composed (first), then BuildWise's own, re-ranked by the AI architect when it reviewed them.
  // Rebuilt only when its inputs change, not on every tab switch (a new design here rebuilds everything after it, 3D included).
  const [preparing, setPreparing] = useState(false);
  const revealing = step === 'reveal' || preparing;
  const aiDesigns = useMemo(() => (plot && aiLayouts && aiLayouts.key === aiKey
    && (!revealing || aiLayouts.preferencesKey === preferencesKey)
    ? aiLayouts.layouts.map((l, i) => designFromLayout(plot, brief, l, `ai-${i + 1}`, cfg).design).filter((d): d is Design => !!d)
    : NO_DESIGNS), [plot, brief, cfg, aiLayouts, aiKey, revealing, preferencesKey]);
  // The options gallery: houses remixed from plan patterns (BuildWise's library, the person's uploads and plans read on
  // the web for this brief), twelve a page. Each page avoids everything shown before it, in this run and earlier ones.
  const refsKey = JSON.stringify([brief.type, brief.storeys, brief.bedrooms, taste, [...priorities].sort()]);
  const pageCache = useRef(new Map<string, FittedPage>());
  // Plans like this brief, read on the web: one request per brief, started as soon as the person reaches the feel step,
  // so it is usually back by the time they press Design it for me.
  const refsFlight = useRef(new Map<string, Promise<PlanPattern[]>>());
  const fetchRefs = useCallback((key: string): Promise<PlanPattern[]> => {
    const known = refsFlight.current.get(key);
    if (known) return known;
    const p = call<{ source: string; patterns?: PlanPattern[] }>('/v1/build/references', { body: { type: brief.type, storeys: brief.storeys, bedrooms: brief.bedrooms, ...(taste ? { taste } : {}), priorities, ...(place ? { location: place.replace(/[^\p{L}\p{M} ,.'-]/gu, '').slice(0, 80) } : {}) } })
      .then((r) => (r.patterns ?? []).map((x) => normalisePattern(x, x.source ?? { kind: 'web' })).filter((x): x is PlanPattern => !!x))
      .catch(() => [] as PlanPattern[])
      .then((found) => { if (found.length) setRefs({ key, patterns: found.slice(0, 30) }); else refsFlight.current.delete(key); return found; });
    refsFlight.current.set(key, p);
    return p;
  }, [brief.type, brief.storeys, brief.bedrooms, taste, priorities, place]);
  const webOk = refsSearch && isHouse(brief.type) && brief.storeys <= 2;
  useEffect(() => {
    if (step !== 'yours' || !webOk || (refs && refs.key === refsKey)) return;
    const t = window.setTimeout(() => void fetchRefs(refsKey), 1200);
    return () => window.clearTimeout(t);
  }, [step, webOk, refsKey, refs, fetchRefs]);
  const patterns = useMemo(() => [...inspiration, ...(refs && refs.key === refsKey ? refs.patterns : [])], [inspiration, refs, refsKey]);
  const [pagesDrawn, setPagesDrawn] = useState(0);
  // Live progress of the page being drawn (brief 5.11): "Drawing option 2 of 6".
  const [drawing, setDrawing] = useState<{ drawn: number; of: number; stage: string } | null>(null);
  // Designs pre-solved overnight for this plot and brief (the engine's catalogue): offered on the first page with the rest.
  const [hints, setHints] = useState<{ key: string; ids: string[] } | null>(null);
  const hintKey = plot ? `${brief.type}|${brief.storeys}|${brief.bedrooms}|${plot.widthM.toFixed(1)}x${plot.depthM.toFixed(1)}` : '';
  useEffect(() => {
    if (!plot || !['yours', 'place', 'reveal'].includes(step) || hints?.key === hintKey) return;
    let live = true;
    const q = new URLSearchParams({ type: brief.type, storeys: String(brief.storeys), bedrooms: String(brief.bedrooms), plotW: plot.widthM.toFixed(1), plotD: plot.depthM.toFixed(1) });
    void call<{ ids: string[] }>(`/v1/build/catalogue?${q}`).then((r) => { if (live) setHints({ key: hintKey, ids: (r.ids ?? []).slice(0, 12) }); }).catch(() => undefined);
    return () => { live = false; };
  }, [hintKey, step]); // eslint-disable-line react-hooks/exhaustive-deps
  const hinted = hints?.key === hintKey ? hints.ids : [];
  // Taken when a run starts, so hints arriving later never swap a page already shown.
  const runHints = useRef<string[]>([]);
  // The fallback ladder (brief 5.5.3): what it changed so the brief fits, and the brief as it was, to undo it.
  const [ladder, setLadder] = useState<{ line: string; before: Partial<DesignBrief> } | null>(null);
  const [ladderOff, setLadderOff] = useState(false);
  const options = useMemo(() => {
    if (!plot || !revealing) return null;
    let pending: { key: string; args: Parameters<typeof engine<'gallery'>>[1] } | null = null;
    const pages = gallery.length ? gallery : [{ seed: ideas.seed }];
    let adjusted: { line: string; patch: Partial<DesignBrief> } | null = null; let wouldFit: string | null = null; let pageNote: string | null = null; let sizedTo: number | null = null; let moreChoice: { line: string; patch: Partial<DesignBrief> } | null = null;
    const shown: string[] = [];
    const out: RemixOption[] = [];
    let more = false;
    // A layout saved from the Design Studio leads, as the person's own.
    aiDesigns.forEach((d, i) => out.push({ design: d, title: conceptTitle(d), story: d.concept?.story ?? d.blurb, moves: d.concept?.moves ?? [], inspiredBy: [], tag: i === 0 && aiLayouts?.own !== false ? 'Your saved design' : 'Drawn by AI', dna: layoutDna(d), differs: '', points: [], metrics: conceptMetrics(d) }));
    for (const pg of pages) {
      // Pages already drawn are kept: "Show me more" only draws the new one.
      // A page keeps the patterns it was drawn with: web plans that arrive later never change a page already shown.
      const use = pg.web ? patterns : inspiration;
      const hintIds = pg === pages[0] ? runHints.current : [];
      const key = JSON.stringify([plot, brief, project.preferences.taste, project.preferences.priorities, project.preferences.purpose, pg, use.map((x) => x.id), ideas.seen, shown.length, cfg === DEFAULT_DESIGN_CONFIG, hintIds.length]);
      const page = pageCache.current.get(key);
      // Drawn in the worker; the pages before it stay on show meanwhile.
      if (!page) { pending = { key, args: { plot, brief, prefs: project.preferences, opts: { cfg, seed: pg.seed, patterns: use, avoidIds: [...ideas.seen, ...shown], ...(pg.likeId ? { likeId: pg.likeId } : {}), ...(pg.lean ? { lean: pg.lean } : {}), count: 6, ...(ladderOff ? { ladder: false } : {}), ...(hintIds.length ? { hints: hintIds } : {}) } } }; more = true; break; }
      if (pg === pages[0]) { if (page.adjusted) adjusted = page.adjusted; if (page.wouldFit) wouldFit = page.wouldFit; if (page.note) pageNote = page.note; if (page.roomScale) sizedTo = page.roomScale; if (page.alternatives) moreChoice = page.alternatives; }
      // Copies: the names below are adjusted per gallery, never on the cached page.
      out.push(...page.options.map((o) => ({ ...o }))); shown.push(...page.options.map((o) => o.design.id)); more = page.more && page.options.length > 0;
    }
    // No two options in the whole gallery share a name: a repeat from a later page carries its floor area.
    const named = new Set<string>();
    for (const o of out) {
      if (named.has(o.title)) o.title = `${o.title.replace(/, \d+ m²$/, '')}, ${Math.round(o.metrics.grossFloorM2)} m²`;
      while (named.has(o.title)) o.title = `${o.title} (${o.tag.toLowerCase()})`;
      named.add(o.title);
    }
    const n = out.length;
    const note = pending ? null : n === 0 ? (wouldFit ?? generated.notes[0] ?? 'Nothing fits this plot with this brief.') : pageNote ? pageNote : n < 4 && pages.length === 1 ? `Only ${n} genuinely different layout${n > 1 ? 's' : ''} fit this ${plot.widthM} × ${plot.depthM} m plot with this brief. A wider plot, fewer rooms or another storey would open up more.` : null;
    return { options: out, more, note, pending, adjusted, sizedTo, moreChoice };
  }, [plot, revealing, brief, project.preferences, cfg, aiDesigns, aiLayouts?.own, gallery, ideas, patterns, inspiration, generated.notes, pagesDrawn, ladderOff]);
  // The explainer (brief 5.2): one call per page; Gemini names each option and says how it differs, from the measured
  // facts only. Without it the engine's own names and lines stay (the backup mode).
  const [explained, setExplained] = useState<Map<string, { title: string; line: string }>>(new Map());
  const explainAsked = useRef(new Set<string>());
  useEffect(() => {
    const list = options && !options.pending ? options.options.filter((o) => !o.design.id.startsWith('ai-')).slice(0, 6) : [];
    const key = list.map((o) => o.design.id).join('|');
    if (!list.length || explainAsked.current.has(key)) return;
    explainAsked.current.add(key);
    const body = { options: list.map((o) => ({ id: o.design.id, title: o.title, facts: { type: o.design.brief.type, storeys: o.design.storeys, bedrooms: mainBedrooms(o.design).length, floorM2: Math.round(o.design.metrics.grossFloorM2), traits: (Object.keys(o.dna) as (keyof typeof o.dna)[]).map((t) => (DNA_WORDS[t] as Record<string, string>)[o.dna[t]] ?? '').filter(Boolean), differs: o.differs } })) };
    void call<{ source: string; options?: { id: string; title: string; line: string }[] }>('/v1/build/explain', { body }).then((r) => {
      if (r.source === 'ai' && r.options?.length) setExplained((m) => { const n = new Map(m); for (const x of r.options!) n.set(x.id, { title: x.title, line: x.line }); return n; });
    }).catch(() => undefined);
  }, [options]);
  // The ladder's change becomes the brief (so the options shown are the brief's own), with the old values kept to undo it.
  // A floor-area range becomes a room scale in the brief, so the chosen design rebuilds as it was drawn.
  useEffect(() => { const k = options?.sizedTo; if (k && !brief.roomScale && !options?.adjusted) touchBrief({ roomScale: k }); }, [options?.sizedTo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const a = options?.adjusted; if (!a || ladderOff) return;
    const before = Object.fromEntries(Object.keys(a.patch).map((k) => [k, brief[k as keyof DesignBrief]])) as Partial<DesignBrief>;
    setLadder({ line: a.line, before }); touchBrief(a.patch);
  }, [options?.adjusted]); // eslint-disable-line react-hooks/exhaustive-deps
  // More designs by AI: the model draws, the engine checks every one, corrections go back until they pass.
  const [exploring, setExploring] = useState<'off' | 'working' | 'none' | 'busy'>('off');
  const explore = async () => {
    if (!plot) return;
    const key = aiKey, pref = preferencesKey; setExploring('working');
    try {
      const shown = (options?.options ?? []).map((o) => o.title.replace(/[^\p{L}\p{M}\p{N} ,.:;&'’()²-]/gu, ' ').slice(0, 80)).slice(0, 20);
      const r = await call<{ source: 'ai' | 'engine'; reason?: string; layouts?: AiLayout[] }>('/v1/build/design', { body: { plot, brief, explore: true, seed: newSeed(), shown, preferences: { purpose, taste, priorities, plotUnknown } } });
      const found = (r.layouts ?? []).filter((l, i) => designFromLayout(plot, brief, l, `ai-new-${i}`, cfg).design);
      if (!found.length) { setExploring(r.reason === 'busy' || r.reason === 'unavailable' ? 'busy' : 'none'); return; }
      setAiLayouts((x) => { const mine = x?.key === key ? x : null; return { key, preferencesKey: pref, own: mine ? mine.own !== false : false, layouts: [...(mine?.layouts ?? []), ...found].slice(0, 12) }; });
      setExploring('off');
    } catch { setExploring('busy'); }
  };
  // A building the engine has no layout for on this land goes straight to the AI.
  const tried = useRef('');
  useEffect(() => {
    if (step !== 'reveal' || !designerOn || isHouse(brief.type) || !options || options.pending || options.options.length || exploring !== 'off' || tried.current === aiKey) return;
    tried.current = aiKey; void explore();
  }, [step, designerOn, options, exploring, aiKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const pendingPage = options?.pending ?? null;
  useEffect(() => {
    if (!pendingPage) return;
    let live = true; const { key, args } = pendingPage;
    setDrawing({ drawn: 0, of: 6, stage: 'drawing' });
    void engine('gallery', args, (p) => { if (live) setDrawing(p as { drawn: number; of: number; stage: string }); }).then((page) => {
      setDrawing(null);
      pageCache.current.set(key, page);
      if (pageCache.current.size > 24) pageCache.current.delete(pageCache.current.keys().next().value!);
      if (live) setPagesDrawn((n) => n + 1);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [pendingPage?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Options already drawn for this plot and brief are kept, so choosing one never draws it again.
  const drawn = useRef(new Map<string, Design>()); const drawnFor = useRef('');
  const drawnKey = JSON.stringify([plot, brief, cfg]);
  if (drawnFor.current !== drawnKey) { drawnFor.current = drawnKey; drawn.current = new Map(); }
  options?.options.forEach((o) => { if (!o.design.id.startsWith('ai-')) drawn.current.set(o.design.id, o.design); });
  const result = useMemo(() => {
    const own = aiNow ? applyAiReview(generated.designs, aiNow) : generated.designs;
    const others = plot && designId && !own.some((d) => d.id === designId) && !aiDesigns.some((d) => d.id === designId)
      ? [drawn.current.get(designId) ?? findDesign(plot, brief, designId, cfg)].filter((d): d is Design => !!d) : [];
    const alternatives = options?.options.map((o) => o.design) ?? [];
    const all = [...aiDesigns, ...own, ...others, ...alternatives];
    return { ...generated, designs: [...new Map(all.map((d) => [d.id, d])).values()] };
  }, [generated, aiNow, aiDesigns, options, plot, designId, brief, cfg]);
  // The design BuildWise picked stays the person's until they choose another direction; a late AI pick replaces it.
  const autoPick = useRef(true);
  useEffect(() => { if (aiNow && autoPick.current && isTab(step) && result.designs[0] && result.designs[0].id !== designId) setDesignId(result.designs[0].id); }, [aiNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen: Design | null = result.designs.find((d) => d.id === designId) ?? result.designs[0] ?? null;
  // A design the AI designer finished after the person skipped ahead takes over, unless they chose another.
  useEffect(() => { if (autoPick.current && isTab(step) && aiDesigns[0] && designId !== aiDesigns[0].id) setDesignId(aiDesigns[0].id); }, [aiDesigns]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ready-made house plans that architects list in the marketplace and that fit this plot.
  const [plans, setPlans] = useState<{ key: string; items: PlanCard[] } | null>(null);
  useEffect(() => {
    if (step !== 'overview' || !plot || project.preferences.plotUnknown || !isHouse(brief.type) || plans?.key === aiKey) return;
    let live = true;
    const q = new URLSearchParams({ widthM: String(plot.widthM), depthM: String(plot.depthM), bedrooms: String(brief.bedrooms), storeys: String(brief.storeys) });
    call<{ items: PlanCard[] }>(`/v1/build/plans?${q}`).then((r) => { if (live) setPlans({ key: aiKey, items: r.items }); }).catch(() => undefined);
    return () => { live = false; };
  }, [step, aiKey, project.preferences.plotUnknown]); // eslint-disable-line react-hooks/exhaustive-deps

  // The person's own edits to the chosen design, replayed on top of it. Everything after this uses the edited design.
  const editKey = chosen && plot ? designKey(plot, brief, chosen.id) : '';
  const myEdits = useMemo(() => (editKey ? edits[editKey] ?? [] : []), [edits, editKey]);
  const edited = useMemo(() => (chosen ? applyEdits(chosen, myEdits, cfg) : null), [chosen, myEdits, cfg]);
  const myFinishes = editKey ? finishes[editKey] ?? NO_FINISHES : NO_FINISHES;
  const design: Design | null = useMemo(() => (edited ? applyFinishes(edited.design, myFinishes) : null), [edited, myFinishes]);
  const setMyEdits = useCallback((ops: DesignEdit[]) => { if (editKey) setEdits((e) => ({ ...e, [editKey]: ops })); }, [editKey]);

  const landscape = useMemo(() => (design && landscapeOpts ? planLandscape(design, landscapeOpts) : null), [design, landscapeOpts, cfg]);
  const bom = useMemo(() => (design ? [...billOfMaterials(design, cfg), ...(landscape ? landscapeMaterials(landscape, design, cfg) : [])] : []), [design, landscape, cfg]);
  const projectPlans = useMemo(() => (design ? planProject(design, project, planningCfg) : null), [design, project, planningCfg]);

  /** The design on the reveal that has been built in 3D (plans are drawn first). */
  /** The design page's main view: the drawn plan, or the 3D model. */
  const [paper, setPaper] = useState(false);
  /** What the 3D view is doing, and a nudge that takes it back to looking from outside. */
  const [deskMode, setDeskMode] = useState<ViewerMode>('look');
  const [lookAgain, setLookAgain] = useState(0);
  const [built, setBuilt] = useState<string | null>(null);
  const bathroomsSet = useRef(false);
  /** A brief change by the person: it becomes a confirmed fact. */
  const touchBrief = useCallback((patch: Partial<DesignBrief>) => {
    const keys = Object.keys(patch) as (keyof DesignBrief)[];
    if (!keys.length) return;
    setBrief((b) => {
      // Bathrooms the person has not set follow the bedrooms: more bedrooms, more bathrooms.
      const follow = patch.bathrooms === undefined && bathroomsSet.current !== true && ['bedrooms', 'storeys', 'type', 'ensuite', 'allEnsuite'].some((k) => k in patch);
      if (patch.bathrooms !== undefined) bathroomsSet.current = true;
      const { bathrooms, ...rest } = b;
      return normaliseBrief({ ...(follow ? rest : { ...rest, bathrooms }), ...patch, ...(patch.ensuite === false ? { allEnsuite: false } : {}) });
    });
    // Unticking the master's ensuite unticks a toilet for every bedroom too: the person chose that.
    setProject((p) => ({ ...p, briefSource: { ...p.briefSource, ...Object.fromEntries([...keys, ...(patch.ensuite === false ? ['allEnsuite'] : [])].map((k) => [k, 'you'])) } }));
  }, []);
  /** Choosing a type starts from that type's sensible defaults. */
  const pickType = useCallback((t: BuildingType, then: Step = 'where') => {
    const info = BUILDING_TYPES[t];
    const storeys = info.storeys.default; const units = info.units?.default ?? 0;
    touchBrief({ type: t, storeys, units, features: info.defaultFeatures ?? [], counts: {}, ...(info.bedrooms ? { bedrooms: info.bedrooms.default } : {}), parking: isHouse(t) ? 1 : suggestedParking(t, storeys, units) });
    setPicked(true);
    go(then);
  }, [touchBrief]); // eslint-disable-line react-hooks/exhaustive-deps
  const setBriefFromEditor = (f: (b: DesignBrief) => DesignBrief) => {
    const next = f(brief);
    const changed = (Object.keys(next) as (keyof DesignBrief)[]).filter((k) => next[k] !== brief[k]);
    touchBrief(Object.fromEntries(changed.map((k) => [k, next[k]])) as Partial<DesignBrief>);
    if (changed.some((k) => k.startsWith('roof'))) setProject((p) => recordDecision(p, 'roof', `${ROOF_OPTIONS[next.roof].label}${next.roof === 'flat' ? '' : `, ${ROOF_FINISHES[next.roofFinish].label.toLowerCase()}, ${next.roofPitch}°`}`, 'you'));
  };
  const chooseDesign = (id: string) => {
    autoPick.current = false;
    setDesignId(id);
    const d = result.designs.find((x) => x.id === id);
    if (d) setProject((p) => recordDecision(p, 'layout', conceptTitle(d), 'you'));
    // Which design they chose from those shown, so the gallery learns what people like (anonymous; best effort).
    const shown = (options?.options ?? []).filter((o) => !o.design.id.startsWith('ai-')).slice(0, 40);
    if (shown.length > 1 && isHouse(brief.type) && shown.some((o) => o.design.id === id)) {
      const { taste, priorities, purpose } = project.preferences; const key = (x: string) => choiceKey(ideaOf(x));
      void call('/v1/build/choice', { body: { chosen: key(id), shown: shown.map((o) => key(o.design.id)), taste, priorities, purpose } }).catch(() => undefined);
    }
  };
  const confirmSystems = () => setProject((p) => {
    const sy = p.systems; const c = projectPlans?.cooling.result; const w = projectPlans?.water.result; const e = projectPlans?.energy.result;
    let n = recordDecision(p, 'cooling', sy.airConditioning ? `${c?.acUnits ?? 0} inverter AC units${sy.kitchenAc ? ' including the kitchen' : ''}` : 'Ceiling fans, no air conditioning', 'you');
    n = recordDecision(n, 'water', `${w?.storageL ?? 0} L storage${sy.borehole ? `, borehole with ${w?.pump?.hp ?? '?'} hp pump` : ''}${sy.hotWater ? ', water heaters' : ''}`, 'you');
    n = recordDecision(n, 'solar', sy.solar.enabled && e?.solar ? `${e.solar.arrayKwp} kWp solar, ${e.solar.batteryUsableKwh} kWh usable battery, ${e.solar.inverterKw} kW inverter (${sy.solar.cover})` : 'No solar: grid and generator', 'you');
    return n;
  });
  const confirmedSystems = ['cooling', 'water', 'solar'].every((t) => project.decisions.some((d) => d.topic === t && d.status === 'confirmed'));

  const report = (body: Record<string, unknown>) => call('/v1/build/feedback', { body }).catch(() => undefined);
  useEffect(() => {
    if (step !== 'reveal' || !animateReveal) return;
    const timer = window.setTimeout(() => setAnimateReveal(false), 2000);
    return () => window.clearTimeout(timer);
  }, [step, animateReveal]);
  // Journey analytics: the reveal and the materials list, counted once per visit (anonymous, fire and forget).
  const counted = useRef(new Set<string>());
  useEffect(() => {
    const name = step === 'reveal' ? 'options_seen' : step === 'materials' || step === 'buy' ? 'materials_list_reached' : null;
    if (!name || counted.current.has(name)) return;
    counted.current.add(name);
    track(name);
  }, [step]);
  const go = (s: Step) => {
    setPreparing(false);
    setStep(s);
    if (s !== 'overview' && s !== 'adjust') setView('outside');
    requestAnimationFrame(() => {
      // The generating panel has its own heading; both it and the reveal replace the whole page, so start at the top.
      const heading = stepRef.current ?? document.getElementById('gen-h');
      heading?.focus({ preventScroll: s === 'generating' || s === 'reveal' });
      if (s === 'generating' || s === 'reveal') window.scrollTo({ top: 0 });
    });
  };

  // "Design it for me": everything BuildWise does, shown as it happens.
  const [tasks, setTasks] = useState<GenTask[]>([]);
  const [sourceEvidence, setSourceEvidence] = useState<{ location: string; review: SourceReview } | null>(null);
  const sourceLocation = JSON.stringify([project.location, brief.type, taste]);
  const discovered = sourceEvidence?.location === sourceLocation ? sourceEvidence.review : undefined;
  const run = useRef(0);
  const skip = useRef<(() => void) | null>(null);
  /** The place and size chosen on the land reach the brief first; the run starts once they have. */
  const [starting, setStarting] = useState(false);
  useEffect(() => { if (!starting) return; setStarting(false); void designForMe(); }, [starting, brief]); // eslint-disable-line react-hooks/exhaustive-deps
  const designForMe = async () => {
    const me = ++run.current;
    track('design_started', plot ? { type: brief.type, storeys: brief.storeys, bedrooms: brief.bedrooms, plotW: Math.round(plot.widthM * 10) / 10, plotD: Math.round(plot.depthM * 10) / 10 } : undefined);
    // A new run may climb the fallback ladder again, and starts from the catalogue's designs known so far.
    setLadder(null); setLadderOff(false); runHints.current = hinted;
    // Every run is a new gallery: a new seed, and the options shown before are not offered again.
    const runSeed = newSeed();
    setIdeas((x) => ({ seed: runSeed, seen: [...x.seen, ...(options?.options.map((o) => o.design.id) ?? [])].slice(-80) }));
    const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pause = (ms: number) => wait(reduce ? 0 : ms);
    const web = webOk;
    setTasks([
      { label: 'Reading your plot and the local building rules', state: 'working' },
      { label: web ? 'Reading plans like yours from Kọ́léNest\'s library' : 'Opening Kọ́léNest\'s library of plan ideas', state: 'waiting' },
      { label: 'Reading the ideas inside each plan: how the rooms are arranged, the look', state: 'waiting' },
      { label: 'Remixing them into new houses on your plot and checking every one', state: 'waiting' },
      { label: 'Sizing cooling, water and power', state: 'waiting' },
      { label: 'Costing the build and listing every material', state: 'waiting' },
    ]);
    const mark = (i: number, state: GenTask['state'], detail?: string) => setTasks((t) => t.map((x, k) => (k === i ? { ...x, state, ...(detail ? { detail } : {}) } : k === i + 1 && x.state === 'waiting' ? { ...x, state: 'working' } : x)));
    autoPick.current = false;
    setCompare(false);
    setDesignId(null);
    setFacing('street');
    setDusk(false);
    setView('outside');
    if (!landscapeOpts) setLandscapeOpts(DEFAULT_LANDSCAPE);
    go('generating');
    // Learning signal: going ahead confirms what the assistant read; values changed by hand since are corrections.
    for (const p of pending.current) {
      const changes = Object.fromEntries((Object.keys(brief) as (keyof DesignBrief)[]).filter((k) => JSON.stringify(brief[k]) !== JSON.stringify(p.briefAfter[k])).map((k) => [k, brief[k]]));
      void report({ messageId: p.messageId, outcome: 'proceeded', ...(Object.keys(changes).length ? { changes } : {}) });
    }
    pending.current = [];
    // Local planning sources for the "local requirements" notes; best effort, never waited on for long.
    const sources = call<SourceReview>(`/v1/build/sources?${new URLSearchParams({ type: brief.type, ...(taste ? { taste } : {}) })}`)
      .then((review) => { if (me === run.current) setSourceEvidence({ location: sourceLocation, review }); }).catch(() => undefined);
    await pause(500); mark(0, 'done');
    let found = refs && refs.key === refsKey ? refs.patterns : [];
    if (web && !found.length) {
      // Skippable and capped, so the person never waits long; a late answer is kept for "Show me more".
      const skipped = new Promise<null>((r) => { skip.current = () => r(null); });
      const got = await Promise.race([fetchRefs(refsKey), skipped, wait(40_000).then(() => null)]);
      skip.current = null;
      if (me !== run.current) return;
      found = got ?? [];
    }
    const sourcesN = new Set(found.map((x) => x.source.url ?? x.id)).size;
    mark(1, 'done', web ? (found.length ? `${sourcesN} plan${sourcesN === 1 ? '' : 's'} found` : 'using Kọ́léNest\'s own library for now') : undefined);
    await pause(500);
    mark(2, 'done', `${found.length + inspiration.length + 14} ideas${inspiration.length ? `, ${inspiration.length} from your picture${inspiration.length > 1 ? 's' : ''}` : ''}`);
    await pause(300);
    await Promise.race([sources, wait(1500)]);
    if (me !== run.current) return;
    setGallery([{ seed: runSeed, web: found.length > 0, lean: leaningFor(learned.current, project.preferences.taste) }]);
    setAiLayouts(null);
    setAnimateReveal(!reduce);
    // The gallery opens as soon as its first page is drawn (in the worker).
    setPreparing(true);
  };
  useEffect(() => { if (preparing && options && !options.pending) { setPreparing(false); go('reveal'); } }, [preparing, options]); // eslint-disable-line react-hooks/exhaustive-deps

  const [busy, setBusy] = useState(false);
  const [pendingRevision, setPendingRevision] = useState<{ key: string; proposal: RevisionProposal } | null>(null);
  const revisionKey = JSON.stringify([aiKey, designId, project, myEdits]);
  const revision = pendingRevision?.key === revisionKey ? {
    proposal: pendingRevision.proposal,
    apply: () => {
      const { proposal } = pendingRevision;
      const plotChanged = proposal.plot.widthM !== plot?.widthM || proposal.plot.depthM !== plot?.depthM;
      setPendingRevision(null);
      setPlot(proposal.plot);
      touchBrief(proposal.brief);
      setProject((p) => {
        const updated = proposal.budgetMinor === undefined ? p : { ...p, budget: { ...p.budget, amountMinor: proposal.budgetMinor } };
        return plotChanged && !p.preferences.plotUnknown ? recordDecision(updated, 'plot', `${proposal.plot.widthM} × ${proposal.plot.depthM} m`, 'you') : updated;
      });
      setAiLayouts(null);
      autoPick.current = false;
      setDesignId(null);
      setCompare(false);
      go('reveal');
    },
  } : undefined;
  // Room sizes asked for in a person's own words ("bathroom 2 a bit bigger") are changed on the plan here, by rules; the
  // model never changes the design.
  const [lastChange, setLastChange] = useState<{ key: string; before: DesignEdit[]; after: DesignEdit[]; requests: RoomRequest[]; house?: HouseRequest; name: string; storey: number; delta: string } | null>(null);
  const [choice, setChoice] = useState<{ key: string; request: RoomRequest; options: { id: string; name: string }[] } | null>(null);
  const tell = (text: string) => setChat((c) => [...c, { from: 'assistant', text, source: 'local' }]);
  const estimateOf = (d: Design) => planProject(applyFinishes(d, myFinishes), project, planningCfg).budget.result.totalMinor;
  const changeRooms = async (requests: RoomRequest[], house?: HouseRequest) => {
    if (!chosen || !edited) return;
    setBusy(true);
    try {
    let now = myEdits; let shown: Design = edited.design; const said: string[] = []; let name = ''; let storey = 0;
    const was = estimateOf(shown);
    for (const c of house ? await engine('house', { base: chosen, edits: myEdits, request: house, cfg }) : await engine('rooms', { base: chosen, edits: myEdits, requests: requests.slice(0, 6), cfg })) {
      said.push(c.message);
      if (c.ok) { now = [...now, ...c.edits]; shown = c.design; name = c.name; storey = shown.rooms.find((r) => r.id === c.room)?.storey ?? 0; }
    }
    if (now !== myEdits) {
      const is = estimateOf(shown); const diff = is - was;
      const delta = Math.abs(diff) < 100_00 ? 'no change' : `${diff > 0 ? '+' : '−'}${fmtCompact(Math.abs(diff), currency)}`;
      said.push(Math.abs(diff) < 100_00 ? `The estimate stays at ${fmtCompact(is, currency)}.` : `The estimate goes from ${fmtCompact(was, currency)} to ${fmtCompact(is, currency)} (${delta}).`);
      setMyEdits(now);
      setLastChange({ key: editKey, before: myEdits, after: now, requests, ...(house ? { house } : {}), name, storey, delta });
      setChoice(null);
    }
    tell(said.join('\n\n'));
    } catch { tell('Sorry, that change could not be worked out. Please try again.'); } finally { setBusy(false); }
  };
  const undoChange = () => { if (!lastChange) return; setMyEdits(lastChange.before); setLastChange(null); tell(`${lastChange.name.replace(/^the /, 'The ')} is back as it was.`); };
  const changeNow = lastChange && lastChange.key === editKey && JSON.stringify(lastChange.after) === JSON.stringify(myEdits) ? lastChange : null;
  const again = (more: boolean) => (changeNow ? changeRooms(changeNow.requests.map((q) => nudge(q, more)), changeNow.house ? nudgeHouse(changeNow.house, more) : undefined) : Promise.resolve());
  const roomActions: RoomActions | null = changeNow ? {
    name: changeNow.name, estimate: changeNow.delta, busy,
    undo: undoChange,
    more: () => { setChat((c) => [...c, { from: 'you', text: 'A little more' }]); void again(true); },
    less: () => { setChat((c) => [...c, { from: 'you', text: 'A little less' }]); void again(false); },
    show: () => { setPaper(false); setDeskMode('floor'); setView(changeNow.storey); window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); },
  } : null;
  const roomChoice: RoomChoice | null = choice && choice.key === editKey ? { options: choice.options, pick: (id) => {
    const o = choice.options.find((x) => x.id === id)!; setChoice(null);
    setChat((c) => [...c, { from: 'you', text: o.name }]);
    void changeRooms([{ ...choice.request, rooms: [id] }]);
  } } : null;
  /** A message that changes rooms, answered here; false when it is anything else. */
  const tryChange = async (message: string): Promise<boolean> => {
    if (!isTab(step) || !chosen || !edited) return false;
    const follow = changeNow ? readFollowUp(message) : null;
    if (follow === 'undo') { undoChange(); return true; }
    if (follow) { await again(follow === 'more'); return true; }
    const read = readRoomRequests(message, edited.design, changeNow?.requests.at(-1)?.rooms[0]);
    if (read.kind === 'none') return false;
    if (read.kind === 'house') { await changeRooms([], read.request); return true; }
    if (read.kind === 'which') { setChoice({ key: editKey, request: read.request, options: read.options }); tell('Which room do you mean?'); return true; }
    await changeRooms(read.requests);
    return true;
  };
  const ask = async (message: string) => {
    const history = chat.slice(-10).map((c) => ({ role: c.from === 'you' ? 'user' : 'assistant', text: c.text.slice(0, 4000) }));
    setChat((c) => [...c, { from: 'you', text: message }]);
    setBusy(true);
    setPendingRevision(null);
    setChoice(null);
    try {
      // Let the message show before the walls are worked out.
      await new Promise((r) => setTimeout(r, 30));
      if (await tryChange(message)) return;
      const layout = chosen?.id.startsWith('ai-') && aiLayouts?.key === aiKey ? aiLayouts.layouts[Number(chosen.id.slice(3)) - 1] : undefined;
      const r = await call<{ source: 'ai' | 'local'; messageId: string; reply: string; proposal?: RevisionProposal }>('/v1/build/chat', { body: { message, history, step, plot, brief, designId: chosen?.id ?? null, edits: myEdits, project, ...(layout ? { layout } : {}) } });
      setChat((c) => [...c, { from: 'assistant', text: r.reply, messageId: r.messageId, source: r.source }]);
      if (r.proposal) setPendingRevision({ key: revisionKey, proposal: r.proposal });
    } catch (e) {
      setChat((c) => [...c, { from: 'assistant', text: `Sorry, that did not go through: ${errorText(e)}` }]);
    } finally { setBusy(false); }
  };
  const rate = (messageId: string, helpful: boolean) => {
    setChat((c) => c.map((x) => (x.messageId === messageId ? { ...x, helpful } : x)));
    void report({ messageId, helpful });
  };

  /** Someone's own words (the welcome box, or "describe it"): read them, fill in the choices, open the next step. */
  const describe = useCallback(async (text: string) => {
    try {
      const r = await call<{ messageId: string; intent: string; plot: Plot | null; brief: Partial<DesignBrief>; preferences?: PreferenceReading }>('/v1/build/interpret', { body: { message: text, plot, brief } });
      if (r.intent === 'shopping') { window.location.href = `/search?q=${encodeURIComponent(text.slice(0, 100))}`; return; }
      const patch = r.brief ?? {};
      const t = patch.type && isBuildingType(patch.type) ? patch.type : brief.type;
      const info = BUILDING_TYPES[t];
      const full: Partial<DesignBrief> = { ...patch, type: t };
      if (patch.type && patch.type !== brief.type) {
        full.storeys = patch.storeys ?? info.storeys.default; full.units = patch.units ?? info.units?.default ?? 0;
        full.features = patch.features ?? info.defaultFeatures ?? [];
        if (patch.parking === undefined) full.parking = isHouse(t) ? 1 : suggestedParking(t, full.storeys, full.units);
      }
      const reading = r.preferences;
      const taste = reading?.taste ?? (reading?.chooseForMe ? chooseTaste(t, reading.purpose ?? null) : null);
      if (taste) Object.assign(full, tasteBrief(taste), patch);
      touchBrief(full);
      if (reading) setProject((p) => ({
        ...p,
        location: { ...p.location, city: reading.place ?? p.location.city },
        budget: { ...p.budget, amountMinor: reading.budgetMinor ?? p.budget.amountMinor, finish: reading.finish ?? p.budget.finish },
        preferences: {
          ...p.preferences,
          purpose: reading.purpose ?? p.preferences.purpose,
          taste: taste ?? p.preferences.taste,
          tasteChosenForMe: taste ? reading.chooseForMe : p.preferences.tasteChosenForMe,
          priorities: [...new Set([...p.preferences.priorities, ...reading.priorities])],
          plotUnknown: !r.plot && (reading.plotUnknown || p.preferences.plotUnknown),
        },
      }));
      setPicked(true);
      if (r.plot) setPlot(r.plot);
      else if (reading?.plotUnknown) setPlot(COMMON_PLOTS[0]!.plot);
      pending.current = [...pending.current.slice(-5), { messageId: r.messageId, briefAfter: normaliseBrief({ ...brief, ...full }) }];
      go(r.plot || plot || reading?.plotUnknown ? 'yours' : 'where');
    } catch { go('what'); }
  }, [plot, brief, touchBrief]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arriving from the welcome screen with words or a building type, or from a plan listing ("Try this design").
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current) return;
    if (initialPlan) {
      started.current = true;
      call<{ title: string; layout: AiLayout; brief: Partial<DesignBrief>; plot: Plot }>(`/v1/studio/designs/${initialPlan}`).then((r) => {
        // The design keeps its own coordinates: on a plot at least as big it fits as drawn; otherwise it shows on its own plot.
        const target = plot && plot.widthM >= r.plot.widthM && plot.depthM >= r.plot.depthM ? plot : r.plot;
        const b = normaliseBrief(r.brief);
        setPlot(target); setBrief(b); setPicked(true);
        setAiLayouts({ key: JSON.stringify({ plot: target, brief: b, place }), layouts: [{ ...r.layout, name: r.title || r.layout.name }] });
        autoPick.current = false; setDesignId('ai-1');
        if (!landscapeOpts) setLandscapeOpts(DEFAULT_LANDSCAPE);
        go('overview');
        window.history.replaceState(null, '', '/build');
      }).catch(() => go('what'));
      return;
    }
    if (initialType && isBuildingType(initialType)) { started.current = true; pickType(initialType, 'what'); window.history.replaceState(null, '', '/build'); }
    else if (initialMessage) { started.current = true; void describe(initialMessage).then(() => window.history.replaceState(null, '', '/build')); }
  }, [ready, initialMessage, initialType, initialPlan, describe, pickType]); // eslint-disable-line react-hooks/exhaustive-deps

  // As tall as the screen while the saved build is read, so the footer does not jump when the flow appears (CLS).
  if (!ready) return <div className="build-shell build-pending"><div className="scene-loading">Loading…</div></div>;

  const creating = !isTab(step);
  const showDesign = isTab(step);
  const scene = (photo: boolean) => (plot
    ? <Scene plot={plot} setbacks={cfg.setbacksM} design={showDesign ? design : null} view={showDesign ? view : 'outside'} buildKey={showDesign ? design?.id ?? 'none' : 'plot'} dark={photo ? dusk : dark}
        landscape={photo && landscape ? landscape : null} mode={photo ? 'photo' : 'model'} captureRef={capture} furnished={showDesign && view !== 'outside'} renderOnDemand={photo && (view !== 'outside' || softwareGl())}
        quality={photo && isTab(step) && view === 'outside' && !softwareGl() ? 'still' : 'live'} facing={isTab(step) ? facing : 'street'} />
    : <div className="scene-empty"><Ruler size={28} aria-hidden="true" /><p>Your land appears here, to scale, once you give its size.</p></div>);
  const hud = plot && (
    <div className="scene-hud">
      <span className="pill">{project.preferences.plotUnknown && 'Example plot · '}<Ruler size={13} aria-hidden="true" /> {plot.widthM} × {plot.depthM} m · {(plot.widthM * plot.depthM).toFixed(0)} m²</span>
      {design && showDesign && <span className="pill">{BUILDING_TYPES[design.brief.type].label} {design.footprint.w.toFixed(1)} × {design.footprint.d.toFixed(1)} m · {design.storeys} storey{design.storeys > 1 ? 's' : ''}</span>}
    </div>
  );
  const createIndex = CREATE.findIndex((c) => c.key === step);

  if (step === 'reveal' && plot && options?.pending && !options.options.length) {
    return <div className="build-shell stack"><section className="card stack-sm"><StepHead stepRef={stepRef} kicker="Concept designs" title="Drawing your options" /><p className="muted" role="status">{drawing?.stage === 'fitting' ? 'Too little fits as asked: trying another storey, more of the land, smaller rooms…' : drawing?.stage === 'checking' ? `Checking every option against the building rules and choosing the most different…` : drawing && drawing.drawn > 0 ? `Drawing option ${Math.min(drawing.drawn + 1, drawing.of)} of ${drawing.of}…` : 'Remixing plan ideas into houses for your plot and checking every one…'}</p></section></div>;
  }
  if (step === 'reveal' && plot && options) {
    const selected = options.options.find((o) => o.design.id === designId) ?? options.options[0];
    const costOf = (o: RemixOption) => planProject(o.design, project, planningCfg).budget.result;
    const summary = [
      isHouse(brief.type) ? `${brief.bedrooms} bedroom${brief.bedrooms > 1 ? 's' : ''}` : BUILDING_TYPES[brief.type].label,
      `${brief.storeys} storey${brief.storeys > 1 ? 's' : ''}`,
      `${project.preferences.plotUnknown ? 'Example plot ' : ''}${plot.widthM} × ${plot.depthM} m (${Math.round(plot.widthM * plot.depthM)} m²)`,
      place,
    ].filter(Boolean);
    const compared = options.options.slice(0, 3);
    const webNow = patterns.filter((p) => p.source.kind === 'web').length;
    // Web plans that arrived after the first page: offered, never swapped into the pages already shown.
    const webLate = webNow > 0 && !gallery.some((g) => g.web);
    const webN = gallery.some((g) => g.web) ? webNow : 0;
    const source = (k: string) => (k === 'upload' ? 'your picture' : k === 'web' ? 'a plan online' : k === 'marketplace' ? 'a marketplace plan' : 'Kọ́léNest idea');
    return <div className="build-shell stack">
      <div className="reveal-head">
        <StepHead stepRef={stepRef} kicker={project.preferences.plotUnknown ? 'Preliminary concepts · plot fit unverified' : 'Concept designs'} title="Choose your design">
          {[purpose ? PURPOSES[purpose].short : BUILDING_TYPES[brief.type].label, place, taste ? TASTES[taste].label : null].filter(Boolean).join(' · ')}
        </StepHead>
        <ul className="plain reveal-facts" aria-label="Your brief">{summary.map((x) => <li key={x}>{x}</li>)}</ul>
      </div>
      <p className="small muted">
        {options.options.length} different {isHouse(brief.type) ? 'houses' : 'designs'}, each checked against the building rules: new designs remixed from the ideas in {[webN ? `${webN} plans like yours found online` : '', inspiration.length ? `your picture${inspiration.length > 1 ? 's' : ''}` : '', 'Kọ́léNest\u2019s library of plan ideas'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1')}. Nothing is copied from any one plan.
      </p>
      <p className="small"><strong>{CONCEPT_NOTICE}</strong></p>
      {webLate && <p className="notice" role="status">{webNow} plan ideas like yours just arrived from the web. Press &ldquo;Show houses from plans found online&rdquo; below to see new houses remixed from them.</p>}
      {ladder && <p className="notice" role="status">{ladder.line} <button type="button" className="btn btn-small" onClick={() => { touchBrief(ladder.before); setLadder(null); setLadderOff(true); }}>Keep my own brief</button></p>}
      {options.note && <p className="notice">{options.note}</p>}
      {options.moreChoice && <p className="notice" role="status">{options.moreChoice.line} <button type="button" className="btn btn-small" onClick={() => { const before = Object.fromEntries(Object.keys(options.moreChoice!.patch).map((k) => [k, brief[k as keyof DesignBrief]])) as Partial<DesignBrief>; setLadder({ line: `Changed for more choice: ${options.moreChoice!.line.replace(/^For more choice: with /, '').replace(/, \d+ genuinely.*$/, '')}.`, before }); touchBrief(options.moreChoice!.patch); }}>Try this change</button></p>}
      {selected && <section className="card concept-feature" aria-labelledby="sel-h">
        <div className="concept-show">
          <div className="segs" role="group" aria-label="How to see it">
            <button type="button" className={`seg${built === selected.design.id ? '' : ' on'}`} aria-pressed={built !== selected.design.id} onClick={() => setBuilt(null)}><FileText size={14} aria-hidden="true" /> Plan drawing</button>
            <button type="button" className={`seg${built === selected.design.id ? ' on' : ''}`} aria-pressed={built === selected.design.id} onClick={() => setBuilt(selected.design.id)}><Box size={14} aria-hidden="true" /> Build it in 3D</button>
          </div>
          {built !== selected.design.id ? <PaperSheet key={selected.design.id} design={selected.design} title={selected.title} project={`${isHouse(brief.type) ? `${brief.bedrooms}-bedroom ${brief.storeys === 1 ? 'bungalow' : 'house'}` : BUILDING_TYPES[brief.type].label}${place ? `, ${place}` : ''}`} draw />
            : <div className="concept-viewport scene-frame">
          <Scene plot={plot} setbacks={cfg.setbacksM} design={selected.design} view="outside" buildKey={selected.design.id} dark={dark} mode="photo" compare reveal={animateReveal} />
        </div>}
        </div>
        <div className="concept-option-body stack-sm">
          <div className="concept-title"><h2 id="sel-h">{selected.title}</h2><span className="concept-tag">{selected.tag}</span></div>
          <p className="small">{selected.story}</p>
          {selected.inspiredBy.length > 0 && <p className="small muted">Inspired by {selected.inspiredBy.map((x) => `${x.name} (${source(x.kind)})`).join(', ')}.</p>}
          <ul className="small concept-points">{selected.points.map((point) => <li key={point}>{point}</li>)}</ul>
          <button className="btn btn-primary btn-big" type="button" onClick={() => { chooseDesign(selected.design.id); track('design_kept'); setFacing('street'); setDusk(false); go('overview'); }}>Choose this design</button>
        </div>
      </section>}
      {explained.size > 0 && <p className="small muted">Names and lines written by AI from each design's measured facts.</p>}
      <ul className="plain concept-options concept-grid" aria-label="Concept designs">
        {options.options.map((o, i) => {
          const on = selected === o;
          return <li key={o.design.id}>
            <article className={`card concept-option${on ? ' selected' : ''}`} aria-labelledby={`opt-${i}`}>
              <div className="concept-plan-thumb"><SoonPlan design={o.design} label={o.title} after={i} />{on && <span className="concept-selected"><Check size={14} aria-hidden="true" /> Selected</span>}</div>
              <div className="concept-option-body">
                <div className="concept-title"><h2 id={`opt-${i}`}>{explained.get(o.design.id)?.title ?? o.title}</h2><span className="concept-tag">{o.tag}</span></div>
                {(explained.get(o.design.id)?.line ?? o.differs) && <p className="small concept-differs">{explained.get(o.design.id)?.line ?? `${o.differs}.`}</p>}
                <ul className="small concept-points">{o.points.slice(0, 2).map((point) => <li key={point}>{point}</li>)}</ul>
                {o.inspiredBy.length > 0 && <p className="small muted concept-from">From {o.inspiredBy.map((x) => x.name).join(' × ')}</p>}
                <div className="row wrap">
                  <button type="button" className={`btn btn-small${on ? ' btn-on' : ''}`} aria-pressed={on} aria-label={on ? 'Selected' : `Select ${o.title}`} onClick={() => { setDesignId(o.design.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{on ? 'Selected' : 'Select'}</button>
                  {o.design.id.startsWith('free-') && <button type="button" className="btn btn-small btn-ghost" aria-label={`More like this: ${o.title}`} onClick={() => setGallery((g) => [...(g.length ? g : [{ seed: ideas.seed }]), { seed: newSeed(), likeId: o.design.id, web: webNow > 0 }])}>More like this</button>}
                </div>
              </div>
            </article>
          </li>;
        })}
      </ul>
      {compare && compared.length > 1 && <section className="card stack-sm" aria-labelledby="cmp-h">
        <h2 id="cmp-h" className="h-sub">Compare the first three</h2>
        <div className="table-wrap">
          <table className="table compare-table">
            <thead><tr><th scope="col"><span className="sr-only">Measure</span></th>{compared.map((o) => <th key={o.design.id} scope="col">{o.title}</th>)}</tr></thead>
            <tbody>
              {([
                ['Footprint', (o) => `${o.design.footprint.w.toFixed(1)} × ${o.design.footprint.d.toFixed(1)} m · ${Math.round(o.metrics.footprintM2)} m²`],
                ['Floor area', (o) => `${Math.round(o.metrics.grossFloorM2)} m² on ${o.design.storeys} floor${o.design.storeys > 1 ? 's' : ''}`],
                ['Open ground', (o) => `${o.metrics.openPct}% of the plot · ${Math.round(o.metrics.gardenM2)} m² garden behind`],
                ['Covered outdoor rooms', (o) => `${o.metrics.outdoorRoomM2} m²`],
                ['Halls, landings and stairs', (o) => `${o.metrics.circulationPct}% of the floor`],
                ['Room relationships', (o) => `${o.metrics.relations.works} that work together${o.metrics.relations.conflicts ? ` · ${o.metrics.relations.conflicts} to watch` : ' · no clashes'}`],
                ['Bedroom privacy', (o) => `${o.metrics.bedsAway} of ${o.metrics.beds} bedrooms away from the street`],
                ['Indicative cost', (o) => { const c = costOf(o); return `${fmtCompact(c.lowMinor, currency)} – ${fmtCompact(c.highMinor, currency)}`; }],
              ] as [string, (o: RemixOption) => string][]).map(([label, value]) => (
                <tr key={label}><th scope="row">{label}</th>{compared.map((o) => <td key={o.design.id}>{value(o)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small muted">Indicative costs use Kọ́léNest&rsquo;s illustrative rates at a {project.budget.finish} finish. A quantity surveyor prices the real drawings.</p>
      </section>}
      {designerOn && <section className="card explore-ai" aria-labelledby="explore-h">
        <div className="stack-sm">
          <h2 id="explore-h" className="h-sub"><Sparkles size={18} aria-hidden="true" /> Design more with AI</h2>
          <p className="small muted">{isHouse(brief.type) ? 'AI reads your brief, chooses the ideas that suit you best and tells the story of each; Kọ́léNest draws them.' : `AI draws new ${BUILDING_TYPES[brief.type].label.toLowerCase()} layouts for your land. Kọ́léNest checks every room, wall and stair, sends back what fails, and shows only what passes.`} It can take up to three minutes; keep looking round meanwhile. Your plot size and room list are sent, nothing about you.</p>
          <p className="small" role="status" style={{ margin: 0 }}>{exploring === 'working' ? 'Drawing, checking and correcting…' : exploring === 'none' ? 'Nothing passed every check this time. Try again, or change the size or rooms.' : exploring === 'busy' ? 'The AI is busy at the moment. Please try again in a minute.' : ''}</p>
        </div>
        <button type="button" className="btn btn-primary" disabled={exploring === 'working'} onClick={() => void explore()}>{exploring === 'working' ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Wand2 size={16} aria-hidden="true" />} {exploring === 'working' ? 'Designing…' : aiDesigns.length ? 'Design more' : 'Design with AI'}</button>
      </section>}
      <div className="row wrap reveal-actions">
        {animateReveal && <button type="button" className="btn btn-ghost" onClick={() => setAnimateReveal(false)}>Skip animation</button>}
        <button className="btn btn-ghost" type="button" onClick={() => go('yours')}>Change the brief</button>
        {compared.length > 1 && <button className="btn" type="button" aria-pressed={compare} onClick={() => setCompare(!compare)}>{compare ? 'Hide comparison' : 'Compare designs'}</button>}
        {(options.more || webLate) && <button className="btn" type="button" disabled={!!options.pending} onClick={() => setGallery((g) => [...(g.length ? g : [{ seed: ideas.seed }]), { seed: newSeed(), web: webNow > 0, lean: leaningFor(learned.current, project.preferences.taste) }])}><Sparkles size={16} aria-hidden="true" /> {options.pending ? 'Drawing more…' : webLate ? 'Show houses from plans found online' : 'Show me more'}</button>}
      </div>
      <LocalRequirements key={sourceLocation} type={brief.type} taste={taste} discovered={discovered} />
    </div>;
  }

  if (creating) {
    return (
      <div className="build-shell">
        {step !== 'generating' && (
          <nav aria-label="Create your design" className="build-stages create-steps">
            <ol>
              {CREATE.map((c, i) => {
                const reachable = i <= createIndex || (i === 1 && picked) || (i === 2 && picked && !!plot) || (i === 3 && picked && !!plot && !!taste);
                return (
                  <li key={c.key} aria-current={c.key === step ? 'step' : undefined} className={i < createIndex ? 'done' : ''}>
                    <button type="button" onClick={() => reachable && go(c.key)} disabled={!reachable}>
                      <span className="n" aria-hidden="true">{i < createIndex ? <Check size={13} /> : i + 1}</span>{c.label}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
        {step === 'place' && plot ? (
          <PlaceStep stepRef={stepRef} plot={plot} brief={brief} cfg={cfg} example={project.preferences.plotUnknown}
            gardenSide={project.preferences.gardenSide ?? null} onGardenSide={(g) => setProject((p) => ({ ...p, preferences: { ...p.preferences, gardenSide: g } }))} money={(m) => fmtCompact(m, currency)}
            costPerM2={planningCfg.cost.perM2Minor[project.budget.finish] * (BUILDING_TYPES[brief.type].costFactor ?? 1)}
            onBack={(c) => { touchBrief({ site: undefined, region: c.region, areaM2: c.areaM2, roomScale: undefined }); go('yours'); }}
            onGenerate={(c) => { touchBrief({ site: undefined, region: c.region, areaM2: c.areaM2, roomScale: undefined }); setStarting(true); }}
            onSkip={() => { touchBrief({ site: undefined, region: undefined, areaM2: undefined, roomScale: undefined }); setStarting(true); }} />
        ) : <div className="build-grid">
          <section className="build-panel card" aria-labelledby={step === 'generating' ? 'gen-h' : 'step-h'}>
            {step === 'what' && <WhatStep stepRef={stepRef} kicker="Step 1 of 4" type={picked ? brief.type : null} purpose={project.preferences.purpose} onPick={(t) => {
              if (!picked || brief.type !== t) {
                pickType(t, 'what');
                setProject((p) => ({ ...p, preferences: { ...p.preferences, purpose: null } }));
              }
            }} onPurpose={(purpose) => {
              setProject((p) => ({ ...p, preferences: { ...p.preferences, purpose } }));
              go('where');
            }} onDescribe={(t) => void describe(t)} />}
            {step === 'where' && <WhereStep stepRef={stepRef} kicker={`Step 2 of 4 · ${BUILDING_TYPES[brief.type].label}`} plot={project.preferences.plotUnknown ? null : plot} unit={unit} setUnit={setUnit}
              setPlot={(p) => { setPlot(p); if (brief.site) touchBrief({ site: undefined }); if (p) setProject((x) => recordDecision({ ...x, preferences: { ...x.preferences, plotUnknown: false } }, 'plot', `${p.widthM} × ${p.depthM} m`, 'you')); }}
              project={project} setProject={setProject} onBack={() => go('what')} onNext={() => { if (project.preferences.plotUnknown) setPlot(COMMON_PLOTS[0]!.plot); go('yours'); }} />}
            {step === 'yours' && <YoursStep stepRef={stepRef} kicker="Step 3 of 4" plot={plot} cfg={cfg} brief={brief} setBrief={touchBrief} project={project} setProject={setProject} currency={currency}
              fit={{ count: generated.designs.length, ai: designerOn && !isHouse(brief.type), checking: !!plot && isHouse(brief.type) && !drawnHere.designs.length && !rescued }} onBack={() => go('where')} onGenerate={() => go('place')} />}
            {step === 'yours' && refsOn && isHouse(brief.type) && brief.storeys <= 2 && <InspirationUpload patterns={inspiration} onAdd={(p) => setInspiration((xs) => [...xs.filter((x) => x.id !== p.id), p].slice(-3))} onRemove={(id) => setInspiration((xs) => xs.filter((x) => x.id !== id))} />}
            {step === 'generating' && <GeneratingPanel tasks={tasks} onSkip={tasks[1]?.state === 'working' && refsSearch ? () => skip.current?.() : undefined} />}
          </section>
          <section className="build-stage" aria-label="3D model">
            <div className="scene-frame glass">{scene(false)}{hud}</div>
            {plot && <p className="small muted scene-hint">Drag to turn, scroll or pinch to zoom. The dashed line shows the building setbacks.</p>}
            {(step === 'yours' || step === 'generating') && picked && (
              <section className="card-inset plot-recap" aria-label="Your choices">
                <p className="small"><strong>Your choices</strong></p>
                <dl className="small">
                  <div><dt>Building</dt><dd>{BUILDING_TYPES[brief.type].label}{isHouse(brief.type) ? `, ${brief.bedrooms} bedrooms` : ''}</dd></div>
                  {purpose && <div><dt>For</dt><dd>{PURPOSES[purpose].label}</dd></div>}
                  <div><dt>Plot</dt><dd>{project.preferences.plotUnknown ? 'Not known yet: an example plot is shown' : plot ? `${plot.widthM} × ${plot.depthM} m` : '–'}{place ? ` · ${place}` : ''}</dd></div>
                  <div><dt>Feel</dt><dd>{taste ? `${TASTES[taste].label}${project.preferences.tasteChosenForMe ? ' (chosen for you)' : ''}` : 'Not chosen yet'}</dd></div>
                  {priorities.length > 0 && <div><dt>Priorities</dt><dd>{priorities.map((k) => PRIORITIES[k].label).join(', ')}</dd></div>}
                </dl>
              </section>
            )}
            {step !== 'generating' && (
              <details className="ask-drawer">
                <summary className="small">Have a question? Ask the Builder AI</summary>
                <ChatPanel chat={chat} busy={busy} ask={ask} rate={rate} aiOn={builderOn} revision={revision} placeholder="Ask about plots, costs, rules or materials…" />
              </details>
            )}
          </section>
        </div>}
      </div>
    );
  }

  if (!design || !plot) {
    return (
      <div className="build-shell">
        <section className="build-panel card stack">
          <StepHead stepRef={stepRef} kicker="Your design" title="Nothing fits yet" />
          {generated.notes.map((n) => <p key={n} className="notice notice-warn">{n}</p>)}
          <Nav onBack={() => go('yours')} />
        </section>
      </div>
    );
  }

  const tabKicker = (k: Tab) => `Your design · ${TABS.find((t) => t.key === k)!.label}`;
  const tabIndex = TABS.findIndex((t) => t.key === step);
  const next = (k: Tab) => () => go(TABS[TABS.findIndex((t) => t.key === k) + 1]?.key ?? 'record');
  const back = (k: Tab) => () => go(TABS[TABS.findIndex((t) => t.key === k) - 1]?.key ?? 'overview');
  return (
    <div className="build-shell result">
      <div className={`result-hero${!paper && deskMode !== 'look' ? ' wide' : ''}`}>
        <section className="build-stage hero-stage" aria-label="3D model">
          <div className="scene-frame glass hero-frame">{plot && design ? <Viewer design={design} Scene={Scene} scene={{ plot, setbacks: cfg.setbacksM, landscape, buildKey: design.id, dark: dusk, facing, captureRef: capture }} view={view} setView={setView} project={project} setProject={setProject} plans={projectPlans} planning={planningCfg} brief={brief} setRoof={touchBrief} overrides={(editKey && matter[editKey]) || NO_OVERRIDES} setOverrides={(o) => setMatter((x) => ({ ...x, [editKey]: o }))} finishes={myFinishes} setFinishes={(f) => setFinishes((x) => ({ ...x, [editKey]: f }))} costOf={(f) => (edited ? planProject(applyFinishes(edited.design, f), project, planningCfg).budget.result.totalMinor : 0)} money={(m) => fmtCompact(m, currency)} hidden={paper} onMode={setDeskMode} lookKey={`${facing}:${dusk}:${lookAgain}`} /> : scene(true)}{!paper && deskMode === 'look' && hud}{paper && <div className="hero-paper"><PaperSheet design={design} title={conceptTitle(design)} project={BUILDING_TYPES[design.brief.type].label} /></div>}</div>
          <p className="small muted scene-hint">{paper ? 'The plan, drawn to scale. The full drawing set is under Concept drawings.' : 'Drag to turn, scroll or pinch to zoom. Use the buttons in the picture to walk inside, cut it open, or see its systems, sun, wind and rain.'}</p>
        </section>
        <ConceptCard design={design} location={place} plans={projectPlans} currency={currency} aiPending={aiBusy && !aiNow}
          capture={() => capture.current?.() ?? null} renderConnected={renderOn} onChange={() => go('yours')} onAdjust={() => go('adjust')} />
      </div>
      {plot && design.id.startsWith('free-') && <ResizeLayout plot={plot} brief={brief} design={design} cfg={cfg} onResize={(k) => touchBrief({ roomScale: k })} />}
      {edited && <PlaceOnLand edits={myEdits} results={edited.results} onEdits={setMyEdits} />}

      {project.preferences.plotUnknown && <p className="notice">Preliminary concept on an example plot. Fit on your land is unverified.</p>}
      {shapedBy(design, project.preferences).length > 0 && <section className="card shaped-by" aria-labelledby="shaped-h">
        <h2 id="shaped-h" className="h-sub">How your choices shaped it</h2>
        <ul className="plain">
          {shapedBy(design, project.preferences).slice(0, 3).map(({ choice, effect }) => <li key={choice}><strong>{choice}</strong><span className="small">{effect}</span></li>)}
        </ul>
      </section>}
      <div className="row wrap">
        <div className="segs" role="group" aria-label="View of your design" onClickCapture={() => { setPaper(false); setDeskMode('look'); setLookAgain((n) => n + 1); }}>
          <button type="button" className={`seg${paper ? ' on' : ''}`} aria-pressed={paper} onClick={() => setPaper(true)}><FileText size={14} aria-hidden="true" /> Plan drawing</button>
          <button type="button" className={`seg${!paper && view === 'outside' && facing === 'street' && !dusk ? ' on' : ''}`} aria-pressed={!paper && view === 'outside' && facing === 'street' && !dusk} onClick={() => { setView('outside'); setFacing('street'); setDusk(false); }}><Sun size={14} aria-hidden="true" /> From the street</button>
          <button type="button" className={`seg${!paper && view === 'outside' && facing === 'garden' && !dusk ? ' on' : ''}`} aria-pressed={!paper && view === 'outside' && facing === 'garden' && !dusk} onClick={() => { setView('outside'); setFacing('garden'); setDusk(false); }}><Trees size={14} aria-hidden="true" /> From the garden</button>
          <button type="button" className={`seg${!paper && view === 'outside' && dusk ? ' on' : ''}`} aria-pressed={!paper && view === 'outside' && dusk} onClick={() => { setView('outside'); setDusk(true); }}><Moon size={14} aria-hidden="true" /> At dusk</button>
        </div>
        <button type="button" className="btn" onClick={() => go('reveal')}>Review design options</button>
      </div>
      {dreamOn && (
        <section className="card" aria-label="AI impressions">
          <DreamGallery key={design.id} connected={dreamOn} autoStart capture={() => capture.current?.() ?? null}
            facts={{ type: BUILDING_TYPES[design.brief.type].label, style: design.brief.style, storeys: design.storeys, roof: design.roof.kind, blocks: design.blocks.length, summary: design.summary.slice(0, 300) }}
            concept={(() => { const c = designConcept(design); return { title: c.title, story: c.story, palette: c.palette }; })()} />
        </section>
      )}

      <nav aria-label="Your design" className="result-tabs">
        {TABS.map((t, i) => <button key={t.key} type="button" className={`seg${t.key === step ? ' on' : ''}`} aria-current={t.key === step ? 'page' : undefined} onClick={() => go(t.key)}>{i === tabIndex ? t.label : t.label}</button>)}
      </nav>

      <div className="result-body">
        <section className="build-panel card" aria-label={TABS[tabIndex]?.label}>
          {step === 'overview' && <LocalRequirements key={sourceLocation} type={brief.type} taste={taste} discovered={discovered} />}
          {step === 'overview' && <OverviewTab design={design} designs={result.designs} notes={generated.notes} overview={aiNow?.overview ?? null} choose={chooseDesign} view={view} setView={setView} facing={facing} setFacing={setFacing} plans={!project.preferences.plotUnknown && plans?.key === aiKey ? plans.items : []} />}
          {step === 'adjust' && chosen && <EditStep stepRef={stepRef} kicker={tabKicker('adjust')} design={design} edits={myEdits} results={edited?.results ?? []} setEdits={setMyEdits} cfg={cfg} brief={brief} setBrief={setBriefFromEditor} view={view} setView={setView} onBack={back('adjust')} onNext={next('adjust')} />}
          {step === 'outdoors' && <OutdoorStep stepRef={stepRef} kicker={tabKicker('outdoors')} design={design} landscape={landscape} options={landscapeOpts ?? DEFAULT_LANDSCAPE} setOptions={setLandscapeOpts} next="Cooling, water and power" onBack={back('outdoors')} onNext={next('outdoors')} />}
          {step === 'systems' && design && projectPlans && <SystemsStep design={design} cfg={planningCfg} stepRef={stepRef} kicker={tabKicker('systems')} project={project} setProject={setProject} plans={projectPlans} confirmed={confirmedSystems} onConfirm={confirmSystems} onBack={back('systems')} onNext={next('systems')} />}
          {step === 'budget' && projectPlans && <BudgetStep stepRef={stepRef} kicker={tabKicker('budget')} project={project} setProject={setProject} plans={projectPlans} currency={currency} onBack={back('budget')} onNext={next('budget')} />}
          {step === 'materials' && <MaterialsStep stepRef={stepRef} design={design} bom={bom} onBack={back('materials')} onNext={next('materials')} />}
          {step === 'buy' && <BuyStep stepRef={stepRef} bom={bom} type={brief.type} town={project.location.city} projectKey={editKey ? projectKey(editKey) : undefined} onBack={back('buy')} onNext={next('buy')} />}
          {step === 'record' && <RecordStep stepRef={stepRef} kicker={tabKicker('record')} project={project} setProject={setProject} plot={plot} brief={brief} design={design} plans={projectPlans} onBack={back('record')}
            onStage={(k) => go(k === 'understand' || k === 'constraints' ? 'yours' : k === 'concept' ? 'overview' : k === 'systems' ? 'systems' : k === 'estimate' ? 'budget' : 'record')} />}
        </section>
        <aside className="result-aside">
          <ChatPanel chat={chat} busy={busy} ask={ask} rate={rate} aiOn={builderOn} revision={revision} placeholder="Ask anything about your design…" suggestions={QUESTIONS} actions={roomChoice || roomActions ? <ChangeButtons change={roomActions} choice={roomChoice} /> : null} />
          <p className="small muted"><Link href="/market">Browse the marketplace</Link> for materials, trades and professionals.</p>
        </aside>
      </div>
      <AskBar chat={chat} busy={busy} ask={ask} change={roomActions} choice={roomChoice} estimate={projectPlans ? fmtCompact(projectPlans.budget.result.totalMinor, currency) : ''} examples={roomExamples(design)} />
    </div>
  );
}

/** A card's plan, drawn a moment after the ones before it, so a long gallery never holds the page up. */
function SoonPlan({ design, label, after }: { design: Design; label: string; after: number }) {
  const [now, setNow] = useState(after < 3);
  useEffect(() => { if (now) return; const t = window.setTimeout(() => startTransition(() => setNow(true)), 60 + (after % 12) * 70); return () => window.clearTimeout(t); }, [now, after]);
  return now ? <Plan design={design} storey={0} label={label} /> : <div className="plan-soon" aria-hidden="true" />;
}
const Plan = memo(PaperPlan);

/** Things to try in the message box, named after this design's own rooms. */
function roomExamples(d: Design): string[] {
  const name = (kinds: string[]) => d.rooms.filter((r) => kinds.includes(r.kind)).at(-1)?.name.toLowerCase();
  const bath = name(['bathroom', 'ensuite']); const kitchen = name(['kitchen']); const bed = name(['bedroom', 'guest-room']);
  return [bath && `Make ${/^ensuite$/.test(bath) ? 'the ensuite' : bath} a bit bigger`, kitchen && `The ${kitchen} should be much bigger`, bed && `A little smaller for ${bed}`, 'Make the whole house bigger'].filter((x): x is string => !!x);
}

// ---------------------------------------------------------------- materials and where to buy: MaterialsSteps.tsx

