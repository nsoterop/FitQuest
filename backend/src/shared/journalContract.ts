import { foodDate, foodId, foodToday } from './foodContract.ts';
import {
  validExerciseLogging,
  validExerciseTarget,
  type ExerciseLogging,
  type ExerciseTarget,
} from './exerciseLogging.ts';
export const loggingModes = ['weighted_reps', 'reps', 'completion'] as const;
export type LoggingMode = (typeof loggingModes)[number];
export type JournalSource = {
  planId: string;
  revision: number;
  date: string;
  sessionIndex: number;
};
export type SetGroup = {
  id: string;
  weight: number | null;
  sets: number | null;
  reps: number | null;
  unit: 'lb' | 'kg';
  removed: boolean;
  confirmed?: boolean;
};
export type JournalResult = {
  id: string;
  name: string;
  mode: LoggingMode;
  groups: SetGroup[];
  completed: boolean | null;
  removed: boolean;
  notes?: string;
  // The planned identity stays intact. A split has its own sets and links to the original row.
  swap?: { name: string; from?: string };
};
export const performedExercise = (r: JournalResult) => r.swap?.name ?? r.name;
export type RunDistanceUnit = 'mi' | 'km';
export type RunSummary = {
  distance: number | null;
  unit: RunDistanceUnit;
  elapsedSeconds: number | null;
  recorded: boolean;
};
export type JournalDocument = {
  version: 1 | 2;
  title: string;
  performedDate: string;
  performedAt?: string | null;
  timeZone: string;
  outcome: 'in_progress' | 'completed' | 'partial' | 'skipped' | 'finished';
  results: JournalResult[];
  notes: string;
  effort?: number | null;
  run?: RunSummary | null;
};
export type JournalSnapshot = {
  source: JournalSource | null;
  schemaVersion: string | null;
  acceptedAt: string | null;
  timeZone: string | null;
  session: unknown;
  fingerprint: string;
  exercises: {
    id: string;
    position: number;
    name: string;
    prescription: string;
    target?: ExerciseTarget | null;
    mode: LoggingMode;
    logging?: ExerciseLogging;
  }[];
  workoutMarkdown: string | null;
};
export type Journal = {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  snapshot: JournalSnapshot;
  document: JournalDocument;
};
export type JournalList = {
  items: {
    id: string;
    revision: number;
    title: string;
    performedDate: string;
    performedAt?: string | null;
    outcome: JournalDocument['outcome'];
    run?: { distance: number; unit: RunDistanceUnit };
    updatedAt: string;
  }[];
  nextOffset: number | null;
};
export type JournalCompletions = {
  planId: string;
  revision: number;
  sessions: { date: string; sessionIndex: number }[];
};
export type JournalSessionStates = {
  planId: string;
  revision: number;
  sessions: {
    date: string;
    sessionIndex: number;
    journalId: string;
    hasWork: boolean;
    finished: boolean;
  }[];
};
export function validJournalSessionStates(v: unknown): v is JournalSessionStates {
  const s = v as JournalSessionStates;
  return (
    journalKeys(s, ['planId', 'revision', 'sessions']) &&
    foodId(s.planId) &&
    Number.isSafeInteger(s.revision) &&
    s.revision > 0 &&
    s.revision <= 1000000 &&
    Array.isArray(s.sessions) &&
    s.sessions.length <= 84 &&
    s.sessions.every(
      (r) =>
        journalKeys(r, ['date', 'sessionIndex', 'journalId', 'hasWork', 'finished']) &&
        foodDate(r.date) &&
        Number.isInteger(r.sessionIndex) &&
        r.sessionIndex >= 0 &&
        r.sessionIndex < 12 &&
        foodId(r.journalId) &&
        typeof r.hasWork === 'boolean' &&
        typeof r.finished === 'boolean',
    )
  );
}
export function validJournalCompletions(v: unknown): v is JournalCompletions {
  const c = v as JournalCompletions;
  return (
    journalKeys(c, ['planId', 'revision', 'sessions']) &&
    foodId(c.planId) &&
    Number.isSafeInteger(c.revision) &&
    c.revision > 0 &&
    c.revision <= 1000000 &&
    Array.isArray(c.sessions) &&
    c.sessions.length <= 84 &&
    c.sessions.every(
      (s) =>
        journalKeys(s, ['date', 'sessionIndex']) &&
        foodDate(s.date) &&
        Number.isInteger(s.sessionIndex) &&
        s.sessionIndex >= 0 &&
        s.sessionIndex < 12,
    )
  );
}
export type JournalCommand =
  | {
      operationId: string;
      kind: 'begin';
      source: JournalSource | null;
      repeat: boolean;
      title: string;
      performedDate: string;
      performedAt?: string;
      timeZone: string;
    }
  | {
      operationId: string;
      kind: 'save';
      journalId: string;
      expectedRevision: number;
      document: JournalDocument;
    };
export type JournalReceipt = { id: string; journalId: string; revision: number };
export const journalKeys = (v: unknown, names: string[]) =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === names.length &&
  names.every((k) => Object.hasOwn(v, k));
const text = (v: unknown, max: number, empty = false): v is string =>
  typeof v === 'string' && v.length <= max && (empty || !!v.trim());
const integer = (v: unknown) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 1000000;
const numeric = (v: unknown) =>
  v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000000);
export const validRunDistance = (v: unknown): v is number =>
  typeof v === 'number' && v >= 0.000001 && v <= 1000000;
export const validRunElapsed = (v: unknown): v is number => integer(v) && Number(v) > 0;
export const validJournalEffort = (v: unknown): v is number | null =>
  v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 10);
export function averageRunPace(run: RunSummary): number | null {
  return validRunDistance(run.distance) && validRunElapsed(run.elapsedSeconds)
    ? Math.round(run.elapsedSeconds / run.distance)
    : null;
}
function validRunSummary(v: unknown): v is RunSummary {
  const run = v as RunSummary;
  return (
    journalKeys(run, ['distance', 'unit', 'elapsedSeconds', 'recorded']) &&
    (run.unit === 'mi' || run.unit === 'km') &&
    (run.distance === null || validRunDistance(run.distance)) &&
    (run.elapsedSeconds === null || validRunElapsed(run.elapsedSeconds)) &&
    typeof run.recorded === 'boolean' &&
    (!run.recorded || averageRunPace(run) !== null)
  );
}
export function journalZone(v: unknown): v is string {
  try {
    return (
      typeof v === 'string' &&
      v.length <= 80 &&
      !!new Intl.DateTimeFormat('en-US', { timeZone: v }).format()
    );
  } catch {
    return false;
  }
}
export function validJournalSource(v: unknown): v is JournalSource {
  const s = v as JournalSource;
  return (
    journalKeys(s, ['planId', 'revision', 'date', 'sessionIndex']) &&
    foodId(s.planId) &&
    integer(s.revision) &&
    s.revision > 0 &&
    foodDate(s.date) &&
    integer(s.sessionIndex) &&
    s.sessionIndex < 12
  );
}
function validPerformedAt(value: unknown, date: string, zone: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))
    return false;
  const instant = new Date(value);
  return (
    Number.isFinite(instant.getTime()) &&
    instant.toISOString() === value &&
    foodToday(zone, instant) === date
  );
}

export function validJournalDocument(v: unknown): v is JournalDocument {
  const d = v as JournalDocument;
  const hasRun = !!d && Object.hasOwn(d, 'run');
  const hasEffort = !!d && Object.hasOwn(d, 'effort');
  if (
    !journalKeys(d, [
      'version',
      'title',
      'performedDate',
      'timeZone',
      'outcome',
      'results',
      'notes',
      ...(hasEffort ? ['effort'] : []),
      ...(hasRun ? ['run'] : []),
      ...(d && Object.hasOwn(d, 'performedAt') ? ['performedAt'] : []),
    ]) ||
    ![1, 2].includes(d.version) ||
    (hasEffort && !validJournalEffort(d.effort)) ||
    (hasRun && (d.version !== 2 || (d.run !== null && !validRunSummary(d.run)))) ||
    !text(d.title, 160) ||
    !foodDate(d.performedDate) ||
    !journalZone(d.timeZone) ||
    (d.performedAt != null && !validPerformedAt(d.performedAt, d.performedDate, d.timeZone)) ||
    ![
      'in_progress',
      'completed',
      'partial',
      'skipped',
      ...(d.version === 2 ? ['finished'] : []),
    ].includes(d.outcome) ||
    !text(d.notes, 4000, true) ||
    !Array.isArray(d.results) ||
    d.results.length > 96
  )
    return false;
  return (
    new Set(d.results.map((r) => r?.id)).size === d.results.length &&
    d.results.every(
      (r) =>
        journalKeys(r, [
          'id',
          'name',
          'mode',
          'groups',
          'completed',
          'removed',
          ...(d.version === 2 ? ['notes'] : []),
          ...(r && Object.hasOwn(r, 'swap') ? ['swap'] : []),
        ]) &&
        (d.version === 1 || text(r.notes, 2000, true)) &&
        (!Object.hasOwn(r, 'swap') ||
          (d.version === 2 &&
            !!r.swap &&
            journalKeys(r.swap, Object.hasOwn(r.swap, 'from') ? ['name', 'from'] : ['name']) &&
            text(r.swap.name, 160) &&
            (!Object.hasOwn(r.swap, 'from') ||
              (foodId(r.swap.from) &&
                d.results.some(
                  (root) => root?.id === r.swap!.from && !root.swap?.from && root.name === r.name,
                ))))) &&
        foodId(r.id) &&
        text(r.name, 160) &&
        loggingModes.includes(r.mode) &&
        typeof r.removed === 'boolean' &&
        (r.completed === null || typeof r.completed === 'boolean') &&
        Array.isArray(r.groups) &&
        r.groups.length >= 1 &&
        r.groups.length <= 24 &&
        new Set(r.groups.map((g) => g?.id)).size === r.groups.length &&
        r.groups.every(
          (g) =>
            journalKeys(g, [
              'id',
              'weight',
              'sets',
              'reps',
              'unit',
              'removed',
              ...(d.version === 2 ? ['confirmed'] : []),
            ]) &&
            (d.version === 1 || typeof g.confirmed === 'boolean') &&
            foodId(g.id) &&
            numeric(g.weight) &&
            (g.sets === null || integer(g.sets)) &&
            (g.reps === null || integer(g.reps)) &&
            ['lb', 'kg'].includes(g.unit) &&
            typeof g.removed === 'boolean',
        ),
    )
  );
}
export function validJournalCommand(v: unknown): v is JournalCommand {
  const c = v as JournalCommand;
  if (!c || !foodId(c.operationId)) return false;
  if (c.kind === 'begin')
    return (
      journalKeys(c, [
        'operationId',
        'kind',
        'source',
        'repeat',
        'title',
        'performedDate',
        'timeZone',
        ...(Object.hasOwn(c, 'performedAt') ? ['performedAt'] : []),
      ]) &&
      (c.source === null || validJournalSource(c.source)) &&
      typeof c.repeat === 'boolean' &&
      text(c.title, 160, true) &&
      foodDate(c.performedDate) &&
      journalZone(c.timeZone) &&
      (c.performedAt === undefined || validPerformedAt(c.performedAt, c.performedDate, c.timeZone))
    );
  return (
    c.kind === 'save' &&
    journalKeys(c, ['operationId', 'kind', 'journalId', 'expectedRevision', 'document']) &&
    foodId(c.journalId) &&
    integer(c.expectedRevision) &&
    c.expectedRevision > 0 &&
    validJournalDocument(c.document)
  );
}
export function validJournal(v: unknown): v is Journal {
  const j = v as Journal;
  return (
    !!j &&
    foodId(j.id) &&
    integer(j.revision) &&
    j.revision > 0 &&
    validJournalDocument(j.document) &&
    !!j.snapshot &&
    Array.isArray(j.snapshot.exercises) &&
    j.snapshot.exercises.every(
      (e) =>
        foodId(e.id) &&
        text(e.name, 160) &&
        text(e.prescription, 1800) &&
        (e.target == null || validExerciseTarget(e.target)) &&
        loggingModes.includes(e.mode) &&
        (e.logging === undefined || validExerciseLogging(e.logging)),
    ) &&
    typeof j.snapshot.fingerprint === 'string' &&
    (j.snapshot.source === null || validJournalSource(j.snapshot.source)) &&
    (j.snapshot.workoutMarkdown === null || text(j.snapshot.workoutMarkdown, 12000)) &&
    Number.isFinite(Date.parse(j.updatedAt))
  );
}
export const journalToday = foodToday;
export const journalHasWork = (d: JournalDocument) =>
  d.effort != null ||
  !!d.notes.trim() ||
  (!!d.run && (d.run.distance !== null || d.run.elapsedSeconds !== null)) ||
  d.results.some(
    (r) =>
      !r.removed &&
      (!!r.swap ||
        !!r.notes?.trim() ||
        r.completed !== null ||
        r.groups.some(
          (g) =>
            !g.removed &&
            (g.weight !== null ||
              g.reps !== null ||
              (g.confirmed === undefined && g.sets !== null)),
        )),
  );
export const resultLogged = (r: JournalResult) =>
  !r.removed &&
  (r.mode === 'completion'
    ? r.completed !== null
    : r.groups.some(
        (g) =>
          !g.removed &&
          g.confirmed !== false &&
          (g.sets !== null || g.reps !== null || (r.mode === 'weighted_reps' && g.weight !== null)),
      ));

export const isRunningActivity = (name: string) =>
  /\b(?:run|running|runs|jog|jogs|jogging|strides)\b/i.test(name);

export function isRunCompletion(name: string) {
  const label = name.trim();
  if (
    /\b(?:mobility|strength|lift(?:ing)?|stretch(?:ing)?|planks?|squats?|push[ -]?ups?|core|exercises?|balance|circuits?|swim(?:ming)?|cycl(?:ing|e)|bike|rowing|farmer|lateral|band|loaded)\b/i.test(
      label,
    )
  )
    return false;
  return (
    isRunningActivity(label) ||
    /^(?:(?:easy|recovery|interval|warm[ -]?up|cool[ -]?down) )?walk(?:ing)?(?: (?:intervals?|recovery|breaks?|warm[ -]?up|cool[ -]?down))?$/i.test(
      label,
    )
  );
}
