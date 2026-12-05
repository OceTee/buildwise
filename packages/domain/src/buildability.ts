import data from './config/buildability.json' with { type: 'json' };

/**
 * The buildability and MEP numbers (brief 5.6, 5.9, 5.10) in one reviewable file, `config/buildability.json`. Every
 * value starts unverified; an engineer signs a value off by setting `verified`, `reviewedBy` and `reviewedAt` there.
 * The checkers read values through `bval`; the launch-gate page lists what is still unverified (`configRegister`).
 */
export interface ConfigValue { value: number | boolean | string; unit?: string; verified: boolean; source: string; reviewedBy?: string; reviewedAt?: string }
export type BuildabilitySection = keyof typeof data.sections;

const SECTIONS = data.sections as unknown as Record<BuildabilitySection, Record<string, ConfigValue>>;

/** Which engineer reviews each section before launch. */
export const SECTION_REVIEWER: Record<BuildabilitySection, 'structural' | 'mep'> = {
  structure: 'structural', circulation: 'structural', light: 'structural', wet: 'mep', roof: 'structural', escape: 'structural', parking: 'structural', mep: 'mep',
};

export function bval<T extends number | boolean = number>(section: BuildabilitySection, key: string): T {
  const v = SECTIONS[section]?.[key];
  if (!v) throw new Error(`No buildability value ${section}.${key}`);
  return v.value as T;
}

/** Every config value, flat, with whether an engineer has signed it off. */
export function configRegister(): { path: string; section: BuildabilitySection; reviewer: 'structural' | 'mep'; value: ConfigValue['value']; unit: string | null; verified: boolean; source: string; reviewedBy: string | null; reviewedAt: string | null }[] {
  return (Object.keys(SECTIONS) as BuildabilitySection[]).flatMap((section) => Object.entries(SECTIONS[section]).map(([key, v]) => ({
    path: `${section}.${key}`, section, reviewer: SECTION_REVIEWER[section], value: v.value, unit: v.unit ?? null,
    verified: v.verified === true && !!v.reviewedBy && !!v.reviewedAt, source: v.source, reviewedBy: v.reviewedBy ?? null, reviewedAt: v.reviewedAt ?? null,
  })));
}

/** The honest line every design, drawing and materials list carries until engineers have signed the numbers off. */
export const CONCEPT_NOTICE = 'Concept for planning only. Not yet checked by an engineer. Do not build from it.';
