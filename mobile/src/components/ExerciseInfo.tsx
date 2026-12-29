import { useWeightUnits } from '../features/account/WeightUnitPreference';
import { weightText } from '../features/account/weightUnits';
import { useRef, useState, type ReactNode } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { colors, ui } from './Design';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
export function ExerciseInfo({
  name,
  prescription,
  description,
  children,
  subtle = false,
}: {
  name: string;
  prescription: string;
  description?: string | null;
  children?: ReactNode;
  subtle?: boolean;
}) {
  const { unit } = useWeightUnits();
  const [open, setOpen] = useState(false),
    trigger = useRef<View | null>(null);
  const close = () => setOpen(false);
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={`Information for ${name}`}
        accessibilityState={{ expanded: open }}
        accessibilityHint="Opens exercise prescription and guidance"
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={{ minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
      >
        {subtle ? (
          <Icon name="info" color={colors.ink} />
        ) : (
          <Text style={{ fontSize: 22, color: colors.action }}>ⓘ</Text>
        )}
      </Pressable>
      <Sheet
        title={name}
        visible={open}
        onClose={close}
        trigger={trigger}
        closeLabel={`Close information for ${name}`}
      >
        <Text style={ui.label}>Prescription</Text>
        {children ?? (
          <Text selectable style={ui.copy}>
            {weightText(prescription, unit)}
          </Text>
        )}
        {!!description && (
          <>
            <Text style={ui.label}>Guidance</Text>
            <Text selectable style={ui.copy}>
              {weightText(description, unit)}
            </Text>
          </>
        )}
      </Sheet>
    </>
  );
}
