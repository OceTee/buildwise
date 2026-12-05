'use client';
import { useEffect, useState } from 'react';
import { BUILDING_TYPES, PARKING_POSITIONS, HOME_ROOMS, HOME_ROOM_GROUPS, HOME_ROOM_KEYS, askFor, askedRooms, isHouse, needsLift, roomCount, suggestedParking, FEATURES, type DesignBrief, type DesignConfig, type FeatureKey, type FitAdvice, type ParkingPosition, type HomeRoomGroup, type Plot } from '@bw/domain';
import { engine } from '@/lib/engine';

export function Stepper({ id, label, value, min, max, step = 1, format, hint, onChange }: {
  id: string; label: string; value: number; min: number; max: number; step?: number; format?: (n: number) => string; hint?: string; onChange: (n: number) => void;
}) {
  return (
    <div className="field stepper" title={hint}>
      <span id={id} className="label">{label}</span>
      <div role="group" aria-labelledby={id}>
        <button type="button" className="btn btn-small" aria-label={`Fewer: ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>−</button>
        <output aria-live="polite">{format ? format(value) : value}</output>
        <button type="button" className="btn btn-small" aria-label={`More: ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>+</button>
      </div>
    </div>
  );
}

/** The rooms, in plain sight: how big the building is, and for a home which rooms and how many of each. */
export function RoomPicker({ brief, setBrief }: { brief: DesignBrief; setBrief: (patch: Partial<DesignBrief>) => void }) {
  const info = BUILDING_TYPES[brief.type]; const house = isHouse(brief.type); const units = info.units;
  const toggle = (f: FeatureKey) => setBrief({ features: brief.features.includes(f) ? brief.features.filter((x) => x !== f) : [...brief.features, f] });
  const extras = info.features.filter((f) => !house || f === 'lift');
  const asked = askedRooms(brief).length;
  return (
    <section className="card stack room-picker" aria-labelledby="rooms-h">
      <div>
        <h2 id="rooms-h">{house ? 'Choose your rooms' : 'Choose the size and rooms'}</h2>
        {house && <p className="small muted" role="status">{brief.bedrooms} bedroom{brief.bedrooms === 1 ? '' : 's'}{asked ? ` and ${asked} extra room${asked === 1 ? '' : 's'}` : ''}. Every design has all of them.</p>}
      </div>
      <div className="brief-grid">
        {info.bedrooms && <Stepper id="st-bed" label={info.bedrooms.label} value={brief.bedrooms} min={info.bedrooms.min} max={info.bedrooms.max} onChange={(n) => setBrief({ bedrooms: n })} />}
        {info.storeys.max > info.storeys.min && (
          <Stepper id="st-storeys" label="Storeys" value={brief.storeys} min={info.storeys.min} max={info.storeys.max}
            format={(n) => (n === 1 ? '1 (ground only)' : `${n} (G+${n - 1})`)} onChange={(n) => setBrief({ storeys: n })} />
        )}
        {units && (units.max > 24
          ? (
            <div className="field">
              <label htmlFor="units" className="label">{units.label}: <strong>{brief.units.toLocaleString('en')}</strong></label>
              <input id="units" type="range" min={units.min} max={units.max} step={units.step} value={brief.units} onChange={(e) => setBrief({ units: Number(e.target.value) })} />
            </div>
          )
          : <Stepper id="st-units" label={units.label} value={brief.units} min={units.min} max={units.max} step={units.step} onChange={(n) => setBrief({ units: n })} />)}
        {house && <Stepper id="st-bath" label="Shared bathrooms" value={brief.bathrooms} min={brief.allEnsuite || (brief.ensuite && brief.bedrooms === 1) ? 0 : 1} max={4} onChange={(n) => setBrief({ bathrooms: n })} />}
        <Stepper id="st-park" label="Cars to park" value={brief.parking} min={0} max={house ? 20 : 500} step={brief.parking >= 20 && !house ? 10 : 1} onChange={(n) => setBrief({ parking: n })} />
      </div>
      {brief.parking > 0 && (
        <div className="field">
          <label htmlFor="park-pos" className="label">Where the cars park</label>
          <select id="park-pos" value={brief.parkingPosition ?? 'auto'} onChange={(e) => setBrief({ parkingPosition: e.target.value as ParkingPosition })}>
            {PARKING_POSITIONS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </div>
      )}
      {!house && brief.parking !== suggestedParking(brief.type, brief.storeys, brief.units) && (
        <p className="small muted">Planning offices often ask for about {suggestedParking(brief.type, brief.storeys, brief.units)} spaces for this. <button type="button" className="btn btn-small btn-ghost" onClick={() => setBrief({ parking: suggestedParking(brief.type, brief.storeys, brief.units) })}>Use that</button></p>
      )}
      {house && (
        <div className="brief-grid">
          <fieldset className="field">
            <legend className="label">Kitchen</legend>
            <div className="segs">
              {([['closed', false, 'Open to living and dining'], ['open', false, 'All one room'], ['closed', true, 'Behind its own walls']] as const).map(([kitchen, walls, l]) => { const on = brief.kitchen === kitchen && !!brief.kitchenWalls === walls; return <label key={l} className={`seg${on ? ' on' : ''}`}><input type="radio" name="kitchen" checked={on} onChange={() => setBrief({ kitchen, kitchenWalls: walls })} />{l}</label>; })}
            </div>
          </fieldset>
          <fieldset className="field checks">
            <legend className="label">Bathrooms and outside</legend>
            {([['allEnsuite', 'A toilet for every bedroom'], ['ensuite', 'Ensuite for the master bedroom'], ['guestWc', 'Guest toilet'], ['bq', "Boys' quarters (detached, at the back)"]] as const).map(([key, l]) => (
              <label key={key} className="check"><input type="checkbox" checked={brief[key]} onChange={(e) => setBrief({ [key]: e.target.checked })} /> {l}</label>
            ))}
          </fieldset>
        </div>
      )}
      {house && (Object.keys(HOME_ROOM_GROUPS) as HomeRoomGroup[]).map((g) => (
        <fieldset key={g} className="room-group">
          <legend className="label">{HOME_ROOM_GROUPS[g]}</legend>
          <div className="room-list">
            {HOME_ROOM_KEYS.filter((k) => HOME_ROOMS[k].group === g).map((k) => {
              const n = roomCount(brief, k); const r = HOME_ROOMS[k];
              return <div key={k} className={`room-row${n ? ' on' : ''}`}><Stepper id={`rm-${k}`} label={r.label} hint={r.blurb} value={n} min={0} max={r.max} onChange={(x) => setBrief(askFor(brief, k, x))} />{n > 0 && <span className="small muted">{r.blurb}</span>}</div>;
            })}
          </div>
        </fieldset>
      ))}
      {!house && info.bedrooms && brief.type !== 'terrace' && (
        <fieldset className="room-group">
          <legend className="label">In each flat</legend>
          <div className="room-list">
            <div className={`room-row${roomCount(brief, 'study') ? ' on' : ''}`}><Stepper id="rm-study" label="Study or home office" value={roomCount(brief, 'study')} min={0} max={2} onChange={(n) => setBrief(askFor(brief, 'study', n))} /></div>
            <div className="field checks">
              {([['allEnsuite', 'A toilet for every bedroom'], ['ensuite', 'Ensuite for the master bedroom'], ['guestWc', 'Guest toilet'], ['store', 'Store']] as const).map(([key, l]) => <label key={key} className="check"><input type="checkbox" checked={brief[key]} onChange={(e) => setBrief({ [key]: e.target.checked })} /> {l}</label>)}
              <label className="check"><input type="checkbox" checked={brief.kitchen === 'open'} onChange={(e) => setBrief({ kitchen: e.target.checked ? 'open' : 'closed' })} /> Kitchen in one room with living and dining</label>
              <label className="check"><input type="checkbox" checked={!!brief.kitchenWalls} onChange={(e) => setBrief({ kitchenWalls: e.target.checked, ...(e.target.checked ? { kitchen: 'closed' as const } : {}) })} /> Kitchen behind its own walls</label>
            </div>
          </div>
        </fieldset>
      )}
      {extras.length > 0 && (
        <fieldset className="field">
          <legend className="label">Extras</legend>
          <div className="chips">
            {extras.map((f) => {
              // A building this tall gets a lift whatever is chosen: show it as included.
              const auto = f === 'lift' && !brief.features.includes('lift') && needsLift(brief.type, brief.storeys, []);
              return auto
                ? <span key={f} className="chip on" title="Added automatically for this height">{FEATURES[f].label} · included</span>
                : <button key={f} type="button" className={`chip${brief.features.includes(f) ? ' on' : ''}`} aria-pressed={brief.features.includes(f)} title={FEATURES[f].blurb} onClick={() => toggle(f)}>{FEATURES[f].label}</button>;
            })}
          </div>
        </fieldset>
      )}
    </section>
  );
}

/** When the wish list does not fit: the smallest changes that do, each a button. Worked out away from the page. */
export function FitHelp({ plot, brief, cfg, setBrief }: { plot: Plot; brief: DesignBrief; cfg: DesignConfig; setBrief: (patch: Partial<DesignBrief>) => void }) {
  const [advice, setAdvice] = useState<FitAdvice[] | null>(null);
  useEffect(() => {
    let live = true; setAdvice(null);
    const t = window.setTimeout(() => void engine('advise', { plot, brief, cfg }).then((a) => { if (live) setAdvice(a); }).catch(() => undefined), 500);
    return () => { live = false; window.clearTimeout(t); };
  }, [plot, brief, cfg]);
  return (
    <div className="notice small" role="status">
      <strong>These rooms do not all fit this land.</strong> {advice === null ? 'Looking for what would…' : advice.length ? 'Any one of these does:' : 'Try fewer rooms, more storeys or a larger plot.'}
      {!!advice?.length && <div className="chips" style={{ marginTop: '.4rem' }}>{advice.map((a) => <button key={a.label} type="button" className="chip" onClick={() => setBrief(a.patch)}>{a.label}</button>)}</div>}
    </div>
  );
}
