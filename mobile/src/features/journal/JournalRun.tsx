import { Pressable, Text, View } from 'react-native';
import { Action, ui } from '../../components/Design';
import {
  validRunDistance,
  type RunDistanceUnit,
  type RunSummary,
} from '../../../../backend/src/shared/journalContract';
import { JournalField } from './JournalField';
import { convertRunDistance, projectRun, runPaceLabel, type RunField } from './runEdits';

export function JournalRun({
  run,
  fields,
  stacked,
  disabled,
  onChange,
  onUnit,
  onClear,
}: {
  run: RunSummary;
  fields: Record<string, string>;
  stacked: boolean;
  disabled: boolean;
  onChange: (field: RunField, value: string) => void;
  onUnit: (unit: RunDistanceUnit) => void;
  onClear: () => void;
}) {
  const projection = projectRun(run, fields);
  const { inputs, invalid, unfinished } = projection;
  return (
    <View style={{ gap: 12, paddingVertical: 16 }}>
      <Text accessibilityRole="header" style={ui.section}>
        Run summary
      </Text>
      <Text style={ui.copy}>
        Include walking and recovery intervals. Leave out other activities.
      </Text>
      <JournalField
        label={run.unit === 'mi' ? 'Run distance in miles' : 'Run distance in kilometers'}
        visibleLabel={`Distance (${run.unit})`}
        value={inputs['run:distance']}
        numeric
        selectOnFocus
        maxLength={16}
        disabled={disabled}
        onChange={(raw) => onChange('run:distance', raw)}
      />
      {!disabled && (
        <View style={stacked ? { gap: 8 } : ui.row}>
          {(
            [
              ['mi', 'Miles'],
              ['km', 'Kilometers'],
            ] as const
          ).map(([unit, label]) => {
            const selected = run.unit === unit;
            const disabled =
              !selected &&
              (invalid.includes('run:distance') ||
                (projection.run.distance !== null &&
                  !validRunDistance(convertRunDistance(projection.run.distance, run.unit, unit))));
            return (
              <Pressable
                key={unit}
                style={[ui.button, !selected && ui.secondary, disabled && ui.disabled]}
                accessibilityRole="radio"
                accessibilityState={{ selected, checked: selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  if (!selected) onUnit(unit);
                }}
              >
                <Text style={[ui.buttonText, !selected && ui.secondaryText]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <Text style={ui.label}>Elapsed time</Text>
      <View style={stacked ? { gap: 8 } : ui.row}>
        {(['hours', 'minutes', 'seconds'] as const).map((part) => (
          <JournalField
            key={part}
            label={`Elapsed ${part}`}
            visibleLabel={part[0]!.toUpperCase() + part.slice(1)}
            value={inputs[`run:${part}`]}
            numeric
            integer
            selectOnFocus
            maxLength={part === 'hours' ? 3 : 2}
            disabled={disabled}
            onChange={(raw) => onChange(`run:${part}`, raw)}
          />
        ))}
      </View>
      <Text style={ui.label}>Average pace {runPaceLabel(projection.run)}</Text>
      {!run.recorded && projection.hasInput && !unfinished && (
        <Text style={ui.copy}>Finish session to record this run.</Text>
      )}
      {unfinished && (
        <Text accessibilityLiveRegion="polite" style={ui.error}>
          {invalid.includes('run:distance')
            ? 'Enter a positive distance using a number.'
            : invalid.length
              ? 'Enter a positive elapsed time with minutes and seconds from 0 to 59.'
              : 'Enter distance and elapsed time before finishing, or clear the run.'}
        </Text>
      )}
      {!disabled && projection.hasInput && <Action label="Clear run" secondary onPress={onClear} />}
    </View>
  );
}
