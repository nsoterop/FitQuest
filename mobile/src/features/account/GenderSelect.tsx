import { Icon } from '../../components/Icon';
import { useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { colors, ui } from '../../components/Design';
import { profileGenders } from '../../../../backend/src/shared/profileBirthday.ts';

export function GenderSelect({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<View>(null);
  const selected = profileGenders.some((option) => option === value);
  return (
    <View style={{ gap: 8 }}>
      <Text style={ui.label}>Gender</Text>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel="Select gender"
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={[ui.input, ui.row, { flexWrap: 'nowrap' }]}
      >
        <Text style={[ui.copy, { flexShrink: 1, color: selected ? colors.ink : colors.muted }]}>
          {selected ? value : 'Select gender'}
        </Text>
        <Icon name="chevron-down" />
      </Pressable>
      <Sheet title="Gender" visible={open} onClose={() => setOpen(false)} trigger={trigger}>
        {profileGenders.map((option) => (
          <Pressable
            key={option}
            accessibilityRole="radio"
            accessibilityLabel={option}
            accessibilityState={{ checked: value === option, disabled }}
            disabled={disabled}
            onPress={() => {
              onChange(option);
              setOpen(false);
            }}
            style={[ui.row, ui.choice, value === option && ui.selected]}
          >
            <Text style={ui.item}>{option}</Text>
            {value === option && <Icon name="tick" color={colors.action} />}
          </Pressable>
        ))}
      </Sheet>
    </View>
  );
}
