import { designPage, fitAdvice, generateDesigns, readPlan, type PlanBitmap, isHouse, remixGallery, tryHouseRequest, tryRoomRequest, type Design, type DesignBrief, type DesignConfig, type DesignEdit, type HouseRequest, type Plot, type RoomChange, type RoomRequest } from '@bw/domain';

/** The slow parts of designing, run away from the page (see `engine.ts`). Everything in and out is plain data. */
export const TASKS = {
  /** A page of options: the brief's floor-area range applied and, when too few fit, the fallback ladder (`designPage`). */
  gallery: (a: { plot: Plot; brief: DesignBrief; prefs: Parameters<typeof remixGallery>[2]; opts: Parameters<typeof remixGallery>[3] }, progress?: (p: unknown) => void) => designPage(a.plot, a.brief, a.prefs, { ...a.opts, ...(progress ? { onProgress: progress } : {}) }),
  fit: (a: { plot: Plot; brief: DesignBrief; cfg: DesignConfig }): Design | null => (isHouse(a.brief.type) && a.brief.storeys <= 3
    ? designPage(a.plot, a.brief, {}, { seed: 11, count: 1, budget: 700, cfg: a.cfg, ladder: false }).options[0]?.design ?? null
    : generateDesigns(a.plot, a.brief, a.cfg).designs[0] ?? null),
  rooms: (a: { base: Design; edits: DesignEdit[]; requests: RoomRequest[]; cfg: DesignConfig }): RoomChange[] => {
    let now = a.edits;
    return a.requests.map((q) => { const c = tryRoomRequest(a.base, now, q, a.cfg); if (c.ok) now = [...now, ...c.edits]; return c; });
  },
  advise: (a: { plot: Plot; brief: DesignBrief; cfg: DesignConfig }) => fitAdvice(a.plot, a.brief, a.cfg),
  /** Reads an uploaded plan drawing into walls, doors and windows (no AI). */
  plan: (a: { bitmap: PlanBitmap; given?: { scale: number; from: 'drawing' | 'measured' } }) => readPlan(a.bitmap, a.given),
  house: (a: { base: Design; edits: DesignEdit[]; request: HouseRequest; cfg: DesignConfig }): RoomChange[] => [tryHouseRequest(a.base, a.edits, a.request, a.cfg)],
};
export type Tasks = typeof TASKS;
export type TaskName = keyof Tasks;
