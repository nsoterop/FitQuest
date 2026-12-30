import type { secureSessionStorage } from '../account/secureSessionStorage';
import type {
  FoodCommand,
  FoodDocument,
  FoodOperation,
} from '../../../../backend/src/shared/foodContract';
export type FoodDraft = {
  fields?: Record<string, string>;
  // Only explicit selections and existing diary categories override an AI suggestion.
  mealCategory?: string;
  message: string;
  document: FoodDocument | null;
  candidate: FoodOperation | null;
  pending: FoodCommand | null;
  editingId: string | null;
  editingRevision: number | null;
  date: string;
  timeZone: string;
  savedAt: number;
};
export function foodDrafts(storage: ReturnType<typeof secureSessionStorage>) {
  let queue: Promise<unknown> = Promise.resolve();
  const run = <T>(fn: () => Promise<T>) => {
    const p = queue.then(fn);
    queue = p.catch(() => {});
    return p;
  };
  const key = (id: string) => `food.${id}`;
  return {
    read: (id: string) =>
      run(async () => {
        const raw = await storage.getItem(key(id));
        if (!raw) return null;
        try {
          const v = JSON.parse(raw);
          if (
            typeof v.message === 'string' &&
            v.message.length <= 4000 &&
            (v.mealCategory === undefined ||
              (typeof v.mealCategory === 'string' &&
                !!v.mealCategory.trim() &&
                v.mealCategory.length <= 50)) &&
            typeof v.date === 'string' &&
            typeof v.timeZone === 'string' &&
            Number.isFinite(v.savedAt) &&
            raw.length <= 45000
          )
            return v as FoodDraft;
        } catch {}
        // Preserve recoverable input and pending operation identity, including clock changes.
        throw new Error('Could not restore the saved food draft');
      }),
    write: (id: string, d: FoodDraft) =>
      run(async () => {
        const raw = JSON.stringify(d);
        if (raw.length > 45000) throw Error('Draft too large');
        await storage.setItem(key(id), raw);
      }),
    clear: (id: string) => run(() => storage.removeItem(key(id))),
  };
}
