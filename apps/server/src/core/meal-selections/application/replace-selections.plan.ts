import { MealType } from '@food-up/shared';

/** A selection the employee wants. menuItemId null records a skip. */
export type DesiredRow = {
  date: string;
  menuItemId: string | null;
  mealType: MealType | null;
  price: number | null;
};

/** A stored selection. mealType is null for a skip or a menu item no longer in the window. */
export type SavedRow = {
  id: string;
  date: string;
  menuItemId: string | null;
  mealType: MealType | null;
};

export interface ReplacePlan {
  update: { id: string; row: DesiredRow }[];
  insert: DesiredRow[];
  deleteIds: string[];
}

/**
 * Diffs the desired selections against the saved ones, so unchanged rows keep their id and price:
 * 1. an exact match (same date and menu item, null matching null) is left alone;
 * 2. a remaining desired meal reuses a remaining saved meal of the same date and meal type;
 * 3. what is left over is inserted (desired) or deleted (saved).
 */
export function planReplacement(
  desired: DesiredRow[],
  saved: SavedRow[],
): ReplacePlan {
  const remainingSaved = [...saved];
  const take = (predicate: (row: SavedRow) => boolean): SavedRow | null => {
    const index = remainingSaved.findIndex(predicate);
    return index === -1 ? null : remainingSaved.splice(index, 1)[0];
  };

  const unmatched = desired.filter(
    (row) =>
      !take((s) => s.date === row.date && s.menuItemId === row.menuItemId),
  );

  const plan: ReplacePlan = { update: [], insert: [], deleteIds: [] };
  for (const row of unmatched) {
    const sameType =
      row.menuItemId !== null
        ? take(
            (s) =>
              s.date === row.date &&
              s.menuItemId !== null &&
              s.mealType !== null &&
              s.mealType === row.mealType,
          )
        : null;

    if (sameType) {
      plan.update.push({ id: sameType.id, row });
    } else {
      plan.insert.push(row);
    }
  }

  plan.deleteIds = remainingSaved.map((s) => s.id);
  return plan;
}
