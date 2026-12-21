import { secondaryNutrients, type FoodItem } from '../../shared/foodContract.js';

export function sameFoodPortion(a: FoodItem, b: FoodItem) {
  return (
    a.name === b.name && a.portion === b.portion && a.quantity === b.quantity && a.unit === b.unit
  );
}

// Older clients and drafts may omit these fields. An explicit unknown still clears a value.
export function preserveSecondaryNutrients(item: FoodItem, basis: FoodItem[]) {
  const matching = basis.filter((prior) => sameFoodPortion(prior, item));
  const prior = matching.length === 1 ? matching[0] : undefined;
  if (!prior) return item;
  const nutrients = { ...item.nutrients };
  for (const n of secondaryNutrients) {
    const value = prior.nutrients[n];
    if (nutrients[n] === undefined && value !== undefined) nutrients[n] = value;
  }
  return { ...item, nutrients };
}

// Food responses expose these keys solely to clients that can validate them.
export function legacyFoodPayload(payload: string) {
  return JSON.stringify(
    JSON.parse(payload, (key, value: unknown) => {
      if (key === 'nutrients' && value && typeof value === 'object') {
        for (const n of secondaryNutrients) delete (value as Partial<FoodItem['nutrients']>)[n];
      }
      return value;
    }),
  );
}
