'use client';
import { useMemo, useState } from 'react';
import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import { COMPASS_POINTS, engineeringPlans, engineeringSummary, type Design, type EngineeringKey, type PlanningConfig, type ProjectPlans, type ProjectRecord } from '@bw/domain';
import { Working, fmtNum } from './planning-ui';

const LABELS: Record<EngineeringKey | 'checks', string> = { hvac: 'Cooling and air', electrical: 'Electrical', plumbing: 'Water pipes', drainage: 'Drainage', fire: 'Fire safety', structure: 'Structure', checks: 'Where they meet' };
const COMPASS: Record<string, string> = { n: 'North', ne: 'North-east', e: 'East', se: 'South-east', s: 'South', sw: 'South-west', w: 'West', nw: 'North-west' };
const btu = (n: number) => `${fmtNum(n / 1000, 0)}k BTU`;

function Table({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  if (!rows.length) return null;
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={caption}>
      <table className="table small">
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{head.map((h) => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, k) => (k === 0 ? <th scope="row" key={k}>{c}</th> : <td key={k}>{c}</td>))}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** The engineering concept: MEP, fire and structure worked out from the rooms, and what clashes. */
export default function EngineeringPanel({ design, project, setProject, plans, cfg }: {
  design: Design; project: ProjectRecord; setProject: (f: (p: ProjectRecord) => ProjectRecord) => void; plans: ProjectPlans; cfg: PlanningConfig;
}) {
  const [tab, setTab] = useState<EngineeringKey | 'checks'>('hvac');
  const site = project.systems.site;
  const setSite = (patch: Partial<typeof site>) => setProject((p) => ({ ...p, systems: { ...p.systems, site: { ...p.systems.site, ...patch } } }));
  const e = useMemo(() => engineeringPlans(design, project, plans, cfg), [design, project, plans, cfg]);
  const say = useMemo(() => engineeringSummary(e), [e]);
  const act = e.coordination.filter((c) => c.level === 'action').length;
  const h = e.hvac.result; const el = e.electrical.result; const p = e.plumbing.result; const d = e.drainage.result; const f = e.fire.result; const s = e.structure.result;
  const floor = (n: number) => (n === 0 ? 'Ground' : `Floor ${n}`);

  return (
    <section id="panel-engineering" role="tabpanel" aria-labelledby="tab-engineering" className="stack-sm">
      <p className="small muted">A concept your engineers can start from, worked out from the rooms, walls and windows of this design. It goes further than the quick sizes in the other tabs, so numbers can differ a little; licensed engineers confirm every size.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.6rem 1.1rem', alignItems: 'end' }}>
        <div className="field">
          <label htmlFor="eng-front" className="small">The front of the plot faces</label>
          <select id="eng-front" value={site.frontFaces ?? ''} onChange={(ev) => setSite({ frontFaces: COMPASS_POINTS.find((c) => c === ev.target.value) ?? null })}>
            <option value="">I don&rsquo;t know (worst case)</option>
            {COMPASS_POINTS.map((c) => <option key={c} value={c}>{COMPASS[c]}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="eng-soil" className="small">Soil test (kPa)</label>
          <input id="eng-soil" className="num" style={{ width: '8rem' }} type="number" min={25} max={1000} step={5} value={site.bearingKpa ?? ''} placeholder="None" onChange={(ev) => setSite({ bearingKpa: ev.target.value === '' ? null : Number(ev.target.value) })} />
        </div>
        <label className="check"><input type="checkbox" checked={site.roofInsulation} onChange={(ev) => setSite({ roofInsulation: ev.target.checked })} /> Insulated roof</label>
        <label className="check"><input type="checkbox" checked={site.electricCooking} onChange={(ev) => setSite({ electricCooking: ev.target.checked })} /> Electric cooking</label>
      </div>

      <div className="segs wrap" role="group" aria-label="Engineering">
        {(Object.keys(LABELS) as (EngineeringKey | 'checks')[]).map((k) => (
          <button key={k} type="button" aria-pressed={tab === k} className={`seg${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{LABELS[k]}{k === 'checks' && act ? ` (${act})` : ''}</button>
        ))}
      </div>

      {tab !== 'checks' && <p role="status">{say[tab]}</p>}
      {tab === 'hvac' && <>
        <Table caption="Heat gain and units by room" head={['Room', 'Heat gain', 'Per m²', 'Supply air', 'Fresh air', 'Unit', 'Breeze']} rows={h.rooms.filter((r) => r.conditioned || r.natural).slice(0, 60).map((r) => [r.name, r.conditioned ? `${fmtNum(r.totalW / 1000)} kW` : '–', r.conditioned ? `${fmtNum(r.wPerM2, 0)} W` : '–', r.conditioned ? `${fmtNum(r.supplyLps, 0)} L/s` : '–', `${fmtNum(r.freshLps, 0)} L/s`, r.ac.length ? r.ac.map((a) => `${a.units > 1 ? `${a.units} × ` : ''}${btu(a.btu)}`).join(' + ') : 'Fan', r.natural ? (r.natural.cross ? 'Two sides' : r.natural.ok ? 'One side' : 'Weak') : '–'])} />
        <Table caption="Extract ventilation" head={['Extract', 'How many', 'Each', 'Duct']} rows={h.extract.map((x) => [x.what, x.qty, `${fmtNum(x.lps, 0)} L/s`, `${x.ductMm} mm`])} />
        <Table caption="Air ducts" head={['Duct', 'Air', 'Round', 'Rectangular']} rows={h.ducts.map((x) => [`${x.qty > 1 ? `${x.qty} × ` : ''}${x.serves}`, `${fmtNum(x.lps, 0)} L/s`, `${x.roundMm} mm`, `${x.rectMm[0]} × ${x.rectMm[1]} mm`])} />
        <p className="small">{h.outdoor.note} {h.condensate}</p>
        <Working calc={e.hvac} />
      </>}
      {tab === 'electrical' && <>
        <Table caption="Circuits" head={['Circuit', 'Board', 'Load', 'Breaker', 'Cable', 'Voltage drop', 'RCD']} rows={el.circuits.map((c) => [c.name, c.board, `${fmtNum(c.loadW / 1000)} kW`, `${c.breakerA} A${c.phases === 3 ? ' (3-phase)' : ''}`, `${c.mm2} mm²${c.ring ? ' ring' : ''}`, `${fmtNum(c.dropPct)}%`, c.rcd ? 'Yes' : 'No'])} />
        <Table caption="Lighting and sockets by room" head={['Room', 'Light', 'Fittings', 'Sockets']} rows={el.rooms.slice(0, 60).map((r) => [r.name, `${r.lux} lux`, `${r.fittings} × ${r.fitting}`, r.sockets])} />
        <Table caption="Distribution boards" head={['Board', 'Where', 'Ways', 'Main']} rows={el.boards.map((b) => [`${b.qty > 1 ? `${b.qty} × ` : ''}${b.name}`, b.position, b.ways, `${b.mainA} A, ${b.feederMm2} mm²`])} />
        <p className="small">{el.earthing.notes.join(' ')} {el.standby}</p>
        <Working calc={e.electrical} />
      </>}
      {tab === 'plumbing' && <>
        <Table caption="Water pipes" head={['Pipe', 'Flow', 'Size', 'Speed']} rows={p.pipes.map((x) => [`${x.qty > 1 ? `${x.qty} × ` : ''}${x.what}`, `${fmtNum(x.lps, 2)} L/s`, `${x.mm} mm`, `${fmtNum(x.speedMs)} m/s`])} />
        <Table caption="Pressure by floor" head={['Floor', 'Height below the tank', 'Left at the tap', 'Enough?']} rows={p.heads.map((x) => [floor(x.storey), `${fmtNum(x.staticM)} m`, `${fmtNum(x.residualM)} m`, x.ok ? 'Yes' : 'Needs boosting'])} />
        <Working calc={e.plumbing} />
      </>}
      {tab === 'drainage' && <>
        <Table caption="Soil stacks" head={['Stack', 'Serves', 'Pipe', 'Vent']} rows={d.stacks.map((x) => [x.id, x.rooms.slice(0, 5).join(', '), `${x.mm} mm`, x.ventMm ? `${x.ventMm} mm` : 'Top of the stack'])} />
        <Table caption="Branch pipes" head={['Fixture', 'Pipe', 'Fall']} rows={d.branches.map((x) => [x.fixture, `${x.mm} mm`, x.fall])} />
        <Table caption="Rainwater" head={['Roof', 'Area', 'Flow', 'Downpipes']} rows={d.storm.blocks.map((x) => [x.name, `${fmtNum(x.m2, 0)} m²`, `${fmtNum(x.lps)} L/s`, x.downpipes])} />
        <Working calc={e.drainage} />
      </>}
      {tab === 'fire' && <>
        <Table caption="Escape by floor" head={['Floor', 'People', 'Stairs', 'Furthest walk', 'Result']} rows={f.floors.map((x) => [floor(x.storey), x.people, `${x.stairs} of ${x.stairsNeeded}`, `${fmtNum(x.travelM, 0)} m (aim for ${fmtNum(x.limitM, 0)} m)`, x.ok ? 'Passes' : 'Needs work'])} />
        <p className="small">{f.alarm}</p>
        <ul className="small">{f.separation.map((x) => <li key={x}>{x}</li>)}</ul>
        <Working calc={e.fire} />
      </>}
      {tab === 'structure' && <>
        <Table caption="Structure" head={['Part', 'Concept size']} rows={[
          ['Slab', s.slab.kind === 'none' ? 'Ground slab only' : `${s.slab.kind}, ${s.slab.thicknessMm} mm for ${fmtNum(s.slab.spanM)} m`], ['Beams', s.slab.kind === 'none' ? 'Ring beam' : `${s.beams.depthMm} × ${s.beams.widthMm} mm for ${fmtNum(s.beams.spanM)} m`],
          ['Columns', `${s.columnCount}, about ${s.columns.sizeMm} mm (${fmtNum(s.columns.worstLoadKn, 0)} kN on the heaviest)`], ['Foundation', `${s.foundation.kind}${s.foundation.widthM ? `, about ${fmtNum(s.foundation.widthM)} m wide` : ''}. ${s.foundation.note}`],
          ['Roof', `${s.roof.kind}, ${fmtNum(s.roof.spanM)} m span`], ['Concrete and steel', `${fmtNum(s.quantities.concreteM3, 0)} m³ and ${fmtNum(s.quantities.steelKg, 0)} kg, indicative`],
        ]} />
        <p className="small">{s.lateral}</p>
        <Working calc={e.structure} />
      </>}
      {tab === 'checks' && (e.coordination.length ? (
        <ul className="plain stack-sm">
          {[...e.coordination].sort((a, b) => ['action', 'warn', 'info'].indexOf(a.level) - ['action', 'warn', 'info'].indexOf(b.level)).map((c) => (
            <li key={c.topic + c.text} className="row small">
              {c.level === 'action' ? <TriangleAlert size={16} aria-hidden="true" /> : c.level === 'warn' ? <CircleAlert size={16} aria-hidden="true" /> : <Info size={16} aria-hidden="true" />}
              <span><span className="sr-only">{c.level === 'action' ? 'Act on this: ' : c.level === 'warn' ? 'Watch: ' : 'Note: '}</span><strong>{c.topic}.</strong> {c.text}</span>
            </li>
          ))}
        </ul>
      ) : <p>No clashes found between the rooms, the services and the structure.</p>)}
    </section>
  );
}
