import { afterEach, describe, expect, it } from 'vitest';
import { honest, useExplainFetch } from '../src/modules/explain.js';
import { harness } from './helpers.js';

const option = (id: string) => ({ id, title: 'Garden Court House', facts: { type: 'bungalow', storeys: 1, bedrooms: 3, floorM2: 182, traits: ['an L', 'back garden'], differs: 'An L' } });
const answer = (options: unknown) => async () => new Response(JSON.stringify({ status: 'completed', model: 'gemini-test', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ options }) }] }] }), { status: 200, headers: { 'content-type': 'application/json' } });

describe('the explainer', () => {
  afterEach(() => useExplainFetch(undefined));
  it('keeps the engine words without Gemini', async () => {
    const h = await harness();
    try { expect(await h.ok(null, 'POST', '/v1/build/explain', { options: [option('a')] })).toMatchObject({ source: 'engine', reason: 'not_connected' }); } finally { await h.close(); }
  });
  it('uses Gemini names and lines, dropping any that state numbers the facts do not hold', async () => {
    const h = await harness();
    try {
      (h.services.config.providers as any).brain = { kind: 'gemini', apiKey: 'k', model: 'gemini-test' };
      useExplainFetch(answer([{ id: 'a', title: 'Garden L', line: 'Three bedrooms wrap a back garden in an L.' }, { id: 'b', title: 'Big House', line: 'A 400 m² villa with 6 bedrooms.' }]) as never);
      const r = await h.ok(null, 'POST', '/v1/build/explain', { options: [option('a'), option('b')] });
      expect(r).toMatchObject({ source: 'ai', options: [{ id: 'a', title: 'Garden L', line: 'Three bedrooms wrap a back garden in an L.' }] });
      expect(r.options).toHaveLength(1);
      expect(honest('About 182 m² on 1 storey', option('a').facts)).toBe(true);
    } finally { await h.close(); }
  });
});
