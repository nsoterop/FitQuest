import { openCoachingWeek } from './coachingWeekFlow';
import { TrainingError, trainingRequest, type TrainingState } from '../training/trainingApi';
import { accountRequestHeaders } from '../account/accountRequestHeaders.ts';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Text, TextInput, View } from 'react-native';
import { Action, Notice, Page, ui } from '../../components/Design';
import {
  coachingConsentVersion,
  coachingDisclosure,
  type CoachingCommand,
  type CoachingView,
} from '../../../../backend/src/shared/coachingContract';
import { operationId } from '../onboarding/onboardingApi';
import { WorkoutMarkdown } from '../training/WorkoutMarkdown';
import { dateLabel } from '../training/DocumentTrainingView';
import {
  type CoachingLocalDraft,
  privateCoachingDrafts,
} from '../onboarding/onboardingDraftStorage';

type Props = {
  userId: string;
  accessToken: () => Promise<string>;
  onSessionEnded?: () => void;
  onAccount?: () => void;
  onBack: () => void;
  onReview: (state: TrainingState, planId: string) => void;
  backLabel?: string;
};

const errors: Record<string, string> = {
  unavailable: 'Could not verify your saved coaching draft. Check again before sending.',
  ai_disabled: 'AI is unavailable. Your draft is saved.',
  coaching_existing_plan: 'This coaching setup is only available before a plan exists.',
  coaching_existing_draft: 'Your existing intake draft is saved. Return to setup to continue it.',
  coaching_consent_required: 'Allow sharing before sending a request.',
  coaching_plan_required: 'Review a coaching reply before creating the week.',
  coaching_week_required: 'Create the workouts before preparing tracking.',
  coaching_pending: 'The previous request is still pending. Check its status.',
  storage_limit: 'This draft is full. Your current plan and replies are saved.',
  budget_exhausted: 'The AI allowance could not cover this request.',
  interrupted: 'The request was interrupted. Your earlier work is saved.',
  invalid_coaching_week: 'The formatting could not be verified. The original week is still saved.',
  provider_error: 'The AI request did not finish. Your earlier work is saved.',
  incomplete: 'The AI response was incomplete. Your earlier work is saved.',
  refused: 'The AI could not complete the request. Your earlier work is saved.',
  revision_conflict: 'Your draft changed. Check its status before continuing.',
  context_limit: 'This conversation is too long to send. Your earlier work is saved.',
};
class CoachingError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function request(path: string, token: string, signal: AbortSignal, body?: unknown) {
  const url = new URL(process.env.EXPO_PUBLIC_API_URL ?? '');
  if (url.protocol !== 'https:' || url.username || url.password || !token || signal.aborted)
    throw new CoachingError('unavailable');
  url.pathname = `${url.pathname.replace(/\/$/, '')}/coaching${path}`;
  url.search = '';
  url.hash = '';
  const response = await fetch(url.toString(), {
    signal,
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...accountRequestHeaders(token), 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 401) throw new CoachingError('session_ended');
  if (response.status === 404) throw new CoachingError('ai_disabled');
  const result = await response.json();
  if (!response.ok)
    throw new CoachingError(typeof result?.code === 'string' ? result.code : 'unavailable');
  const draft: CoachingView | null = result.draft;
  if (
    draft !== null &&
    (!draft ||
      !Number.isSafeInteger(draft.revision) ||
      !Array.isArray(draft.messages) ||
      !Array.isArray(draft.receipts) ||
      !Array.isArray(draft.starts))
  )
    throw new CoachingError('unavailable');
  return draft;
}

export function CoachingScreen(props: Props) {
  const { userId } = props;
  const callbacks = useRef(props);
  callbacks.current = props;
  const [draft, setDraft] = useState<CoachingView | null>(null);
  const [local, setLocal] = useState<CoachingLocalDraft>({ text: '', pending: null });
  const localRef = useRef(local);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState('');
  const [showWeekText, setShowWeekText] = useState(false);
  const [notice, setNotice] = useState('');
  const [start, setStart] = useState<string>();
  const [missingReceipt, setMissingReceipt] = useState(false);
  const [history, setHistory] = useState(false);
  const [sharingStopped, setSharingStopped] = useState(false);
  const active = useRef<AbortController | null>(null);
  const initialized = useRef(false);
  const persist = useCallback(
    async (value: CoachingLocalDraft) => {
      localRef.current = value;
      setLocal(value);
      await privateCoachingDrafts.write(userId, value);
    },
    [userId],
  );

  const handleDraft = useCallback(
    async (value: CoachingView | null, signal: AbortSignal) => {
      if (signal.aborted) return;
      setDraft(value);
      setReady(true);
      setStart((old) => (old && value?.starts.includes(old) ? old : value?.starts.at(-1)));
      const pending = localRef.current.pending;
      const receipt = value?.receipts.find((item) => item.id === pending);
      setMissingReceipt(!!pending && !receipt);
      if (receipt && receipt.status !== 'pending') {
        await persist({
          text:
            receipt.kind === 'send' && receipt.status === 'completed' ? '' : localRef.current.text,
          pending: null,
        });
      }
    },
    [persist],
  );

  const run = useCallback(
    async (work: (signal: AbortSignal) => Promise<void>) => {
      if (active.current) return;
      const controller = new AbortController();
      active.current = controller;
      setBusy(true);
      setNotice('');
      try {
        if (!initialized.current) {
          const saved = await privateCoachingDrafts.read(userId);
          if (controller.signal.aborted) return;
          initialized.current = true;
          localRef.current = saved;
          setLocal(saved);
        }
        await work(controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (
          (error instanceof CoachingError || error instanceof TrainingError) &&
          error.code === 'session_ended'
        )
          callbacks.current.onSessionEnded?.();
        setNotice(
          error instanceof TrainingError
            ? error.message
            : (errors[error instanceof CoachingError ? error.code : 'unavailable'] ??
                errors.unavailable!),
        );
      } finally {
        if (active.current === controller) {
          active.current = null;
          setBusy(false);
          setPhase('');
        }
      }
    },
    [userId],
  );

  const perform = useCallback(
    (path: string, body?: unknown) =>
      run(async (signal) => {
        const token = await callbacks.current.accessToken();
        if (signal.aborted) return;
        const next = await request(path, token, signal, body);
        await handleDraft(next, signal);
        if (!signal.aborted && path === '/consent' && next) setSharingStopped(!next.sharing);
      }),
    [handleDraft, run],
  );

  const interrupt = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setPhase('');
  }, []);
  useEffect(() => {
    void perform('');
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void perform('');
      else interrupt();
    });
    return () => {
      subscription.remove();
      active.current?.abort();
      active.current = null;
    };
  }, [interrupt, perform]);

  function consent(granted: boolean) {
    if (!granted) interrupt();
    void perform('/consent', {
      version: coachingConsentVersion,
      granted,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  }

  async function submit(command: CoachingCommand, signal: AbortSignal) {
    if (signal.aborted) return null;
    setPhase(
      command.kind === 'week'
        ? 'Writing your workouts…'
        : command.kind === 'format'
          ? 'Preparing your week for tracking…'
          : 'Sending your coaching message…',
    );
    await persist({ ...localRef.current, pending: command.operationId });
    if (signal.aborted) return null;
    const token = await callbacks.current.accessToken();
    if (signal.aborted) return null;
    const next = await request('/commands', token, signal, command);
    await handleDraft(next, signal);
    return next;
  }
  const pending = draft?.receipts.some((item) => item.status === 'pending') || !!local.pending;
  function sendMessage() {
    const text = localRef.current.text;
    if (!draft?.sharing || pending || localRef.current.pending || !text.trim()) return;
    const command: CoachingCommand = {
      kind: 'send',
      text,
      operationId: operationId(),
      revision: draft.revision,
    };
    void run(async (signal) => {
      await submit(command, signal);
    });
  }
  function usePlan() {
    if (
      !draft ||
      pending ||
      localRef.current.pending ||
      (!draft.savedPlanId && localRef.current.text.trim())
    )
      return;
    void run(async (signal) => {
      const result = await openCoachingWeek(draft, start, {
        active: () => !signal.aborted,
        operationId,
        submit: (command) => submit(command, signal),
        training: async (path, acceptance) => {
          setPhase('Opening your saved week…');
          const token = await callbacks.current.accessToken();
          return trainingRequest(path, acceptance ? 'POST' : 'GET', acceptance, token, signal);
        },
      });
      if (result && !signal.aborted) callbacks.current.onReview(result.state, result.planId);
    });
  }

  function paragraph(text: ReactNode) {
    return <Text style={ui.copy}>{text}</Text>;
  }
  const lastReceipt = draft?.receipts.at(-1);
  const failure =
    lastReceipt?.status === 'failed' && lastReceipt.error
      ? (errors[lastReceipt.error] ?? 'The request did not finish. Your earlier work is saved.')
      : '';

  return (
    <Page
      onAccount={
        props.onAccount
          ? () => {
              interrupt();
              props.onAccount?.();
            }
          : undefined
      }
      onBack={() => {
        interrupt();
        props.onBack();
      }}
      backLabel={props.backLabel ?? 'Back to setup'}
    >
      <Text accessibilityRole="header" style={ui.title}>
        Plan with a coach
      </Text>
      {draft?.sharing && (
        <Action label="Stop coaching sharing" secondary compact onPress={() => consent(false)} />
      )}
      {sharingStopped && (
        <Text accessibilityLiveRegion="polite" style={ui.copy}>
          Coaching sharing is off.
        </Text>
      )}
      {draft?.savedPlanId && !draft.sharing && (
        <View style={ui.panel}>
          {paragraph(coachingDisclosure)}
          <Action
            label="Allow coaching sharing"
            disabled={busy}
            secondary
            onPress={() => consent(true)}
          />
        </View>
      )}
      {notice || failure ? <Notice error>{notice || failure}</Notice> : null}
      {!ready && !busy && (
        <Action label="Check saved conversation" onPress={() => void perform('')} />
      )}
      {busy && (
        <Text accessibilityLiveRegion="polite" style={ui.copy}>
          {phase || 'Checking your saved coaching work…'}
        </Text>
      )}
      {draft?.proposedPlan && (
        <View style={ui.panel}>
          <Text accessibilityRole="header" style={ui.section}>
            Latest proposal
          </Text>
          <WorkoutMarkdown source={draft.proposedPlan} coaching />
          <Action
            label={history ? 'Hide conversation history' : 'Show conversation history'}
            secondary
            compact
            onPress={() => setHistory(!history)}
          />
        </View>
      )}
      {history &&
        draft?.messages.map((message, index) => (
          <View key={index} style={ui.panel}>
            <Text accessibilityRole="header" style={ui.label}>
              {message.role === 'user' ? 'You' : 'Coach'}
            </Text>
            <WorkoutMarkdown source={message.content} coaching />
          </View>
        ))}
      {!draft?.savedPlanId && (
        <>
          <TextInput
            accessibilityLabel="Message to coach"
            accessibilityHint="Describe what you want to train or refine the proposed plan."
            style={[ui.input, { minHeight: 88, textAlignVertical: 'top' }]}
            multiline
            maxLength={4000}
            placeholder="What would you like to train for?"
            value={local.text}
            editable={ready && !busy && !pending}
            onChangeText={(text) =>
              void persist({ ...localRef.current, text }).catch(() =>
                setNotice('Could not save this message privately.'),
              )
            }
          />
          {ready && !draft?.sharing ? (
            <View style={ui.panel}>
              {paragraph(coachingDisclosure)}
              <Action
                label="Allow sharing with OpenAI"
                disabled={busy}
                onPress={() => consent(true)}
              />
              <Action
                label="Not now"
                secondary
                onPress={() => {
                  interrupt();
                  props.onBack();
                }}
              />
            </View>
          ) : (
            <Action
              label="Send message"
              busy={busy}
              disabled={!ready || pending || !local.text.trim()}
              onPress={sendMessage}
            />
          )}
        </>
      )}
      {pending && !busy && (
        <Action label="Check request status" secondary onPress={() => void perform('')} />
      )}
      {missingReceipt && !busy && (
        <>
          {paragraph('No saved receipt was found. Checking again will not resend the request.')}
          <Action
            label="Return to draft"
            secondary
            onPress={() =>
              void persist({ ...localRef.current, pending: null })
                .then(() => setMissingReceipt(false))
                .catch(() => setNotice('Could not update the private draft.'))
            }
          />
        </>
      )}
      {draft?.proposedPlan && !pending && !busy && (draft.sharing || draft.week) && (
        <View style={ui.panel}>
          {!draft.week && start && (
            <>
              <Text accessibilityRole="header" style={ui.label}>
                Week start
              </Text>
              {draft.starts.map((date) => (
                <Action
                  key={date}
                  label={dateLabel(date, true)}
                  secondary
                  selected={start === date}
                  onPress={() => setStart(date)}
                />
              ))}
            </>
          )}
          {draft.savedPlanId
            ? paragraph('Open your saved week. This uses no AI.')
            : draft.week && !draft.sharing
              ? paragraph('Your workouts are saved. You can read them below.')
              : draft.week
                ? paragraph(
                    'Your workouts are saved. One metered OpenAI request prepares them for tracking and opens the week.',
                  )
                : paragraph(
                    'Two metered OpenAI requests create your workouts and prepare them for tracking. Your week starts automatically.',
                  )}
          {!draft.savedPlanId &&
            !!local.text.trim() &&
            paragraph('Send or clear your unsent edit before using this plan.')}
          {(draft.sharing || draft.savedPlanId) && (
            <Action
              label={
                draft.savedPlanId
                  ? 'Open saved week'
                  : draft.week
                    ? 'Finish setting up this week'
                    : 'Use this plan'
              }
              disabled={(!draft.savedPlanId && !!local.text.trim()) || (!draft.week && !start)}
              onPress={usePlan}
            />
          )}
          {draft.week && !draft.savedPlanId && (
            <>
              <Action
                label={showWeekText ? 'Hide saved workouts' : 'Show saved workouts'}
                secondary
                compact
                onPress={() => setShowWeekText(!showWeekText)}
              />
              {showWeekText && <WorkoutMarkdown source={draft.week.text} coaching />}
            </>
          )}
        </View>
      )}
    </Page>
  );
}
