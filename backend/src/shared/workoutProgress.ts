import { foodDate } from './foodContract.ts';
import { weightBases } from './exerciseLogging.ts';
import {
  loggingModes,
  validRunDistance,
  validRunElapsed,
  type LoggingMode,
  type RunSummary,
  type SetGroup,
} from './journalContract.ts';

// Strip presentation labels, retaining variation and equipment names.
export const presentationPrefix = '^(superset [0-9]+ · [0-9]+ · |[a-z][1-4]([.):]| ·)? )';
export const progressName = (name: string) =>
  name.replace(/\s+/g, ' ').trim().replace(new RegExp(presentationPrefix, 'i'), '');
export type ProgressExercise = {
  name: string;
  mode: LoggingMode;
  basis: (typeof weightBases)[number];
  sets: Pick<SetGroup, 'sets' | 'reps' | 'weight' | 'unit'>[];
};
export type ProgressWorkout = {
  performedDate: string;
  performedAt: string | null;
  title: string;
  run: RunSummary | null;
  results: ProgressExercise[];
};
export type WorkoutProgress = { workouts: ProgressWorkout[]; truncated: boolean };
const count = (n: number | null) =>
  n === null || (Number.isSafeInteger(n) && n >= 0 && n <= 1000000);
export function validWorkoutProgress(v: unknown): v is WorkoutProgress {
  const data = v as WorkoutProgress;
  return (
    !!data &&
    typeof data.truncated === 'boolean' &&
    Array.isArray(data.workouts) &&
    data.workouts.length <= 400 &&
    data.workouts.every(
      (w: ProgressWorkout) =>
        !!w &&
        foodDate(w.performedDate) &&
        (w.performedAt === null ||
          (typeof w.performedAt === 'string' && Number.isFinite(Date.parse(w.performedAt)))) &&
        typeof w.title === 'string' &&
        w.title.length <= 160 &&
        (w.run === null ||
          (w.run?.recorded === true &&
            validRunDistance(w.run.distance) &&
            validRunElapsed(w.run.elapsedSeconds) &&
            ['mi', 'km'].includes(w.run.unit))) &&
        Array.isArray(w.results) &&
        w.results.length <= 96 &&
        w.results.every(
          (r: ProgressExercise) =>
            !!r &&
            typeof r.name === 'string' &&
            r.name.length <= 160 &&
            loggingModes.includes(r.mode) &&
            weightBases.includes(r.basis) &&
            Array.isArray(r.sets) &&
            r.sets.length <= 24 &&
            r.sets.every(
              (g) =>
                !!g &&
                count(g.sets) &&
                count(g.reps) &&
                (g.weight === null ||
                  (Number.isFinite(g.weight) && g.weight >= 0 && g.weight <= 1000000)) &&
                ['lb', 'kg'].includes(g.unit),
            ),
        ),
    )
  );
}
