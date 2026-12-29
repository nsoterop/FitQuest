import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Action, ui } from '../../components/Design';
import type { RunDistanceUnit, RunSummary } from '../../../../backend/src/shared/journalContract';
import { JournalField } from './JournalField';
import { runEditorView, runPaceLabel, type RunField } from './runEdits';

export function JournalRun({
  run,
  fields,
  stacked,
  disabled,
  onChange,
  preferredUnit,
  showTitle = true,
  targets,
  onClear,
}: {
  run: RunSummary;
  fields: Record<string, string>;
  stacked: boolean;
  disabled: boolean;
  preferredUnit: RunDistanceUnit;
  showTitle?: boolean;
  targets?: ReactNode;
  onChange: (field: RunField, value: string, unit?: RunDistanceUnit) => void;
  onClear: () => void;
}) {
  const projection = runEditorView(run, fields, preferredUnit);
  const { inputs, invalid, unfinished } = projection;
  return (
    <View style={{ gap: 12, paddingVertical: 16 }}>
      {showTitle && (
        <Text accessibilityRole="header" style={ui.section}>
          Run summary
        </Text>
      )}
      {targets}
      <JournalField
        label={
          projection.run.unit === 'mi' ? 'Run distance in miles' : 'Run distance in kilometers'
        }
        visibleLabel={`Distance (${projection.run.unit})`}
        value={inputs['run:distance']}
        numeric
        selectOnFocus
        maxLength={16}
        disabled={disabled}
        onChange={(raw) => onChange('run:distance', raw, projection.run.unit)}
      />
      <Text style={ui.section}>Elapsed time</Text>
      <View style={stacked ? { gap: 8 } : [ui.row, { gap: 8, flexWrap: 'nowrap' }]}>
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
      <View style={ui.panel}>
        <Text style={ui.supporting}>Average pace</Text>
        <Text style={[ui.section, ui.secondaryText, { fontSize: 29, lineHeight: 34 }]}>
          {runPaceLabel(projection.run)}
        </Text>
      </View>
      {unfinished && (
        <Text accessibilityLiveRegion="polite" style={ui.error}>
          {invalid.includes('run:distance')
            ? 'Enter a positive distance using a number.'
            : invalid.length
              ? 'Enter a positive elapsed time with minutes and seconds from 0 to 59.'
              : 'Enter distance and elapsed time before finishing, or clear the run.'}
        </Text>
      )}
      {!disabled && projection.hasInput && <Action label="Clear run" link onPress={onClear} />}
    </View>
  );
}
