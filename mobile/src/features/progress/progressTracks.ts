import type { SavedDocumentPlan } from '../../../../backend/src/shared/documentPlanContract';
import {
  isRunningActivity,
  isRunCompletion,
  type RunDistanceUnit,
} from '../../../../backend/src/shared/journalContract';
import {
  progressName,
  type ProgressExercise,
  type WorkoutProgress,
} from '../../../../backend/src/shared/workoutProgress';
import { legacyExerciseLogging } from '../../../../backend/src/shared/exerciseLogging';
import { strengthSuperset } from '../../../../backend/src/shared/strengthSuperset';
import { foodWeek, shiftFoodDate } from '../../../../backend/src/shared/foodContract';
import { convertWeight, weightNumber, type WeightUnit } from '../account/weightUnits';
import { distanceNumber } from '../account/distanceUnits';
import { displayJournalDate } from '../journal/journalDate';
import { runForDisplay, runPaceLabel, runTotalsLabel } from '../journal/runEdits';

export type Point = { date: string; value: number | null; detail: string };
export type Track = {
  key: string;
  title: string;
  latest: string;
  points: Point[];
  suggested: boolean;
  weekly?: boolean;
};
export const weeklyKey = 'weekly-distance';
export const bodyKey = 'body-weight';
const longRunKey = 'long-run';
const basisLabel = {
  unspecified: '',
  barbell_total: 'total incl. bar',
  per_dumbbell: 'per dumbbell',
  per_hand: 'per hand',
  machine_stack: 'machine stack',
  assistance: 'assistance',
};
const isLongRun = (title: string) => isRunningActivity(title) && /\blong\b/i.test(title);

export function progressTracks(
  plan: SavedDocumentPlan | null | undefined,
  history: WorkoutProgress,
  today: string,
  zone: string,
  distance: RunDistanceUnit,
  weight: WeightUnit,
) {
  const tracks = new Map<string, Track>();
  const weeks = new Map<string, number>();
  const currentMonday = foodWeek(today)[0]!;
  const long = {
    key: longRunKey,
    title: 'Long run',
    latest: 'No runs logged yet',
    points: [] as Point[],
    suggested: false,
  };
  const runs: Track = {
    key: 'runs',
    title: 'Runs',
    latest: 'No runs logged yet',
    points: [],
    suggested: false,
  };
  let running = false;
  function exercise(
    name: string,
    mode: ProgressExercise['mode'],
    basis: ProgressExercise['basis'],
    suggested: boolean,
  ) {
    const title = progressName(name);
    const key = JSON.stringify([title.toLowerCase(), mode, basis]);
    const previous = tracks.get(key);
    if (previous) {
      if (suggested) previous.suggested = true;
      return previous;
    }
    const track: Track = { key, title, latest: '', points: [], suggested };
    tracks.set(key, track);
    return track;
  }
  for (const day of plan?.days ?? [])
    for (const session of day.sessions) {
      running ||= isRunningActivity(session.title);
      long.suggested ||= isLongRun(session.title);
      if (!('exercises' in session)) continue;
      for (const row of session.exercises) {
        if (isRunningActivity(row.exercise)) {
          running = true;
          long.suggested ||= isLongRun(row.exercise);
          continue;
        }
        const components =
          (row.loggingMode ?? 'completion') === 'completion'
            ? strengthSuperset(row.exercise, row.prescription)
            : [];
        for (const part of components.length ? components : [row]) {
          if (
            isRunCompletion(part.exercise) ||
            /^(?:warm[- ]?up|cool[- ]?down|easy movement)$/i.test(part.exercise)
          )
            continue;
          exercise(
            part.exercise,
            part.loggingMode ?? 'completion',
            part.logging?.load?.basis ??
              legacyExerciseLogging(part.prescription, part.loggingMode ?? 'completion').load
                ?.basis ??
              'unspecified',
            true,
          );
        }
      }
    }
  const workouts = [...history.workouts]
    .reverse()
    .map((w) => ({ w, date: displayJournalDate(w, zone) }))
    .filter(({ date }) => date <= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const { w, date } of workouts) {
    if (w.run?.recorded && w.run.distance !== null) {
      const run = runForDisplay(w.run, distance);
      const monday = foodWeek(date)[0]!;
      weeks.set(monday, (weeks.get(monday) ?? 0) + run.distance!);
      runs.latest = `${distanceNumber(run.distance!)} ${distance} · ${runPaceLabel(run)}`;
      runs.points.push({
        date,
        value: run.distance,
        detail: `${w.title}\n${runTotalsLabel(w.run, distance)}`,
      });
      if (isLongRun(w.title)) {
        long.latest = runs.latest;
        long.points.push({ date, value: run.distance, detail: runTotalsLabel(w.run, distance) });
      }
    }
    for (const result of w.results) {
      if (isRunCompletion(result.name)) continue;
      const track = exercise(result.name, result.mode, result.basis, false);
      if (result.mode === 'completion') {
        track.points.push({ date, value: null, detail: 'Completed' });
        continue;
      }
      const sets = result.sets.map((g) => {
        const reps =
          g.reps === null ? '' : `${g.sets && g.sets > 1 ? g.sets + ' × ' : ''}${g.reps} reps`;
        const load =
          g.weight === null
            ? ''
            : `${weightNumber(g.weight, g.unit, weight)} ${weight} ${basisLabel[result.basis]}`.trim();
        return [load, reps].filter(Boolean).join(' · ');
      });
      const last = result.sets.at(-1);
      if (!last) continue;
      const same =
        sets.length > 1 &&
        sets.every((s) => s === sets[0]) &&
        result.sets.every((s) => s.sets === 1);
      track.latest =
        same && last.reps !== null
          ? sets[0]!.replace(`${last.reps} reps`, `${sets.length} × ${last.reps}`)
          : sets.at(-1)!;
      const value =
        result.mode === 'reps'
          ? last.reps
          : last.weight === null
            ? null
            : convertWeight(last.weight, last.unit, weight);
      track.points.push({ date, value, detail: sets.join('\n') });
    }
  }
  for (const track of tracks.values()) {
    if (track.points[0]?.detail === 'Completed') {
      const count = track.points.filter((p) => p.date >= shiftFoodDate(today, -27)).length;
      track.latest = `${count} ${count === 1 ? 'session' : 'sessions'} · last 28 days`;
    }
  }
  const rows = [...tracks.values()]
    .filter((track) => track.points.length > 0)
    .sort(
      (a, b) =>
        Number(b.suggested) - Number(a.suggested) ||
        Number(b.key.includes('weighted_reps')) - Number(a.key.includes('weighted_reps')) ||
        b.points.length - a.points.length,
    );
  if (long.points.length) rows.unshift(long);
  if (runs.points.length) rows.push(runs);
  if (weeks.size) {
    const points = Array.from({ length: 6 }, (_, i) => {
      const date = shiftFoodDate(currentMonday, (i - 5) * 7);
      const value = weeks.get(date) ?? null;
      return {
        date,
        value,
        detail: value === null ? 'No runs logged' : `${distanceNumber(value)} ${distance}`,
      };
    });
    rows.unshift({
      key: weeklyKey,
      title: distance === 'mi' ? 'Weekly mileage' : 'Weekly distance',
      suggested: running,
      weekly: true,
      points,
      latest: points[5]!.detail,
    });
  }
  return rows;
}
