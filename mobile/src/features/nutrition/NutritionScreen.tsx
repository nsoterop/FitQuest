import { DiaryDatePicker } from './DiaryDatePicker';
import { nutritionTargetRequest, TrainingError } from '../training/trainingApi';
import type { AcceptedNutrition } from '../../../../backend/src/shared/documentPlanContract';
import { FoodLibraryScreen } from './FoodLibraryScreen';
import { MealCategory } from './MealCategory';
import { SavedMealPicker } from './SavedMealPicker';
import { refreshAfterMs, useMealLibrary } from './useMealLibrary';
import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Pressable, Text, View } from 'react-native';
import { Action, Page, Notice, ui, colors, type MainTab } from '../../components/Design';
import {
  foodToday,
  foodWeek,
  nutrients,
  foodNutrients,
  validFoodDocument,
  type FoodDocument,
  type FoodItem,
  type FoodCommand,
  type FoodOperation,
  type FoodState,
  type FoodEntry,
} from '../../../../backend/src/shared/foodContract';
import { foodRequest, FoodError, foodMessage } from './foodApi';
import { freshFoodDraft, useFoodDraft } from './useFoodDraft';
import { operationId } from '../onboarding/onboardingApi';
import { Tabs } from '../../components/Design';
import {
  FoodField,
  FoodSummary,
  FoodTrends,
  DiarySummary,
  MealRow,
  foodLabels as labels,
  foodSource as source,
  foodUnit as unit,
} from './FoodDisplay';
export {
  FoodField,
  FoodSummary,
  FoodTrends,
  SecondaryFoodAmounts,
  foodLabels,
} from './FoodDisplay';

const blankItem = (): FoodItem => ({
  name: '',
  portion: '',
  quantity: null,
  unit: null,
  nutrients: Object.fromEntries(
    nutrients.map((n) => [n, { value: null, source: 'unknown' }]),
  ) as FoodItem['nutrients'],
});
type Props = {
  userId: string;
  accessToken: () => Promise<string>;
  onSessionEnded?: () => void;
  onAccount?: () => void;
  onTab: (tab: MainTab) => void;
  active?: boolean;
  targetVersion?: string;
};
export function NutritionScreen(props: Props) {
  return <AccountNutritionScreen key={props.userId} {...props} />;
}
const diaryPath = (date: string, zone: string, trends: boolean) =>
  `?date=${date}&timeZone=${encodeURIComponent(zone)}${trends ? '&window=rolling' : ''}`;

function AccountNutritionScreen({
  userId,
  accessToken,
  onSessionEnded,
  onAccount,
  onTab,
  active = true,
  targetVersion = '',
}: Props) {
  const libraryTrigger = useRef<View>(null);
  const [library, setLibrary] = useState(false),
    [picking, setPicking] = useState(false),
    [librarySource, setLibrarySource] = useState<FoodEntry | null>(null);
  const meals = useMealLibrary(active && (library || picking), accessToken, onSessionEnded);
  const diaryChanged = useRef(false);
  function markDiaryChanged() {
    diaryChanged.current = true;
  }
  function closeMealList() {
    if (diaryChanged.current) {
      diaryChanged.current = false;
      setDiaries(new Map());
      setReload((n) => n + 1);
    }
  }
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [date, setDate] = useState(foodToday(zone)),
    [editingDate, setEditingDate] = useState(false),
    [diaries, setDiaries] = useState(new Map<string, { state: FoodState; readAt: number }>()),
    [view, setView] = useState<'diary' | 'trends' | 'compose' | 'manual' | 'review' | 'detail'>(
      'diary',
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [detail, setDetail] = useState<string | null>(null),
    [deleteConfirm, setDeleteConfirm] = useState(false),
    [now, setNow] = useState(Date.now()),
    [reload, setReload] = useState(0);
  const followToday = useRef(true),
    refreshDue = useRef(false),
    dateRef = useRef(date),
    zoneRef = useRef(zone),
    diaryLoading = useRef<string | null>(null),
    trendsRef = useRef(false),
    targetReadAt = useRef(0),
    targetPending = useRef<AbortController | null>(null),
    targetScope = useRef(`${date}:${targetVersion}`),
    visited = useRef(false);
  dateRef.current = date;
  zoneRef.current = zone;
  trendsRef.current = view === 'trends';
  const scope = diaryPath(date, zone, view === 'trends');
  const snapshot = diaries.get(scope);
  const state = snapshot?.state ?? null;
  function selectDate(d: string) {
    followToday.current = d === foodToday(zoneRef.current);
    dateRef.current = d;
    setDate(d);
  }
  const [targetRefresh, setTargetRefresh] = useState(0);
  const [target, setTarget] = useState<AcceptedNutrition | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    targetPending.current = controller;
    const scope = `${date}:${targetVersion}`;
    if (scope !== targetScope.current) {
      targetScope.current = scope;
      setTarget(null);
    }
    void accessToken()
      .then((t) => nutritionTargetRequest(date, t, controller.signal))
      .then((t) => {
        if (!controller.signal.aborted) {
          setTarget(t);
          targetReadAt.current = Date.now();
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setTarget(null);
          if (e instanceof TrainingError && e.code === 'session_ended') onSessionEnded?.();
        }
      })
      .finally(() => {
        if (targetPending.current === controller) targetPending.current = null;
      });
    return () => {
      controller.abort();
      if (targetPending.current === controller) targetPending.current = null;
    };
  }, [userId, date, targetRefresh, targetVersion]);
  const daily = target?.nutrition.status === 'available' ? target.nutrition : null;
  const token = useRef(accessToken),
    ended = useRef(onSessionEnded);
  token.current = accessToken;
  ended.current = onSessionEnded;
  const {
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
  } = useFoodDraft(userId, date, zone);
  useEffect(() => {
    if (!active) {
      Keyboard.dismiss();
      return;
    }
    const refresh = (foreground = false) => {
      const nextZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      zoneRef.current = nextZone;
      setZone(nextZone);
      setNow(Date.now());
      if (foreground) {
        setTargetRefresh((n) => n + 1);
        setDiaries(
          (saved) => new Map([...saved].map(([key, value]) => [key, { ...value, readAt: 0 }])),
        );
        if (!diaryLoading.current) setReload((n) => n + 1);
      }
    };
    refresh();
    if (visited.current) {
      if (!targetPending.current && Date.now() - targetReadAt.current >= refreshAfterMs)
        setTargetRefresh((n) => n + 1);
      if (!snapshot || Date.now() - snapshot.readAt >= refreshAfterMs) {
        if (pending.current) {
          if (!diaryLoading.current) refreshDue.current = true;
        } else setReload((n) => n + 1);
      }
    }
    visited.current = true;
    const timer = setInterval(() => refresh(), 1000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh(true);
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [active]);
  useEffect(() => {
    const today = foodToday(zone, new Date(now));
    if (
      followToday.current &&
      !busy &&
      !library &&
      !editingDate &&
      ['diary', 'trends'].includes(view) &&
      date !== today
    )
      selectDate(today);
  }, [now, zone, busy, view, library, editingDate, date]);
  useEffect(() => {
    if (ready && !draftError && !restoreFailed) void persist(draft).catch(() => {});
  }, [draft, ready, draftError, restoreFailed]);
  useEffect(() => {
    if (!ready || restoreFailed || !['diary', 'trends'].includes(view)) return;
    if (snapshot && Date.now() - snapshot.readAt < refreshAfterMs && !draftRef.current.pending)
      return;
    if (!pending.current) void load();
    else if (diaryLoading.current !== scope) refreshDue.current = true;
  }, [scope, view, ready, restoreFailed, reload]);
  async function run(
    fn: (
      request: <T extends FoodState | FoodOperation>(path: string, body?: unknown) => Promise<T>,
    ) => Promise<void>,
  ) {
    if (pending.current) return;
    const c = new AbortController();
    pending.current = c;
    setBusy(true);
    setError('');
    const timeout = setTimeout(() => c.abort(), 75000);
    try {
      let t = await token.current();
      if (!live.current || c.signal.aborted) return;
      await fn(async <T extends FoodState | FoodOperation>(path: string, body?: unknown) => {
        let v: T;
        try {
          v = await foodRequest<T>(path, body, t, c.signal);
        } catch (e) {
          const command = path === '/commands' ? draftRef.current.pending : null;
          if (
            !(e instanceof FoodError) ||
            !(
              e.code === 'session_ended' ||
              (command && ['unavailable', 'auth_unavailable'].includes(e.code))
            )
          )
            throw e;
          // Reacquire a possibly refreshed token and read only. Never replay a paid
          // command when its response was lost or its older token has expired.
          t = await token.current();
          if (!live.current || c.signal.aborted) throw e;
          v = await foodRequest<T>(
            command ? `/operations/${command.operationId}` : path,
            undefined,
            t,
            c.signal,
          );
        }
        if (!live.current || c.signal.aborted) throw Error();
        return v;
      });
    } catch (e) {
      if (live.current && pending.current === c) {
        if (e instanceof FoodError && e.code === 'session_ended') ended.current?.();
        else
          setError(
            e instanceof FoodError
              ? e.message
              : 'The result could not be confirmed. Check saved status before trying again.',
          );
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === c) {
        pending.current = null;
        diaryLoading.current = null;
        if (live.current) setBusy(false);
        if (live.current && refreshDue.current) {
          refreshDue.current = false;
          setReload((n) => n + 1);
        }
      }
    }
  }
  async function readDiary(
    r: <T extends FoodState | FoodOperation>(path: string, body?: unknown) => Promise<T>,
  ) {
    const d = dateRef.current,
      z = zoneRef.current;
    const trends = trendsRef.current;
    const path = diaryPath(d, z, trends);
    diaryLoading.current = path;
    let result;
    try {
      result = await r<FoodState>(path);
    } catch (error) {
      // Older APIs reject the new query parameter. Fall back to their calendar week.
      if (!trends || !(error instanceof FoodError) || error.code !== 'invalid_request') throw error;
      result = await r<FoodState>(diaryPath(d, z, false));
    }
    if (d === dateRef.current && z === zoneRef.current && trends === trendsRef.current) {
      const readAt = Date.now();
      setDiaries((saved) => {
        const next = new Map(saved);
        next.delete(path);
        next.set(path, { state: result, readAt });
        if (next.size > 4) next.delete(next.keys().next().value!);
        return next;
      });
    } else refreshDue.current = true;
  }
  async function load() {
    if (pending.current) return;
    await run(async (r) => {
      await readDiary(r);
      if (draftRef.current.pending) await readPending(r);
      else setBlocked(false);
    });
  }
  async function receipt(
    result: FoodOperation,
    r: <T extends FoodState | FoodOperation>(path: string, body?: unknown) => Promise<T>,
  ) {
    const saved = draftRef.current;
    if (!saved.pending || result.id !== saved.pending.operationId)
      throw new FoodError('unavailable');
    if (result.status === 'pending') {
      setBlocked(true);
      setNotice('Interpretation is still pending. Check status to continue.');
      return;
    }
    if (result.status === 'failed') {
      setBlocked(false);
      change({ ...saved, pending: null });
      setError(foodMessage(result.error ?? 'unavailable'));
      return;
    }
    if (saved.pending?.kind === 'interpret') {
      if (!result.candidate) {
        const kept = { ...saved, pending: null, candidate: null };
        await persist(kept);
        change(kept);
        setBlocked(false);
        setError(foodMessage('food_context_expired'));
        setView(saved.document ? 'review' : 'compose');
        return;
      }
      const suggested = result.candidate.document;
      const mealCategory =
        saved.mealCategory ?? (saved.editingId ? saved.document?.meal : undefined);
      const next = {
        ...saved,
        pending: null,
        candidate: result,
        mealCategory,
        document: suggested && mealCategory ? { ...suggested, meal: mealCategory } : suggested,
        message: '',
      };
      await persist(next);
      change(next);
      setView(result.candidate?.question ? 'compose' : 'review');
      setBlocked(false);
      return;
    }
    setDiaries(new Map());
    const next = freshFoodDraft(saved.date, saved.timeZone);
    await persist(next);
    change(next);
    setBlocked(false);
    setNotice(
      saved.pending?.kind === 'delete'
        ? 'Entry deleted. Undo is available for 30 seconds.'
        : saved.pending?.kind === 'undo'
          ? 'Entry restored. Logged totals updated.'
          : saved.pending?.kind === 'complete'
            ? 'Day updated.'
            : 'Saved to your food diary.',
    );
    setView('diary');
    setDetail(null);
    setDeleteConfirm(false);
    await readDiary(r);
  }
  async function submit(command: FoodCommand) {
    if (busy || blocked) return;
    if (draftRef.current.pending && draftRef.current.pending.operationId !== command.operationId) {
      setError('Retry or check your saved request before creating another.');
      return;
    }
    const next = { ...draftRef.current, pending: command };
    try {
      await persist(next);
    } catch {
      setError('Couldn’t save your request on this device. Retry draft save before submitting.');
      return;
    }
    change(next);
    setBlocked(true);
    await run(async (r) => {
      try {
        await receipt(await r<FoodOperation>('/commands', command), r);
      } catch (e) {
        if (e instanceof FoodError && e.code === 'food_operation_missing') {
          setBlocked(false);
          setNotice('The request was not found. Retry the same saved request when ready.');
          return;
        }
        if (e instanceof FoodError && !['unavailable', 'auth_unavailable'].includes(e.code)) {
          if (e.code === 'food_changed') {
            setDiaries(new Map());
            await readDiary(r);
          }
          change({ ...next, pending: null });
          setBlocked(false);
        }
        throw e;
      }
    });
  }
  async function readPending(
    r: <T extends FoodState | FoodOperation>(path: string, body?: unknown) => Promise<T>,
  ) {
    const command = draftRef.current.pending;
    if (!command) {
      await readDiary(r);
      setBlocked(false);
      return;
    }
    try {
      await receipt(await r<FoodOperation>(`/operations/${command.operationId}`), r);
    } catch (e) {
      if (e instanceof FoodError && e.code === 'food_operation_missing') {
        setBlocked(false);
        setNotice('The request was not found. Retry the same saved request when ready.');
      } else throw e;
    }
  }
  async function check() {
    await run(readPending);
  }
  const entry = state?.entries.find((e) => e.id === detail && !e.deletedAt);
  const entries = state?.entries.filter((e) => !e.deletedAt && e.document.date === date) ?? [];
  const diaryTotals = entries.map((e) => e.document);
  const foodDraftPresent =
    !!draft.message ||
    !!draft.document ||
    !!draft.candidate ||
    !!draft.pending ||
    !!draft.mealCategory;
  function startMeal() {
    if (!foodDraftPresent) change(freshFoodDraft(date, zone));
    setView(draft.document ? 'review' : 'compose');
    setError('');
    setNotice('');
  }
  function edit(e: FoodEntry) {
    if (foodDraftPresent) {
      setError('Finish or discard your current food draft before editing another entry.');
      return;
    }
    change({
      ...freshFoodDraft(e.document.date, e.document.timeZone),
      document: structuredClone(e.document),
      mealCategory: e.document.meal,
      editingId: e.id,
      editingRevision: e.revision,
    });
    setView('manual');
  }
  function field(label: string, value: string, onChange: (v: string) => void, numeric = false) {
    return (
      <FoodField
        label={label}
        value={value}
        onChange={onChange}
        numeric={numeric}
        disabled={busy || blocked}
      />
    );
  }
  const doc = draft.document;
  const mealCategory = draft.mealCategory ?? doc?.meal ?? 'Other';
  function selectMeal(meal: string) {
    if (busy || blocked || draft.pending) return;
    change({ ...draft, mealCategory: meal, document: doc ? { ...doc, meal } : null });
  }
  const latest = draft.editingId
    ? state?.entries.find((e) => e.id === draft.editingId && !e.deletedAt)
    : undefined;
  const stale = !!latest && latest.revision !== draft.editingRevision;
  function updateDoc(d: FoodDocument) {
    change({ ...draft, document: d });
  }
  function itemField(index: number, key: 'name' | 'portion', value: string) {
    if (!doc) return;
    const d = structuredClone(doc);
    d.items[index]![key] = value;
    d.items[index]!.quantity = null;
    d.items[index]!.unit = null;
    for (const n of foodNutrients)
      if (d.items[index]!.nutrients[n]?.source === 'estimated')
        d.items[index]!.nutrients[n] = { value: null, source: 'unknown' };
    updateDoc(d);
  }
  if (picking)
    return (
      <SavedMealPicker
        userId={userId}
        accessToken={accessToken}
        library={meals}
        onDiaryChanged={markDiaryChanged}
        onSessionEnded={onSessionEnded}
        date={date}
        timeZone={zone}
        onBack={() => {
          setPicking(false);
          closeMealList();
        }}
        onAdded={(loggedDate) => {
          setPicking(false);
          closeMealList();
          selectDate(loggedDate);
          setView('diary');
          setNotice('Added to your food diary.');
        }}
      />
    );
  function foodFooter() {
    if (view === 'diary' || view === 'trends') {
      return (
        <>
          {view === 'diary' && state && ready && !restoreFailed && (
            <View style={ui.actions}>
              <Action
                label="Log a meal"
                icon="plus"
                disabled={busy || blocked}
                onPress={startMeal}
              />
            </View>
          )}
          <Tabs nutrition value="nutrition" onChange={onTab} />
        </>
      );
    }
    if (!ready || restoreFailed || !doc || (view !== 'review' && view !== 'manual')) return;
    const review = view === 'review';
    const label = review
      ? draft.candidate && draft.candidate.candidate?.intent !== 'consumed'
        ? 'I ate this — add to diary'
        : draft.editingId
          ? 'Confirm entry correction'
          : 'Confirm and add to food diary'
      : draft.editingId
        ? 'Save entry changes'
        : 'Add to food diary';
    return (
      <View style={ui.actions}>
        <Action
          label={label}
          busy={busy}
          disabled={
            blocked ||
            draftError ||
            stale ||
            !validFoodDocument(doc) ||
            (review &&
              (!!draft.candidate?.candidate?.question || doc.date > foodToday(doc.timeZone)))
          }
          onPress={() =>
            void submit({
              operationId: operationId(),
              kind: 'save',
              document: doc,
              entryId: draft.editingId,
              expectedRevision: draft.editingRevision,
              candidateOperation: draft.candidate?.id ?? null,
              confirmConsumed: true,
            })
          }
        />
      </View>
    );
  }
  const page = (
    <Page
      onAccount={view === 'diary' || view === 'trends' ? onAccount : undefined}
      onBack={
        ['compose', 'manual', 'review', 'detail'].includes(view)
          ? () => {
              setView('diary');
              setDeleteConfirm(false);
            }
          : undefined
      }
      backLabel="Food diary"
      scrollKey={`${view}:${error ? 'error' : 'ready'}`}
      footer={foodFooter()}
    >
      {!ready ? (
        <Text style={ui.copy}>Restoring your food draft…</Text>
      ) : restoreFailed ? (
        <>
          <Notice error>Could not restore your saved food draft. It has not been removed.</Notice>
          <Action label="Retry restoring food draft" onPress={() => void restoreDraft()} />
        </>
      ) : (
        <>
          {!!error && <Notice error>{error}</Notice>}
          {!!notice && <Notice>{notice}</Notice>}
          {draftError && (
            <>
              <Notice error>
                Couldn’t save your food draft on this device. Keep this screen open and retry.
              </Notice>
              <Action
                label="Retry draft save"
                onPress={() => void persist(draftRef.current).catch(() => {})}
              />
            </>
          )}
          {blocked && (
            <>
              <Notice>
                Check the saved result before submitting again. No extra AI request is made by
                checking.
              </Notice>
              <Action label="Check food status" busy={busy} onPress={() => void check()} />
            </>
          )}
          {!blocked && draft.pending && (
            <Action
              label="Retry saved request"
              disabled={busy || draftError}
              onPress={() => void submit(draft.pending!)}
            />
          )}
          {(view === 'diary' || view === 'trends') && (
            <>
              <Text accessibilityRole="header" style={ui.title}>
                Nutrition
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  backgroundColor: colors.canvas,
                  padding: 4,
                  borderRadius: 14,
                }}
              >
                {(['diary', 'trends'] as const).map((v) => (
                  <Pressable
                    key={v}
                    accessibilityRole="button"
                    accessibilityLabel={v === 'diary' ? 'Food diary' : 'Weekly trends'}
                    accessibilityState={{ selected: view === v }}
                    onPress={() => setView(v)}
                    style={{
                      flex: 1,
                      minHeight: 44,
                      justifyContent: 'center',
                      alignItems: 'center',
                      padding: 8,
                      borderRadius: 11,
                      backgroundColor: view === v ? colors.surface : colors.canvas,
                    }}
                  >
                    <Text style={[ui.label, view !== v && { color: colors.muted }]}>
                      {v === 'diary' ? 'Food diary' : 'Weekly trends'}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <DiaryDatePicker
                date={date}
                today={foodToday(zone)}
                disabled={busy}
                onSelect={selectDate}
                onOpenChange={setEditingDate}
              />
              {!state ? (
                <Notice>
                  {busy
                    ? 'Loading your food diary…'
                    : 'Couldn’t load this day. Reload to check saved entries.'}
                </Notice>
              ) : view === 'trends' ? (
                <>
                  {state.dates.join() !== foodWeek(date, 'rolling').join() && (
                    <Text style={ui.supporting}>Showing the calendar week for this date.</Text>
                  )}
                  <FoodTrends state={state} />
                </>
              ) : (
                <>
                  <DiarySummary documents={diaryTotals} target={daily} />
                  <Action
                    label="Saved meals & recipes"
                    buttonRef={libraryTrigger}
                    expanded={library}
                    icon="book"
                    secondary
                    disabled={busy || blocked}
                    onPress={() => {
                      setLibrarySource(null);
                      setLibrary(true);
                    }}
                  />
                  <Text style={ui.section}>Your meals</Text>
                  {!entries.length && <Text style={ui.copy}>No meals logged for this date.</Text>}
                  {entries.map((e) => (
                    <MealRow
                      key={e.id}
                      document={e.document}
                      onPress={() => {
                        setDetail(e.id);
                        setView('detail');
                      }}
                    />
                  ))}
                  {state.entries
                    .filter(
                      (e) => e.deletedAt && e.undoUntil && new Date(e.undoUntil).getTime() > now,
                    )
                    .map((e) => (
                      <View key={e.id} style={ui.panel}>
                        <Text style={ui.copy}>
                          {e.document.name} deleted. Undo for{' '}
                          {Math.ceil((new Date(e.undoUntil!).getTime() - now) / 1000)}s.
                        </Text>
                        <Action
                          label={`Undo deletion of ${e.document.name}`}
                          disabled={busy || blocked || foodDraftPresent}
                          onPress={() =>
                            void submit({
                              operationId: operationId(),
                              kind: 'undo',
                              entryId: e.id,
                              expectedRevision: e.revision,
                            })
                          }
                        />
                      </View>
                    ))}
                </>
              )}
              <Action
                label="Reload food diary"
                link
                busy={busy}
                onPress={() => {
                  setTargetRefresh((n) => n + 1);
                  void load();
                }}
              />
            </>
          )}
          {view === 'compose' && (
            <>
              <Text style={ui.title}>What did you eat?</Text>
              <Text style={ui.copy}>
                {foodDraftPresent ? 'Saved food draft' : 'Consumed date'} · {draft.date} ·{' '}
                {draft.timeZone}
              </Text>
              <MealCategory
                value={mealCategory}
                disabled={busy || blocked || !!draft.pending}
                onChange={selectMeal}
                confirmCurrent
              />
              {draft.candidate?.candidate?.question && (
                <Notice title="A quick clarification">{draft.candidate.candidate.question}</Notice>
              )}
              {draft.candidate?.candidate?.intent === 'planned' && (
                <Notice title="Planning only">
                  This food is excluded from your diary until you explicitly confirm you ate it.
                </Notice>
              )}
              <FoodField
                label="What I ate"
                value={draft.message}
                multiline
                disabled={busy || blocked}
                onChange={(message) => change({ ...draft, message })}
              >
                <Action
                  label={draft.candidate ? 'Send clarification' : 'Review with AI'}
                  busy={busy}
                  disabled={blocked || draftError || !draft.message.trim()}
                  onPress={() =>
                    void submit({
                      operationId: operationId(),
                      kind: 'interpret',
                      message: draft.message,
                      date: draft.date,
                      timeZone: draft.timeZone,
                      previousOperation: draft.candidate?.id ?? null,
                      entryId: draft.editingId,
                      expectedRevision: draft.editingRevision,
                    })
                  }
                />
              </FoodField>
              <Text style={ui.copy}>
                Your message and relevant food conversation are sent to OpenAI. Each send uses the
                shared AI allowance. Estimates need your review; nothing is logged until you
                confirm. Manual entry is free of AI calls.
              </Text>
              {doc && (
                <Action
                  label="Review current candidate"
                  secondary
                  onPress={() => setView('review')}
                />
              )}
              {!draft.editingId && (
                <Action
                  label="Add from saved meals & recipes"
                  icon="book"
                  link
                  disabled={busy || blocked || !!draft.pending}
                  onPress={() => setPicking(true)}
                />
              )}
              <Action
                label="Enter manually"
                icon="plus"
                link
                disabled={busy || blocked}
                onPress={() => {
                  change({
                    ...draft,
                    document: doc ?? {
                      name: '',
                      meal: mealCategory,
                      date: draft.date,
                      time: null,
                      timeZone: draft.timeZone,
                      servings: 1,
                      items: [blankItem()],
                      assumptions: [],
                    },
                  });
                  setView('manual');
                }}
              />
            </>
          )}
          {view === 'review' && (
            <>
              <Text style={ui.title}>Review your food.</Text>
              {doc ? (
                <>
                  <FoodSummary document={doc} />
                  {draft.candidate?.candidate?.intent !== 'consumed' && draft.candidate && (
                    <Notice title="Planning only / consumption unclear">
                      This candidate contributes nothing to totals. Confirm that you ate it to log
                      it.
                    </Notice>
                  )}
                  <Action
                    label="Edit values manually"
                    link
                    disabled={busy || blocked}
                    onPress={() => setView('manual')}
                  />
                  <Action
                    label="Correct or clarify with AI"
                    link
                    disabled={busy || blocked}
                    onPress={() => setView('compose')}
                  />
                  {!!draft.candidate?.candidate?.question && (
                    <Notice>{draft.candidate.candidate.question}</Notice>
                  )}
                </>
              ) : (
                <Notice>No food candidate yet. Return to your message or use manual entry.</Notice>
              )}
            </>
          )}
          {view === 'manual' && doc && (
            <>
              {stale && (
                <>
                  <Notice title="This entry changed">
                    Your unsaved edits are preserved. Review the current saved entry before applying
                    them.
                  </Notice>
                  <FoodSummary document={latest!.document} />
                  <Action
                    label="Keep my edits on this latest version"
                    disabled={busy || blocked}
                    onPress={() => change({ ...draft, editingRevision: latest!.revision })}
                  />
                </>
              )}
              <Text style={ui.title}>{draft.editingId ? 'Edit entry.' : 'Add a meal.'}</Text>
              <Text style={ui.copy}>
                Enter nutrients for each recorded base portion. Blank means unknown. Changing
                free-text portion does not calculate nutrition; changing the multiplier scales all
                recorded values.
              </Text>
              {field('Meal name', doc.name, (v) => updateDoc({ ...doc, name: v }))}
              <MealCategory
                value={doc.meal}
                disabled={busy || blocked || !!draft.pending}
                onChange={selectMeal}
                confirmCurrent
              />
              {field('Consumed date (YYYY-MM-DD)', doc.date, (v) => updateDoc({ ...doc, date: v }))}
              {field('Time eaten (HH:MM, optional)', doc.time ?? '', (v) =>
                updateDoc({ ...doc, time: v || null }),
              )}
              {doc.recipe && (
                <Notice>
                  This entry keeps recipe version {doc.recipe.revision}, batch yield{' '}
                  {doc.recipe.yield}, and ingredient amounts {doc.recipe.amounts.join(', ')} × their
                  base portions. Nutrient fields below are per base portion. Changing servings
                  scales the recorded recipe; it does not edit the library.
                </Notice>
              )}
              {field(
                doc.recipe ? 'Servings consumed' : 'Portion multiplier',
                draft.fields?.servings ?? String(doc.servings),
                (v) => {
                  const value = Number(v);
                  change({
                    ...draft,
                    document: { ...doc, servings: value },
                    fields: { ...draft.fields, servings: v },
                  });
                },
                true,
              )}
              {doc.items.map((item, i) => (
                <View
                  key={i}
                  style={{ gap: 12, borderTopWidth: 1, borderColor: colors.line, paddingTop: 18 }}
                >
                  {field(`Food ${i + 1}`, item.name, (v) => itemField(i, 'name', v))}
                  {field(`Portion ${i + 1}`, item.portion, (v) => itemField(i, 'portion', v))}
                  {foodNutrients.map((n) => (
                    <View key={n} style={{ gap: 3 }}>
                      {field(
                        `${labels[n]} ${i + 1} (${unit(n)}, optional)`,
                        draft.fields?.[`${i}.${n}`] ??
                          (item.nutrients[n]?.value == null
                            ? ''
                            : String(item.nutrients[n]?.value)),
                        (v) => {
                          const d = structuredClone(doc);
                          d.items[i]!.nutrients[n] = {
                            value: v.trim() ? Number(v) : null,
                            source: v.trim() ? 'supplied' : 'unknown',
                          };
                          change({
                            ...draft,
                            document: d,
                            fields: { ...draft.fields, [`${i}.${n}`]: v },
                          });
                        },
                        true,
                      )}
                      <Text style={ui.copy}>{source[item.nutrients[n]?.source ?? 'unknown']}</Text>
                    </View>
                  ))}
                  <Action
                    label={`Mark food ${i + 1} values as my estimates`}
                    secondary
                    disabled={busy || blocked}
                    onPress={() => {
                      const d = structuredClone(doc);
                      for (const n of foodNutrients) {
                        const value = d.items[i]!.nutrients[n];
                        if (value?.value != null) value.source = 'user_estimated';
                      }
                      updateDoc(d);
                    }}
                  />
                </View>
              ))}
            </>
          )}
          {view === 'detail' && entry && (
            <>
              <Text style={ui.title}>Food entry.</Text>
              <FoodSummary document={entry.document} compact />
              <Action
                label="Save meal to library"
                link
                disabled={busy || blocked || foodDraftPresent}
                onPress={() => {
                  setLibrarySource(entry);
                  setLibrary(true);
                }}
              />
              {!entry.document.recipe && (
                <Action
                  label="Correct this entry with AI"
                  disabled={busy || blocked || foodDraftPresent}
                  onPress={() => {
                    change({
                      ...freshFoodDraft(entry.document.date, entry.document.timeZone),
                      document: structuredClone(entry.document),
                      mealCategory: entry.document.meal,
                      editingId: entry.id,
                      editingRevision: entry.revision,
                    });
                    setView('compose');
                  }}
                />
              )}
              <Action label="Edit entry" disabled={busy || blocked} onPress={() => edit(entry)} />
              <Action
                label="Delete entry"
                link
                disabled={busy || blocked || foodDraftPresent}
                onPress={() => setDeleteConfirm(true)}
              />
              {deleteConfirm && (
                <>
                  <Notice>Delete this entry from your totals? You can undo for 30 seconds.</Notice>
                  <Action
                    label="Confirm delete entry"
                    danger
                    disabled={busy || blocked}
                    onPress={() =>
                      void submit({
                        operationId: operationId(),
                        kind: 'delete',
                        entryId: entry.id,
                        expectedRevision: entry.revision,
                      })
                    }
                  />
                  <Action label="Keep entry" secondary onPress={() => setDeleteConfirm(false)} />
                </>
              )}
            </>
          )}
          {['compose', 'review', 'manual'].includes(view) && (
            <Action
              label="Discard food draft"
              link
              disabled={busy || blocked || !!draft.pending}
              onPress={() => {
                change(freshFoodDraft(date, zone));
                setView('diary');
                setNotice('Food draft discarded.');
              }}
            />
          )}
        </>
      )}
    </Page>
  );
  return (
    <>
      <View
        style={ui.screen}
        accessibilityElementsHidden={library}
        importantForAccessibility={library ? 'no-hide-descendants' : 'auto'}
      >
        {page}
      </View>
      {library && (
        <FoodLibraryScreen
          userId={userId}
          accessToken={accessToken}
          library={meals}
          onDiaryChanged={markDiaryChanged}
          onSessionEnded={onSessionEnded}
          onAccount={onAccount}
          onTab={onTab}
          date={date}
          sourceEntry={librarySource}
          trigger={libraryTrigger}
          onBack={() => {
            setLibrary(false);
            setLibrarySource(null);
            closeMealList();
          }}
        />
      )}
    </>
  );
}
