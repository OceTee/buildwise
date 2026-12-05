import { describe, expect, it } from 'vitest';
import { DEMO_MARKET, againstTargets, cleanWaitlistText, neutraliseFormula, parseUnitCosts, readWaitlistSignup, runningCost, toCsv, townKey, waitlistPagePath, waitlistPhone, waitlistSource } from '../src/index';

describe('waitlist sign-ups', () => {
  it('normalises numbers for the duplicate check', () => {
    expect(waitlistPhone('0803 123 4567', 'Nigeria')).toEqual({ phone: '08031234567', key: '2348031234567' });
    expect(waitlistPhone('+234 (803) 123-4567', 'Nigeria')!.key).toBe('2348031234567');
    expect(waitlistPhone('8031234567', 'Nigeria')!.key).toBe('2348031234567');
    expect(waitlistPhone('0044 7700 900123', 'United Kingdom')!.key).toBe('447700900123');
    expect(waitlistPhone('0803 12', 'Nigeria')).toBeNull();
  });

  it('neutralises spreadsheet formulas as the sheet does', () => {
    for (const v of ['=1+1', '+234', '-2', '@SUM(A1)', '\tx']) expect(neutraliseFormula(v).startsWith("'")).toBe(true);
    expect(neutraliseFormula('Ikorodu')).toBe('Ikorodu');
    expect(cleanWaitlistText('  =cmd\u0000 here ')).toEqual({ text: "'=cmd here", formula: true });
  });

  it('keeps only the path and utm parameters of the page, and reads the source', () => {
    expect(waitlistPagePath('https://x.example/waitlist?utm_source=wa&phone=0803&utm_campaign=launch#join')).toBe('/waitlist?utm_source=wa&utm_campaign=launch');
    expect(waitlistSource({ page: '/waitlist?utm_source=WhatsApp', heard: 'a friend' })).toBe('whatsapp');
    expect(waitlistSource({ page: '/waitlist', heard: '  A Friend ' })).toBe('a friend');
    expect(waitlistSource({ page: '/waitlist', referrer: 'm.facebook.com' })).toBe('site: m.facebook.com');
    expect(waitlistSource({})).toBe('not said');
  });

  it('reads a sign-up, ignoring a bot and choices that are not on the page', () => {
    expect(readWaitlistSignup({ website: 'x' }, DEMO_MARKET)).toEqual({ kind: 'bot' });
    const r = readWaitlistSignup({ role: 'trade', name: 'Kunle', phone: '08031234567', country: 'Nigeria', state: 'Oyo', business: 'Kunle Tiling', offers: 'Tiler; Pilot', consent: true }, DEMO_MARKET);
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(r.entry).toMatchObject({ tab: 'sellers', offers: 'Tiler', town: '', state: 'Oyo' });
    const bad = readWaitlistSignup({ role: 'builder', name: 'K', phone: '1', country: 'Nigeria' }, DEMO_MARKET);
    expect(bad.kind === 'invalid' && bad.errors.map((e) => e.path)).toEqual(['name', 'phone', 'state', 'consent']);
  });
});

describe('launch gate', () => {
  it('sets counts against targets, adding targeted places with nobody yet', () => {
    const rows = againstTargets([{ place: 'ikeja', label: 'Ikeja', n: 3 }, { place: 'yaba', label: 'Yaba', n: 1 }], [{ place: 'ikeja', target: 2 }, { place: 'ibadan', target: 5 }]);
    expect(rows).toEqual([
      { place: 'ikeja', label: 'Ikeja', n: 3, target: 2, met: true },
      { place: 'yaba', label: 'Yaba', n: 1, target: null, met: null },
      { place: 'ibadan', label: 'ibadan', n: 0, target: 5, met: false },
    ]);
    expect(townKey('  Ikorodu. ')).toBe('ikorodu');
  });

  it('works out a running cost per design from unit costs and hosting, leaving out kinds with no cost', () => {
    expect(parseUnitCosts('designer=0.9, critique = 0.2, bad, brain=x')).toEqual({ designer: 0.9, critique: 0.2 });
    const c = runningCost({ usage: [{ kind: 'designer', calls: 10 }, { kind: 'brain', calls: 50 }], unitCosts: { designer: 0.9 }, hostingMonthly: 60, days: 15, designsStarted: 13 });
    expect(c).toMatchObject({ aiCost: 9, hosting: 30, total: 39, perDesign: 3, missing: ['brain'] });
    expect(runningCost({ usage: [], unitCosts: {}, hostingMonthly: null, days: 30, designsStarted: 0 }).perDesign).toBeNull();
  });

  it('writes CSV that runs nothing when opened', () => {
    expect(toCsv(['a', 'b'], [['=1+1', 'x, "y"'], [null, 3]])).toBe(`a,b\r\n'=1+1,"x, ""y"""\r\n,3\r\n`);
  });
});
