import { describe, expect, it } from 'vitest';
import { MealType } from '@food-up/shared';
import { randomizeDay, toReplaceSelectionsRequest } from './selection-flow.utils';
import { DaySelection } from './types';

const D1 = '2026-11-23';
const D2 = '2026-11-24';

describe('toReplaceSelectionsRequest', () => {
  it('maps a skipped day to skipped with no items', () => {
    const days: DaySelection[] = [{ date: D1, skipped: true, choices: {} }];
    expect(toReplaceSelectionsRequest(days)).toEqual({
      days: [{ date: D1, skipped: true, menuItemIds: [] }],
    });
  });

  it('maps chosen items in TYPE_ORDER', () => {
    const days: DaySelection[] = [
      {
        date: D1,
        skipped: false,
        choices: { [MealType.Lunch]: 'l', [MealType.Soup]: 's', [MealType.Breakfast]: 'b' },
      },
    ];
    expect(toReplaceSelectionsRequest(days).days[0].menuItemIds).toEqual(['b', 's', 'l']);
  });

  it('maps a day with nothing chosen to not skipped with no items', () => {
    const days: DaySelection[] = [{ date: D1, skipped: false, choices: {} }];
    expect(toReplaceSelectionsRequest(days)).toEqual({
      days: [{ date: D1, skipped: false, menuItemIds: [] }],
    });
  });

  it('keeps one entry per day, in order', () => {
    const days: DaySelection[] = [
      { date: D2, skipped: true, choices: {} },
      { date: D1, skipped: false, choices: { [MealType.Lunch]: 'l' } },
    ];
    expect(toReplaceSelectionsRequest(days).days.map((d) => d.date)).toEqual([D2, D1]);
  });
});

describe('randomizeDay', () => {
  it('uses the injected random source', () => {
    const itemsByType = {
      [MealType.Lunch]: [
        { id: 'a', name: 'A', type: MealType.Lunch },
        { id: 'b', name: 'B', type: MealType.Lunch },
      ],
    };
    expect(randomizeDay(itemsByType, () => 0.99)).toEqual({ [MealType.Lunch]: 'b' });
  });
});
