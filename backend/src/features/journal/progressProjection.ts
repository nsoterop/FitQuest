import {
  performedExercise,
  type JournalDocument,
  type JournalSnapshot,
} from '../../shared/journalContract.js';
import { legacyExerciseLogging } from '../../shared/exerciseLogging.js';
import {
  strengthSuperset,
  supersetComponentName,
  supersetResultId,
} from '../../shared/strengthSuperset.js';
import { progressName, type ProgressWorkout } from '../../shared/workoutProgress.js';
export const exerciseKey = (name: string) => progressName(name).toLowerCase();
export function prescribedLoad(s: JournalSnapshot, id: string, name: string) {
  const row = s.exercises.find((e) => e.id === id);
  if (row) return row.logging?.load ?? legacyExerciseLogging(row.prescription, row.mode).load;
  // Older combined snapshots retain their original ID; derive context only for known split rows.
  for (const parent of s.exercises) {
    if (parent.mode !== 'completion' || parent.id.slice(0, -1) !== id.slice(0, -1)) continue;
    const component = strengthSuperset(parent.name, parent.prescription).find(
      (e, i) =>
        supersetResultId(parent.id, i) === id &&
        supersetComponentName(e.exercise, parent.position, i) === name,
    );
    if (component) return component.logging?.load ?? null;
  }
  return null;
}

export function progressWorkout(
  document: JournalDocument,
  snapshot: JournalSnapshot,
): ProgressWorkout {
  const results: ProgressWorkout['results'] = [];
  for (const result of document.results) {
    if (result.removed) continue;
    const sets =
      result.mode === 'completion'
        ? []
        : result.groups
            .filter(
              (g) =>
                !g.removed &&
                g.confirmed !== false &&
                (g.reps !== null || (result.mode === 'weighted_reps' && g.weight !== null)),
            )
            .map((g) => ({
              sets: g.sets,
              reps: g.reps,
              weight: result.mode === 'weighted_reps' ? g.weight : null,
              unit: g.unit,
            }));
    if (result.mode === 'completion' ? result.completed !== true : !sets.length) continue;
    results.push({
      name: performedExercise(result),
      mode: result.mode,
      sets,
      basis:
        result.mode === 'weighted_reps' && !result.swap
          ? (prescribedLoad(snapshot, result.id, result.name)?.basis ?? 'unspecified')
          : 'unspecified',
    });
  }
  return {
    performedDate: document.performedDate,
    performedAt: document.performedAt ?? null,
    title: document.title,
    run: document.run?.recorded ? document.run : null,
    results,
  };
}
