import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { LibraryItem, LibraryState } from '../../../../backend/src/shared/foodContract';
import { FoodError, libraryRequest } from './foodApi';

export const refreshAfterMs = 30_000;

// Owned by the mounted account's Nutrition tab, shared by its drawer and picker.
export function useMealLibrary(
  visible: boolean,
  accessToken: () => Promise<string>,
  onSessionEnded?: () => void,
) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const readAt = useRef<number | null>(null);
  const pending = useRef<AbortController | null>(null);
  const token = useRef(accessToken);
  const ended = useRef(onSessionEnded);
  token.current = accessToken;
  ended.current = onSessionEnded;

  const refresh = useCallback(async (force = false) => {
    if (pending.current) return;
    const age = readAt.current === null ? Infinity : Date.now() - readAt.current;
    if (!force && age >= 0 && age < refreshAfterMs) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    readAt.current = null;
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const access = await token.current();
      const result = await libraryRequest<LibraryState>('', undefined, access, controller.signal);
      if (controller.signal.aborted) return;
      setItems(result.items);
      readAt.current = Date.now();
    } catch (e) {
      if (pending.current !== controller) return;
      if (e instanceof FoodError && e.code === 'session_ended') ended.current?.();
      else setError('Couldn’t refresh saved meals and recipes.');
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, []);

  function invalidate() {
    pending.current?.abort();
    pending.current = null;
    readAt.current = null;
    setItems(null);
    setLoading(false);
    setError('');
  }

  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [],
  );
  useEffect(() => {
    if (visible) void refresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      readAt.current = null;
      if (visible) void refresh();
    });
    return () => sub.remove();
  }, [visible, refresh]);

  return { items, loading, error, refresh, invalidate };
}

export type MealLibrary = ReturnType<typeof useMealLibrary>;
