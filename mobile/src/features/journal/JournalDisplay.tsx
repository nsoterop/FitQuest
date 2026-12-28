import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Action, Notice, ui } from '../../components/Design';
import {
  performedExercise,
  type Journal,
  type RunDistanceUnit,
  type RunSummary,
} from '../../../../backend/src/shared/journalContract';
import { weightNumber, weightLabel, type WeightUnit } from '../account/weightUnits';
import { displayJournalDate } from './journalDate';
import { journalWeightHeading, loggingFor } from './journalSets';
import { runTotalsLabel } from './runEdits';

export function JournalConflict({
  latest,
  zone,
  unit,
  distanceUnit,
  reapply,
}: {
  latest: Journal;
  zone: string;
  unit: WeightUnit;
  distanceUnit: RunDistanceUnit;
  reapply: () => void;
}) {
  return (
    <>
      <Notice title="Saved version">
        Revision {latest.revision} · {latest.document.outcome} ·{' '}
        {displayJournalDate(latest.document, zone)}
        {'\n'}Notes: {latest.document.notes || 'None'}
        {latest.document.run &&
          `\nRun summary: ${runTotalsLabel(latest.document.run, distanceUnit)}`}
      </Notice>
      {latest.document.results.map((r) => (
        <Text key={r.id} style={ui.copy}>
          {performedExercise(r)}:{' '}
          {r.mode === 'completion'
            ? r.completed === null
              ? 'Not logged'
              : r.completed
                ? 'Completed'
                : 'Not reported completed'
            : r.groups
                .filter((g) => !g.removed)
                .map(
                  (g) =>
                    `${g.weight === null ? '—' : weightNumber(g.weight, g.unit, unit)} ${weightLabel(unit)} · ${g.sets ?? '—'} sets · ${g.reps ?? '—'} reps`,
                )
                .join('; ')}
          {r.mode === 'weighted_reps' && journalWeightHeading(loggingFor(latest, r.id)) !== 'Weight'
            ? ` · Prescribed basis: ${journalWeightHeading(loggingFor(latest, r.id))}`
            : ''}
        </Text>
      ))}
      <Action label="Keep my edits on this version" secondary onPress={reapply} />
    </>
  );
}

export function SavedRun({
  runOnly,
  runTargets,
  savedRun,
  distanceUnit,
}: {
  runOnly: boolean;
  runTargets: ReactNode;
  savedRun: RunSummary | null | undefined;
  distanceUnit: RunDistanceUnit;
}) {
  return (
    <View style={{ gap: 4 }}>
      {!runOnly && (
        <Text accessibilityRole="header" style={ui.section}>
          Run summary
        </Text>
      )}
      {!runOnly && runTargets}
      {savedRun && (savedRun.distance !== null || savedRun.elapsedSeconds !== null) && (
        <Text style={ui.copy}>{runTotalsLabel(savedRun, distanceUnit)}</Text>
      )}
    </View>
  );
}
