import { libraryDrafts } from '../nutrition/foodLibraryDraft';
import * as SecureStore from 'expo-secure-store';
import { secureSessionStorage } from '../account/secureSessionStorage';
import { foodDrafts } from '../nutrition/foodDraft';
import { onboardingDrafts } from './onboardingDraft';
const storage = secureSessionStorage({
  getItemAsync: (k) => SecureStore.getItemAsync(k),
  setItemAsync: (k, v) =>
    SecureStore.setItemAsync(k, v, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  deleteItemAsync: (k) => SecureStore.deleteItemAsync(k),
});
export const privateLibraryDrafts = libraryDrafts(storage);
export const privateFoodDrafts = foodDrafts(storage);
const coachingKey = (userId: string) => `coaching.${userId}`;
export type CoachingLocalDraft = { text: string; pending: string | null };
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
    return value;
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
      await privateCoachingDrafts.clear(userId);
    }
  },
};
