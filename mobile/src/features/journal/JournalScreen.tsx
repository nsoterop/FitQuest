import {
  isStrengthSuperset,
  strengthSuperset,
  supersetResultId,
  supersetComponentName,
  isSupersetResult,
} from '../../../../backend/src/shared/strengthSuperset';
import { convertDistance, distanceNumber } from '../account/distanceUnits';
import { useDistanceUnits } from '../account/DistanceUnitPreference';
import { deviceZone, displayJournalDate, useJournalZone } from './journalDate';
import { useWeightUnits } from '../account/WeightUnitPreference';
import { weightNumber, type WeightUnit } from '../account/weightUnits';
import { ExercisePrescription, exerciseDisplayName } from '../../components/ExercisePrescription';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../components/Icon';
import { ExerciseInfo } from '../../components/ExerciseInfo';
import { groupSupersetRows, SupersetCard } from '../../components/SupersetCard';
import { WorkoutMarkdown } from '../training/WorkoutMarkdown';
import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Action, Notice, Page, colors, ui } from '../../components/Design';
import { operationId } from '../onboarding/onboardingApi';
import {
  journalToday,
  loggingModes,
  performedExercise,
  type Journal,
  type JournalCommand,
  type JournalDocument,
  type JournalList,
  type JournalReceipt,
  type JournalResult,
  type JournalSource,
  type RunDistanceUnit,
} from '../../../../backend/src/shared/journalContract';
import { privateJournalDrafts } from './journalStorage';
import type { JournalDraft } from './journalDraft';
import { journalRequest, JournalError } from './journalApi';
import { JournalExercise } from './JournalExercise';
import { ExerciseSwap } from './ExerciseSwap';
import { progressName } from '../../../../backend/src/shared/workoutProgress';
import {
  editableJournal,
  loggingFor,
  emptySet,
  restoreJournalDraft,
  finishVisibleSets,
} from './journalSets';
import { acknowledgeJournal, journalProjection, journalSourceKey } from './journalEdits';
import { JournalRun } from './JournalRun';
import { JournalConflict, JournalEffort, SavedRun } from './JournalDisplay';
import { reapplyJournalDraft, selectJournalDraft } from './journalRecovery';
import {
  emptyRun,
  isRunField,
  isRunningActivity,
  isRunCompletion,
  projectRun,
  runInputs,
  type RunField,
} from './runEdits';
type Access = {
  onWorkoutChanged?: () => void;
  userId: string;
  accessToken: () => Promise<string>;
  onSessionEnded?: () => void;
  onBack: () => void;
};
import { JournalField, PerformedDate } from './JournalField';
export { JournalField } from './JournalField';
const modeLabel = {
  weighted_reps: 'Weight and reps',
  reps: 'Reps only',
  completion: 'Completion only',
};
const savedSession = (draft: JournalDraft) =>
  !!draft.journal && draft.journal.document.outcome !== 'in_progress' && !draft.finishRequested;

export function JournalScreen(
  props: Access & {
    source?: JournalSource;
    journalId?: string;
    draftKey?: string;
    repeat?: boolean;
    initialExercise?: number;
  },
) {
  return (
    <JournalEditor
      key={
        props.userId +
        ':' +
        (props.journalId ?? props.draftKey ?? journalSourceKey(props.source)) +
        ':' +
        !!props.repeat
      }
      {...props}
    />
  );
}
function JournalEditor({
  onWorkoutChanged,
  userId,
  accessToken,
  onSessionEnded,
  onBack,
  source,
  journalId,
  draftKey,
  repeat = false,
  initialExercise,
}: Access & {
  initialExercise?: number;
  source?: JournalSource;
  journalId?: string;
  draftKey?: string;
  repeat?: boolean;
}) {
  const { unit } = useWeightUnits();
  const { unit: distanceUnit, ready: distanceReady } = useDistanceUnits();
  const zone = useJournalZone();
  const unitRef = useRef(unit);
  unitRef.current = unit;
  const [expanded, setExpanded] = useState<number | null | undefined>(initialExercise);
  const menuTrigger = useRef<View>(null);
  const menuButtons = useRef(new Map<string, View>());
  const [draft, setDraft] = useState<JournalDraft | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [retry, setRetry] = useState(0),
    [editable, setEditable] = useState(true),
    [menu, setMenu] = useState<string | null>(null),
    [swapping, setSwapping] = useState<string | null>(null),
    [latest, setLatest] = useState<Journal | null>(null),
    [newName, setNewName] = useState(''),
    [adding, setAdding] = useState(false),
    [runOpen, setRunOpen] = useState(false);
  const current = useRef<JournalDraft | null>(null),
    live = useRef(true),
    lock = useRef(false),
    controller = useRef<AbortController | null>(null),
    persistVersion = useRef(0);
  const token = useRef(accessToken);
  token.current = accessToken;
  const dimensions = useWindowDimensions();
  const stacked = dimensions.width < 312 || dimensions.fontScale > 1.2;
  const paint = (d: JournalDraft) => {
    current.current = d;
    if (live.current) setDraft(d);
  };
  async function persist(d: JournalDraft) {
    const version = ++persistVersion.current;
    await privateJournalDrafts.write(userId, d);
    if (live.current && version === persistVersion.current)
      setNotice(
        d.dirty && !d.pending && savedSession(d)
          ? 'Draft on this device · Save changes to update your log'
          : d.pending || d.dirty
            ? 'Saved on device · Waiting to sync'
            : 'Saved',
      );
  }
  function change(d: JournalDraft) {
    if (!live.current) return;
    const next = { ...d, dirty: true, savedAt: Date.now() };
    if (savedSession(d) && !d.editFields) next.editFields = current.current?.fields ?? {};
    paint(next);
    setNotice('Saving on this device…');
    void persist(next).catch(() => {
      if (live.current)
        setError('Could not save this device draft. Keep this screen open and retry saving.');
    });
  }
  function documentChange(patch: Partial<JournalDocument>) {
    const d = current.current;
    if (d?.document) change({ ...d, document: { ...d.document, ...patch } });
  }
  function fieldChange(key: string, value: string, inputUnit?: WeightUnit) {
    const d = current.current;
    if (d) {
      const document = d.document ? structuredClone(d.document) : null;
      const [resultId, groupId] = key.split(':');
      const group = document?.results
        .find((r) => r.id === resultId)
        ?.groups.find((g) => g.id === groupId);
      if (group && document?.version === 2) {
        if (inputUnit && key.endsWith(':weight')) {
          if (group.weight !== null && group.unit !== inputUnit)
            group.weight = Number(weightNumber(group.weight, group.unit, inputUnit));
          group.unit = inputUnit;
        }
        group.confirmed = document.outcome !== 'in_progress' && !d.finishRequested;
      }
      change({ ...d, document, fields: { ...d.fields, [key]: value } });
    }
  }
  function runChange(field: RunField, value: string, inputUnit?: RunDistanceUnit) {
    const d = current.current;
    if (!d?.document || !editable) return;
    const run = { ...(d.document.run ?? { ...emptyRun, unit: distanceUnit }), recorded: false };
    const fields = { ...d.fields, ...runInputs(run, d.fields), [field]: value };
    if (field === 'run:distance' && inputUnit) run.unit = inputUnit;
    change({ ...d, document: { ...d.document, run }, fields });
  }
  function clearRun() {
    const d = current.current;
    if (!d?.document || !editable) return;
    const fields = Object.fromEntries(Object.entries(d.fields).filter(([key]) => !isRunField(key)));
    change({ ...d, document: { ...d.document, run: null }, fields });
  }
  useEffect(() => {
    live.current = true;
    controller.current = null;
    let active = true;
    void (async () => {
      try {
        const all = await privateJournalDrafts.list(userId);
        if (!active) return;
        const foundRaw = selectJournalDraft(all, { draftKey, journalId, repeat, source });
        const found = foundRaw ? restoreJournalDraft(foundRaw, operationId) : undefined;
        if (found) {
          if (found !== foundRaw) await persist(found);
          paint(found);
          setNotice(
            found.pending ? 'Waiting to sync' : found.dirty ? 'Saved on this device' : 'Saved',
          );
          setEditable(
            found.dirty || !!found.pending || found.journal?.document.outcome === 'in_progress',
          );
          if (found.journal && !found.dirty && !found.pending)
            await loadJournal(found.journal.id, found);
          else if (found.pending) await transmit(found);
          else if (found.conflicted && found.journal) {
            setLatest(await request<Journal>('/' + found.journal.id));
            setError(
              'This log changed elsewhere. Review the saved version before applying your retained edits.',
            );
          }
          return;
        }
        if (journalId) {
          await loadJournal(journalId);
          return;
        }
        const startedAt = new Date();
        const startedZone = deviceZone();
        const cmd: JournalCommand = {
          operationId: operationId(),
          kind: 'begin',
          source: source ?? null,
          repeat,
          title: '',
          performedDate: journalToday(startedZone, startedAt),
          performedAt: startedAt.toISOString(),
          timeZone: startedZone,
        };
        const d: JournalDraft = {
          key: cmd.operationId,
          journal: null,
          source: source ?? null,
          document: null,
          pending: cmd,
          fields: {},
          dirty: false,
          savedAt: Date.now(),
        };
        await persist(d);
        if (!active) return;
        paint(d);
        await transmit(d);
      } catch (e) {
        if (active) {
          setError(
            e instanceof JournalError
              ? e.message
              : 'Could not restore this account’s journal. Your stored draft has not been removed.',
          );
          if (e instanceof JournalError && e.code === 'session_ended') onSessionEnded?.();
        }
      }
    })();
    return () => {
      active = false;
      live.current = false;
      controller.current?.abort();
    };
  }, [userId, retry]);
  useEffect(() => {
    if (
      !draft?.dirty ||
      savedSession(draft) ||
      draft.pending ||
      draft.conflicted ||
      busy ||
      latest ||
      !editable
    )
      return;
    const timer = setTimeout(() => void save(), draft.finishRequested ? 0 : 1000);
    return () => clearTimeout(timer);
  }, [draft, busy, latest, editable]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const d = current.current;
      if (!d || (savedSession(d) && !d.pending)) return;
      if (state === 'active') {
        if (d.pending) void transmit(d);
        else if (d.dirty && !latest && !d.conflicted) void save();
      } else if (!d.pending && d.dirty && !d.conflicted) void save();
    });
    return () => subscription.remove();
  }, [latest]);
  async function request<T extends Journal | JournalList | JournalReceipt>(
    path: string,
    cmd?: JournalCommand,
  ) {
    const c = controller.current ?? new AbortController();
    controller.current = c;
    return journalRequest<T>(path, await token.current(), c.signal, cmd);
  }
  async function loadJournal(id: string, old?: JournalDraft) {
    setBusy(true);
    lock.current = true;
    try {
      const j = await request<Journal>('/' + id);
      if (!live.current) return;
      const prepared = editableJournal(j, operationId);
      const loaded: JournalDraft = {
        key: old?.key ?? id,
        journal: j,
        source: j.snapshot.source,
        document: prepared,
        baseline: structuredClone(prepared),
        pending: null,
        fields: Object.fromEntries(
          Object.entries(old?.fields ?? {}).filter(
            ([key]) => !isRunField(key) || old?.journal?.revision === j.revision,
          ),
        ),
        dirty: false,
        savedAt: Date.now(),
      };
      const changedWithRaw =
        !!old?.journal &&
        Object.keys(loaded.fields).length > 0 &&
        old.journal.revision !== j.revision;
      const d = changedWithRaw
        ? { ...old!, pending: null, dirty: true, conflicted: true }
        : old && current.current && current.current !== old
          ? acknowledgeJournal(old, current.current, j)
          : loaded;
      paint(d);
      await persist(d);
      if (changedWithRaw) {
        setLatest(j);
        setError(
          'This log changed elsewhere. Review the saved version before applying recovered raw edits.',
        );
      }
      setEditable((current.current?.dirty ?? false) || j.document.outcome === 'in_progress');
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function transmit(d: JournalDraft) {
    if (lock.current || !d.pending) return;
    lock.current = true;
    setBusy(true);
    setError('');
    controller.current = new AbortController();
    const timer = setTimeout(() => controller.current?.abort(), 30000);
    let onDevice = false,
      acknowledged = false;
    try {
      await persist(d);
      onDevice = true;
      if (live.current) setNotice('Saving…');
      if (live.current) onWorkoutChanged?.();
      // A durable operation may have committed before its response was lost.
      // Reposting the identical command remains receipt-idempotent on older servers.
      const receipt = await request<JournalReceipt>('/commands', d.pending);
      const j = await request<Journal>('/' + receipt.journalId);
      if (!live.current) return;
      if (j.id !== receipt.journalId || j.revision < receipt.revision)
        throw new JournalError('unavailable');
      if (j.revision !== receipt.revision && d.pending.kind === 'save') {
        const retained = {
          ...(current.current ?? d),
          pending: null,
          dirty: true,
          conflicted: true,
        };
        paint(retained);
        await persist(retained);
        setLatest(j);
        setError(
          'This log changed elsewhere after your save. Review the saved version before applying retained edits.',
        );
        return;
      }
      acknowledged = true;
      const next = acknowledgeJournal(d, current.current ?? d, j);
      if (!next.dirty) {
        next.document = editableJournal(j, operationId);
        next.baseline = structuredClone(next.document);
      }
      paint(next);
      await persist(next);
      if (live.current) {
        setEditable((current.current?.dirty ?? false) || j.document.outcome === 'in_progress');
        setLatest(null);
      }
    } catch (e) {
      if (live.current) {
        if (onDevice)
          setNotice(acknowledged ? 'Saved on server' : 'Saved on device · Waiting to sync');
        setError(
          !onDevice
            ? 'Could not save this device draft. Keep this screen open and retry saving.'
            : acknowledged
              ? 'Saved to the server, but device recovery could not be updated. Retry device saving.'
              : e instanceof JournalError
                ? e.message
                : 'Unable to confirm this save. Your pending request remains on this device.',
        );
        if (e instanceof JournalError && e.code === 'session_ended') onSessionEnded?.();
        if (
          e instanceof JournalError &&
          ['invalid_request', 'future_journal', 'journal_identity_changed'].includes(e.code) &&
          d.pending?.kind === 'save'
        ) {
          const editableDraft = { ...(current.current ?? d), pending: null, dirty: true };
          paint(editableDraft);
          await persist(editableDraft);
        }
        if (e instanceof JournalError && e.code === 'journal_changed' && d.journal) {
          controller.current = new AbortController();
          try {
            setLatest(await request<Journal>('/' + d.journal.id));
          } catch {}
        }
      }
    } finally {
      clearTimeout(timer);
      controller.current = null;
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function save() {
    let d = current.current;
    if (!d?.document || !d.journal || lock.current || d.conflicted) return;
    const journal = d.journal;
    if (d.pending) {
      await transmit(d);
      return;
    }
    if (!d.dirty) return;
    if (d.finishRequested) {
      const prepared = finishVisibleSets(d, unitRef.current);
      if (
        JSON.stringify(prepared.document) !== JSON.stringify(d.document) ||
        JSON.stringify(prepared.fields) !== JSON.stringify(d.fields)
      ) {
        d = prepared;
        paint(d);
      }
    }
    const projection = journalProjection(d),
      doc = projection.document;
    if (!doc) {
      setNotice('Saved on device · Check the performed date, time zone and entries before syncing');
      return;
    }
    const incomplete = Object.keys(projection.activeIncomplete).length > 0;
    if (savedSession(d) && (incomplete || (doc.run && projectRun(doc.run, {}).unfinished))) {
      setError('Complete or clear unfinished entries before saving changes.');
      return;
    }
    if (d.finishRequested && incomplete)
      doc.outcome = journal.document.outcome === 'finished' ? 'finished' : 'in_progress';
    if (JSON.stringify(doc) === JSON.stringify(d.baseline ?? journal.document)) {
      if (incomplete) {
        try {
          await persist(d);
          if (current.current === d)
            setNotice(
              d.finishRequested
                ? 'Saved on device · Complete or clear unfinished entries to finish'
                : 'Saved on device · Waiting to sync unfinished entries',
            );
        } catch {
          setError('Could not save this device draft. Keep this screen open and retry saving.');
        }
      } else {
        const clean = {
          ...d,
          document: doc,
          fields: projection.retained,
          dirty: false,
          editFields: undefined,
          finishRequested: false,
        };
        paint(clean);
        if (savedSession(clean)) setEditable(false);
        await persist(clean).catch(() =>
          setError('Could not save this device draft. Retry saving.'),
        );
      }
      return;
    }
    setError('');
    const next = {
      ...d,
      pending: {
        operationId: operationId(),
        kind: 'save' as const,
        journalId: journal.id,
        expectedRevision: journal.revision,
        document: doc,
      },
    };
    paint(next);
    await transmit(next);
  }
  async function cancelEdit() {
    const d = current.current;
    if (!d?.journal || lock.current || d.pending) return;
    const journal = latest ?? d.journal;
    const document = latest
      ? editableJournal(journal, operationId)
      : (d.baseline ?? editableJournal(journal, operationId));
    const clean: JournalDraft = {
      ...d,
      journal,
      document,
      baseline: document,
      fields: d.editFields ?? {},
      editFields: undefined,
      dirty: false,
      conflicted: false,
      savedAt: Date.now(),
    };
    lock.current = true;
    setBusy(true);
    try {
      await persist(clean);
      if (!live.current) return;
      paint(clean);
      setEditable(false);
      setLatest(null);
      setError('');
      setNotice('');
      setMenu(null);
      setSwapping(null);
      setAdding(false);
      setAddingStrength(undefined);
      setNewName('');
      setRunOpen(false);
    } catch {
      setError('Could not discard this device draft. Try Cancel again.');
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  function finishSession() {
    const d = current.current;
    if (!d?.document || (d.document.run && projectRun(d.document.run, d.fields).unfinished)) return;
    if (hasHiddenSets) {
      setExpanded(undefined);
      return;
    }
    change({ ...finishVisibleSets(d, unitRef.current), finishRequested: true });
    if (!lock.current) void save();
  }
  const doc = draft?.document,
    savedDoc = draft?.journal?.document,
    editingSaved = !!draft && savedSession(draft),
    blocked = !editable || (editingSaved && (busy || !!draft?.pending));
  const hasRun =
    !!doc &&
    (runOpen ||
      !!doc.run ||
      isRunningActivity(doc.title) ||
      doc.results.some((r) => !r.removed && isRunningActivity(performedExercise(r))));
  const showRunEditor = hasRun && editable;
  const isRunRow = (r: JournalResult) =>
    hasRun &&
    r.mode === 'completion' &&
    !r.removed &&
    !r.swap &&
    isRunCompletion(r.name) &&
    !!draft?.journal?.snapshot.exercises.some((row) => row.id === r.id) &&
    !r.groups.some((g) => g.reps !== null || g.weight !== null || g.confirmed) &&
    !Object.keys(draft?.fields ?? {}).some((key) => key.startsWith(r.id + ':'));
  const runRows = doc?.results.filter(isRunRow) ?? [];
  const runOnly = hasRun && !doc?.results.some((r) => !r.removed && !isRunRow(r));
  const titleMarkdown = runOnly ? draft?.journal?.snapshot.workoutMarkdown : null;
  const journal = draft?.journal;
  const plannedRunRows =
    journal?.snapshot.exercises.filter((row) => runRows.some((r) => r.id === row.id)) ?? [];
  const runTargets =
    journal &&
    plannedRunRows.map((row) => (
      <ExercisePrescription
        key={row.id}
        prescription={row.prescription}
        target={row.target}
        hint={loggingFor(journal, row.id)}
        runTarget={{
          name: !runOnly || plannedRunRows.length > 1 ? exerciseDisplayName(row.name) : undefined,
        }}
      />
    ));
  const runDetails = plannedRunRows
    .map((row) => {
      const completion = runRows.find((r) => r.id === row.id)?.completed;
      return [
        row.prescription,
        row.logging?.description,
        completion == null
          ? ''
          : completion
            ? 'Previously marked complete.'
            : 'Previously marked incomplete.',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
  const [addingStrength, setAddingStrength] = useState<string>();
  function logSuperset(original: NonNullable<Journal['snapshot']['exercises'][number]>) {
    const next = current.current?.document;
    if (!next || blocked) return;
    const components = strengthSuperset(original.name, original.prescription);
    if (!components.length) {
      setAddingStrength(original.id);
      setAdding(false);
      setNewName('');
      return;
    }
    const added: JournalResult[] = components.flatMap((component, i) => {
      const id = supersetResultId(original.id, i);
      if (next.results.some((r) => r.id === id)) return [];
      return [
        {
          id,
          name: supersetComponentName(component.exercise, original.position, i),
          mode: component.loggingMode!,
          groups: Array.from({ length: component.logging?.setCount ?? 1 }, () =>
            emptySet(operationId, component.logging?.load?.unit ?? unit),
          ),
          completed: null,
          removed: false,
          notes: '',
        },
      ];
    });
    if (!added.length || next.results.length + added.length > 96) return;
    const position = next.results.findIndex((r) => r.id === original.id) + 1;
    const results = [...next.results];
    results.splice(position, 0, ...added);
    documentChange({ ...next, results });
  }
  const savedRun = savedDoc?.run;
  const runUnfinished = !!doc?.run && !!draft && projectRun(doc.run, draft.fields).unfinished;
  function rowChange(id: string, fn: (r: JournalResult) => void) {
    if (!current.current?.document) return;
    const next = structuredClone(current.current.document);
    fn(next.results.find((r) => r.id === id)!);
    documentChange(next);
  }
  function swapExercise(row: JournalResult, name: string, split: boolean) {
    const d = current.current;
    if (!d?.document || d.pending || d.conflicted || d.finishRequested || lock.current) return;
    const document = structuredClone(d.document);
    const index = document.results.findIndex((r) => r.id === row.id);
    const target = document.results[index];
    if (!target || target.removed) return;
    if (split) {
      if (document.results.length >= 96) return;
      document.results.splice(index + 1, 0, {
        id: operationId(),
        name: target.name,
        swap: { name, from: target.swap?.from ?? target.id },
        mode: target.mode,
        groups: [emptySet(operationId, unit)],
        notes: '',
        removed: false,
        completed: null,
      });
    } else {
      target.swap = { ...target.swap, name };
    }
    change({ ...d, document });
    setMenu(null);
    setSwapping(null);
  }
  function reapply() {
    if (!draft || !latest) return;
    const next = reapplyJournalDraft(draft, latest, operationId);
    if (!next) return;
    paint(next);
    setEditable(true);
    setLatest(null);
    setError('Your retained edits will sync after you finish reviewing them.');
    void persist(next).catch(() => setError('Could not save this device draft. Retry saving.'));
  }
  const snapshotRows = new Map(journal?.snapshot.exercises.map((row) => [row.id, row]));
  const exerciseResults = doc?.results.filter((row) => !isRunRow(row) && !row.swap?.from) ?? [];
  const supersetMembers = new Map<string, JournalResult[]>();
  const supersetParent = new Map<string, string>();
  for (const parent of exerciseResults) {
    const source = snapshotRows.get(parent.id);
    if (source?.mode !== 'completion' || !isStrengthSuperset(source.name, source.prescription))
      continue;
    const members = exerciseResults.filter(
      (row) => !snapshotRows.has(row.id) && isSupersetResult(parent.id, row.id),
    );
    supersetMembers.set(parent.id, members);
    for (const member of members) supersetParent.set(member.id, parent.id);
  }
  const exerciseBlocks = groupSupersetRows(
    exerciseResults.filter((row) => !supersetParent.has(row.id)),
    (row) => snapshotRows.get(row.id)?.name ?? '',
  );
  function showSets(row: JournalResult, label?: string) {
    return (
      !editable ||
      expanded === undefined ||
      doc?.results.indexOf(row) === expanded ||
      row.mode === 'completion' ||
      !!row.swap ||
      row.removed ||
      !!row.notes ||
      !!supersetMembers.get(row.id)?.length ||
      !!label ||
      !!draft?.finishRequested
    );
  }
  const hasHiddenSets = exerciseBlocks.some((block) =>
    block.rows.some(({ row, label }) => !showSets(row, label)),
  );
  function renderExercise(
    r: JournalResult,
    doc: JournalDocument,
    draft: JournalDraft,
    label?: string,
    lastInCard = false,
  ) {
    const original = snapshotRows.get(r.id);
    const superset =
      original?.mode === 'completion' && isStrengthSuperset(original.name, original.prescription);
    const components = superset ? strengthSuperset(original.name, original.prescription) : [];
    const remaining = components.filter(
      (_, i) => !doc.results.some((row) => row.id === supersetResultId(r.id, i)),
    ).length;
    const members = supersetMembers.get(r.id) ?? [];
    const rootId = r.swap?.from ?? r.id;
    const sourceExercise =
      snapshotRows.get(rootId) ?? snapshotRows.get(supersetParent.get(rootId) ?? '');
    const actual = performedExercise(r);
    const performed = r.swap ? { ...r, name: actual } : r;
    const canSwap =
      !r.removed &&
      !superset &&
      !busy &&
      !draft.pending &&
      !draft.conflicted &&
      !draft.finishRequested;
    const hasEntries =
      r.completed !== null ||
      r.groups.some((g) => g.confirmed || g.reps !== null || g.weight !== null || g.sets !== 1) ||
      Object.entries(draft.fields).some(([key, raw]) => key.startsWith(r.id + ':') && raw.trim());
    const position = doc.results.indexOf(r);
    const isExpanded = showSets(r, label);
    const replacementLabel =
      r.swap && label && !r.swap.from ? label.replace(/· .+$/, () => '· ' + actual) : actual;
    return (
      <View
        key={r.id}
        style={{
          gap: 4,
          paddingVertical: 7,
          borderBottomWidth: lastInCard ? 0 : 1,
          borderColor: colors.line,
        }}
      >
        <View style={[ui.row, { flexWrap: 'nowrap', gap: 0 }]}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text accessibilityRole="header" style={ui.item}>
              {exerciseDisplayName(r.swap ? replacementLabel : (label ?? r.name))}
            </Text>
            {r.swap ? (
              <Text style={ui.copy}>Swapped from {progressName(r.name)}</Text>
            ) : (
              <ExercisePrescription
                prescription={original?.prescription}
                target={original?.target}
                hint={loggingFor(draft.journal!, r.id, r)}
              />
            )}
          </View>
          <ExerciseInfo
            name={actual}
            prescription={
              sourceExercise && r.swap
                ? 'Original prescription · ' +
                  sourceExercise.name +
                  '\n' +
                  sourceExercise.prescription
                : (sourceExercise?.prescription ??
                  'No prescription was saved for this added activity.')
            }
            description={sourceExercise?.logging?.description}
          />
          {editable && (
            <Pressable
              accessibilityRole="button"
              ref={(node) => {
                if (node) menuButtons.current.set(r.id, node);
                else menuButtons.current.delete(r.id);
              }}
              accessibilityLabel={`Options for ${actual}`}
              accessibilityState={{ expanded: menu === r.id, disabled: blocked }}
              disabled={blocked}
              onPress={() => {
                Keyboard.dismiss();
                menuTrigger.current = menuButtons.current.get(r.id) ?? null;
                setSwapping(null);
                setMenu(r.id);
              }}
              style={{
                minHeight: 44,
                minWidth: 44,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="ellipsis" />
            </Pressable>
          )}
          {editable &&
            r.mode !== 'completion' &&
            !label &&
            !r.swap &&
            !r.removed &&
            !r.notes &&
            !draft.finishRequested && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={actual + ' sets'}
                accessibilityState={{ expanded: isExpanded }}
                onPress={() => setExpanded(isExpanded ? null : position)}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name={isExpanded ? 'chevron-up' : 'chevron-down'} color={colors.ink} />
              </Pressable>
            )}
        </View>
        {superset &&
          r.mode === 'completion' &&
          addingStrength !== r.id &&
          !r.removed &&
          editable &&
          (!components.length || remaining > 0) && (
            <Action
              label="Log individual exercises"
              secondary
              compact
              disabled={blocked || doc.results.length + Math.max(remaining, 1) > 96}
              onPress={() => logSuperset(original)}
            />
          )}
        {addingStrength === r.id && !r.removed && editable && (
          <>
            <JournalField
              label="Exercise name"
              value={newName}
              maxLength={160}
              onChange={setNewName}
              disabled={blocked}
            />
            <Action
              label="Add strength exercise"
              secondary
              disabled={
                blocked ||
                !newName.trim() ||
                doc.results.length >= 96 ||
                members.length >= 8 ||
                members.some((row) => row.name.toLowerCase() === newName.trim().toLowerCase())
              }
              onPress={() => {
                const latest = current.current?.document;
                const name = newName.trim();
                if (!latest || !name || latest.results.length >= 96) return;
                let index = latest.results.findIndex((row) => row.id === r.id) + 1;
                const isMember = (id: string) => isSupersetResult(r.id, id);
                while (index < latest.results.length && isMember(latest.results[index]!.id))
                  index++;
                const members = latest.results.filter((row) => isMember(row.id));
                if (
                  members.some((row) => row.name.toLowerCase() === name.toLowerCase()) ||
                  members.length >= 8
                )
                  return;
                const results = [...latest.results];
                results.splice(index, 0, {
                  id: supersetResultId(r.id, members.length),
                  name,
                  mode: 'weighted_reps',
                  groups: [emptySet(operationId, unit)],
                  completed: null,
                  removed: false,
                  notes: '',
                });
                documentChange({ results });
                setNewName('');
              }}
            />
            <Action
              label="Done adding exercises"
              secondary
              compact
              onPress={() => setAddingStrength(undefined)}
            />
          </>
        )}
        {menu === r.id && (
          <Sheet
            visible
            title={actual}
            trigger={menuTrigger}
            onClose={() => {
              setSwapping(null);
              setMenu(null);
            }}
          >
            {canSwap && swapping !== r.id && (
              <Action label="Swap exercise" secondary onPress={() => setSwapping(r.id)} />
            )}
            {swapping === r.id && canSwap && (
              <ExerciseSwap
                row={r}
                hasEntries={hasEntries}
                canSplit={doc.results.length < 96}
                accessToken={accessToken}
                onSessionEnded={onSessionEnded}
                onSwap={(name, split) => swapExercise(r, name, split)}
                onCancel={() => {
                  setSwapping(null);
                  setMenu(null);
                }}
              />
            )}
            {swapping !== r.id && !blocked && (
              <>
                <Text style={ui.label}>Change input type · entered values are retained</Text>
                {loggingModes.map((mode) => (
                  <Action
                    key={mode}
                    label={modeLabel[mode]}
                    accessibilityLabel={`${actual}: ${modeLabel[mode]}`}
                    secondary={mode !== r.mode}
                    selected={mode === r.mode}
                    disabled={blocked}
                    onPress={() => {
                      setExpanded(position);
                      rowChange(r.id, (row) => (row.mode = mode));
                      setMenu(null);
                    }}
                  />
                ))}
                <Action
                  label={r.removed ? 'Restore exercise' : 'Remove exercise'}
                  accessibilityLabel={
                    r.removed ? `Restore ${actual}` : `Remove ${actual} from this log`
                  }
                  secondary
                  disabled={blocked}
                  onPress={() => {
                    rowChange(r.id, (row) => (row.removed = !row.removed));
                    setMenu(null);
                  }}
                />
              </>
            )}
          </Sheet>
        )}
        {r.removed ? (
          <>
            <Text style={ui.copy}>Removed from this log. Values retained.</Text>
            {editable && (
              <Action
                label="Restore exercise"
                accessibilityLabel={`Undo removal of ${actual}`}
                secondary
                disabled={blocked}
                onPress={() => rowChange(r.id, (row) => (row.removed = false))}
              />
            )}
          </>
        ) : (
          isExpanded && (
            <JournalExercise
              result={performed}
              showCompletion={!members.some((row) => !row.removed)}
              hint={loggingFor(draft.journal!, r.id, r)}
              fields={draft.fields}
              showRecommendations={doc.outcome === 'in_progress' || !!draft.finishRequested}
              disabled={blocked}
              onField={fieldChange}
              onChange={(fn) => rowChange(r.id, fn)}
            />
          )
        )}
      </View>
    );
  }
  return (
    <Page
      onBack={
        editingSaved && editable
          ? () => {
              if (draft?.dirty || draft?.pending)
                setError('Save changes or cancel your edits before leaving.');
              else setEditable(false);
            }
          : onBack
      }
      backLabel="Back"
      context="Workout log"
      scrollKey="journal-editor"
      footer={
        editingSaved && editable && draft ? (
          <View style={[ui.row, { padding: 12 }]}>
            <Action
              label="Cancel"
              secondary
              disabled={busy || !!draft.pending}
              onPress={() => void cancelEdit()}
            />
            <Action
              label="Save changes"
              busy={busy}
              disabled={blocked || !draft.dirty || !!latest || runUnfinished}
              onPress={() => void save()}
            />
          </View>
        ) : doc && !editable ? (
          <View style={ui.actions}>
            <Action label="Edit log" onPress={() => setEditable(true)} />
          </View>
        ) : doc && !editingSaved && doc.outcome === 'in_progress' ? (
          <View style={ui.actions}>
            {!runOnly && (
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <View
                  style={{
                    width: 16,
                    height: 16,
                    borderWidth: 1,
                    borderRadius: 4,
                    borderColor: '#5576D8',
                    backgroundColor: '#F1F4FF',
                    borderStyle: 'dashed',
                  }}
                />
                <Text style={[ui.supporting, { flex: 1 }]}>
                  {hasHiddenSets
                    ? 'Review all sets first. Dashed fields are suggested values.'
                    : 'Finish records the values shown, including dashed suggestions. Clear or remove skipped sets.'}
                </Text>
              </View>
            )}
            <Action
              label={hasHiddenSets ? 'Review all sets' : 'Finish session'}
              disabled={!editable || runUnfinished}
              onPress={finishSession}
            />
          </View>
        ) : undefined
      }
    >
      <View style={ui.row}>
        <Text
          accessibilityRole="header"
          style={[ui.title, { flex: 1, fontSize: 27, lineHeight: 32 }]}
        >
          {doc?.title ?? 'Opening workout…'}
        </Text>
        {(runDetails || titleMarkdown) && doc && (
          <ExerciseInfo name={doc.title} prescription={runDetails || titleMarkdown || ''}>
            {titleMarkdown ? (
              <>
                <WorkoutMarkdown source={titleMarkdown} />
                {!!runDetails && (
                  <Text selectable style={ui.copy}>
                    {runDetails}
                  </Text>
                )}
              </>
            ) : undefined}
          </ExerciseInfo>
        )}
      </View>
      {runOnly && runTargets}
      {doc && !editable && (
        <Text style={[ui.label, { color: '#166534' }]}>
          {doc.outcome === 'finished' ? 'Finished' : doc.outcome.replace('_', ' ')}
        </Text>
      )}
      {!!error && <Notice error>{error}</Notice>}
      {error.includes('device') && draft && (
        <Action
          label="Retry device save"
          secondary
          onPress={() =>
            void persist(current.current!)
              .then(() => setError(''))
              .catch(() =>
                setError(
                  'Could not save this device draft. Keep this screen open and retry saving.',
                ),
              )
          }
        />
      )}
      {draft?.finishRequested && (draft.dirty || draft.pending) && (
        <Notice>Finish pending · Latest entries are waiting for save confirmation.</Notice>
      )}
      {!draft && <Action label="Retry loading journal" onPress={() => setRetry((n) => n + 1)} />}
      {!!draft?.pending && (
        <Action label="Retry saved request" busy={busy} onPress={() => void transmit(draft)} />
      )}
      {latest && (
        <JournalConflict
          latest={latest}
          zone={zone}
          unit={unit}
          distanceUnit={distanceUnit}
          reapply={reapply}
        />
      )}
      {doc && draft && (
        <>
          {Object.entries(draft.fields)
            .filter(([key]) => {
              if (isRunField(key)) return false;
              const [rowId, groupId, field] = key.split(':');
              return (
                field === 'sets' ||
                doc.results.find((r) => r.id === rowId)?.groups.find((g) => g.id === groupId)
                  ?.sets !== 1
              );
            })
            .map(([key, raw]) => (
              <View key={key} style={{ gap: 8 }}>
                <Text style={ui.copy}>
                  Recovered unfinished numeric entry: {raw || '(blank)'}. This older draft is kept
                  on this device.
                </Text>
                <Action
                  label={`Keep recovered numeric entry as notes ${key}`}
                  secondary
                  onPress={() => {
                    const currentDraft = current.current;
                    if (!currentDraft?.document) return;
                    const document = structuredClone(currentDraft.document),
                      row = document.results.find((r) => r.id === key.split(':')[0]);
                    if (!row) return;
                    const notes = [
                      row.notes ?? '',
                      `Recovered unfinished ${key.split(':')[2]}: ${raw}`,
                    ]
                      .filter(Boolean)
                      .join('\n');
                    if (notes.length > 2000) {
                      setError(
                        'The recovered text will exceed the exercise-note limit. Shorten the note before adding it.',
                      );
                      return;
                    }
                    row.notes = notes;
                    const fields = { ...currentDraft.fields };
                    delete fields[key];
                    change({ ...currentDraft, document, fields });
                  }}
                />
              </View>
            ))}
          <PerformedDate
            today={journalToday(zone)}
            value={displayJournalDate(doc, zone)}
            disabled={blocked}
            onChange={(performedDate) =>
              documentChange({ performedDate, timeZone: deviceZone(), performedAt: null })
            }
          />
          {!runOnly && draft.journal?.snapshot.workoutMarkdown && (
            <View style={ui.row}>
              <Text style={ui.label}>Session details</Text>
              <ExerciseInfo name={doc.title} prescription={draft.journal.snapshot.workoutMarkdown}>
                <WorkoutMarkdown source={draft.journal.snapshot.workoutMarkdown} />
              </ExerciseInfo>
            </View>
          )}
          {showRunEditor ? (
            <JournalRun
              run={doc.run ?? { ...emptyRun, unit: distanceUnit }}
              fields={draft.fields}
              stacked={stacked}
              disabled={blocked || !distanceReady}
              onChange={runChange}
              preferredUnit={distanceUnit}
              showTitle={!runOnly}
              targets={!runOnly && runTargets}
              onClear={clearRun}
            />
          ) : !editable &&
            hasRun &&
            (plannedRunRows.length > 0 ||
              (savedRun && (savedRun.distance !== null || savedRun.elapsedSeconds !== null))) ? (
            <SavedRun
              runOnly={runOnly}
              runTargets={runTargets}
              savedRun={savedRun}
              distanceUnit={distanceUnit}
            />
          ) : null}
          {runRows
            .filter((r) => !!r.notes || r.completed === true)
            .map((r) => (
              <View key={r.id} style={{ gap: 4 }}>
                {!!r.notes && (
                  <JournalField
                    label={`Notes for ${r.name}`}
                    value={r.notes}
                    multiline
                    disabled={blocked}
                    onChange={(notes) => rowChange(r.id, (row) => (row.notes = notes))}
                  />
                )}
              </View>
            ))}
          {exerciseBlocks.map((block) => {
            const renderWithSplits = (row: JournalResult, label?: string, last = true) => {
              const splits = doc.results.filter((r) => r.swap?.from === row.id);
              return (
                <View key={row.id}>
                  {renderExercise(row, doc, draft, label, last && !splits.length)}
                  {splits.map((split, i) =>
                    renderExercise(split, doc, draft, undefined, last && i === splits.length - 1),
                  )}
                </View>
              );
            };
            const first = block.rows[0]!.row;
            if (block.title) {
              return (
                <SupersetCard key={first.id} title={block.title}>
                  {block.rows.map(({ row, label }, i) =>
                    renderWithSplits(row, label, i === block.rows.length - 1),
                  )}
                </SupersetCard>
              );
            }
            const members = supersetMembers.get(first.id);
            if (!members) return renderWithSplits(first);
            return (
              <SupersetCard key={first.id} title={first.name} heading={false}>
                {renderExercise(first, doc, draft, undefined, !members.length)}
                {members.map((row, i) =>
                  renderWithSplits(
                    row,
                    row.name.replace(/^Superset \d+ · /i, ''),
                    i === members.length - 1,
                  ),
                )}
              </SupersetCard>
            );
          })}
          {editable && !showRunEditor && (
            <Action label="Add run" link disabled={blocked} onPress={() => setRunOpen(true)} />
          )}
          {!draft.source && (
            <JournalField
              label="Workout name"
              value={doc.title}
              disabled={blocked}
              onChange={(title) => documentChange({ title })}
            />
          )}
          {editable &&
            (adding ? (
              <>
                <JournalField
                  label="Activity name"
                  value={newName}
                  onChange={setNewName}
                  disabled={blocked}
                />
                <Action
                  label="Add named activity"
                  secondary
                  disabled={blocked || !newName.trim() || doc.results.length >= 96}
                  onPress={() => {
                    documentChange({
                      ...doc,
                      results: [
                        ...doc.results,
                        {
                          id: operationId(),
                          name: newName.trim(),
                          mode: 'completion',
                          groups: [emptySet(operationId, unit)],
                          completed: null,
                          removed: false,
                          notes: '',
                        },
                      ],
                    });
                    setNewName('');
                    setAdding(false);
                  }}
                />
              </>
            ) : (
              <Action
                label="Add activity"
                link
                disabled={blocked || doc.results.length >= 96}
                onPress={() => setAdding(true)}
              />
            ))}
          <JournalEffort
            value={doc.effort ?? null}
            editable={editable}
            disabled={blocked}
            onChange={(effort) => {
              if (effort !== (doc.effort ?? null)) documentChange({ effort });
            }}
          />
          {editable ? (
            <>
              <JournalField
                label="Notes for your coach · Optional"
                value={doc.notes}
                multiline
                disabled={blocked}
                onChange={(notes) => documentChange({ notes })}
              />
              <Text style={ui.supporting}>
                Saving notes uses no AI. Future plans can share notes, including health feedback,
                with OpenAI only with your permission.
              </Text>
            </>
          ) : (
            !!doc.notes && <Text style={ui.copy}>{doc.notes}</Text>
          )}
          {!editingSaved && (
            <Action
              label={draft.journal && draft.journal.revision > 1 ? 'Save changes' : 'Save workout'}
              busy={busy}
              disabled={!!draft.pending || !editable || !draft.dirty}
              onPress={() => void save()}
            />
          )}
          {!!notice && (
            <Text accessibilityLiveRegion="polite" style={ui.copy}>
              {notice}
            </Text>
          )}
        </>
      )}
    </Page>
  );
}
export function JournalHistory(props: Access & { active?: boolean }) {
  return <JournalHistoryAccount key={props.userId} {...props} />;
}
function JournalHistoryAccount({
  userId,
  accessToken,
  onSessionEnded,
  onBack,
  active = true,
  onWorkoutChanged,
}: Access & { active?: boolean }) {
  const zone = useJournalZone();
  const { unit: distanceUnit } = useDistanceUnits();
  const [list, setList] = useState<JournalList>({ items: [], nextOffset: null }),
    [drafts, setDrafts] = useState<JournalDraft[]>([]),
    [error, setError] = useState(''),
    [loaded, setLoaded] = useState(false),
    [loading, setLoading] = useState(false),
    [selected, setSelected] = useState<{
      journalId?: string;
      draftKey?: string;
      source?: JournalSource;
      repeat?: boolean;
    } | null>(null),
    [refresh, setRefresh] = useState(0);
  const changed = useRef(false);
  const pageRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!active || selected) return;
    const c = new AbortController();
    setLoading(true);
    setError('');
    void privateJournalDrafts
      .list(userId)
      .then((d) => {
        if (!c.signal.aborted) setDrafts(d);
      })
      .catch(() => {
        if (!c.signal.aborted)
          setError('Device journals could not be restored. They have not been removed.');
      });
    void accessToken()
      .then((t) => journalRequest<JournalList>('', t, c.signal))
      .then((v) => {
        if (!c.signal.aborted) {
          setList(v);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          setError(e.message);
          if (e instanceof JournalError && e.code === 'session_ended') onSessionEnded?.();
        }
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => {
      c.abort();
      pageRequest.current?.abort();
      pageRequest.current = null;
    };
  }, [userId, active, selected, refresh]);
  async function more() {
    if (list.nextOffset === null || loading || pageRequest.current) return;
    const c = new AbortController();
    pageRequest.current = c;
    setLoading(true);
    try {
      const v = await journalRequest<JournalList>(
        '?offset=' + list.nextOffset,
        await accessToken(),
        c.signal,
      );
      if (!c.signal.aborted)
        setList({ items: [...list.items, ...v.items], nextOffset: v.nextOffset });
    } catch (e) {
      if (c.signal.aborted) return;
      if (e instanceof JournalError && e.code === 'session_ended') onSessionEnded?.();
      else setError('Could not load older workouts.');
    } finally {
      if (pageRequest.current === c) {
        pageRequest.current = null;
        setLoading(false);
      }
    }
  }
  if (!active) return null;
  if (selected)
    return (
      <JournalScreen
        userId={userId}
        onWorkoutChanged={() => {
          setList({ items: [], nextOffset: null });
          setLoaded(false);
          changed.current = true;
        }}
        accessToken={accessToken}
        onSessionEnded={onSessionEnded}
        onBack={() => setSelected(null)}
        {...selected}
      />
    );
  return (
    <Page
      onBack={() => {
        if (changed.current) onWorkoutChanged?.();
        changed.current = false;
        onBack();
      }}
      backLabel="Account"
    >
      <Text accessibilityRole="header" style={ui.title}>
        Workout history.
      </Text>
      <Text style={ui.copy}>
        Your recorded work stays here when plans change. No log means no report, not skipped.
      </Text>
      {!!error && <Notice error>{error}</Notice>}
      <Action label="Record unplanned workout" onPress={() => setSelected({})} />
      {drafts
        .filter((d) => d.dirty || d.pending)
        .map((d) => (
          <Action
            key={d.key}
            label={`Continue device draft: ${d.document?.title ?? 'Workout'}`}
            secondary
            onPress={() => setSelected({ draftKey: d.key })}
          />
        ))}
      {list.items.map((j) => (
        <View
          key={j.id}
          style={{ gap: 5, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.line }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={'Open ' + j.title + ' · ' + displayJournalDate(j, zone)}
            accessibilityValue={
              j.run
                ? {
                    text:
                      distanceNumber(convertDistance(j.run.distance, j.run.unit, distanceUnit)) +
                      ' ' +
                      distanceUnit,
                  }
                : undefined
            }
            onPress={() => setSelected({ journalId: j.id })}
            style={[ui.row, { flexWrap: 'nowrap', minHeight: 56 }]}
          >
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={ui.item}>{j.title}</Text>
              <Text style={ui.supporting}>
                {displayJournalDate(j, zone)} · {j.outcome.replace('_', ' ')}
              </Text>
            </View>
            {j.run && (
              <Text style={ui.item}>
                {distanceNumber(convertDistance(j.run.distance, j.run.unit, distanceUnit))}{' '}
                {distanceUnit}
              </Text>
            )}
            <Icon name="chevron-right" color={colors.action} />
          </Pressable>
        </View>
      ))}
      {!loaded && !error && <Text style={ui.copy}>Loading workout history…</Text>}
      {loaded && !list.items.length && !error && (
        <Text style={ui.copy}>No saved workout logs yet.</Text>
      )}
      <Action
        label="Reload workout history"
        secondary
        busy={loading}
        onPress={() => setRefresh((n) => n + 1)}
      />
      {list.nextOffset !== null && (
        <Action label="Older workouts" secondary busy={loading} onPress={() => void more()} />
      )}
    </Page>
  );
}
