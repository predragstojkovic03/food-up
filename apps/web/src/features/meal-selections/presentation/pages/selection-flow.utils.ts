import {
  IGetCurrentMealSelectionWindowResponse,
  IReplaceMySelectionsForWindow,
  MealType,
} from '@food-up/shared';
import { DaySelection, MenuItemOption } from './types';

export const TYPE_ORDER: MealType[] = [
  MealType.Breakfast,
  MealType.Bread,
  MealType.Soup,
  MealType.Lunch,
  MealType.Dinner,
  MealType.Salad,
  MealType.Dessert,
];

export function buildItemsByType(
  items: IGetCurrentMealSelectionWindowResponse['menuItems'],
  date: string,
): Partial<Record<MealType, MenuItemOption[]>> {
  const result: Partial<Record<MealType, MenuItemOption[]>> = {};
  for (const item of items) {
    if (item.day !== date) continue;
    const type = item.meal.type;
    if (!result[type]) result[type] = [];
    result[type]!.push({
      id: item.id,
      name: item.meal.name,
      description: item.meal.description,
      type,
      price: item.price,
      dietaryTags: item.meal.dietaryTags,
    });
  }
  return result;
}

export function randomizeDay(
  itemsByType: Partial<Record<MealType, MenuItemOption[]>>,
  random: () => number = Math.random,
): Partial<Record<MealType, string>> {
  const choices: Partial<Record<MealType, string>> = {};
  for (const type of TYPE_ORDER) {
    const items = itemsByType[type];
    if (items?.length) {
      choices[type] = items[Math.floor(random() * items.length)].id;
    }
  }
  return choices;
}

export function toReplaceSelectionsRequest(days: DaySelection[]): IReplaceMySelectionsForWindow {
  return {
    days: days.map((day) => ({
      date: day.date,
      skipped: day.skipped,
      menuItemIds: day.skipped
        ? []
        : TYPE_ORDER.flatMap((type) => (day.choices[type] ? [day.choices[type]!] : [])),
    })),
  };
}

export function randomizeRange(
  days: DaySelection[],
  menuItems: IGetCurrentMealSelectionWindowResponse['menuItems'],
  from: number,
  to: number,
  random: () => number = Math.random,
): DaySelection[] {
  const next = [...days];
  for (let i = from; i < to; i++) {
    const itemsByType = buildItemsByType(menuItems, next[i].date);
    next[i] = { ...next[i], skipped: false, choices: randomizeDay(itemsByType, random) };
  }
  return next;
}
