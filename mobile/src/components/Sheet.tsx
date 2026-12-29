import { useRef, type ReactNode, type RefObject } from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, ui } from './Design';
import { Icon } from './Icon';

function focus(target: View | Text | null) {
  const handle = target && findNodeHandle(target);
  if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
}

export function Sheet({
  title,
  visible,
  onClose,
  trigger,
  closeLabel = 'Close',
  footer,
  compact = false,
  animationType = 'fade',
  children,
}: {
  title: string;
  visible: boolean;
  onClose: () => void;
  trigger: RefObject<View | null>;
  closeLabel?: string;
  footer?: ReactNode;
  compact?: boolean;
  animationType?: 'fade' | 'slide';
  children: ReactNode;
}) {
  const heading = useRef<Text>(null);
  return (
    <Modal
      visible={visible}
      transparent
      animationType={animationType}
      onRequestClose={onClose}
      onShow={() => focus(heading.current)}
      onDismiss={() => focus(trigger.current)}
    >
      {visible && (
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <SafeAreaView
            accessibilityViewIsModal
            style={[styles.sheet, compact && { paddingHorizontal: 6 }]}
            edges={['bottom', 'left', 'right']}
          >
            <View style={styles.grip} />
            <View style={[ui.row, { flexWrap: 'nowrap' }]}>
              <Text
                ref={heading}
                accessible
                accessibilityRole="header"
                style={[ui.section, { flex: 1 }]}
              >
                {title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={closeLabel}
                onPress={onClose}
                style={styles.close}
              >
                <Icon name="close" color={colors.ink} />
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
              {children}
            </ScrollView>
            {footer}
          </SafeAreaView>
        </KeyboardAvoidingView>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0E152C57', justifyContent: 'flex-end' },
  sheet: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    width: '100%',
    maxWidth: 640,
    maxHeight: '85%',
    alignSelf: 'center',
    gap: 8,
  },
  grip: { width: 38, height: 5, borderRadius: 3, alignSelf: 'center', backgroundColor: '#C7CEDA' },
  close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  content: { gap: 12, paddingBottom: 8 },
});
