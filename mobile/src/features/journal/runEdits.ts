import { convertDistance, distanceNumber } from '../account/distanceUnits';
import {
  averageRunPace,
  validRunDistance,
  validRunElapsed,
  type RunSummary,
  type RunDistanceUnit,
  type JournalDocument,
} from '../../../../backend/src/shared/journalContract';

export const runFields = ['run:distance', 'run:hours', 'run:minutes', 'run:seconds'] as const;
export type RunField = (typeof runFields)[number];
export const isRunField = (key: string) => runFields.some((field) => field === key);
export const emptyRun: RunSummary = {
  distance: null,
  elapsedSeconds: null,
  unit: 'mi',
  recorded: false,
};

export function runInputs(run: RunSummary, fields: Record<string, string>) {
  const total = run.elapsedSeconds ?? 0;
  return {
    'run:distance': fields['run:distance'] ?? String(run.distance ?? ''),
    'run:hours': fields['run:hours'] ?? String(Math.floor(total / 3600) || ''),
    'run:minutes': fields['run:minutes'] ?? String(Math.floor(total / 60) % 60 || ''),
    'run:seconds': fields['run:seconds'] ?? String(total % 60 || ''),
  };
}

export function projectRun(run: RunSummary, fields: Record<string, string>) {
  const inputs = runInputs(run, fields);
  const invalid: RunField[] = [];
  const distanceText = inputs['run:distance'].trim().replace(',', '.');
  const distance = distanceText ? Number(distanceText) : null;
  if (
    distanceText &&
    (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(distanceText) || !validRunDistance(distance))
  )
    invalid.push('run:distance');
  const timeFields = ['run:hours', 'run:minutes', 'run:seconds'] as const;
  const parts = timeFields.map((key, i) => {
    const raw = inputs[key].trim();
    const value = Number(raw);
    if (raw && (!/^\d+$/.test(raw) || value > (i === 0 ? 277 : 59))) invalid.push(key);
    return value;
  });
  const seconds = parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  const timeEntered = timeFields.some((key) => inputs[key].trim());
  if (timeEntered && !validRunElapsed(seconds) && !timeFields.some((key) => invalid.includes(key)))
    invalid.push(...timeFields.filter((key) => inputs[key].trim()));
  const projected: RunSummary = {
    ...run,
    distance: invalid.includes('run:distance') ? null : distance,
    elapsedSeconds:
      timeEntered && !timeFields.some((key) => invalid.includes(key)) ? seconds : null,
  };
  const hasInput = !!distanceText || timeEntered;
  return {
    run: projected,
    inputs,
    invalid,
    unfinished: hasInput && averageRunPace(projected) === null,
    hasInput,
  };
}

export function runPaceLabel(run: RunSummary) {
  const pace = averageRunPace(run);
  return pace === null
    ? '—'
    : `${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, '0')} /${run.unit}`;
}

export function runForDisplay(run: RunSummary, unit: RunDistanceUnit): RunSummary {
  return {
    ...run,
    unit,
    distance: run.distance === null ? null : convertDistance(run.distance, run.unit, unit),
  };
}

export function runEditorView(
  run: RunSummary,
  fields: Record<string, string>,
  preferred: RunDistanceUnit,
) {
  const projection = projectRun(run, fields);
  const display = runForDisplay(projection.run, preferred);
  if (
    run.unit !== preferred &&
    !projection.invalid.includes('run:distance') &&
    (display.distance === null || validRunDistance(display.distance))
  ) {
    return {
      ...projection,
      run: display,
      inputs: {
        ...projection.inputs,
        'run:distance': display.distance === null ? '' : distanceNumber(display.distance),
      },
    };
  }
  return projection;
}

export function runTotalsLabel(source: RunSummary, unit = source.unit) {
  const run = runForDisplay(source, unit);
  const time = run.elapsedSeconds;
  const parts = [run.distance === null ? '—' : `${distanceNumber(run.distance)} ${run.unit}`];
  if (time !== null) {
    const minutes = Math.floor(time / 60);
    const seconds = String(time % 60).padStart(2, '0');
    parts.push(
      minutes < 60
        ? `${minutes}:${seconds}`
        : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${seconds}`,
    );
  } else parts.push('—');
  return [...parts, runPaceLabel(run)].join(' · ');
}

export function confirmRun(doc: JournalDocument) {
  if (doc.run && doc.outcome === 'finished')
    doc.run = averageRunPace(doc.run) === null ? null : { ...doc.run, recorded: true };
}

export function convertRunDistance(distance: number, from: RunDistanceUnit, to: RunDistanceUnit) {
  return Number(convertDistance(distance, from, to).toFixed(6));
}

export { isRunningActivity, isRunCompletion } from '../../../../backend/src/shared/journalContract';
