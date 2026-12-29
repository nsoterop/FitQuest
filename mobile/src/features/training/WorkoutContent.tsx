import { ExercisePrescription, exerciseDisplayName } from '../../components/ExercisePrescription';
import { prescriptionHints } from '../journal/prescriptionHints';
import { Pressable, Text, View } from 'react-native';
import type {
  DocumentSession,
  RowDocumentPlan,
} from '../../../../backend/src/shared/documentPlanContract';
import { Icon } from '../../components/Icon';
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
  onExercise,
}: {
  onExercise?: (index: number) => void;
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
  const blocks = groupSupersetRows(
    rows.map((exercise, index) => ({ exercise, index })),
    ({ exercise }) => exercise.exercise,
  );
  if (onExercise) {
    const counts = rows.map((r) =>
      r.loggingMode === 'completion'
        ? null
        : (r.logging?.setCount ??
          prescriptionHints(r.prescription, r.loggingMode ?? 'completion').setCount),
    );
    const count = counts.every((n): n is number => n !== null)
      ? counts.reduce((total, n) => total + n, 0)
      : null;
    return (
      <View>
        <View style={[ui.row, { marginBottom: 4 }]}>
          <Text style={ui.section}>Exercises</Text>
          {count !== null && (
            <Text style={ui.supporting}>
              {count} {count === 1 ? 'set' : 'sets'}
            </Text>
          )}
        </View>
        {blocks.map((block) => {
          const items = block.rows.map(({ row: { exercise: r, index }, label }, j) => {
            const hint =
              r.logging ?? prescriptionHints(r.prescription, r.loggingMode ?? 'completion');
            const name = exerciseDisplayName(label ?? r.exercise);
            const reps =
              hint.reps &&
              (hint.reps.min === hint.reps.max
                ? hint.reps.min
                : hint.reps.min + '–' + hint.reps.max);
            return (
              <Pressable
                key={index}
                accessibilityRole="button"
                accessibilityLabel={'Open ' + name + ' in workout log'}
                onPress={() => onExercise(index)}
                style={{
                  minHeight: 52,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  borderBottomWidth: j === block.rows.length - 1 && block.title ? 0 : 1,
                  borderColor: colors.line,
                  paddingVertical: 8,
                }}
              >
                <Text
                  style={[
                    ui.label,
                    {
                      color: colors.action,
                      backgroundColor: colors.actionWash,
                      borderRadius: 10,
                      width: 32,
                      textAlign: 'center',
                      paddingVertical: 6,
                    },
                  ]}
                >
                  {index + 1}
                </Text>
                <Text style={[ui.item, { flex: 1 }]}>{name}</Text>
                {counts[index] && reps && (
                  <Text style={ui.supporting}>
                    {counts[index]} × {reps}
                  </Text>
                )}
                <Icon name="chevron-right" color={colors.muted} />
              </Pressable>
            );
          });
          return block.title ? (
            <SupersetCard key={block.rows[0]!.row.index} title={block.title}>
              {items}
            </SupersetCard>
          ) : (
            items
          );
        })}
      </View>
    );
  }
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
          paddingVertical: 10,
          gap: 2,
          borderBottomWidth: last ? 0 : 1,
          borderColor: colors.line,
        }}
      >
        <View style={[ui.row, { flexWrap: 'nowrap' }]}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text accessibilityRole="header" style={ui.item}>
              {exerciseDisplayName(label ?? row.exercise)}
            </Text>
            <ExercisePrescription prescription={row.prescription} target={row.target} hint={hint} />
          </View>
          <ExerciseInfo
            subtle
            name={row.exercise}
            prescription={row.prescription}
            description={row.logging?.description}
          />
        </View>
      </View>
    );
  }
  return (
    <View>
      <Text accessibilityRole="header" style={ui.section}>
        Exercises
      </Text>
      {blocks.map((block, i) =>
        block.title ? (
          <SupersetCard key={`superset-${i}`} title={block.title}>
            {block.rows.map(({ row: { exercise, index }, label }, j) =>
              renderRow(exercise, index, label, j === block.rows.length - 1),
            )}
          </SupersetCard>
        ) : (
          renderRow(block.rows[0]!.row.exercise, block.rows[0]!.row.index)
        ),
      )}
    </View>
  );
}
