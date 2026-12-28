import { libraryDrafts } from '../nutrition/foodLibraryDraft';
import {
  validLibraryCommand,
  type LibraryBatch,
} from '../../../../backend/src/shared/foodContract';
import * as SecureStore from 'expo-secure-store';
import { productDraftStorage } from '../account/productDraftStorage';
import { foodDrafts } from '../nutrition/foodDraft';
import { onboardingDrafts } from './onboardingDraft';
const storage = productDraftStorage({
  getItemAsync: (k) => SecureStore.getItemAsync(k),
  setItemAsync: (k, v) =>
    SecureStore.setItemAsync(k, v, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  deleteItemAsync: (k) => SecureStore.deleteItemAsync(k),
});
export const privateLibraryDrafts = libraryDrafts(storage);
const mealKey = (id: string) => 'saved-meals.' + id;
export const pendingMeals = {
  async read(id: string): Promise<LibraryBatch | null> {
    const raw = await storage.getItem(mealKey(id));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!validLibraryCommand(value) || value.kind !== 'logBatch')
      throw Error('Invalid saved meals');
    return value;
  },
  write: (id: string, command: LibraryBatch) =>
    storage.setItem(mealKey(id), JSON.stringify(command)),
  clear: (id: string) => storage.removeItem(mealKey(id)),
};
export const privateFoodDrafts = foodDrafts(storage);
const coachingKey = (userId: string) => `coaching.${userId}`;
export type CoachingLocalDraft = {
  text: string;
  pending: string | null;
  answers?: { turn: number; prompt: string; values: string[] };
};
export const privateCoachingDrafts = {
  async read(userId: string): Promise<CoachingLocalDraft> {
    const raw = await storage.getItem(coachingKey(userId));
    if (!raw) return { text: '', pending: null };
    const value = JSON.parse(raw);
    if (
      typeof value?.text !== 'string' ||
      value.text.length > 4000 ||
      !(value.pending === null || typeof value.pending === 'string')
    )
      throw new Error('Invalid draft');
    const answers = value.answers;
    if (
      answers &&
      Number.isSafeInteger(answers.turn) &&
      typeof answers.prompt === 'string' &&
      Array.isArray(answers.values) &&
      answers.values.every((answer: unknown) => typeof answer === 'string')
    )
      return value;
    return { text: value.text, pending: value.pending };
  },
  write(userId: string, draft: CoachingLocalDraft) {
    return storage.setItem(coachingKey(userId), JSON.stringify(draft));
  },
  clear(userId: string) {
    return storage.removeItem(coachingKey(userId));
  },
};
const intake = onboardingDrafts(storage);
export const privateDrafts = {
  ...intake,
  clear: async (userId: string, conversationId?: string) => {
    await intake.clear(userId, conversationId);
    if (conversationId === undefined) {
      await privateFoodDrafts.clear(userId);
      await privateLibraryDrafts.clear(userId);
      await pendingMeals.clear(userId);
      await privateCoachingDrafts.clear(userId);
    }
  },
};
