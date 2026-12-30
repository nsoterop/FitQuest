import { useDistanceUnits } from '../account/DistanceUnitPreference';
import { NextWeek } from '../weekly-planning/NextWeek';
import { LoadingProgress } from '../../components/LoadingProgress';
import {
  hasHistoryConsent,
  historyConsentScope,
  historyConsentVersion,
} from '../../../../backend/src/shared/progressConsent';
import { JournalScreen } from '../journal/JournalScreen';
import {
  hasPlanningConsent,
  hasRecurringPlanningConsent,
  planningConsentScope,
  planningConsentVersion,
  planningDisclosure,
  recurringConsentVersion,
  recurringConsentScope,
} from '../../../../backend/src/shared/planningConsent';
import { PlanningPermission } from './PlanningPermission';
import { isDocumentVersion } from '../../../../backend/src/shared/documentPlanContract';
import { NutritionScreen } from '../nutrition/NutritionScreen';
import { ProgressScreen, type ProgressPreferences } from '../progress/ProgressScreen';
import type { WorkoutProgress } from '../../../../backend/src/shared/workoutProgress';
import type { WeightList } from '../../../../backend/src/shared/weightContract';
import { CompleteWeekView } from './CompleteWeekView';
import { Action, Page, ui, Tabs, Notice, type MainTab } from '../../components/Design';
import {
  DocumentToday,
  DocumentWeek,
  weekRange,
  DocumentWorkout,
  dateLabel,
  localToday,
  type WorkoutSelection,
} from './DocumentTrainingView';
import { useConversationScroll } from '../../components/ConversationScrollView';
import { LegacyClarification, LegacyDays, coverageText } from './LegacyTrainingView';
import { trainingStyles as styles } from './trainingStyles';
import { reviewRecovery, trainingFailure, type SubmittedFeedback } from './trainingRecovery';
import { useWorkoutCompletions } from './useWorkoutCompletions';
import type { RecoveryRequest } from '../onboarding/onboardingApi';
import { privateDrafts } from '../onboarding/onboardingDraftStorage';
import { WorkoutJournalAction } from '../journal/WorkoutJournalAction';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, TextInput, View } from 'react-native';
import {
  hasAcceptedTraining,
  acceptedPlanForDate,
  acceptedTrainingPlan,
  needsClarification,
  weekComplete,
  TrainingError,
  trainingError,
  trainingRequest,
  type TrainingState,
  type TrainingPlan,
} from './trainingApi';

type TrainingProps = {
  initialState?: TrainingState;
  initialTab?: MainTab;
  initialPlanId?: string;
  onAccount?: () => void;
  userId: string;
  accessToken: () => Promise<string>;
  onClose: () => void;
  onSessionEnded?: () => void;
  onClarify?: (request: RecoveryRequest) => void;
  generateOnOpen?: boolean;
  refreshVersion?: number;
  journalRefresh?: number;
};
export function TrainingScreen(props: TrainingProps) {
  return <AccountTrainingScreen key={props.userId} {...props} />;
}
function AccountTrainingScreen({
  initialState,
  initialTab,
  initialPlanId,
  onAccount,
  userId,
  accessToken,
  onClose,
  onSessionEnded,
  onClarify,
  generateOnOpen = false,
  refreshVersion = 0,
  journalRefresh = 0,
}: TrainingProps) {
  const [state, setState] = useState<TrainingState | null>(initialState ?? null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [selected, setSelected] = useState(initialPlanId ?? ''),
    [feedback, setFeedback] = useState('');
  const { unit: distanceUnit } = useDistanceUnits();
  const alive = useRef(true),
    pending = useRef<AbortController | null>(null),
    quietRequest = useRef<AbortController | null>(null),
    token = useRef(accessToken),
    ended = useRef(onSessionEnded);
  token.current = accessToken;
  ended.current = onSessionEnded;
  const [tab, setTab] = useState<MainTab>(
      initialTab ?? (initialState && hasAcceptedTraining(initialState) ? 'today' : 'week'),
    ),
    [workout, setWorkout] = useState<WorkoutSelection | null>(null),
    [blocked, setBlocked] = useState(false),
    [leaving, setLeaving] = useState(false),
    [daySelection, setDaySelection] = useState<WorkoutSelection>({
      date: localToday(initialState?.summary?.timeZone),
      index: 0,
    });
  const lastToday = useRef(localToday(initialState?.summary?.timeZone));
  const [exerciseIndex, setExerciseIndex] = useState<number>();
  const [nutritionOpened, setNutritionOpened] = useState(initialTab === 'nutrition');
  const [progressHistory, setProgressHistory] = useState<WorkoutProgress | null>(null);
  useEffect(() => {
    setProgressHistory(null);
  }, [journalRefresh]);
  const [progressPreferences, setProgressPreferences] = useState<ProgressPreferences | null>(null);
  const [weightList, setWeightList] = useState<WeightList | null>(null);
  const [completionRefresh, setCompletionRefresh] = useState(0);
  const [foregroundCompletionRefresh, setForegroundCompletionRefresh] = useState(0);
  useEffect(() => {
    if (tab === 'nutrition') setNutritionOpened(true);
  }, [tab]);
  const calendarRefresh = useRef((_fromAccount = false) => {}),
    calendarZone = useRef<string | undefined>(undefined);
  calendarZone.current = state?.summary?.timeZone;
  useEffect(() => {
    const refresh = (foreground = false) => {
      const today = localToday(calendarZone.current);
      if (today !== lastToday.current) {
        lastToday.current = today;
        setDaySelection({ date: today, index: 0 });
        calendarRefresh.current();
      } else if (foreground) calendarRefresh.current();
    };
    const timer = setInterval(() => refresh(), 60000);
    const subscription = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        refresh(true);
        setForegroundCompletionRefresh((n) => n + 1);
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (state?.summary?.timeZone) {
      const date = localToday(state.summary.timeZone);
      lastToday.current = date;
      setDaySelection({ date, index: 0 });
    }
  }, [state?.summary?.timeZone]);
  const [journalOpen, setJournalOpen] = useState<false | 'resume' | 'repeat'>(false);
  const [workoutPlan, setWorkoutPlan] = useState<TrainingPlan | null>(null);
  const initial = useRef(generateOnOpen),
    firstLoad = useRef(!initialState);
  // Scoped to this mounted account and summary. Consent from Settings has no generation intent.
  const generationIntent = useRef<number | null>(null);
  const submitted = useRef<SubmittedFeedback | null>(null);
  function update(s: TrainingState) {
    if (alive.current) {
      if (state && !hasAcceptedTraining(state) && hasAcceptedTraining(s)) setTab('today');
      setState(s);
      if (firstLoad.current) {
        firstLoad.current = false;
        if (!initialTab && hasAcceptedTraining(s)) setTab('today');
      }
      const { completed, feedback: savedFeedback } = reviewRecovery(s, selected, submitted.current);
      if (completed) {
        setFeedback((old) => (old === completed.feedback ? '' : old));
        submitted.current = null;
      }
      if (savedFeedback) setFeedback((old) => old || savedFeedback);
    }
  }
  async function run(
    work: (
      request: (
        path: string,
        method: 'GET' | 'POST' | 'PUT',
        body?: unknown,
      ) => Promise<TrainingState>,
    ) => Promise<void>,
    quiet = false,
  ) {
    if (pending.current) {
      if (quiet || pending.current !== quietRequest.current) return;
      pending.current.abort();
    }
    const c = new AbortController();
    quietRequest.current = quiet ? c : null;
    pending.current = c;
    if (!quiet) {
      setBusy(true);
      setError('');
    }
    const timer = setTimeout(() => c.abort(), 210000);
    let methodUsed = 'GET';
    try {
      const t = await token.current();
      if (!alive.current || c.signal.aborted) return;
      const request = async (path: string, method: 'GET' | 'POST' | 'PUT', body?: unknown) => {
        if (!alive.current || c.signal.aborted) throw Error();
        methodUsed = method;
        const next = await trainingRequest(path, method, body, t, c.signal);
        if (!alive.current || c.signal.aborted) throw Error();
        if (!quiet && next.summary?.sourceConversation)
          await privateDrafts.clear(userId, next.summary.sourceConversation);
        if (!alive.current || c.signal.aborted || pending.current !== c) throw Error();
        update(
          path.startsWith('?offset=') && state
            ? {
                ...next,
                plans: [
                  ...state.plans.filter((p) => !next.plans.some((n) => n.id === p.id)),
                  ...next.plans,
                ],
              }
            : next,
        );
        if (
          path === '/accept' &&
          next.plans
            .find((p) => p.id === (body as { planId?: string })?.planId)
            ?.dates.includes(localToday(next.summary?.timeZone))
        ) {
          setTab('today');
          setWorkout(null);
        }
        if (method === 'GET' && !quiet) setBlocked(false);
        return next;
      };
      await work(request);
    } catch (e) {
      if (alive.current && pending.current === c) {
        if (e instanceof TrainingError && e.code === 'session_ended') ended.current?.();
        else if (!quiet) {
          const failure = trainingFailure(e, c.signal.aborted, methodUsed);
          if (failure.blocked) setBlocked(true);
          setError(failure.message);
        }
      }
    } finally {
      clearTimeout(timer);
      if (pending.current === c) {
        pending.current = null;
        quietRequest.current = null;
        if (alive.current) setBusy(false);
      }
    }
  }
  calendarRefresh.current = (fromAccount = false) => {
    if (!pending.current && (fromAccount || !feedback.trim()) && !journalOpen)
      void run(async (request) => {
        await request('', 'GET');
      }, true);
  };
  useEffect(() => {
    if (refreshVersion) {
      generationIntent.current = null;
      calendarRefresh.current(true);
    }
  }, [refreshVersion]);
  const current = state?.plans.find(
    (p) => p.summaryRevision === state.summary?.revision && !p.weekStart,
  );
  const shown = state?.plans.find((p) => p.id === selected) ?? current ?? state?.plans[0];
  const onboarded = !!state && hasAcceptedTraining(state);
  const accepted = acceptedPlanForDate(state, daySelection.date);
  const completionPlan = workout
    ? (workoutPlan ?? undefined)
    : tab === 'today'
      ? accepted
      : tab === 'week'
        ? shown
        : undefined;
  const completion = useWorkoutCompletions({
    plan:
      !journalOpen && isDocumentVersion(completionPlan?.schemaVersion) ? completionPlan : undefined,
    userId,
    accessToken,
    onSessionEnded,
    refreshVersion: `${refreshVersion ?? 0}:${completionRefresh}`,
    warmRefreshVersion: foregroundCompletionRefresh,
  });
  const openWorkout = (plan: TrainingPlan | undefined, selection: WorkoutSelection) => {
    if (plan?.reviewState === 'accepted') {
      setWorkoutPlan(plan);
      setExerciseIndex(0);
      setWorkout(selection);
    }
  };
  const overviewReady =
    shown?.schemaVersion === 'complete-week-v1' || isDocumentVersion(shown?.schemaVersion)
      ? !!shown.completeReady
      : !!shown?.outline && !needsClarification(shown.outline) && !shown.outline.coverage.length;
  const reviewing =
    (shown?.reviewState === 'draft' || shown?.reviewState === 'accepted') &&
    (shown?.schemaVersion === 'complete-week-v1' ||
      isDocumentVersion(shown?.schemaVersion) ||
      !shown?.outlineFirst ||
      !weekComplete(shown));
  const reviewJob = shown?.jobs.find((j) => j.target === `review:${shown.planRevision}`);
  const inFlight = shown?.jobs.some((j) => j.status === 'pending');
  type Request = Parameters<Parameters<typeof run>[0]>[0];
  async function initialPlan(request: Request, s: TrainingState, retry = false) {
    if (!s.summary) return;
    if (!hasPlanningConsent(s.consent)) return;
    let p = s.plans.find((x) => x.summaryRevision === s.summary!.revision && !x.weekStart);
    if (!p) {
      s = await request('/plans', 'POST', { revision: s.summary.revision });
      p = s.plans.find((x) => x.summaryRevision === s.summary!.revision && !x.weekStart);
    }
    if (!p) return;
    setSelected(p.id);
    // A completion callback may be replayed after a lost response. Only a pristine
    // plan auto-generates; saved/failed/pending work needs an explicit weekly action.
    if (!retry && (p.completeReady || p.outline || p.days.length || p.jobs.length)) return;
    const target =
      p.schemaVersion === 'complete-week-v1' || isDocumentVersion(p.schemaVersion)
        ? 'week'
        : p.outlineFirst
          ? 'outline'
          : 'week';
    const job = p.jobs.find((j) => j.target === target);
    await request('/generate', 'POST', {
      summaryRevision: s.summary!.revision,
      planId: p.id,
      target,
      retryAttempt: retry && job?.status === 'failed' ? job.attemptId : null,
    });
  }
  async function continueGeneration(request: Request, s: TrainingState) {
    if (generationIntent.current === null || !hasPlanningConsent(s.consent)) return;
    const revision = generationIntent.current;
    generationIntent.current = null; // Consume before any potentially uncertain paid request.
    if (s.summary?.revision !== revision) throw new TrainingError('summary_changed');
    await initialPlan(request, s);
  }
  useEffect(() => {
    alive.current = true;
    void run(async (request) => {
      const s = await request('', 'GET');
      if (initial.current) {
        initial.current = false;
        if (s.summary && !hasPlanningConsent(s.consent))
          generationIntent.current = s.summary.revision;
        else await initialPlan(request, s);
      }
    });
    return () => {
      alive.current = false;
      generationIntent.current = null;
      pending.current?.abort();
      pending.current = null;
    };
  }, [userId]);
  const button = (label: string, press: () => void, secondary = false, disabled = false) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy || disabled || (blocked && !secondary)}
      onPress={press}
      style={[
        styles.button,
        secondary && styles.secondary,
        (busy || disabled || (blocked && !secondary)) && { opacity: 0.5 },
      ]}
    >
      <Text style={secondary ? ui.secondaryText : styles.buttonText}>{label}</Text>
    </Pressable>
  );
  function clarification(
    value: { clarification?: { question: string; reason: string } | null; coverage: string[] },
    target: string,
    plan = shown,
  ) {
    if (!plan || !state?.summary) return null;
    return (
      <LegacyClarification
        value={value}
        action={
          plan.summaryRevision === state.summary.revision &&
          onClarify &&
          button('Continue clarification', () =>
            onClarify({ planId: plan.id, summaryRevision: state.summary!.revision, target }),
          )
        }
      />
    );
  }
  const document = isDocumentVersion(shown?.schemaVersion);
  const calendar = document && shown?.reviewState === 'accepted';
  const permitted = hasPlanningConsent(state?.consent);
  const needsHistory = !!shown?.weekStart && !hasHistoryConsent(state?.historyConsent);
  const coachingStopped = !!state?.coaching && state.coachingSharing === false;
  const needsUpdatePermission = document && (!permitted || needsHistory || coachingStopped);
  function allowManualUpdates() {
    if (!state || coachingStopped || blocked || inFlight) return;
    void run(async (request) => {
      // Manual revision permissions never enroll the account in automatic Sunday planning.
      if (!permitted) {
        const confirmed = await request('/consent', 'PUT', {
          version: planningConsentVersion,
          scope: planningConsentScope,
          granted: true,
          expectedRevision: state.consent?.revision ?? 0,
        });
        if (!hasPlanningConsent(confirmed.consent)) return;
      }
      if (needsHistory)
        await request('/history-consent', 'PUT', {
          version: historyConsentVersion,
          scope: historyConsentScope,
          granted: true,
          expectedRevision: state.historyConsent?.revision ?? 0,
        });
    });
  }
  const changeConsent = (granted: boolean) =>
    void run(async (request) => {
      if (!granted) generationIntent.current = null;
      const confirmed = await request('/consent', 'PUT', {
        version: recurringConsentVersion,
        scope: recurringConsentScope,
        granted,
        expectedRevision: state?.consent?.revision ?? 0,
        expectedHistoryRevision: state?.historyConsent?.revision ?? 0,
      });
      if (granted) await continueGeneration(request, confirmed);
    });
  const nextWeek =
    state && onboarded ? (
      <NextWeek
        key={userId}
        userId={userId}
        state={state}
        busy={busy || blocked || !!feedback.trim()}
        onOpen={(id) => {
          setSelected(id);
          setTab('week');
        }}
        onRequest={async (path, method, body) => {
          if (pending.current && pending.current !== quietRequest.current)
            throw new TrainingError('unavailable');
          let result: TrainingState | undefined;
          await run(async (request) => {
            const next = await request(path, method, body);
            if (path === '/next-week' && next.nextPlanId) {
              setSelected(next.nextPlanId);
              setTab('week');
              const p = next.plans.find((x) => x.id === next.nextPlanId);
              if (p && !p.completeReady && !p.jobs.length)
                await request('/generate', 'POST', {
                  planId: p.id,
                  summaryRevision: p.summaryRevision,
                  target: 'week',
                  retryAttempt: null,
                });
            }
            result = next;
          });
          // Wait for run's finally to release the request lock before draft pagination/recovery.
          if (!result) throw new TrainingError('unavailable');
          return result;
        }}
      />
    ) : null;
  const close = () => {
    if (feedback.trim()) setLeaving(true);
    else onClose();
  };
  const body = (
    <View style={styles.screen}>
      <View style={ui.row}>
        <Text accessibilityRole="header" style={[ui.title, { flexShrink: 1 }]}>
          {document
            ? shown?.reviewState === 'accepted'
              ? 'Your week.'
              : 'Review your week.'
            : 'Your training'}
        </Text>
        {calendar && shown && <Text style={ui.supporting}>{weekRange(shown.dates)}</Text>}
      </View>
      {busy && !calendar && (
        <Text accessibilityLiveRegion="polite" style={styles.copy}>
          Loading or generating…
        </Text>
      )}
      {state && !state.summary && !calendar && (
        <Text style={styles.copy}>
          Complete onboarding to save a training summary and create your week.
        </Text>
      )}
      {state?.summary && !calendar && (
        <>
          {!(onboarded && state.coaching) && !hasRecurringPlanningConsent(state.consent) && (
            <PlanningPermission
              consent={state.consent}
              historyConsent={state.historyConsent}
              timeZone={state.summary.timeZone}
              busy={busy || blocked}
              onChange={changeConsent}
            />
          )}
          {!current &&
            permitted &&
            button(
              onboarded ? 'Create week from updated summary' : 'Generate weekly plan',
              () => void run((request) => initialPlan(request, state, true)),
            )}
          {current && current.jobs.some((j) => j.error === 'summary_needs_correction')
            ? clarification({ coverage: ['summary_needs_correction'] }, 'outline', current)
            : current &&
              permitted &&
              (!current.outlineFirst || !current.outline) &&
              !weekComplete(current) &&
              !current.jobs.some((j) => j.status === 'pending') &&
              !(
                current.outline &&
                (needsClarification(current.outline) || current.outline.coverage.length)
              ) &&
              !current.days.some((d) => needsClarification(d.detail) || d.detail.coverage.length) &&
              button(
                current.outlineFirst
                  ? current.jobs.some((j) => j.target === 'outline' && j.status === 'failed')
                    ? 'Retry weekly outline'
                    : 'Generate weekly outline'
                  : current.jobs.some((j) => j.target === 'week' && j.status === 'failed')
                    ? current.jobs.some((j) => j.target === 'week' && j.stage === 'workouts')
                      ? 'Retry workouts'
                      : current.jobs.some((j) => j.target === 'week' && j.stage === 'outline')
                        ? 'Retry plan outline'
                        : 'Retry weekly plan'
                    : current.outline
                      ? 'Complete weekly plan'
                      : 'Generate weekly plan',
                () => void run((request) => initialPlan(request, state, true)),
              )}
        </>
      )}
      {shown && (
        <View style={{ gap: 14 }}>
          {calendar && (
            <DocumentWeek
              plan={shown}
              completed={completion.completed}
              onOpen={(selection) => openWorkout(shown, selection)}
            />
          )}
          {!calendar && (
            <Text style={ui.copy}>
              {dateLabel(shown.dates[0]!)} – {dateLabel(shown.dates.at(-1)!)}
            </Text>
          )}
          {!calendar && shown.contextCapturedAt && (
            <Text style={ui.copy}>
              Progress captured {new Date(shown.contextCapturedAt).toLocaleString()}.
              {shown.contextChanged
                ? ' New or changed context is available. This saved request stays unchanged; use an explicit revision to include updates.'
                : ''}
            </Text>
          )}
          {shown.weekStart &&
            shown.jobs.some((j) => j.status === 'failed') &&
            !shown.completeReady &&
            !shown.jobs.some((j) => j.status === 'pending') &&
            button(
              'Retry upcoming week',
              () =>
                void run(async (request) => {
                  const job = shown.jobs.find((j) => j.target === 'week');
                  await request('/generate', 'POST', {
                    planId: shown.id,
                    summaryRevision: shown.summaryRevision,
                    target: 'week',
                    retryAttempt: job?.status === 'failed' ? job.attemptId : null,
                  });
                }),
              false,
              !permitted || !hasHistoryConsent(state?.historyConsent),
            )}
          {shown.reviewState === 'legacy' && (
            <Text style={styles.small}>Saved plan — acceptance was not recorded.</Text>
          )}
          {!!shown.outline?.arrangementNote && (
            <Text style={styles.copy}>{shown.outline.arrangementNote}</Text>
          )}
          {!!shown.reviewNote && <Text style={styles.copy}>{shown.reviewNote}</Text>}
          {shown.summaryRevision !== state?.summary?.revision && (
            <Text style={styles.small}>
              Saved before your summary correction. Its existing sessions remain unchanged. Create a
              new week for future generation.
            </Text>
          )}
          {shown.outline && needsClarification(shown.outline)
            ? clarification(shown.outline, 'outline')
            : shown.outline?.coverage.map((code) => (
                <Text key={code} style={styles.error}>
                  {coverageText[code] ?? 'Catalog coverage is limited.'} A usable outline has not
                  been created.
                </Text>
              ))}
          {shown.outline?.goalDecisions
            ?.filter((g) => g.status !== 'addressed')
            .map((g, i) => (
              <Text key={`goal-${i}`} style={styles.small}>
                {g.goal}: {g.reason}
              </Text>
            ))}
          {shown.jobs
            .filter(
              (j) =>
                j.status !== 'completed' &&
                (j.target === `review:${shown.planRevision}` ||
                  j.target === 'week' ||
                  j.target === `details:${shown.planRevision}` ||
                  !shown.jobs.some((x) => x.target === 'week')),
            )
            .map((j) => (
              <Text key={j.target} style={styles.copy}>
                {j.stage === 'outline'
                  ? 'Plan outline'
                  : j.stage === 'workouts'
                    ? 'Workouts'
                    : j.target.startsWith('review:')
                      ? 'Changes'
                      : j.target === 'week'
                        ? 'Week'
                        : j.target.startsWith('details:')
                          ? 'Workouts'
                          : j.target}
                :{' '}
                {j.status === 'pending'
                  ? 'Generation in progress. Reload to check.'
                  : j.stage === 'outline' && j.error === 'outline_conversion'
                    ? 'The outline could not be read reliably. No workouts were requested. You can explicitly retry the outline.'
                    : trainingError(j.error ?? 'unavailable')}
                {j.stage === 'workouts' && j.status === 'failed'
                  ? ' Your outline is saved. Retry uses it without another outline request unless your answers, profile or revision feedback have changed.'
                  : ''}
              </Text>
            ))}
          {!shown.outline &&
            shown.jobs
              .filter((j) => j.rawResponse && j.status === 'failed')
              .map((j) => (
                <View key={`raw-${j.target}`} style={styles.day}>
                  <Text style={styles.label}>Response saved for recovery — not a usable plan</Text>
                  <Text style={styles.copy}>
                    {j.error === 'outline_conversion'
                      ? 'The response could not be converted into a complete dated outline. Retry checks the saved response first; a new AI request is used only if it still cannot be converted.'
                      : 'The response did not produce a usable outline. An explicit retry requests a new plan.'}
                  </Text>
                </View>
              ))}
          {document && !calendar && (
            <DocumentWeek
              plan={shown}
              completed={completion.completed}
              onOpen={(selection) => openWorkout(shown, selection)}
            />
          )}
          {shown.schemaVersion === 'complete-week-v1' && <CompleteWeekView plan={shown} />}
          <LegacyDays shown={shown} distanceUnit={distanceUnit} clarification={clarification} />
          {reviewing &&
            (shown.outlineFirst ? overviewReady : weekComplete(shown)) &&
            (shown.weekStart || shown.summaryRevision === state?.summary?.revision) && (
              <View style={styles.day}>
                <Text style={ui.section}>Plan feedback</Text>
                <View>
                  <Text
                    accessibilityRole={shown.reviewQuestion ? 'alert' : undefined}
                    style={styles.copy}
                  >
                    {shown.reviewQuestion ?? 'What would you change, and what should stay?'}
                  </Text>
                </View>
                <View style={styles.exercise}>
                  <FeedbackInput
                    accessibilityLabel="Plan feedback"
                    value={feedback}
                    multiline
                    maxLength={2000}
                    editable={!busy && !inFlight}
                    style={[styles.input, { maxHeight: 140 }]}
                    onChangeText={setFeedback}
                    placeholder="Tell me what to change or keep"
                  />
                  <Text style={styles.small}>
                    Feedback and the saved plan are shared with OpenAI for a revision
                    {isDocumentVersion(shown.schemaVersion)
                      ? ' in one request.'
                      : shown.schemaVersion === 'complete-week-v1'
                        ? ' using its saved planning format.'
                        : '.'}{' '}
                    Only context needed for review and recovery is retained.{' '}
                    {shown.schemaVersion === 'complete-week-v1' ||
                    isDocumentVersion(shown.schemaVersion)
                      ? 'Use this plan reveals the saved exercises without another AI request.'
                      : shown.outlineFirst
                        ? 'Confirming the outline sends it, your saved context and the exercise catalog to OpenAI to create all workouts together.'
                        : 'Acceptance makes no AI request.'}
                  </Text>
                  {!!feedback && button('Clear feedback', () => setFeedback(''), true, !!inFlight)}
                  {needsUpdatePermission && !inFlight && !blocked && (
                    <View style={{ gap: 8 }}>
                      {coachingStopped ? (
                        <>
                          <Text style={styles.copy}>
                            To update this week, allow sharing in your coaching conversation under
                            Account → Sharing permission & coaching.
                          </Text>
                          {onAccount && button('Open Account', onAccount, true)}
                        </>
                      ) : (
                        <>
                          <Text style={styles.copy}>
                            Allow OpenAI sharing for manual updates. This keeps your Sunday planning
                            setting separate.
                          </Text>
                          {!permitted && <Text style={styles.small}>{planningDisclosure}</Text>}
                          {needsHistory && (
                            <Text style={styles.small}>
                              This also permits sharing your workout results, session notes
                              (including health or pain feedback) and body-weight history with
                              OpenAI for planning. You can withdraw permission in Account.
                            </Text>
                          )}
                          {button('Allow sharing for updates', allowManualUpdates, true)}
                        </>
                      )}
                    </View>
                  )}
                  {!feedback.trim() && !inFlight && !needsUpdatePermission && !blocked && (
                    <Text style={styles.small}>
                      Enter what you want to change to update this week.
                    </Text>
                  )}
                  {button(
                    reviewJob?.status === 'failed' ? 'Retry changes' : 'Update this week',
                    () =>
                      void run(async (request) => {
                        submitted.current = {
                          planId: shown.id,
                          planRevision: shown.planRevision!,
                          feedback,
                        };
                        const result = await request('/review', 'POST', {
                          planId: shown.id,
                          summaryRevision: shown.summaryRevision,
                          planRevision: shown.planRevision,
                          feedback,
                          retryAttempt: reviewJob?.status === 'failed' ? reviewJob.attemptId : null,
                        });
                        const next = result.plans.find((p) => p.id === shown.id);
                        if (next?.planRevision !== shown.planRevision) setFeedback('');
                      }),
                    false,
                    !feedback.trim() || !!inFlight || needsUpdatePermission,
                  )}
                  {shown.reviewState === 'draft' &&
                    !shown.outlineFirst &&
                    button(
                      'Use this plan',
                      () =>
                        void run(async (request) => {
                          await request('/accept', 'POST', {
                            planId: shown.id,
                            summaryRevision: shown.summaryRevision,
                            planRevision: shown.planRevision,
                          });
                        }),
                      false,
                      !!feedback.trim() || !!inFlight || !!shown.reviewQuestion,
                    )}
                  {shown.outlineFirst && (
                    <Text style={styles.small}>
                      This older outline has no saved exercises yet. Creating its workouts makes a
                      new AI request.
                    </Text>
                  )}
                  {shown.outlineFirst &&
                    button(
                      shown.jobs.some(
                        (j) =>
                          j.target === `details:${shown.planRevision}` && j.status === 'failed',
                      )
                        ? 'Retry creating workouts'
                        : 'Create workouts from this older outline',
                      () =>
                        void run(async (request) => {
                          const job = shown.jobs.find(
                            (j) => j.target === `details:${shown.planRevision}`,
                          );
                          await request('/generate', 'POST', {
                            planId: shown.id,
                            summaryRevision: shown.summaryRevision,
                            planRevision: shown.planRevision,
                            confirmOutline: true,
                            target: 'week',
                            retryAttempt: job?.status === 'failed' ? job.attemptId : null,
                          });
                        }),
                      false,
                      !!feedback.trim() || !!inFlight || !!shown.reviewQuestion || !!error,
                    )}
                </View>
              </View>
            )}
        </View>
      )}
      {nextWeek}
      {state?.nextOffset &&
        button(
          'Older saved weeks',
          () =>
            void run(async (request) => {
              await request('?offset=' + state.nextOffset, 'GET');
            }),
          true,
          !!feedback.trim(),
        )}
      {state && state.plans.length > 1 && (
        <View>
          {state.plans
            .filter((p) => p.id !== shown?.id)
            .map((p) =>
              button(
                `View saved week ${p.dates[0]} · revision ${p.summaryRevision}`,
                () => {
                  setSelected(p.id);
                  setDaySelection({ date: localToday(state.summary?.timeZone), index: 0 });
                  setFeedback(
                    p.jobs.find((j) => j.target === `review:${p.planRevision}`)?.feedback ?? '',
                  );
                },
                true,
                !!feedback.trim(),
              ),
            )}
        </View>
      )}
    </View>
  );
  if (!state && !error) return <LoadingProgress onAccount={onAccount} />;
  const journal =
    journalOpen && workout && workoutPlan ? (
      <JournalScreen
        onWorkoutChanged={() => setProgressHistory(null)}
        initialExercise={exerciseIndex}
        userId={userId}
        accessToken={accessToken}
        onSessionEnded={onSessionEnded}
        onBack={() => {
          setJournalOpen(false);
          setCompletionRefresh((n) => n + 1);
        }}
        source={{
          planId: workoutPlan.id,
          revision: workoutPlan.planRevision!,
          date: workout.date,
          sessionIndex: workout.index,
        }}
        repeat={journalOpen === 'repeat'}
      />
    ) : null;
  const nutritionActive = tab === 'nutrition' && !journal;
  const trainingPage = (
    <View
      style={{ flex: 1, display: tab === 'nutrition' || tab === 'progress' ? 'none' : 'flex' }}
      accessibilityElementsHidden={tab === 'nutrition' || tab === 'progress'}
      importantForAccessibility={
        tab === 'nutrition' || tab === 'progress' ? 'no-hide-descendants' : 'auto'
      }
    >
      <Page
        onAccount={workout ? undefined : onAccount}
        onBack={workout ? () => setWorkout(null) : undefined}
        backLabel={tab === 'week' ? 'Back to week' : 'Back to day'}
        scrollKey={
          workout
            ? `${workout.date}:${workout.index}`
            : `${tab}:${error ? (blocked ? 'blocked' : 'error') : 'ready'}`
        }
        footer={
          workout && workoutPlan?.reviewState === 'accepted' ? (
            <View style={ui.actions}>
              <WorkoutJournalAction
                userId={userId}
                accessToken={accessToken}
                source={{
                  planId: workoutPlan.id,
                  revision: workoutPlan.planRevision!,
                  date: workout.date,
                  sessionIndex: workout.index,
                }}
                onOpen={() => setJournalOpen('resume')}
              />
            </View>
          ) : onboarded ? (
            <Tabs nutrition value={tab} onChange={setTab} />
          ) : undefined
        }
      >
        {!!error && (
          <Notice title={blocked ? 'Check saved progress' : undefined} error>
            {error}
          </Notice>
        )}
        {leaving && (
          <Notice title="Keep your changes?">
            <Text>Leaving this screen discards unsubmitted plan feedback.</Text>
          </Notice>
        )}
        {leaving && (
          <>
            {button('Keep editing', () => setLeaving(false), true)}
            {button('Discard changes and leave', onClose, true)}
          </>
        )}
        {completion.loading && <Text style={ui.copy}>Checking workout completion…</Text>}
        {completion.error && (
          <>
            <Notice title="Workout completion unavailable">
              Could not check saved completion. Your workouts are still available.
            </Notice>
            <Action
              label="Retry workout completion"
              secondary
              onPress={() => setCompletionRefresh((n) => n + 1)}
            />
          </>
        )}
        {workout && workoutPlan?.reviewState === 'accepted' ? (
          <>
            <DocumentWorkout
              plan={workoutPlan}
              selection={workout}
              completed={completion.completed}
            />
            <Action
              label="Record another occurrence"
              secondary
              onPress={() => setJournalOpen('repeat')}
            />
          </>
        ) : tab === 'today' &&
          isDocumentVersion(accepted?.schemaVersion) &&
          accepted.documentOverview ? (
          <DocumentToday
            selection={daySelection}
            onSelect={setDaySelection}
            plan={accepted}
            completed={completion.completed}
            onOpen={(selection) => openWorkout(accepted, selection)}
            onExercise={(index) => {
              openWorkout(accepted, daySelection);
              setExerciseIndex(index);
              setJournalOpen('resume');
            }}
          />
        ) : tab === 'today' ? (
          <>
            <Text accessibilityRole="header" style={ui.title}>
              Today.
            </Text>
            <Text style={ui.copy}>
              {!state
                ? error
                  ? 'Saved training hasn’t loaded yet.'
                  : 'Loading your saved training…'
                : state.summary
                  ? onboarded
                    ? 'Outside your saved week. No workout is saved for this date.'
                    : 'Open your saved week to review its current status and sessions.'
                  : 'Complete onboarding to build your week.'}
            </Text>
            {!state?.summary && button('Start onboarding', close, true)}
          </>
        ) : (
          body
        )}
        {!workout &&
          (blocked || !!error || inFlight || (!state && !busy)) &&
          button(
            blocked || inFlight ? 'Check status' : 'Retry loading saved training',
            () =>
              void run(async (request) => {
                const confirmed = await request('', 'GET');
                await continueGeneration(request, confirmed);
              }),
            true,
          )}
      </Page>
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      {journal ?? trainingPage}
      {(nutritionOpened || tab === 'nutrition') && onboarded && (
        <View
          style={{ flex: 1, display: nutritionActive ? 'flex' : 'none' }}
          accessibilityElementsHidden={!nutritionActive}
          importantForAccessibility={nutritionActive ? 'auto' : 'no-hide-descendants'}
        >
          <NutritionScreen
            userId={userId}
            accessToken={accessToken}
            onSessionEnded={onSessionEnded}
            onAccount={onAccount}
            onTab={setTab}
            active={nutritionActive}
            targetVersion={`${refreshVersion}:${state?.plans
              .filter((p) => p.reviewState === 'accepted')
              .map((p) => `${p.id}:${p.planRevision}`)
              .join(',')}`}
          />
        </View>
      )}
      {tab === 'progress' && onboarded && (
        <ProgressScreen
          journalRefresh={journalRefresh}
          history={progressHistory}
          onHistory={setProgressHistory}
          prefs={progressPreferences}
          onPreferences={setProgressPreferences}
          weightList={weightList}
          onWeightList={setWeightList}
          plan={
            acceptedPlanForDate(state, localToday(state?.summary?.timeZone))?.documentPlan ??
            state?.plans.map(acceptedTrainingPlan).find((plan) => plan?.documentPlan)?.documentPlan
          }
          userId={userId}
          accessToken={accessToken}
          onSessionEnded={onSessionEnded}
          onAccount={onAccount}
          onTab={setTab}
        />
      )}
    </View>
  );
}
function FeedbackInput(props: React.ComponentProps<typeof TextInput>) {
  const composer = useRef<View | null>(null),
    question = useRef<View | null>(null),
    focused = useRef(false),
    scroll = useConversationScroll();
  const reveal = (focus = false) => scroll.reveal({ composer, question }, focus);
  return (
    <View
      ref={composer}
      collapsable={false}
      onLayout={() => {
        if (focused.current) reveal();
      }}
    >
      <TextInput
        {...props}
        onFocus={() => {
          focused.current = true;
          reveal(true);
        }}
        onBlur={() => {
          focused.current = false;
        }}
        onContentSizeChange={() => {
          if (focused.current) reveal();
        }}
      />
    </View>
  );
}
