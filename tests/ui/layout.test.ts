// Pure layout maths for rows, curve and reordering.
import { describe, expect, it } from 'vitest';
import { fight } from '../sim/helpers';
import {
  clampLabelX,
  curvePoints,
  dropIndex,
  energyY,
  fitPxPerMs,
  followScroll,
  layoutRow,
  moveItem,
  playsByPass,
  pxPerMsWithMinimum,
  tileDensity,
} from '../../src/ui/layout';

describe('scale', () => {
  it('fits the longer pass into the width so both rows share one scale', () => {
    expect(fitPxPerMs(1200, [6000, 12000])).toBeCloseTo(0.1);
    expect(fitPxPerMs(1200, [12000, 6000])).toBeCloseTo(0.1);
    expect(fitPxPerMs(0, [5000])).toBe(0);
  });
  it('keeps the shortest card at least a minimum width', () => {
    expect(pxPerMsWithMinimum(1200, 12000, 300, 30)).toBeCloseTo(0.1);
    expect(pxPerMsWithMinimum(358, 12000, 300, 30)).toBeCloseTo(0.1);
    expect(pxPerMsWithMinimum(2400, 12000, 300, 30)).toBeCloseTo(0.2);
  });
});

describe('layoutRow', () => {
  it('lays cards end to end, then the reload', () => {
    const r = layoutRow([1000, 500, 2000], 3000, 0.1);
    expect(r.cards).toEqual([
      { left: 0, width: 100 },
      { left: 100, width: 50 },
      { left: 150, width: 200 },
    ]);
    expect(r.reload).toEqual({ left: 350, width: 300 });
    expect(r.width).toBe(650);
  });
  it('has no gaps or drift with fractional scales, and edges match the playhead', () => {
    const px = 1216 / 9700;
    const durations = [300, 700, 1300, 500, 900, 3000 - 3000 + 1000];
    const r = layoutRow(durations, 3000, px);
    let cum = 0;
    r.cards.forEach((c, i) => {
      if (i > 0) expect(c.left).toBe(r.cards[i - 1]!.left + r.cards[i - 1]!.width);
      expect(Math.abs(c.left - cum * px)).toBeLessThanOrEqual(0.5);
      cum += durations[i]!;
    });
    expect(Math.abs(r.width - (cum + 3000) * px)).toBeLessThanOrEqual(0.5);
  });
});

describe('tileDensity', () => {
  it('shows less as tiles get narrower', () => {
    expect(tileDensity(150)).toBe('full');
    expect(tileDensity(92)).toBe('full');
    expect(tileDensity(60)).toBe('compact');
    expect(tileDensity(30)).toBe('mini');
    expect(tileDensity(10)).toBe('bare');
  });
});

describe('reordering', () => {
  it('moveItem moves without mutating', () => {
    const a = ['a', 'b', 'c', 'd'];
    expect(moveItem(a, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(a, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(a, 1, 1)).toEqual(a);
    expect(moveItem(a, 1, 99)).toEqual(['a', 'c', 'd', 'b']);
    expect(a).toEqual(['a', 'b', 'c', 'd']);
  });
  it('dropIndex counts the other cards left of the pointer', () => {
    const centers = [50, 150, 250, 350];
    expect(dropIndex(centers, 0, 10)).toBe(0);
    expect(dropIndex(centers, 0, 200)).toBe(1);
    expect(dropIndex(centers, 0, 300)).toBe(2);
    expect(dropIndex(centers, 0, 999)).toBe(3);
    expect(dropIndex(centers, 3, 0)).toBe(0);
    expect(dropIndex(centers, 2, 260)).toBe(2);
  });
});

describe('curve', () => {
  it('maps time with the row scale and energy upward', () => {
    expect(energyY(0, 100, 10000, 6, 4)).toBe(96);
    expect(energyY(10000, 100, 10000, 6, 4)).toBe(6);
    expect(
      curvePoints(
        [
          { t: 0, energy: 2000 },
          { t: 0, energy: 1000 },
          { t: 1000, energy: 2000 },
        ],
        0.1,
        100,
        10000,
        6,
        4,
      ),
    ).toBe('0,78 0,87 100,78');
  });
  it('clamps labels inside the row', () => {
    expect(clampLabelX(500, 90, 400)).toBe(310);
    expect(clampLabelX(-5, 90, 400)).toBe(0);
    expect(clampLabelX(50, 90, 400)).toBe(50);
  });
});

describe('playsByPass', () => {
  it('indexes plays by pass and slot', () => {
    const r = fight(['strike', 'guard'], ['jab']);
    const by = playsByPass(r.schedule.a.plays);
    expect(by[0]!.map((p) => p.cardId)).toEqual(['strike', 'guard']);
    for (const [i, pass] of by.entries()) pass.forEach((p, slot) => expect([p.pass, p.slot]).toEqual([i + 1, slot]));
  });
});

describe('followScroll (a deck row that scrolls in its own box keeps the playhead in view)', () => {
  it('stays put while the playhead is well inside the view', () => {
    expect(followScroll(500, 300, 400, 2000)).toBe(300);
    expect(followScroll(345, 300, 400, 2000)).toBe(300);
  });
  it('jumps so the playhead sits a fifth of the way in when it nears or leaves the right edge', () => {
    expect(followScroll(650, 300, 400, 2000)).toBe(570);
    expect(followScroll(1990, 300, 400, 2000)).toBe(1600); // clamped to the end of the row
  });
  it('goes back to the start when a new pass begins', () => {
    expect(followScroll(0, 1600, 400, 2000)).toBe(0);
    expect(followScroll(30, 900, 400, 2000)).toBe(0);
  });
  it('is 0 when the row fits', () => {
    expect(followScroll(900, 0, 1200, 1100)).toBe(0);
    expect(followScroll(900, 50, 0, 1100)).toBe(0);
  });
});
