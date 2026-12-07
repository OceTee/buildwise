/** Where a building may stand: the building lines, the ground the person chose, and room sizes scaled to it. */

import { isHouse } from '../building';
import { r2, r3 } from '../num';
import { parkingDepthFor } from '../parking';
import { normaliseBrief } from './brief';
import { programme, type Item } from './programme';
import { DEFAULT_DESIGN_CONFIG, HABITABLE, type DesignBrief, type DesignConfig, type Plot, type Rect, type RoomKind } from './types';

/** The land that may be built on, inside the setbacks. */
export function buildingLines(plot: Plot, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Rect {
  const sb = cfg.setbacksM;
  return { x: sb.side, y: sb.front, w: plot.widthM - 2 * sb.side, d: plot.depthM - sb.front - sb.rear };
}
/** The rules with room sizes (and halls in proportion) scaled to the ground the person chose, never under the minimums. */
export function sizedConfig(plot: Plot, brief: DesignBrief, cfg: DesignConfig, fill = 1): DesignConfig {
  if (cfg.sizeScale !== undefined || !isHouse(brief.type)) return cfg;
  // Without a chosen area, the rooms follow the brief's own room scale (a floor-area range, a resize, the ladder).
  if (!brief.site) return brief.roomScale ? scaleRooms(cfg, brief.roomScale) : cfg;
  const zone = siteFrame(plot, brief, cfg).envelope; if (zone.w < 4 || zone.d < 4) return cfg;
  // What the programme takes on its largest floor, with walls, halls and the stair.
  const floorArea = (f: { front: Item[]; rear: Item[] }) =>
    [...f.front, ...f.rear].reduce((s, i) => s + (i.fixedW ? i.fixedW * cfg.stair.minRunM : i.target), 0);
  const natural = Math.max(...programme(cfg, brief).map(floorArea)) * 1.24;
  const k = Math.min(2.6, Math.max(0.6, ((zone.w * zone.d * 0.8) / natural) * fill * (brief.roomScale ?? 1)));
  return Math.abs(k - 1) < 0.04 ? { ...cfg, sizeScale: 1 } : scaleRooms(cfg, k);
}

/** The rules with every room `k` times its usual size (never under its minimum); halls grow a little with them. */
export function scaleRooms(cfg: DesignConfig, k: number): DesignConfig {
  const s = k > 1 ? Math.sqrt(k) : 1;
  const rooms = Object.fromEntries(Object.entries(cfg.rooms).map(([kind, r]) => {
    const f = HABITABLE.has(kind as RoomKind) || kind === 'kitchen' ? k : Math.min(k, 1.25);
    return [kind, { ...r, targetM2: Math.max(r.minM2, r2(r.targetM2 * f)) }];
  })) as DesignConfig['rooms'];
  return {
    ...cfg, rooms, sizeScale: r3(s), maxHouseHallM: r2(cfg.maxHouseHallM * Math.min(s, 1.35)), maxHousePassageM: r2(cfg.maxHousePassageM * Math.min(s, 1.25)),
  };
}

/** The buildable area inside the setbacks, and where the house can start once the parking in front is kept clear. */
export function siteFrame(plot: Plot, brief: DesignBrief, cfg: DesignConfig) {
  const envelope = buildingLines(plot, cfg);
  // Room kept in front for the cars when they park there (or a row by the gate holds them).
  const pos = brief.parkingPosition ?? 'auto';
  const front = pos === 'front' || pos === 'under' || (pos === 'auto' && brief.parking <= 4);
  const parkDepth = !brief.parking || !front ? 0
    : brief.parking <= 2 ? cfg.parking.depthM + 0.5 : parkingDepthFor(brief.parking, envelope.w, cfg.parking);
  // The building lines cut to the box from (x0, y0) to (x1, y1).
  const clip = (x0: number, y0: number, x1: number, y1: number): Rect => {
    const x = r2(Math.max(envelope.x, x0)), y = r2(Math.max(envelope.y, y0));
    return { x, y, w: r2(Math.min(envelope.x + envelope.w, x1) - x), d: r2(Math.min(envelope.y + envelope.d, y1) - y) };
  };
  if (brief.region && !brief.site) {
    // A marked region: the building stands within its bounds (the `region` check keeps it inside); cars park in front.
    const xs = brief.region.map((p) => p[0]), ys = brief.region.map((p) => p[1]);
    const zone = clip(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    return { envelope: zone, fy0: r2(Math.max(zone.y, parkDepth)) };
  }
  if (brief.site) {
    // Chosen ground: the building stays inside it; cars park on what is left.
    const { x, y, w, d } = brief.site;
    const zone = clip(x, y, x + w, y + d);
    return { envelope: zone, fy0: zone.y };
  }
  return { envelope, fy0: r2(Math.max(envelope.y, parkDepth)) };
}

/** The buildable area inside the setbacks, and the front depth kept for parking. */
export function siteLimits(
  plot: Plot, brief: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG,
): { envelope: Rect; forecourtY: number } {
  const { envelope, fy0 } = siteFrame(plot, normaliseBrief(brief), cfg);
  return { envelope, forecourtY: fy0 };
}
