import * as SecureStore from 'expo-secure-store';
import { secureSessionStorage, type SecureStorage } from './secureSessionStorage';

const erased = new Set<string>();
export const fenceProductDrafts = (scope: string) => {
  erased.add(scope);
};

export function productDraftStorage(store: SecureStorage, maxLength?: number) {
  const storage = secureSessionStorage(store, maxLength);
  return {
    ...storage,
    setItem(key: string, value: string) {
      for (const scope of erased) {
        if (
          key.endsWith('.' + scope) ||
          (key.startsWith('journal.' + scope + '.') &&
            !key.slice('journal.'.length + scope.length + 1).includes('.'))
        )
          return Promise.reject(Error('Account data was reset.'));
      }
      return storage.setItem(key, value);
    },
  };
}

let preferenceQueue: Promise<unknown> = Promise.resolve();
function preference<T>(action: () => Promise<T>) {
  const next = preferenceQueue.then(action);
  preferenceQueue = next.catch(() => {});
  return next;
}
export const weightPreferenceCache = {
  read: (id: string) => preference(() => SecureStore.getItemAsync('weight-preferences.' + id)),
  write: (id: string, value: string) =>
    preference(async () => {
      if (erased.has(id)) return;
      await SecureStore.setItemAsync('weight-preferences.' + id, value, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    }),
  clear: (id: string) => preference(() => SecureStore.deleteItemAsync('weight-preferences.' + id)),
};
