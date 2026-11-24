import { describe, expect, it } from 'vitest';
import { MealType } from '@food-up/shared';
import {
  buildInitialDaySelections,
  randomizeDay,
  randomizeRange,
  toReplaceSelectionsRequest,
} from './selection-flow.utils';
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

describe('randomizeRange', () => {
  const menuItem = (id: string, day: string) => ({
    id,
    day,
    supplierId: 's',
    supplierName: 'S',
    meal: { name: id, description: '', type: MealType.Lunch, dietaryTags: [] },
  });

  it('randomizes a day from its own menu when an earlier target date has no menu', () => {
    const items = [menuItem('mon', '2027-03-01'), menuItem('wed', '2027-03-03')];
    const days: DaySelection[] = [
      { date: '2027-03-01', skipped: false, choices: {} },
      { date: '2027-03-03', skipped: true, choices: {} },
    ];

    const result = randomizeRange(days, items, 1, 2, () => 0);

    expect(result[1].choices[MealType.Lunch]).toBe('wed');
    expect(result[1].skipped).toBe(false);
  });
});

describe('buildInitialDaySelections', () => {
  const item = (id: string, day: string, type: MealType) =>
    ({ id, day, price: 1, meal: { name: id, type } }) as never;
  const saved = (id: string, date: string, menuItemId: string | null, type?: MealType) =>
    ({
      id,
      date,
      mealSelectionWindowId: 'w',
      menuItemId,
      meal: type ? { name: 'x', type } : null,
    }) as never;

  it("restores saved meals that are on that day's menu", () => {
    const menu = [item('l1', D1, MealType.Lunch), item('s1', D1, MealType.Soup)];
    const result = buildInitialDaySelections(
      [D1],
      menu,
      [saved('a', D1, 'l1', MealType.Lunch), saved('b', D1, 's1', MealType.Soup)],
    );
    expect(result).toEqual([
      { date: D1, skipped: false, choices: { [MealType.Lunch]: 'l1', [MealType.Soup]: 's1' } },
    ]);
  });

  it("drops a saved meal whose item is no longer on that day's menu", () => {
    const menu = [item('l1', D2, MealType.Lunch), item('s1', D1, MealType.Soup)];
    const result = buildInitialDaySelections([D1, D2], menu, [
      saved('a', D1, 'l1', MealType.Lunch),
    ]);
    expect(result[0].choices[MealType.Lunch]).toBeUndefined();
    expect(result[0].choices).toEqual({});
  });

  it('drops a saved meal whose item is not in the window at all', () => {
    const menu = [item('s1', D1, MealType.Soup)];
    const result = buildInitialDaySelections([D1], menu, [saved('a', D1, 'gone', MealType.Lunch)]);
    expect(result[0].choices).toEqual({});
  });

  it('restores a skipped day', () => {
    const menu = [item('s1', D1, MealType.Soup)];
    const result = buildInitialDaySelections([D1], menu, [saved('a', D1, null)]);
    expect(result).toEqual([{ date: D1, skipped: true, choices: {} }]);
  });
});
