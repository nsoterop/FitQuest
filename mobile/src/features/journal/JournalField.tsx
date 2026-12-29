import { CalendarSheet } from '../../components/CalendarSheet';
import { Icon } from '../../components/Icon';
import { foodDate } from '../../../../backend/src/shared/foodContract';
import { useRef, useState } from 'react';
import { Keyboard, Pressable, Text, TextInput, View } from 'react-native';
import { colors, ui } from '../../components/Design';
import { useConversationScroll } from '../../components/ConversationScrollView';
export function JournalField({
  label,
  visibleLabel,
  value,
  onChange,
  numeric = false,
  integer = false,
  multiline = false,
  disabled = false,
  suggested = false,
  selectOnFocus = false,
  maxLength,
  hideLabel = false,
  inline = false,
}: {
  label: string;
  visibleLabel?: string;
  value: string;
  onChange: (v: string) => void;
  numeric?: boolean;
  integer?: boolean;
  multiline?: boolean;
  disabled?: boolean;
  suggested?: boolean;
  selectOnFocus?: boolean;
  maxLength?: number;
  hideLabel?: boolean;
  inline?: boolean;
}) {
  const view = useRef<View | null>(null),
    focused = useRef(false),
    scroll = useConversationScroll();
  const reveal = () => scroll.reveal({ composer: view, question: view });
  return (
    <View
      ref={view}
      collapsable={false}
      onLayout={() => {
        if (focused.current) reveal();
      }}
      style={[
        { gap: 5, flexGrow: 1, minWidth: hideLabel ? 0 : 80 },
        inline && { flex: 1, flexDirection: 'row', alignItems: 'center' },
      ]}
    >
      {!hideLabel && (
        <Text style={[ui.label, inline && { flexShrink: 1 }]}>{visibleLabel ?? label}</Text>
      )}
      <TextInput
        accessibilityLabel={label}
        value={value}
        selectTextOnFocus={suggested || selectOnFocus}
        onChangeText={onChange}
        editable={!disabled}
        keyboardType={numeric ? (integer ? 'number-pad' : 'decimal-pad') : 'default'}
        multiline={multiline}
        maxLength={maxLength ?? (multiline ? 4000 : 160)}
        style={[
          ui.input,
          inline && {
            flex: 1,
            minWidth: 120,
            paddingHorizontal: 6,
            textAlign: 'center',
            minHeight: 44,
            paddingVertical: 7,
          },
          hideLabel && {
            textAlign: 'center',
            fontSize: 18,
            fontWeight: '600',
            minHeight: 44,
            padding: 6,
            paddingHorizontal: 4,
            paddingVertical: 8,
            borderRadius: 11,
          },
          suggested && {
            color: colors.action,
            borderStyle: 'dashed',
            borderColor: '#5576D8',
            backgroundColor: '#F1F4FF',
          },
          multiline && { minHeight: 100, maxHeight: 145, textAlignVertical: 'top' },
        ]}
        onFocus={() => {
          focused.current = true;
          scroll.reveal({ composer: view, question: view }, true);
        }}
        onBlur={() => {
          focused.current = false;
        }}
        onContentSizeChange={() => {
          if (focused.current) reveal();
        }}
      />
    </View>
  );
}

export function PerformedDate({
  value,
  today,
  disabled,
  onChange,
}: {
  value: string;
  today: string;
  disabled: boolean;
  onChange: (date: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<View>(null);
  return (
    <View style={[ui.row, { gap: 6, flexWrap: 'nowrap' }]}>
      <JournalField
        label="Performed date (YYYY-MM-DD)"
        visibleLabel="Performed date"
        inline
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
      {!disabled && (
        <Pressable
          ref={trigger}
          accessibilityRole="button"
          accessibilityLabel="Choose performed date"
          accessibilityState={{ expanded: open }}
          onPress={() => {
            Keyboard.dismiss();
            setOpen(true);
          }}
          style={{ minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
        >
          <Icon name="calendar-days" color={colors.action} />
        </Pressable>
      )}
      {open && (
        <CalendarSheet
          date={foodDate(value) && value <= today ? value : today}
          today={today}
          trigger={trigger}
          disabled={disabled}
          onClose={() => setOpen(false)}
          onSelect={(date) => {
            if (date !== value) onChange(date);
          }}
        />
      )}
    </View>
  );
}
