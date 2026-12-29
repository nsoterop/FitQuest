import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { Action, Notice, Page, ui } from '../../components/Design';
import { CoachingScreen } from '../coaching/CoachingScreen';
import { WeeklyScheduleControls } from '../weekly-planning/WeeklyScheduleControls';
import { weeklyScheduleVersion } from '../../../../backend/src/shared/weeklyScheduleContract';
import { hasRecurringHistoryConsent } from '../../../../backend/src/shared/progressConsent';
import { PlanningPermission } from '../training/PlanningPermission';
import {
  hasAcceptedTraining,
  TrainingError,
  trainingRequest,
  type TrainingState,
} from '../training/trainingApi';
import {
  hasRecurringPlanningConsent,
  recurringConsentVersion,
  recurringConsentScope,
} from '../../../../backend/src/shared/planningConsent';

export function PlanningSettings({
  userId,
  accessToken,
  onBack,
  onSessionEnded,
}: {
  userId: string;
  accessToken: () => Promise<string>;
  onBack: () => void;
  onSessionEnded: () => void;
}) {
  return (
    <AccountPlanningSettings
      userId={userId}
      key={userId}
      accessToken={accessToken}
      onBack={onBack}
      onSessionEnded={onSessionEnded}
    />
  );
}
function AccountPlanningSettings({
  userId,
  accessToken,
  onBack,
  onSessionEnded,
}: Parameters<typeof PlanningSettings>[0]) {
  const [state, setState] = useState<TrainingState | null>(null),
    [chat, setChat] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [blocked, setBlocked] = useState(false);
  const alive = useRef(true),
    pending = useRef<AbortController | null>(null),
    token = useRef(accessToken),
    ended = useRef(onSessionEnded);
  token.current = accessToken;
  ended.current = onSessionEnded;
  async function readOrChange(granted?: boolean, schedule = false) {
    if (pending.current) return;
    const c = new AbortController();
    pending.current = c;
    setBusy(true);
    setError('');
    const timer = setTimeout(() => c.abort(), 75000);
    try {
      const t = await token.current();
      if (!alive.current || c.signal.aborted) return;
      const next = await trainingRequest(
        granted === undefined ? '' : schedule ? '/schedule' : '/consent',
        granted === undefined ? 'GET' : 'PUT',
        granted === undefined
          ? undefined
          : schedule
            ? {
                version: weeklyScheduleVersion,
                enabled: granted,
                expectedRevision: state?.schedule?.revision ?? 0,
              }
            : {
                version: recurringConsentVersion,
                scope: recurringConsentScope,
                granted,
                expectedRevision: state?.consent?.revision ?? 0,
                expectedHistoryRevision: state?.historyConsent?.revision ?? 0,
              },
        t,
        c.signal,
      );
      if (!alive.current || c.signal.aborted) return;
      if (schedule && !!next.schedule?.enabled !== granted) throw Error('Schedule not confirmed');
      setState(next);
      setBlocked(false);
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof TrainingError && e.code === 'session_ended') ended.current();
      else {
        setBlocked(true);
        setError(
          'Could not confirm sharing permission. Check saved permission before trying again. Saved plans and logs remain available.',
        );
      }
    } finally {
      clearTimeout(timer);
      if (pending.current === c) {
        pending.current = null;
        if (alive.current) setBusy(false);
      }
    }
  }
  useEffect(() => {
    alive.current = true;
    if (!chat) void readOrChange();
    return () => {
      alive.current = false;
      pending.current?.abort();
    };
  }, [chat]);
  if (chat)
    return (
      <CoachingScreen
        userId={userId}
        accessToken={accessToken}
        onSessionEnded={onSessionEnded}
        backLabel="Back to coaching settings"
        onBack={() => setChat(false)}
        onReview={onBack}
      />
    );
  const recurring =
    hasRecurringPlanningConsent(state?.consent) &&
    hasRecurringHistoryConsent(state?.historyConsent);
  return (
    <Page onBack={onBack} backLabel="Account">
      <Text accessibilityRole="header" style={ui.title}>
        Sharing permission & coaching.
      </Text>
      {busy && <Text style={ui.copy}>Checking permission…</Text>}
      {error && <Notice error>{error}</Notice>}
      {state?.coaching && (
        <Action
          label="Open coaching conversation"
          link
          icon="notes"
          disabled={busy || blocked}
          onPress={() => setChat(true)}
        />
      )}
      {state && hasAcceptedTraining(state) && (
        <>
          <Text style={ui.section}>Sunday planning</Text>
          <WeeklyScheduleControls schedule={state.schedule} />
          {state.schedule?.enabled ? (
            <Action
              label="Pause Sunday planning"
              secondary
              disabled={busy || blocked}
              onPress={() => void readOrChange(false, true)}
            />
          ) : state.coaching && state.coachingSharing === false ? (
            <Text style={ui.copy}>
              Allow sharing in your coaching conversation to enable Sunday planning.
            </Text>
          ) : recurring ? (
            <Action
              label="Enable Sunday planning"
              secondary
              disabled={busy || blocked}
              onPress={() => void readOrChange(true, true)}
            />
          ) : (
            <Text style={ui.copy}>Review sharing permission below to enable Sunday planning.</Text>
          )}
        </>
      )}
      {state && (
        <PlanningPermission
          consent={state.consent}
          historyConsent={state.historyConsent}
          timeZone={state.summary?.timeZone}
          busy={busy || blocked}
          onChange={(granted) => void readOrChange(granted)}
        />
      )}
      {blocked && (
        <Action
          label="Check saved permission"
          disabled={busy}
          onPress={() => void readOrChange()}
        />
      )}
    </Page>
  );
}
