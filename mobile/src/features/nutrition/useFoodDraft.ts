import { useEffect, useRef, useState } from 'react';
import { privateFoodDrafts } from '../onboarding/onboardingDraftStorage';
import type { FoodDraft } from './foodDraft';

export const freshFoodDraft = (date: string, zone: string): FoodDraft => ({
  message: '',
  document: null,
  candidate: null,
  pending: null,
  editingId: null,
  editingRevision: null,
  date,
  timeZone: zone,
  savedAt: Date.now(),
});

export function useFoodDraft(userId: string, date: string, zone: string) {
  const [draft, setDraft] = useState<FoodDraft>(freshFoodDraft(date, zone)),
    [ready, setReady] = useState(false),
    [blocked, setBlocked] = useState(false),
    [draftError, setDraftError] = useState(false),
    [restoreFailed, setRestoreFailed] = useState(false);
  const live = useRef(true),
    pending = useRef<AbortController | null>(null),
    draftRef = useRef(draft);
  draftRef.current = draft;
  function change(d: FoodDraft) {
    draftRef.current = { ...d, savedAt: Date.now() };
    setDraft(draftRef.current);
    setDraftError(false);
  }
  async function persist(d: FoodDraft) {
    try {
      await privateFoodDrafts.write(userId, { ...d, savedAt: Date.now() });
      if (live.current) setDraftError(false);
    } catch {
      if (live.current) setDraftError(true);
      throw Error('draft');
    }
  }
  function restoreDraft() {
    return privateFoodDrafts
      .read(userId)
      .then((d) => {
        if (!live.current) return;
        if (d) {
          draftRef.current = d;
          setDraft(d);
          if (d.pending) setBlocked(true);
        }
        setRestoreFailed(false);
        setReady(true);
      })
      .catch(() => {
        if (live.current) {
          setRestoreFailed(true);
          setReady(true);
        }
      });
  }
  useEffect(() => {
    live.current = true;
    void restoreDraft();
    return () => {
      live.current = false;
      pending.current?.abort();
      pending.current = null;
    };
  }, [userId]);

  return {
    draft,
    draftRef,
    ready,
    blocked,
    setBlocked,
    draftError,
    restoreFailed,
    live,
    pending,
    change,
    persist,
    restoreDraft,
  };
}
