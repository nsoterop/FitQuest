import type { ExerciseRow } from './documentPlanContract.ts';
import { legacyExerciseLogging, validExerciseLogging } from './exerciseLogging.ts';

export function isStrengthSuperset(title: string, prescription: string) {
  const source = `${title} ${prescription}`;
  return (
    /\bsuperset\b/i.test(source) || (/\b[A-D]1[.):]/i.test(source) && /\b[A-D]2[.):]/i.test(source))
  );
}

// Parse only separately named rep prescriptions. Keep the original instructions as the source.
export function strengthSuperset(title: string, prescription: string): ExerciseRow[] {
  if (!isStrengthSuperset(title, prescription)) return [];
  const rounds = [...prescription.matchAll(/\b(\d{1,2})\s*rounds?\b/gi)];
  if (rounds.length !== 1) return [];
  const components = title
    .replace(/^.*?\bsuperset(?:\s+[A-D0-9])?\s*[:–—-]\s*/i, '')
    .split(/\s+\+\s+/)
    .map((name) => name.trim());
  const parts = prescription
    .slice(rounds[0]!.index! + rounds[0]![0].length)
    .replace(/^\s*(?:of\b|[:,–—-])?\s*/i, '')
    .split(
      /\s+\+\s+|,?\s+then\s+|\s*;?\s*(?=\b[A-D][1-4][.):]\s)|;\s*(?=[^;\d]+\s\d{1,3}(?:[–-]\d{1,3})?\s*reps?\b)|\n+(?=\s*(?:[A-D][1-4][.):]|[^\n\d]+\s\d{1,3}\s+reps?\b))/i,
    )
    .filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return [];
  const exercises: ExerciseRow[] = [];
  for (const [i, part] of parts.entries()) {
    const segment = part.trim().replace(/^[A-D][1-4][.):]\s*/i, '');
    let match: string[] | null = segment.match(
      /^([^\d:+;]+?)\s*[:–—-]?\s+(\d{1,3}(?:\s*[–-]\s*\d{1,3})?)\s*reps?\b(?:\s*(?:per (?:side|arm|leg)|each side))?(.*)$/i,
    );
    if (!match && components.length === parts.length) {
      const named = segment.match(
        /^(\d{1,3}(?:\s*[–-]\s*\d{1,3})?)\s+([^,;.]+?)(?=\s+(?:per\b|each\b|at\b|with\b)|\s*[@,;.]|$)(.*)$/i,
      );
      const name = components[i]!;
      const stem = (text: string) =>
        text
          .toLowerCase()
          .replace(/(sses|ches|shes|xes)\b/g, (ending) => ending.slice(0, -2))
          .replace(/s\b/g, '');
      if (
        named &&
        name &&
        !/\b(?:seconds?|minutes?|meters?|miles?|km|kg|lb|recovery)\b/i.test(named[2]!) &&
        stem(named[2]!.replace(/^reps?\s+(?:of\s+)?/i, '')) === stem(name)
      ) {
        match = [named[0], name, named[1]!, named[3]!];
      }
    }
    if (!match) return [];
    const name = match[1]!.trim();
    const tail = (match[3] ?? '').replace(/^\s*(?:per (?:side|arm|leg)|each side)\b/i, '');
    const dose = `${rounds[0]![1]} × ${match[2]}`;
    const logging = legacyExerciseLogging(dose, 'weighted_reps');
    const load = tail.match(
      /^\s*(?:at\b|@|with\b)\s*(\d+(?:\.\d+)?(?:\s*[–-]\s*\d+(?:\.\d+)?)?)\s*(lb|lbs|kg)\b(?:\s+(per dumbbell|per hand|total barbell|assistance))?/i,
    );
    if (load && !/\b(?:or|to)\s*\d/i.test(tail)) {
      logging.load = legacyExerciseLogging(
        `${dose} at ${load[1]} ${load[2]!.toLowerCase() === 'lbs' ? 'lb' : load[2]} ${load[3] ?? ''}`,
        'weighted_reps',
      ).load;
    }
    if (!name || name.length > 130 || !logging.reps || !validExerciseLogging(logging)) return [];
    exercises.push({
      exercise: name,
      prescription,
      loggingMode: /\bbody[ -]?weight\b/i.test(part) ? 'reps' : 'weighted_reps',
      logging,
    });
  }
  return new Set(exercises.map((exercise) => exercise.exercise.toLowerCase())).size ===
    exercises.length
    ? exercises
    : [];
}

export function supersetComponentName(name: string, position: number, index: number) {
  return `Superset ${position + 1} · ${index + 1} · ${name}`;
}

export function supersetResultId(parentId: string, index: number) {
  // Only alter the final hex digit. Distinct child IDs are reproducible when a draft is reopened.
  return (
    parentId.slice(0, -1) +
    ((Number.parseInt(parentId.slice(-1), 16) + index + 1) % 16).toString(16)
  );
}

export function isSupersetResult(parentId: string, childId: string) {
  if (parentId.slice(0, -1) !== childId.slice(0, -1)) return false;
  const offset =
    (16 + Number.parseInt(childId.slice(-1), 16) - Number.parseInt(parentId.slice(-1), 16)) % 16;
  return offset >= 1 && offset <= 8;
}
