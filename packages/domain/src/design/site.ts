/** Where a building may stand: the building lines, the ground the person chose, and room sizes scaled to it. */

import { isHouse } from '../building';
import { round } from '../num';
import { parkingDepthFor } from '../parking';
import { normaliseBrief } from './brief';
import { programme } from './programme';
import { DEFAULT_DESIGN_CONFIG, HABITABLE, type DesignBrief, type DesignConfig, type Plot, type Rect, type RoomKind } from './types';

/** The land that may be built on, inside the setbacks. */
export function buildingLines(plot: Plot, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Rect {
  const sb = cfg.setbacksM; return { x: sb.side, y: sb.front, w: plot.widthM - 2 * sb.side, d: plot.depthM - sb.front - sb.rear };
}
/**
 * The rules with room sizes scaled to the ground the person chose: a larger area makes larger rooms (and halls in
 * proportion), a smaller one smaller rooms, never under the minimums. Without a chosen area nothing changes.
 */
export function sizedConfig(plot: Plot, brief: DesignBrief, cfg: DesignConfig, fill = 1): DesignConfig {
  if (cfg.sizeScale !== undefined || !isHouse(brief.type)) return cfg;
  // Without a chosen area, the rooms follow the brief's own room scale (a floor-area range, a resize, the ladder).
  if (!brief.site) return brief.roomScale ? scaleRooms(cfg, brief.roomScale) : cfg;
  const zone = siteFrame(plot, brief, cfg).envelope; if (zone.w < 4 || zone.d < 4) return cfg;
  // What the programme takes on its largest floor, with walls, halls and the stair.
  const natural = Math.max(...programme(cfg, brief).map((f) => [...f.front, ...f.rear].reduce((s, i) => s + (i.fixedW ? i.fixedW * cfg.stair.minRunM : i.target), 0))) * 1.24;
  const k = Math.min(2.6, Math.max(0.6, ((zone.w * zone.d * 0.8) / natural) * fill * (brief.roomScale ?? 1))); if (Math.abs(k - 1) < 0.04) return { ...cfg, sizeScale: 1 };
  return scaleRooms(cfg, k);
}

/** The rules with every room `k` times its usual size (never under its minimum); halls grow a little with them. */
export function scaleRooms(cfg: DesignConfig, k: number): DesignConfig {
  const s = k > 1 ? Math.sqrt(k) : 1;
  const rooms = Object.fromEntries(Object.entries(cfg.rooms).map(([kind, r]) => { const f = HABITABLE.has(kind as RoomKind) || kind === 'kitchen' ? k : Math.min(k, 1.25); return [kind, { ...r, targetM2: Math.max(r.minM2, round(r.targetM2 * f, 2)) }]; })) as DesignConfig['rooms'];
  return { ...cfg, rooms, sizeScale: round(s, 3), maxHouseHallM: round(cfg.maxHouseHallM * Math.min(s, 1.35), 2), maxHousePassageM: round(cfg.maxHousePassageM * Math.min(s, 1.25), 2) };
}

export function siteFrame(plot: Plot, brief: DesignBrief, cfg: DesignConfig) {
  const envelope = buildingLines(plot, cfg);
  // Room kept in front for the cars when they park there (or Kọ́léNest decides and a row by the gate holds them).
  const pos = brief.parkingPosition ?? 'auto';
  const front = pos === 'front' || pos === 'under' || (pos === 'auto' && brief.parking <= 4);
  const parkDepth = !brief.parking || !front ? 0 : brief.parking <= 2 ? cfg.parking.depthM + 0.5 : parkingDepthFor(brief.parking, envelope.w, cfg.parking);
  if (brief.region && !brief.site) {
    // The person marked a region: the building is placed within its bounds (and the building lines) and must stay inside
    // the region itself (the `region` check); cars park in front of it, or on what is left.
    const xs = brief.region.map((p) => p[0]), ys = brief.region.map((p) => p[1]);
    const x = round(Math.max(envelope.x, Math.min(...xs)), 2), y = round(Math.max(envelope.y, Math.min(...ys)), 2);
    const zone = { x, y, w: round(Math.min(envelope.x + envelope.w, Math.max(...xs)) - x, 2), d: round(Math.min(envelope.y + envelope.d, Math.max(...ys)) - y, 2) };
    return { envelope: zone, fy0: round(Math.max(zone.y, parkDepth), 2) };
  }
  if (brief.site) {
    // The person chose the ground: the building stays inside it (and the building lines); cars park on what is left.
    const z = brief.site; const x = round(Math.max(envelope.x, z.x), 2), y = round(Math.max(envelope.y, z.y), 2);
    const zone = { x, y, w: round(Math.min(envelope.x + envelope.w, z.x + z.w) - x, 2), d: round(Math.min(envelope.y + envelope.d, z.y + z.d) - y, 2) };
    return { envelope: zone, fy0: zone.y };
  }
  return { envelope, fy0: round(Math.max(envelope.y, parkDepth), 2) };
}

/** The buildable area inside the setbacks, and the front depth kept for parking. */
export function siteLimits(plot: Plot, brief: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): { envelope: Rect; forecourtY: number } {
  const f = siteFrame(plot, normaliseBrief(brief), cfg);
  return { envelope: f.envelope, forecourtY: f.fy0 };
}
