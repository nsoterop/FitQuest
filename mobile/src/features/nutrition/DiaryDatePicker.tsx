import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Action, colors, ui } from '../../components/Design';
import { Icon } from '../../components/Icon';

type Props = {
  date: string;
  today: string;
  disabled: boolean;
  onSelect: (date: string) => void;
  onOpenChange: (open: boolean) => void;
};
export function DiaryDatePicker({ date, today, disabled, onSelect, onOpenChange }: Props) {
  const [month, setMonth] = useState<string>();
  const first = new Date((month ?? date.slice(0, 7)) + '-01T12:00:00Z');
  const move = (delta: number) => {
    const next = new Date(first);
    next.setUTCMonth(next.getUTCMonth() + delta);
    setMonth(next.toISOString().slice(0, 7));
  };
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const selected = new Date(date + 'T12:00:00Z');
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Change diary date"
        accessibilityState={{ expanded: !!month, disabled }}
        accessibilityValue={{ text: date }}
        disabled={disabled}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}
        onPress={() => {
          onOpenChange(!month);
          setMonth(month ? undefined : date.slice(0, 7));
        }}
      >
        <Icon name="calendar-days" color={colors.action} />
        <Text style={ui.label}>
          {selected.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC',
          })}
        </Text>
        <Icon name="chevron-down" color={colors.action} />
      </Pressable>
      {month && (
        <View style={{ gap: 6 }}>
          <View style={ui.row}>
            <Action
              label="Previous month"
              secondary
              compact
              disabled={month <= '2000-01'}
              onPress={() => move(-1)}
            />
            <Action
              label="Next month"
              secondary
              compact
              disabled={month >= today.slice(0, 7)}
              onPress={() => move(1)}
            />
          </View>
          <Text style={ui.label}>
            {first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
          </Text>
          <ScrollView horizontal keyboardShouldPersistTaps="handled">
            <View style={{ width: 308, flexDirection: 'row', flexWrap: 'wrap' }}>
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
                <Text key={day} style={[ui.label, { width: 44, textAlign: 'center' }]}>
                  {day}
                </Text>
              ))}
              {Array.from({ length: first.getUTCDay() }, (_, i) => (
                <View key={i} style={{ width: 44 }} />
              ))}
              {Array.from({ length: days }, (_, i) => {
                const day = month + '-' + String(i + 1).padStart(2, '0');
                return (
                  <Pressable
                    key={day}
                    accessibilityRole="button"
                    accessibilityLabel={day === today ? `Today, ${day}` : day}
                    accessibilityState={{
                      selected: day === date,
                      disabled: disabled || day > today,
                    }}
                    disabled={disabled || day > today}
                    style={{
                      width: 44,
                      minHeight: 44,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 8,
                      backgroundColor: day === date ? colors.actionWash : colors.surface,
                      opacity: day > today ? 0.4 : 1,
                    }}
                    onPress={() => {
                      onSelect(day);
                      setMonth(undefined);
                      onOpenChange(false);
                    }}
                  >
                    <Text style={ui.label}>{i + 1}</Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      )}
    </>
  );
}
