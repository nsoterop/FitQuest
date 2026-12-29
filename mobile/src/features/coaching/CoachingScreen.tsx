import { useConversationScroll } from '../../components/ConversationScrollView';
import { openCoachingWeek } from './coachingWeekFlow';
import { TrainingError, trainingRequest, type TrainingState } from '../training/trainingApi';
import { accountRequestHeaders } from '../account/accountRequestHeaders.ts';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Action, Notice, Page, colors, ui } from '../../components/Design';
import {
  coachingConsentVersion,
  compactCoachingHeader,
  hasCoachingProposal,
  coachingDisclosure,
  coachingPlanExcerpt,
  coachingWorkoutNames,
  isCoachingProposal,
  compactCoachingPreview,
  type CoachingCommand,
  type CoachingExtras,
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
  onBack?: () => void;
  onGuidedSetup?: (resume?: boolean) => void;
  onReview: (state: TrainingState, planId: string) => void;
  backLabel?: string;
};

const errors: Record<string, string> = {
  unavailable: 'Could not verify your saved coaching draft. Check again before sending.',
  ai_disabled: 'AI is unavailable. Your draft is saved.',
  coaching_existing_plan: 'This coaching setup is only available before a plan exists.',
  coaching_existing_draft: 'You have a saved guided setup. Your coaching message is still saved.',
  coaching_consent_required: 'Allow sharing before sending a request.',
  coaching_plan_required: 'Create week is available after the coach proposes a plan.',
  invalid_coaching_reply: 'The coach’s reply could not be loaded. Your message is still here.',
  coaching_week_required: 'Create the workouts before preparing tracking.',
  coaching_pending: 'The previous request is still pending. Check its status.',
  storage_limit: 'This draft is full. Your current plan and replies are saved.',
  budget_exhausted: 'The AI allowance could not cover this request.',
  interrupted: 'The request was interrupted. Your earlier work is saved.',
  invalid_coaching_week: 'The week could not be verified. Your earlier work is saved.',
  coaching_session_mismatch:
    'The workouts did not match the separate sessions in your template. Your template is saved.',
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

async function coachingResponse(
  path: string,
  token: string,
  signal: AbortSignal,
  body?: unknown,
  query?: URLSearchParams,
) {
  const url = new URL(process.env.EXPO_PUBLIC_API_URL ?? '');
  if (url.protocol !== 'https:' || url.username || url.password || !token || signal.aborted)
    throw new CoachingError('unavailable');
  url.pathname = `${url.pathname.replace(/\/$/, '')}/coaching${path}`;
  url.search = query?.toString() ?? '';
  url.hash = '';
  const response = await fetch(url.toString(), {
    signal,
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...accountRequestHeaders(token),
      [compactCoachingHeader]: '1',
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 401) throw new CoachingError('session_ended');
  if (response.status === 404) throw new CoachingError('ai_disabled');
  const result = await response.json();
  if (!response.ok)
    throw new CoachingError(typeof result?.code === 'string' ? result.code : 'unavailable');
  return result;
}

async function request(path: string, token: string, signal: AbortSignal, body?: unknown) {
  const result = await coachingResponse(path, token, signal, body);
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

const templateStyles = StyleSheet.create({
  card: {
    overflow: 'hidden',
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  day: { width: 42, flexShrink: 1 },
  training: { flex: 1, minWidth: 0 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  trainingLabel: { fontSize: 15, lineHeight: 19, fontWeight: '600', color: colors.ink },
});

function needsCoachingSharing(draft: CoachingView | null) {
  return !draft?.sharing || (draft.profileSharing === false && draft.messages.length === 0);
}

function QuestionField({
  question,
  number,
  value,
  editable,
  onChange,
}: {
  question: string;
  number: number;
  value: string;
  editable: boolean;
  onChange: (text: string) => void;
}) {
  const field = useRef<View>(null);
  const focused = useRef(false);
  const scroll = useConversationScroll();
  const reveal = () => {
    if (focused.current) scroll.reveal({ composer: field, question: field });
  };
  return (
    <View ref={field} collapsable={false} onLayout={reveal} style={{ gap: 6 }}>
      <Text style={ui.label}>{question}</Text>
      <TextInput
        accessibilityLabel={`Answer ${number}. ${question}`}
        placeholder="Your answer"
        style={[ui.input, { maxHeight: 112, textAlignVertical: 'top' }]}
        multiline
        maxLength={4000}
        editable={editable}
        value={value}
        onChangeText={onChange}
        onFocus={() => {
          focused.current = true;
          scroll.reveal({ composer: field, question: field }, true);
        }}
        onBlur={() => {
          focused.current = false;
        }}
        onContentSizeChange={reveal}
      />
    </View>
  );
}

function CoachingTemplate({
  preview,
}: {
  preview: NonNullable<CoachingView['messages'][number]['planPreview']>;
}) {
  return (
    <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={ui.section}>
        Weekly template
      </Text>
      <View style={templateStyles.card}>
        <View style={[templateStyles.row, { backgroundColor: '#E7ECF7' }]}>
          <Text accessibilityRole="header" style={[ui.label, templateStyles.day]}>
            Day
          </Text>
          <Text accessibilityRole="header" style={[ui.label, templateStyles.training]}>
            Training
          </Text>
        </View>
        {preview.schedule.map((row, index) => {
          const columns = /^(\S+?)\s*[:·–—-]\s*(\S.*)$/.exec(row);
          return (
            <View key={index} style={[templateStyles.row, templateStyles.divider]}>
              {columns ? (
                <>
                  <Text style={[ui.label, templateStyles.day]}>{columns[1]}</Text>
                  <View style={templateStyles.training}>
                    {coachingWorkoutNames(columns[2]!).map((name, i) => (
                      <Text key={i} style={templateStyles.trainingLabel}>
                        {name}
                      </Text>
                    ))}
                  </View>
                </>
              ) : (
                <Text style={[ui.copy, templateStyles.training]}>{row}</Text>
              )}
            </View>
          );
        })}
      </View>
      <View style={{ gap: 2 }}>
        <Text accessibilityRole="header" style={ui.item}>
          Why this fits
        </Text>
        <Text style={ui.supporting}>{preview.summary.join(' ')}</Text>
      </View>
    </View>
  );
}

function CoachingPlanMessage({
  source,
  expandedSource,
  preview,
  expanded,
  toggle,
  isPlan,
}: {
  source: string;
  expandedSource?: string;
  preview: ReturnType<typeof compactCoachingPreview>;
  expanded: boolean;
  toggle: () => void;
  isPlan: boolean;
}) {
  const { summary, schedule } = preview ?? coachingPlanExcerpt(source);
  const plain = source
    .replace(/^[\s#>*|–•-]+/gm, '')
    .replace(/[*_`]/g, '')
    .trim();
  const question = isPlan
    ? undefined
    : plain
        .split(/[.!\n]/)
        .filter((part) => /[?？]$/.test(part.trim()))
        .at(-1)
        ?.trim();
  const link = isPlan
    ? expanded
      ? 'Hide full plan'
      : 'View full plan'
    : expanded
      ? 'Hide full reply'
      : 'View full reply';
  return (
    <View style={{ gap: 6 }}>
      {question ? (
        <Text style={ui.copy} numberOfLines={3}>
          {question.slice(0, 150)}
        </Text>
      ) : summary.length > 0 ? (
        <Text style={ui.copy}>{summary.join(' ')}</Text>
      ) : null}
      {!question && summary.length === 0 && schedule.length === 0 && (
        <Text style={ui.copy} numberOfLines={3}>
          {source
            .replace(/^[\s#>*|–•-]+/, '')
            .replace(/[*_`]/g, '')
            .trim()
            .slice(0, 150)}
        </Text>
      )}
      {schedule.length > 0 && (
        <View style={{ gap: 3 }}>
          {schedule.map((row, i) => (
            <Text key={i} style={ui.label}>
              {row}
            </Text>
          ))}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={link}
        onPress={toggle}
        style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}
      >
        <Text style={[ui.label, { color: colors.action }]}>{link}</Text>
      </Pressable>
      {expanded && <WorkoutMarkdown source={expandedSource ?? source} coaching />}
    </View>
  );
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
  const [expandedPlan, setExpandedPlan] = useState<{
    index: number;
    messageCount: number;
    text?: string;
  }>();
  const [showWeekText, setShowWeekText] = useState(false);
  const [notice, setNotice] = useState('');
  const [extras, setExtras] = useState<CoachingExtras>();
  const [start, setStart] = useState<string>();
  const [missingReceipt, setMissingReceipt] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [changeStart, setChangeStart] = useState(false);
  const [sharingStopped, setSharingStopped] = useState(false);
  const [guidedDraftFound, setGuidedDraftFound] = useState(false);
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
      setStart((old) => {
        if (old && value?.starts.includes(old)) return old;
        return value?.starts[0];
      });
      const pending = localRef.current.pending;
      const receipt = value?.receipts.find((item) => item.id === pending);
      setMissingReceipt(!!pending && !receipt);
      if (receipt && receipt.status !== 'pending') {
        if (receipt.kind === 'send' && receipt.status === 'completed') {
          setOptionsOpen(false);
          setChangeStart(false);
        }
        await persist(
          receipt.kind === 'send' && receipt.status === 'completed'
            ? { text: '', pending: null }
            : { ...localRef.current, pending: null },
        );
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
        if (error instanceof CoachingError && error.code === 'coaching_existing_draft')
          setGuidedDraftFound(true);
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

  const refresh = useCallback(
    () =>
      run(async (signal) => {
        const token = await callbacks.current.accessToken();
        if (signal.aborted) return;
        await handleDraft(await request('', token, signal), signal);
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
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
      else interrupt();
    });
    return () => {
      subscription.remove();
      active.current?.abort();
      active.current = null;
    };
  }, [interrupt, refresh]);

  async function changeSharing(granted: boolean, signal: AbortSignal) {
    const token = await callbacks.current.accessToken();
    if (signal.aborted) return null;
    const next = await request('/consent', token, signal, {
      version: coachingConsentVersion,
      granted,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    await handleDraft(next, signal);
    if (!signal.aborted && next) setSharingStopped(!next.sharing);
    return next;
  }

  function consent(granted: boolean) {
    if (!granted) interrupt();
    void run(async (signal) => {
      await changeSharing(granted, signal);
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
    if (!ready || pending || guidedDraftFound || localRef.current.pending || !text.trim()) return;
    Keyboard.dismiss();
    void run(async (signal) => {
      let current = draft;
      if (needsCoachingSharing(current)) {
        const revision = (current?.revision ?? 0) + 1;
        setPhase('Saving your sharing choice…');
        current = await changeSharing(true, signal);
        if (signal.aborted) return;
        if (
          !current?.sharing ||
          current.revision !== revision ||
          current.savedPlanId ||
          current.receipts.some((receipt) => receipt.status === 'pending')
        ) {
          setNotice('Your message is saved. Check the conversation before sending it.');
          return;
        }
      }
      if (!current || signal.aborted || localRef.current.text !== text || localRef.current.pending)
        return;
      await submit(
        { kind: 'send', text, operationId: operationId(), revision: current.revision },
        signal,
      );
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
      let current = draft;
      if (!draft.week) {
        // A proposal can stay open across Sunday’s cutoff. Check dates before reserving AI work.
        const token = await callbacks.current.accessToken();
        if (signal.aborted) return;
        const fresh = await request('', token, signal);
        await handleDraft(fresh, signal);
        if (signal.aborted) return;
        if (
          !fresh ||
          fresh.revision !== draft.revision ||
          !fresh.sharing ||
          fresh.week ||
          !start ||
          !fresh.starts.includes(start)
        ) {
          setNotice('Your week or start date changed. Check it before creating your week.');
          return;
        }
        current = fresh;
      }
      const result = await openCoachingWeek(
        current,
        start,
        {
          active: () => !signal.aborted,
          operationId,
          submit: (command) => submit(command, signal),
          training: async (path, acceptance) => {
            setPhase('Opening your saved week…');
            const token = await callbacks.current.accessToken();
            return trainingRequest(path, acceptance ? 'POST' : 'GET', acceptance, token, signal);
          },
        },
        extras,
      );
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

  const canCreate = draft?.sharing || !!draft?.savedPlanId;
  const proposal = hasCoachingProposal(draft);
  const composer = !draft?.savedPlanId && !guidedDraftFound;
  const messages = draft?.messages ?? [];
  const latestReply = messages.at(-1)?.role === 'assistant' ? messages.length - 1 : -1;
  const latest = messages[latestReply];
  const questions =
    composer && latest?.replyKind === 'clarification' ? latest.questions : undefined;
  function answersForReply(value: CoachingLocalDraft) {
    const answers = value.answers;
    return answers?.turn === latestReply &&
      answers.prompt === latest?.content &&
      answers.values.length === questions?.length
      ? answers.values
      : undefined;
  }
  const answers = answersForReply(local);
  // A free-form draft or an answer to a different reply must stay available as typed.
  const answering = !!questions?.length && (!local.text || !!answers);
  function changeAnswer(index: number, value: string) {
    if (!questions || !latest || busy || pending) return;
    const previous = answersForReply(localRef.current);
    const values = questions.map((_, i) => (i === index ? value : (previous?.[i] ?? '')));
    const text = values
      .map((answer, i) => (answer.trim() && values.length > 1 ? `${i + 1}. ${answer}` : answer))
      .filter((answer) => answer.trim())
      .join('\n');
    if (text.length > 4000) {
      setNotice('Keep your combined answers within 4,000 characters.');
      return;
    }
    setNotice('');
    void persist({
      text,
      pending: null,
      answers: { turn: latestReply, prompt: latest.content, values },
    }).catch(() => setNotice('Could not save these answers privately.'));
  }
  const sending =
    phase === 'Sending your coaching message…' &&
    local.pending &&
    !draft?.receipts.some((receipt) => receipt.id === local.pending);
  const availableStart = draft?.week?.dates[0] ?? start;
  const needsSharing = needsCoachingSharing(draft);
  const open = (callback: () => void) => {
    interrupt();
    callback();
  };

  const optionsButton = ((props.onGuidedSetup && !guidedDraftFound) ||
    draft?.sharing ||
    proposal) && (
    <Action
      label={optionsOpen ? 'Hide coaching options' : 'Coaching options'}
      expanded={optionsOpen}
      link
      onPress={() => setOptionsOpen(!optionsOpen)}
    />
  );
  const stickyComposer = composer && !needsSharing && ready;
  function compose(reveal?: (focus?: boolean) => void, blur?: () => void) {
    return (
      <View
        style={
          !needsSharing && !answering
            ? { flexDirection: 'row', alignItems: 'flex-end', gap: 8 }
            : { gap: 8 }
        }
      >
        {!answering && (
          <TextInput
            accessibilityLabel="Message to coach"
            accessibilityHint="Describe what you want to train or refine the proposed plan."
            style={[
              ui.input,
              !needsSharing && { flex: 1 },
              { minHeight: 50, maxHeight: 112, textAlignVertical: 'top' },
            ]}
            onFocus={() => reveal?.(true)}
            onBlur={blur}
            onContentSizeChange={() => reveal?.()}
            multiline
            maxLength={4000}
            placeholder={messages.length ? 'Reply…' : 'Message coach…'}
            value={sending ? '' : local.text}
            editable={ready && !busy && !pending}
            onChangeText={(text) =>
              void persist({ ...localRef.current, text }).catch(() =>
                setNotice('Could not save this message privately.'),
              )
            }
          />
        )}
        <Action
          compact={!needsSharing && !answering}
          label={ready && needsSharing ? 'Allow sharing & send' : 'Send'}
          busy={busy}
          disabled={!ready || pending || !local.text.trim()}
          onPress={sendMessage}
        />
      </View>
    );
  }
  return (
    <Page
      onAccount={props.onAccount ? () => open(props.onAccount!) : undefined}
      onBack={props.onBack ? () => open(props.onBack!) : undefined}
      backLabel={props.backLabel}
      footer={stickyComposer ? <View style={ui.actions}>{compose()}</View> : undefined}
    >
      <FollowConversation>
        {({ reply, composerAnchor, reveal, blur }) => (
          <>
            <Text accessibilityRole="header" style={ui.title}>
              Your coach.
            </Text>
            {sharingStopped && (
              <Text accessibilityLiveRegion="polite" style={ui.copy}>
                Coaching sharing is off.
              </Text>
            )}
            {guidedDraftFound && props.onGuidedSetup && (
              <Action
                label="Resume guided setup"
                onPress={() => open(() => props.onGuidedSetup?.(true))}
              />
            )}
            {!ready && !busy && (
              <Action label="Check saved conversation" onPress={() => void refresh()} />
            )}
            {messages.map((message, index) => {
              const latestPlan = index === latestReply && proposal;
              const legacyPlan =
                index !== latestReply &&
                message.role === 'assistant' &&
                message.replyKind === undefined &&
                !/[?？]/.test(message.content) &&
                coachingPlanExcerpt(message.content).schedule.length > 0;
              const isPlan =
                message.role === 'assistant' &&
                (latestPlan ||
                  legacyPlan ||
                  message.replyKind === 'proposal' ||
                  !!message.planPreview ||
                  isCoachingProposal(message.content));
              const shortClarification =
                message.replyKind === 'clarification' && [...message.content].length <= 360;
              const compactReply =
                isPlan ||
                (!shortClarification &&
                  (message.content.length > 240 || message.content.split('\n').length > 4));
              const expanded =
                expandedPlan?.index === index && expandedPlan?.messageCount === messages.length;
              return (
                <View
                  key={index}
                  ref={index === latestReply && !busy ? reply : undefined}
                  collapsable={false}
                  onLayout={index === latestReply && !busy ? () => reveal() : undefined}
                  style={{
                    alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
                    maxWidth: message.role === 'user' ? '88%' : '100%',
                    borderRadius: 17,
                    borderBottomRightRadius: message.role === 'user' ? 4 : 17,
                    borderBottomLeftRadius: message.role === 'assistant' ? 4 : 17,
                    paddingHorizontal: 15,
                    paddingVertical: 12,
                    gap: 6,
                    backgroundColor: message.role === 'user' ? colors.actionWash : colors.canvas,
                  }}
                >
                  <Text style={ui.label}>{message.role === 'user' ? 'You' : 'Coach'}</Text>
                  {message.role === 'user' ? (
                    paragraph(message.content)
                  ) : message.replyKind === 'clarification' && message.questions?.length ? (
                    <View style={{ gap: 8 }}>
                      <Text accessibilityRole="header" style={ui.section}>
                        Questions
                      </Text>
                      {message.questions.map((question, i) =>
                        answering && index === latestReply && !sending ? (
                          <QuestionField
                            key={i}
                            question={question}
                            number={i + 1}
                            value={answers?.[i] ?? ''}
                            editable={ready && !busy && !pending}
                            onChange={(value) => changeAnswer(i, value)}
                          />
                        ) : (
                          <Text key={i} style={ui.copy}>
                            {message.questions!.length > 1 ? `${i + 1}. ` : ''}
                            {question}
                          </Text>
                        ),
                      )}
                    </View>
                  ) : message.templateOnly && message.planPreview ? (
                    <CoachingTemplate preview={message.planPreview} />
                  ) : compactReply ? (
                    <CoachingPlanMessage
                      source={message.content}
                      isPlan={isPlan}
                      expandedSource={expanded ? expandedPlan.text : undefined}
                      preview={
                        message.planAvailable
                          ? (message.planPreview ?? null)
                          : compactCoachingPreview(message.planPreview)
                      }
                      expanded={expanded}
                      toggle={() => {
                        if (expanded) return setExpandedPlan(undefined);
                        const target = { index, messageCount: messages.length };
                        if (!message.planAvailable) return setExpandedPlan(target);
                        if (!draft) return;
                        void run(async (signal) => {
                          setPhase('Opening the full plan…');
                          const token = await callbacks.current.accessToken();
                          const query = new URLSearchParams({
                            revision: String(draft.revision),
                            index: String(index),
                          });
                          const result = await coachingResponse(
                            '/plan',
                            token,
                            signal,
                            undefined,
                            query,
                          );
                          if (signal.aborted) return;
                          if (typeof result.text !== 'string' || !result.text.trim())
                            throw new CoachingError('unavailable');
                          setExpandedPlan({ ...target, text: result.text });
                        });
                      }}
                    />
                  ) : (
                    <WorkoutMarkdown source={message.content} coaching />
                  )}
                </View>
              );
            })}
            {sending && (
              <View
                style={{
                  alignSelf: 'flex-end',
                  maxWidth: '88%',
                  borderRadius: 17,
                  borderBottomRightRadius: 4,
                  padding: 14,
                  backgroundColor: colors.actionWash,
                }}
              >
                <Text style={ui.label}>You</Text>
                {paragraph(local.text)}
              </View>
            )}
            {busy && (
              <View ref={reply} collapsable={false} onLayout={() => reveal()}>
                <Text accessibilityLiveRegion="polite" style={ui.copy}>
                  {phase || 'Checking your saved coaching work…'}
                </Text>
              </View>
            )}
            {notice || failure ? <Notice error>{notice || failure}</Notice> : null}
            {proposal && draft && !pending && !busy && (canCreate || draft.week) && (
              <View style={{ gap: 5 }}>
                {canCreate && (
                  <Action
                    label={
                      draft.savedPlanId
                        ? 'Open saved week'
                        : draft.week
                          ? 'Finish creating week'
                          : 'Create week'
                    }
                    disabled={
                      (!draft.savedPlanId && !!local.text.trim()) || (!draft.week && !start)
                    }
                    onPress={usePlan}
                  />
                )}
                <View style={ui.row}>
                  {availableStart && (
                    <Text style={[ui.item, { flexShrink: 1 }]}>
                      Week of {dateLabel(availableStart, true).split(', ').at(-1)}
                    </Text>
                  )}
                  {optionsButton}
                </View>
                {draft.savedPlanId ? (
                  paragraph('Open your saved week. This uses no AI.')
                ) : !draft.sharing ? (
                  paragraph('Your workouts are saved.')
                ) : draft.week ? (
                  paragraph('One metered OpenAI request prepares your saved workouts for tracking.')
                ) : (
                  <Text style={ui.supporting}>Uses one metered OpenAI request.</Text>
                )}
                {draft.week?.text && !draft.savedPlanId && (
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
            {pending && !busy && (
              <Action label="Check request status" secondary onPress={() => void refresh()} />
            )}
            {missingReceipt && !busy && (
              <>
                {paragraph(
                  'No saved receipt was found. Checking again will not resend the request.',
                )}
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
            {!(proposal && draft && !pending && !busy && (canCreate || draft.week)) &&
              optionsButton}
            {optionsOpen && (
              <>
                {draft && proposal && !busy && !pending && (
                  <>
                    {!draft.week && canCreate && draft.starts.length > 1 && (
                      <Action
                        label={changeStart ? 'Done changing date' : 'Change start date'}
                        secondary
                        compact
                        onPress={() => setChangeStart(!changeStart)}
                      />
                    )}
                    {changeStart &&
                      !draft.week &&
                      canCreate &&
                      draft.starts.map((date) => (
                        <Action
                          key={date}
                          label={dateLabel(date, true)}
                          secondary
                          compact
                          selected={date === start}
                          onPress={() => {
                            setStart(date);
                            setChangeStart(false);
                          }}
                        />
                      ))}
                  </>
                )}
                {composer && !draft?.week && (
                  <View style={{ gap: 6 }}>
                    {paragraph('Warm-up and cooldown')}
                    <Action
                      label="Main workout only"
                      secondary={!!extras}
                      compact
                      selected={!extras}
                      disabled={busy || pending}
                      onPress={() => setExtras(undefined)}
                    />
                    <Action
                      label="Include both within time limit"
                      secondary={!(extras === 'within')}
                      compact
                      selected={extras === 'within'}
                      disabled={busy || pending}
                      onPress={() => setExtras('within')}
                    />
                    <Action
                      label="Add both outside time limit"
                      secondary={!(extras === 'outside')}
                      compact
                      selected={extras === 'outside'}
                      disabled={busy || pending}
                      onPress={() => setExtras('outside')}
                    />
                    {paragraph('To request just one, message your coach.')}
                  </View>
                )}
                {props.onGuidedSetup && !guidedDraftFound && (
                  <Action
                    label="Guided setup"
                    secondary
                    compact
                    onPress={() => open(props.onGuidedSetup!)}
                  />
                )}
                {draft?.sharing ? (
                  <Action
                    label="Stop coaching sharing"
                    secondary
                    compact
                    onPress={() => consent(false)}
                  />
                ) : (
                  proposal && (
                    <>
                      {!composer && paragraph(coachingDisclosure)}
                      <Action
                        label="Allow coaching sharing"
                        disabled={busy}
                        secondary
                        compact
                        onPress={() => consent(true)}
                      />
                    </>
                  )
                )}
              </>
            )}
            {composer && (
              <View
                ref={composerAnchor}
                collapsable={false}
                onLayout={() => reveal()}
                style={{ gap: 8, minHeight: 1 }}
              >
                {ready && needsSharing && paragraph(coachingDisclosure)}
                {!stickyComposer && compose(reveal, blur)}
              </View>
            )}
          </>
        )}
      </FollowConversation>
    </Page>
  );
}

function FollowConversation({
  children,
}: {
  children: (targets: {
    reply: React.RefObject<View | null>;
    composerAnchor: React.RefObject<View | null>;
    reveal: (focus?: boolean) => void;
    blur: () => void;
  }) => ReactNode;
}) {
  const { reveal } = useConversationScroll();
  const reply = useRef<View>(null);
  const composerAnchor = useRef<View>(null);
  const editing = useRef(false);
  return children({
    reply,
    composerAnchor,
    reveal: (focus) => {
      if (focus) editing.current = true;
      reveal(
        { question: reply, composer: composerAnchor, preferReplyStart: !editing.current },
        focus,
      );
    },
    blur: () => {
      editing.current = false;
    },
  });
}
