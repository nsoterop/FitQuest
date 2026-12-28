import { ExercisePrescription, exerciseDisplayName } from '../../components/ExercisePrescription';
import { prescriptionHints } from '../journal/prescriptionHints';
import { Text, View } from 'react-native';
import type {
  DocumentSession,
  RowDocumentPlan,
} from '../../../../backend/src/shared/documentPlanContract';
import { colors, ui } from '../../components/Design';
import { WorkoutMarkdown } from './WorkoutMarkdown';
import {
  strengthSuperset,
  supersetComponentName,
} from '../../../../backend/src/shared/strengthSuperset';
import { ExerciseInfo } from '../../components/ExerciseInfo';
import { groupSupersetRows, SupersetCard } from '../../components/SupersetCard';
// Native text only. Display summaries never change the saved prescription.
export function WorkoutContent({
  session,
}: {
  session: DocumentSession | RowDocumentPlan['days'][number]['sessions'][number];
}) {
  if ('workoutMarkdown' in session)
    return (
      <View style={ui.row}>
        <Text style={ui.label}>Session details</Text>
        <ExerciseInfo name={session.title} prescription={session.workoutMarkdown}>
          <WorkoutMarkdown source={session.workoutMarkdown} />
        </ExerciseInfo>
      </View>
    );
  const rows = session.exercises.flatMap((row, position) => {
    if (row.loggingMode && row.loggingMode !== 'completion') return [row];
    const components = strengthSuperset(row.exercise, row.prescription);
    return components.length
      ? components.map((component, i) => ({
          ...component,
          exercise: supersetComponentName(component.exercise, position, i),
          logging: { ...component.logging!, description: row.logging?.description ?? null },
        }))
      : [row];
  });
  function renderRow(row: (typeof rows)[number], i: number, label?: string, last = false) {
    const mode = row.loggingMode ?? 'completion',
      fallback = prescriptionHints(row.prescription, mode),
      hint = {
        ...fallback,
        ...row.logging,
        setCount: row.logging?.setCount ?? fallback.setCount,
        reps: row.logging?.reps ?? fallback.reps,
        load: row.logging?.load ?? fallback.load,
      };
    return (
      <View
        key={`exercise-${i}`}
        accessibilityLabel={`Exercise ${i + 1}`}
        style={{
          paddingVertical: 16,
          gap: 6,
          borderBottomWidth: last ? 0 : 1,
          borderColor: colors.line,
        }}
      >
        <View style={ui.row}>
          <Text accessibilityRole="header" style={[ui.section, { flex: 1 }]}>
            {exerciseDisplayName(label ?? row.exercise)}
          </Text>
          <ExerciseInfo
            name={row.exercise}
            prescription={row.prescription}
            description={row.logging?.description}
          />
        </View>
        <ExercisePrescription prescription={row.prescription} target={row.target} hint={hint} />
      </View>
    );
  }
  return (
    <View>
      {groupSupersetRows(rows, (row) => row.exercise).map((block, i) =>
        block.title ? (
          <SupersetCard key={`superset-${i}`} title={block.title}>
            {block.rows.map(({ row, label }, j) =>
              renderRow(row, j, label, j === block.rows.length - 1),
            )}
          </SupersetCard>
        ) : (
          renderRow(block.rows[0]!.row, i)
        ),
      )}
    </View>
  );
}
