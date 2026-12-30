import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, Keyboard, Pressable, Text, View } from 'react-native';
import { colors, ui } from '../../components/Design';
import { Icon } from '../../components/Icon';

export const mealCategories = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Other'];

export function MealCategory({
  value,
  onChange,
  disabled,
  confirmCurrent = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  confirmCurrent?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = mealCategories.find((option) => option.toLowerCase() === value.toLowerCase());
  const trigger = useRef<View>(null);
  const selected = useRef<View>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!open && !wasOpen.current) return;
    wasOpen.current = open;
    const handle = findNodeHandle(open ? selected.current : trigger.current);
    if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
  }, [open]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  return (
    <View style={{ gap: 6 }}>
      <Text style={ui.label}>Meal category</Text>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel="Meal category"
        accessibilityValue={{ text: current ?? (value || 'Select a category') }}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(!open);
        }}
        style={[ui.input, ui.row, { flexWrap: 'nowrap' }, open && ui.selected]}
      >
        <Text style={[ui.item, { flexShrink: 1 }, !value && { color: colors.muted }]}>
          {current ?? (value || 'Select a category')}
        </Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} color={colors.action} />
      </Pressable>
      {open && (
        <View
          style={{ borderWidth: 1, borderColor: colors.line, borderRadius: 12, overflow: 'hidden' }}
        >
          {mealCategories.map((option) => (
            <Pressable
              key={option}
              ref={option === (current ?? mealCategories[0]) ? selected : undefined}
              accessibilityRole="radio"
              accessibilityLabel={option}
              accessibilityState={{ checked: current === option, disabled }}
              disabled={disabled}
              onPress={() => {
                setOpen(false);
                if (option !== current || confirmCurrent) onChange(option);
              }}
              style={[
                ui.row,
                { minHeight: 48, paddingHorizontal: 14, paddingVertical: 8 },
                current === option && ui.selected,
              ]}
            >
              <Text style={[ui.item, current === option && ui.secondaryText]}>{option}</Text>
              {current === option && <Icon name="tick" color={colors.action} />}
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
