import { describe, expect, it } from 'vitest';
import { bval, configRegister, CONCEPT_NOTICE } from '../src/buildability';

describe('buildability config', () => {
  it('reads values and lists every one as unverified until an engineer signs it off', () => {
    expect(bval('parking', 'bayWidthM')).toBe(2.5);
    expect(() => bval('parking', 'nope')).toThrow();
    const reg = configRegister();
    expect(reg.length).toBeGreaterThan(30);
    expect(reg.every((r) => r.verified === false && r.source.length > 10)).toBe(true);
    expect(new Set(reg.map((r) => r.reviewer))).toEqual(new Set(['structural', 'mep']));
    expect(CONCEPT_NOTICE).toMatch(/Do not build from it/);
  });
});
