import { describe, expect, it } from 'vitest';
import { DESIGN_IDEAS, ideaOf } from '../src/index';

describe('design ideas', () => {
  it('every idea has a story, moves and someone it suits', () => {
    expect(new Set(DESIGN_IDEAS.map((i) => i.key)).size).toBe(DESIGN_IDEAS.length);
    for (const i of DESIGN_IDEAS) {
      expect(i.story.length).toBeGreaterThan(60);
      expect(i.moves.length).toBeGreaterThanOrEqual(2);
      expect(i.suits.tastes.length + i.suits.priorities.length).toBeGreaterThan(0);
    }
  });

  it('a design id names its idea', () => {
    expect(ideaOf('free-123-garden-court-1s-3b')).toBe('garden-court');
    expect(ideaOf('free-9-master-retreat-1s-4b-bq')).toBe('master-retreat');
    expect(ideaOf('hub-1s-3b')).toBeNull();
    expect(ideaOf('free-1-not-an-idea-1s-3b')).toBeNull();
  });
});
