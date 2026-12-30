import type { ReactNode } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Action, Notice, colors, ui } from '../../components/Design';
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

export function JournalEffort({
  value,
  editable,
  disabled,
  onChange,
}: {
  value: number | null;
  editable: boolean;
  disabled: boolean;
  onChange: (value: number | null) => void;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={{ gap: 6 }}>
      <View style={[ui.row, { minHeight: 44 }]}>
        <Text style={ui.label}>{editable ? 'Effort · Optional' : 'Effort'}</Text>
        <Text accessibilityLiveRegion="polite" style={value === null ? ui.supporting : ui.item}>
          {value === null ? 'Not set' : `Effort ${value}/10`}
        </Text>
        {editable && value !== null && (
          <Action
            label="Clear"
            accessibilityLabel="Clear effort"
            link
            disabled={disabled}
            onPress={() => onChange(null)}
          />
        )}
      </View>
      {editable && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((rating) => {
              const checked = value === rating;
              return (
                <Pressable
                  key={rating}
                  accessibilityRole="radio"
                  accessibilityLabel={`Effort ${rating} of 10`}
                  accessibilityState={{ checked, disabled }}
                  disabled={disabled}
                  onPress={() => onChange(rating)}
                  style={[
                    {
                      minWidth: 44,
                      minHeight: 44,
                      flexBasis: fontScale > 1.5 ? '30%' : '17%',
                      flexGrow: 1,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: '#8793A8',
                      paddingVertical: 6,
                    },
                    checked && {
                      backgroundColor: colors.action,
                      borderColor: colors.ink,
                      borderWidth: 2,
                    },
                    disabled && ui.disabled,
                  ]}
                >
                  <Text style={[ui.item, checked && { color: colors.surface }]}>{rating}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={ui.row}>
            <Text style={ui.supporting}>1 Easy</Text>
            <Text style={ui.supporting}>10 Very difficult</Text>
          </View>
        </>
      )}
    </View>
  );
}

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
        {'\n'}Effort: {latest.document.effort == null ? 'Not set' : latest.document.effort + '/10'}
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
