import {
  distancePreferenceCache,
  progressPreferenceCache,
  fenceProductDrafts,
  weightPreferenceCache,
} from './productDraftStorage';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Text, View } from 'react-native';
import { Action, Notice, Page, ui } from '../../components/Design';
import { foodId } from '../../../../backend/src/shared/foodContract';
import { privateDrafts } from '../onboarding/onboardingDraftStorage';
import { operationId } from '../onboarding/onboardingApi';
import { privateJournalDrafts } from '../journal/journalStorage';
import { privateWeightDrafts } from '../weight/weightStorage';
import { clearNextWeekDraft } from '../weekly-planning/NextWeek';
import {
  accountResetRequest,
  ResetError,
  type PendingReset,
  type ResetStatus,
} from './accountResetApi';

function storageId(userId: string, version: string | null) {
  return version ? `${userId}.${version}` : userId;
}

async function clearProductDrafts(id: string) {
  fenceProductDrafts(id);
  await Promise.all([
    privateDrafts.clear(id),
    privateJournalDrafts.clear(id),
    privateWeightDrafts.clear(id),
    clearNextWeekDraft(id),
    weightPreferenceCache.clear(id),
    distancePreferenceCache.clear(id),
    progressPreferenceCache.clear(id),
  ]);
}

export function AccountDataGate({
  userId,
  accessToken,
  onSessionEnded,
  onScope,
  children,
}: {
  userId: string;
  accessToken: () => Promise<string>;
  onSessionEnded: () => void;
  onScope: (id: string, changed: boolean) => void;
  children: (scope: {
    id: string;
    accessToken: () => Promise<string>;
    reset: () => void;
    checking: boolean;
  }) => ReactNode;
}) {
  const [status, setStatus] = useState<ResetStatus | null>(null);
  const [pending, setPending] = useState<PendingReset | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(false);
  const [verified, setVerified] = useState(false);
  const verifiedNow = useRef(false);
  const active = useRef(false);
  const lock = useRef(false);
  const verification = useRef<Promise<void> | null>(null);
  const observed = useRef<ResetStatus | null>(null);
  const dependencies = useRef({ accessToken, onSessionEnded, onScope });
  dependencies.current = { accessToken, onSessionEnded, onScope };
  const versionKey = 'account-data-version.' + userId;
  const pendingKey = 'account-reset-pending.' + userId;
  const secure = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

  function manage(action?: PendingReset, cancel = false, foreground = false) {
    if (lock.current) return;
    const checking = verify(action, cancel, foreground);
    verification.current = checking;
    void checking.finally(() => {
      if (verification.current === checking) verification.current = null;
    });
  }

  async function verify(action?: PendingReset, cancel = false, foreground = false) {
    if (!active.current || lock.current) return;
    lock.current = true;
    const silent = foreground && verifiedNow.current && !action;
    verifiedNow.current = false;
    setBusy(true);
    if (!silent) {
      setError('');
      setVerified(false);
    }
    let saved: PendingReset | null = null;
    try {
      const text = await SecureStore.getItemAsync(pendingKey);
      saved = text ? JSON.parse(text) : null;
      if (
        text &&
        (!saved ||
          !foodId(saved.operationId) ||
          (saved.dataVersion !== null && !foodId(saved.dataVersion)))
      )
        throw Error();
      const candidate = saved ?? (!cancel ? action : undefined) ?? null;
      if (action && !saved && !cancel) {
        await SecureStore.setItemAsync(pendingKey, JSON.stringify(action), secure);
        saved = action;
      }
      if (!active.current) return;
      if (candidate) setVerified(false);
      setPending(candidate);
      const token = await dependencies.current.accessToken();
      let next: ResetStatus;
      let rejected = '';
      if (cancel && candidate) {
        next = await accountResetRequest(token, candidate, true);
      } else if (action && candidate) {
        try {
          next = await accountResetRequest(token, candidate);
        } catch (error) {
          if (error instanceof ResetError && error.code === 'account_reset_busy') {
            rejected =
              'A request is still using this account. Cancel this reset and try again when it finishes.';
          }
          next = await accountResetRequest(token);
        }
      } else next = await accountResetRequest(token);
      if (!active.current) return;
      const before = await SecureStore.getItemAsync(versionKey);
      const changed = before !== next.dataVersion;
      if (changed) {
        setVerified(false);
        observed.current = null;
        setStatus(null);
        await clearProductDrafts(storageId(userId, before));
        if (next.dataVersion) await SecureStore.setItemAsync(versionKey, next.dataVersion, secure);
      }
      if (
        saved &&
        (cancel || next.operationId === saved.operationId || next.dataVersion !== saved.dataVersion)
      ) {
        if (next.operationId === saved.operationId) setCompleted(true);
        await SecureStore.deleteItemAsync(pendingKey);
        saved = null;
      }
      if (!active.current) return;
      setPending(saved);
      verifiedNow.current = !saved;
      setVerified(!saved);
      observed.current = next;
      setStatus(next);
      dependencies.current.onScope(storageId(userId, next.dataVersion), changed);
      if (rejected) setError(rejected);
    } catch (error) {
      if (!active.current) return;
      if (error instanceof ResetError && error.code === 'session_ended')
        dependencies.current.onSessionEnded();
      setVerified(false);
      setError('Couldn’t verify reset status. Check again when you’re online.');
      if (saved) setPending(saved);
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }

  useEffect(() => {
    active.current = true;
    void manage();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void manage(undefined, false, true);
    });
    return () => {
      active.current = false;
      subscription.remove();
    };
  }, []);

  const gate = (
    <Page>
      <Text accessibilityRole="header" style={ui.title}>
        {pending ? 'Account reset' : 'Loading account'}
      </Text>
      {busy && (
        <Text accessibilityLiveRegion="polite" style={ui.copy}>
          Checking your saved account status…
        </Text>
      )}
      {!!error && <Notice error>{error}</Notice>}
      {pending && !busy && !error && (
        <Notice>
          The server hasn’t confirmed the reset. Check its status or cancel the pending request.
        </Notice>
      )}
      {!busy && <Action label="Check status" onPress={() => void manage()} />}
      {!busy && pending && (
        <Action label="Cancel pending reset" secondary onPress={() => void manage(pending, true)} />
      )}
    </Page>
  );
  if (!status || pending) return gate;

  const version = status.dataVersion;
  return (
    <>
      {!verified && gate}
      <View
        style={verified ? ui.screen : { display: 'none' }}
        accessibilityElementsHidden={!verified}
        importantForAccessibility={verified ? 'auto' : 'no-hide-descendants'}
      >
        {verified && !!error && <Notice error>{error}</Notice>}
        {verified && completed && (
          <>
            <Notice>Account data reset. Start by setting up your profile.</Notice>
            <Action
              label="Dismiss reset confirmation"
              secondary
              compact
              onPress={() => setCompleted(false)}
            />
          </>
        )}
        {children({
          id: storageId(userId, version),
          accessToken: async () => {
            const token = await dependencies.current.accessToken();
            await verification.current;
            if (
              !active.current ||
              !verifiedNow.current ||
              observed.current?.dataVersion !== version
            )
              throw Error('Account data changed');
            return version ? `${token}|${version}` : token;
          },
          checking: busy,
          reset: () => {
            if (verifiedNow.current && observed.current?.dataVersion === version)
              manage({ operationId: operationId(), dataVersion: version });
          },
        })}
      </View>
    </>
  );
}
