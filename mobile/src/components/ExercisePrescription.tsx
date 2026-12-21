import { Text } from 'react-native';
import type { ExerciseLogging } from '../../../backend/src/shared/exerciseLogging';
import { useDistanceUnits } from '../features/account/DistanceUnitPreference';
import { useWeightUnits } from '../features/account/WeightUnitPreference';
import { weightLabel, weightNumber } from '../features/account/weightUnits';
import { prescriptionDose } from './prescriptionDose';
import { colors } from './Design';
function recommendation(
  hint: ExerciseLogging,
  unit: 'lb' | 'kg',
  side: string,
  explicitDose: string,
) {
  const range = (r: { min: number; max: number }, from?: 'lb' | 'kg') => {
    const a = from ? weightNumber(r.min, from, unit) : String(r.min),
      b = from ? weightNumber(r.max, from, unit) : String(r.max);
    return a === b ? a : `${a}–${b}`;
  };
  const dose =
    hint.setCount && hint.reps
      ? `${hint.setCount} × ${range(hint.reps)}`
      : hint.setCount
        ? `${hint.setCount} sets`
        : hint.reps
          ? `${range(hint.reps)} reps`
          : '';
  const basis = hint.load
    ? {
        per_dumbbell: ' per dumbbell',
        per_hand: ' per hand',
        barbell_total: ' total barbell',
        machine_stack: ' machine stack',
        assistance: ' assistance',
        unspecified: '',
      }[hint.load.basis]
    : '';
  return [
    explicitDose || (dose && `${dose}${hint.reps ? side : ''}`),
    hint.load ? `${range(hint.load, hint.load.unit)} ${weightLabel(unit)}${basis}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
export function ExercisePrescription({
  prescription,
  hint,
}: {
  prescription?: string;
  hint: ExerciseLogging;
}) {
  const { unit } = useWeightUnits();
  const { unit: distanceUnit } = useDistanceUnits();
  const compact = prescriptionDose(prescription ?? '', distanceUnit);
  const measured = compact.measured
    ? `${!compact.explicitCount && (hint.setCount ?? 0) > 1 ? `${hint.setCount} × ` : ''}${compact.text}`
    : '';
  const explicitDose = measured || (hint.reps ? '' : compact.text);
  const summary =
    recommendation(hint, unit, compact.repSide, explicitDose) ||
    (prescription ? 'See exercise details' : 'No target set');
  return <Text style={{ fontSize: 13, lineHeight: 19, color: colors.muted }}>{summary}</Text>;
}

// Preserve actual activity durations. Remove only explicit elapsed-clock labels.
export function exerciseDisplayName(name: string) {
  const clock =
    /(?:\b(?:minutes?|mins?)\s+\d{1,3}\s*[–—-]\s*\d{1,3}\b|\b\d{1,3}:\d{2}\s*[–—-]\s*\d{1,3}:\d{2}\b|\b\d{1,3}\s*[–—-]\s*\d{1,3}\s*(?:minutes?|mins?)\b)/i;
  const annotation = new RegExp(
    `^\\s*[([]?\\s*${clock.source}\\s*[)\\]]?\\s*[:·–—-]?\\s*|\\s*[:·–—-]?\\s*[([]?\\s*${clock.source}\\s*[)\\]]?\\s*$`,
    'gi',
  );
  return name.replace(annotation, '').trim() || name;
}
