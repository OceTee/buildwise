/**
 * What things are made of. Reference values for ordinary building and natural materials (textbook and code figures,
 * rounded): mechanical, frictional, thermal and optical. They are reference values, never measurements of a person's own
 * materials; everything built from them is marked `calculated` (a known size × a reference density) or `estimated`.
 */
export type Origin = 'natural' | 'manufactured' | 'modified_natural' | 'hybrid';
export interface Matter {
  label: string; origin: Origin; state: 'solid' | 'liquid' | 'gas' | 'mixed';
  /** kg/m³ of the material itself (no voids). */
  density: number;
  friction: { static: number; dynamic: number; rolling: number }; restitution: number;
  /** Mohs for minerals and metals; null for soft materials. */
  hardnessMohs: number | null;
  mech: { youngGPa: number | null; poisson: number | null; yieldMPa: number | null; compressiveMPa: number | null; tensileMPa: number | null; shearMPa: number | null; expansionPerK: number | null };
  look: { colour: string; roughness: number; metalness: number; ior: number; transmission: number; subsurface: number };
  /** What water does to it: how much it darkens (0 to 1), how much smoother it gets, and how much of its grip it keeps. */
  wet: { darken: number; smooth: number; grip: number; absorbs: number };
}
const m = (label: string, origin: Origin, density: number, f: [number, number, number], e: number, mohs: number | null, mech: [number | null, number | null, number | null, number | null, number | null, number | null, number | null], look: [string, number, number, number, number?, number?], wet: [number, number, number, number], state: Matter['state'] = 'solid'): Matter => ({
  label, origin, state, density, friction: { static: f[0], dynamic: f[1], rolling: f[2] }, restitution: e, hardnessMohs: mohs,
  mech: { youngGPa: mech[0], poisson: mech[1], yieldMPa: mech[2], compressiveMPa: mech[3], tensileMPa: mech[4], shearMPa: mech[5], expansionPerK: mech[6] },
  look: { colour: look[0], roughness: look[1], metalness: look[2], ior: look[3], transmission: look[4] ?? 0, subsurface: look[5] ?? 0 }, wet: { darken: wet[0], smooth: wet[1], grip: wet[2], absorbs: wet[3] },
});
export const MATTER = {
  concrete: m('Reinforced concrete (C25)', 'manufactured', 2450, [0.62, 0.55, 0.012], 0.2, 6, [30, 0.2, null, 25, 2.5, 4, 1.0e-5], ['#9c9b96', 0.84, 0, 1.55], [0.28, 0.3, 0.75, 0.06]),
  sandcrete: m('Sandcrete block', 'manufactured', 2000, [0.65, 0.58, 0.015], 0.18, 5, [12, 0.2, null, 3.5, 0.4, 0.5, 1.0e-5], ['#b0aca2', 0.95, 0, 1.5], [0.35, 0.2, 0.8, 0.12]),
  render: m('Cement render and paint', 'manufactured', 1900, [0.6, 0.52, 0.014], 0.2, 4, [15, 0.2, null, 6, 0.6, 1, 1.0e-5], ['#f3f0e8', 0.92, 0, 1.5], [0.16, 0.3, 0.75, 0.05]),
  stone: m('Natural stone', 'natural', 2600, [0.62, 0.54, 0.012], 0.3, 6, [50, 0.25, null, 100, 8, 14, 8e-6], ['#a8977a', 0.88, 0, 1.55], [0.3, 0.35, 0.7, 0.02]),
  brick: m('Fired clay brick', 'manufactured', 1900, [0.65, 0.56, 0.014], 0.25, 4, [14, 0.2, null, 15, 1.5, 2.5, 6e-6], ['#9a4f34', 0.9, 0, 1.52], [0.35, 0.25, 0.78, 0.14]),
  hardwood: m('Hardwood', 'modified_natural', 750, [0.48, 0.38, 0.01], 0.45, 3, [12, 0.35, 45, 45, 90, 10, 5e-6], ['#8a5a37', 0.6, 0, 1.53], [0.3, 0.3, 0.7, 0.12]),
  board: m('MDF and plywood', 'modified_natural', 700, [0.45, 0.36, 0.01], 0.4, 2, [4, 0.3, 18, 20, 18, 4, 1.2e-5], ['#b58a5c', 0.6, 0, 1.5], [0.3, 0.2, 0.75, 0.25]),
  steel: m('Structural steel', 'manufactured', 7850, [0.5, 0.42, 0.002], 0.6, 4.5, [205, 0.3, 275, 275, 430, 165, 1.2e-5], ['#b9bcc0', 0.35, 0.9, 2.5], [0.06, 0.2, 0.7, 0]),
  aluminium: m('Aluminium', 'manufactured', 2700, [0.45, 0.4, 0.003], 0.55, 2.8, [70, 0.33, 160, 160, 215, 125, 2.3e-5], ['#c2c6ca', 0.4, 0.8, 1.45], [0.05, 0.25, 0.7, 0]),
  copper: m('Copper', 'manufactured', 8960, [0.5, 0.4, 0.004], 0.5, 3, [117, 0.34, 70, 70, 220, 42, 1.7e-5], ['#b87333', 0.35, 1, 1.1], [0.05, 0.2, 0.7, 0]),
  glass: m('Float glass', 'manufactured', 2500, [0.4, 0.35, 0.002], 0.65, 5.5, [70, 0.22, null, 1000, 45, 30, 9e-6], ['#c4d6d6', 0.03, 0, 1.52, 0.92], [0.0, 0.1, 0.55, 0]),
  ceramic: m('Glazed ceramic', 'manufactured', 2300, [0.42, 0.36, 0.004], 0.4, 7, [70, 0.22, null, 300, 35, 30, 6e-6], ['#f3f4f2', 0.12, 0, 1.54], [0.02, 0.2, 0.5, 0.005]),
  pvc: m('uPVC', 'manufactured', 1400, [0.4, 0.32, 0.006], 0.45, null, [3, 0.4, 50, 55, 50, 30, 7e-5], ['#e8e8e6', 0.45, 0, 1.53], [0.02, 0.3, 0.6, 0]),
  hdpe: m('Polyethylene', 'manufactured', 950, [0.35, 0.28, 0.006], 0.5, null, [1, 0.42, 25, 20, 25, 15, 1.5e-4], ['#24445e', 0.5, 0, 1.54], [0.02, 0.3, 0.6, 0]),
  plastic: m('ABS plastic', 'manufactured', 1050, [0.4, 0.33, 0.006], 0.5, null, [2.3, 0.38, 40, 50, 42, 25, 9e-5], ['#f2f2f0', 0.5, 0, 1.53], [0.02, 0.3, 0.6, 0]),
  rubber: m('Rubber', 'manufactured', 1150, [0.9, 0.75, 0.02], 0.8, null, [0.01, 0.49, 10, 10, 15, 5, 2e-4], ['#26272a', 0.85, 0, 1.52], [0.08, 0.3, 0.55, 0]),
  foam: m('Upholstery foam', 'manufactured', 32, [0.6, 0.5, 0.05], 0.1, null, [0.0001, 0.3, 0.01, 0.01, 0.12, 0.05, 1e-4], ['#d6c6ae', 0.95, 0, 1.4], [0.35, 0.1, 0.8, 0.9]),
  fabric: m('Cotton and linen cloth', 'modified_natural', 450, [0.55, 0.45, 0.03], 0.05, null, [0.3, 0.3, 10, null, 40, null, 1e-5], ['#d6c6ae', 0.95, 0, 1.5, 0, 0.2], [0.4, 0.1, 0.85, 0.8]),
  gypsum: m('Ceiling board', 'manufactured', 800, [0.5, 0.42, 0.01], 0.15, 2, [2.5, 0.25, null, 8, 1.5, 2, 1.6e-5], ['#f6f4ef', 0.95, 0, 1.52], [0.35, 0.1, 0.8, 0.4]),
  electronics: m('Appliance (steel, plastic and parts)', 'manufactured', 420, [0.45, 0.36, 0.01], 0.3, null, [null, null, null, null, null, null, null], ['#d9dcdf', 0.45, 0.2, 1.5], [0.03, 0.3, 0.65, 0]),
  battery: m('Lithium battery pack', 'manufactured', 2000, [0.45, 0.36, 0.01], 0.2, null, [null, null, null, null, null, null, null], ['#2d3338', 0.5, 0.2, 1.5], [0.03, 0.3, 0.65, 0]),
  paver: m('Concrete paving', 'manufactured', 2300, [0.68, 0.6, 0.013], 0.2, 6, [28, 0.2, null, 40, 3.5, 5, 1.0e-5], ['#b4a48d', 0.9, 0, 1.55], [0.35, 0.45, 0.7, 0.06]),
  asphalt: m('Asphalt', 'manufactured', 2350, [0.8, 0.68, 0.012], 0.15, null, [3, 0.35, null, 6, 1.5, 2, 2e-5], ['#4b4c4e', 0.95, 0, 1.6], [0.35, 0.55, 0.65, 0.03]),
  laterite: m('Laterite soil', 'natural', 1850, [0.55, 0.48, 0.05], 0.05, null, [0.05, 0.3, null, 0.2, 0, 0.06, null], ['#9a6a42', 1, 0, 1.5], [0.4, 0.3, 0.55, 0.35]),
  topsoil: m('Topsoil', 'natural', 1350, [0.5, 0.45, 0.08], 0.03, null, [0.02, 0.35, null, 0.08, 0, 0.03, null], ['#4a3829', 1, 0, 1.5], [0.45, 0.3, 0.5, 0.45]),
  gravel: m('Gravel', 'natural', 1650, [0.65, 0.58, 0.06], 0.1, 6, [null, null, null, null, 0, null, null], ['#aaa292', 1, 0, 1.55], [0.3, 0.4, 0.8, 0.05]),
  greenwood: m('Living wood', 'natural', 900, [0.55, 0.48, 0.02], 0.3, 2, [9, 0.35, 35, 30, 70, 8, 5e-6], ['#6d5540', 1, 0, 1.53], [0.35, 0.2, 0.75, 0.5]),
  leaf: m('Leaves', 'natural', 700, [0.45, 0.38, 0.05], 0.05, null, [0.02, 0.35, 1, null, 2, null, null], ['#7fa64a', 0.85, 0, 1.45, 0.15, 0.7], [0.08, 0.45, 0.7, 0.05]),
  grass: m('Grass', 'natural', 350, [0.4, 0.35, 0.09], 0.03, null, [0.01, 0.35, null, null, 1, null, null], ['#7ba04a', 1, 0, 1.45, 0.1, 0.5], [0.12, 0.35, 0.5, 0.3]),
  water: m('Water', 'natural', 998, [0, 0, 0], 0, null, [2.2, 0.5, null, null, 0, 0, 2.1e-4], ['#2f9fc4', 0.05, 0, 1.333, 0.95], [0, 0, 1, 0], 'liquid'),
  air: m('Air', 'natural', 1.16, [0, 0, 0], 0, null, [null, null, null, null, 0, 0, 3.4e-3], ['#ffffff', 1, 0, 1.0003, 1], [0, 0, 1, 0], 'gas'),
} as const satisfies Record<string, Matter>;
export type MatterKey = keyof typeof MATTER;
export const GRAVITY_MS2 = 9.80665;
