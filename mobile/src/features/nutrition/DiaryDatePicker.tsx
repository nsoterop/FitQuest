import { useState, useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import { colors, ui } from '../../components/Design';
import { CalendarSheet } from '../../components/CalendarSheet';
import { shiftFoodDate } from '../../../../backend/src/shared/foodContract';
import { Icon } from '../../components/Icon';

type Props = {
  date: string;
  today: string;
  disabled: boolean;
  onSelect: (date: string) => void;
  onOpenChange: (open: boolean) => void;
};
export function DiaryDatePicker({ date, today, disabled, onSelect, onOpenChange }: Props) {
  const trigger = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const selected = new Date(date + 'T12:00:00Z');
  const close = () => {
    setOpen(false);
    onOpenChange(false);
  };
  const arrow = (delta: number) => {
    const name = (delta === -1 ? 'Previous ' : 'Next ') + 'day';
    const blocked = disabled || (delta < 0 ? date <= '2000-01-01' : date >= today);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
        onPress={() => onSelect(shiftFoodDate(date, delta))}
      >
        <Icon
          name={delta < 0 ? 'chevron-left' : 'chevron-right'}
          color={blocked ? '#A8B0BE' : colors.action}
        />
      </Pressable>
    );
  };
  return (
    <>
      <View style={[ui.row, { flexWrap: 'nowrap', gap: 6 }]}>
        {arrow(-1)}
        <Pressable
          ref={trigger}
          accessibilityRole="button"
          accessibilityLabel="Change diary date"
          accessibilityState={{ expanded: open, disabled }}
          accessibilityValue={{ text: date }}
          disabled={disabled}
          style={{
            minHeight: 44,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            flex: 1,
            justifyContent: 'center',
          }}
          onPress={() => {
            onOpenChange(!open);
            setOpen(!open);
          }}
        >
          <Icon name="calendar-days" color={colors.action} />
          <Text style={[ui.item, { flexShrink: 1 }]}>
            {date === today ? 'Today, ' : ''}
            {selected.toLocaleDateString('en-US', {
              month: 'long',
              day: 'numeric',
              ...(date.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}),
              timeZone: 'UTC',
            })}
          </Text>
          <Icon name="chevron-down" color={colors.action} />
        </Pressable>
        {arrow(1)}
      </View>
      {open && (
        <CalendarSheet
          date={date}
          today={today}
          trigger={trigger}
          disabled={disabled}
          onSelect={onSelect}
          onClose={close}
        />
      )}
    </>
  );
}
