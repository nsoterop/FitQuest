import { useState, type RefObject } from 'react';
import { Pressable, Text, View } from 'react-native';
import { colors, ui } from './Design';
import { Sheet } from './Sheet';
import { Icon } from './Icon';

export function CalendarSheet({
  date,
  today,
  trigger,
  disabled,
  onSelect,
  onClose,
}: {
  date: string;
  today: string;
  trigger: RefObject<View | null>;
  disabled: boolean;
  onSelect: (date: string) => void;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(date.slice(0, 7));
  const first = new Date(month + '-01T12:00:00Z');
  const move = (delta: number) => {
    const next = new Date(first);
    next.setUTCMonth(next.getUTCMonth() + delta);
    setMonth(next.toISOString().slice(0, 7));
  };
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const arrow = (delta: number) => {
    const name = (delta === -1 ? 'Previous ' : 'Next ') + 'month';
    const blocked = disabled || (delta < 0 ? month <= '2000-01' : month >= today.slice(0, 7));
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
        onPress={() => move(delta)}
      >
        <Icon
          name={delta < 0 ? 'chevron-left' : 'chevron-right'}
          color={blocked ? '#A8B0BE' : colors.action}
        />
      </Pressable>
    );
  };
  return (
    <Sheet visible trigger={trigger} title="Choose a date" compact onClose={onClose}>
      <View style={ui.row}>
        {arrow(-1)}
        <Text style={ui.item}>
          {first.toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          })}
        </Text>
        {arrow(1)}
      </View>
      <View style={{ alignItems: 'center' }}>
        <View style={{ width: 308, flexDirection: 'row', flexWrap: 'wrap' }}>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
            <Text key={day} style={[ui.label, { width: 44, textAlign: 'center' }]}>
              {day.slice(0, 1)}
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
                  onClose();
                }}
              >
                <Text style={[ui.item, day === date && ui.secondaryText]}>{i + 1}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </Sheet>
  );
}
