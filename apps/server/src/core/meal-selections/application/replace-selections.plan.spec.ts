import { MealType } from '@food-up/shared';
import {
  DesiredRow,
  planReplacement,
  ReplacePlan,
  SavedRow,
} from './replace-selections.plan';

describe('planReplacement()', () => {
  const D1 = '2026-01-01';
  const D2 = '2026-01-02';

  const meal = (
    date: string,
    menuItemId: string,
    mealType: MealType,
    price: number | null = 10,
  ): DesiredRow => ({ date, menuItemId, mealType, price });
  const skip = (date: string): DesiredRow => ({
    date,
    menuItemId: null,
    mealType: null,
    price: null,
  });
  const saved = (
    id: string,
    date: string,
    menuItemId: string | null,
    mealType: MealType | null,
  ): SavedRow => ({ id, date, menuItemId, mealType });

  const sorted = (plan: ReplacePlan): ReplacePlan => ({
    ...plan,
    deleteIds: [...plan.deleteIds].sort(),
  });

  it('keeps an exact match untouched', () => {
    const plan = planReplacement(
      [meal(D1, 'A', MealType.Lunch)],
      [saved('s1', D1, 'A', MealType.Lunch)],
    );

    expect(plan).toEqual({ update: [], insert: [], deleteIds: [] });
  });

  it('keeps an exact skip match untouched', () => {
    const plan = planReplacement([skip(D1)], [saved('s1', D1, null, null)]);

    expect(plan).toEqual({ update: [], insert: [], deleteIds: [] });
  });

  it('updates a saved row of the same meal type in place', () => {
    const desired = meal(D1, 'B', MealType.Lunch);
    const plan = planReplacement(
      [desired],
      [saved('s1', D1, 'A', MealType.Lunch)],
    );

    expect(plan).toEqual({
      update: [{ id: 's1', row: desired }],
      insert: [],
      deleteIds: [],
    });
  });

  it('inserts a desired row with no saved counterpart', () => {
    const desired = meal(D1, 'A', MealType.Lunch);
    const plan = planReplacement([desired], []);

    expect(plan).toEqual({ update: [], insert: [desired], deleteIds: [] });
  });

  it('deletes a saved row with no desired counterpart', () => {
    const plan = planReplacement([], [saved('s1', D1, 'A', MealType.Lunch)]);

    expect(plan).toEqual({ update: [], insert: [], deleteIds: ['s1'] });
  });

  it('collapses leftover duplicates', () => {
    const plan = planReplacement(
      [meal(D1, 'A', MealType.Lunch)],
      [
        saved('s1', D1, 'A', MealType.Lunch),
        saved('s2', D1, 'A', MealType.Lunch),
      ],
    );

    expect(plan).toEqual({ update: [], insert: [], deleteIds: ['s2'] });
  });

  it('replaces meals with a skip', () => {
    const plan = planReplacement(
      [skip(D1)],
      [
        saved('s1', D1, 'A', MealType.Lunch),
        saved('s2', D1, 'S', MealType.Soup),
      ],
    );

    expect(sorted(plan)).toEqual({
      update: [],
      insert: [skip(D1)],
      deleteIds: ['s1', 's2'],
    });
  });

  it('replaces a skip with meals', () => {
    const lunch = meal(D1, 'A', MealType.Lunch);
    const soup = meal(D1, 'S', MealType.Soup);
    const plan = planReplacement([lunch, soup], [saved('s1', D1, null, null)]);

    expect(plan).toEqual({
      update: [],
      insert: [lunch, soup],
      deleteIds: ['s1'],
    });
  });

  it('deletes a saved row whose menu item is no longer in the window', () => {
    const desired = meal(D1, 'A', MealType.Lunch);
    const plan = planReplacement([desired], [saved('s1', D1, 'gone', null)]);

    expect(plan).toEqual({
      update: [],
      insert: [desired],
      deleteIds: ['s1'],
    });
  });

  it('never matches across dates', () => {
    const lunchD2 = meal(D2, 'A', MealType.Lunch);
    const skipD2 = skip(D2);
    const plan = planReplacement(
      [lunchD2, skipD2],
      [saved('s1', D1, 'A', MealType.Lunch), saved('s2', D1, null, null)],
    );

    expect(sorted(plan)).toEqual({
      update: [],
      insert: [lunchD2, skipD2],
      deleteIds: ['s1', 's2'],
    });
  });
});
