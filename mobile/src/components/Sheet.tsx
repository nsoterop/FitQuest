import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  findNodeHandle,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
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
  const slide = animationType === 'slide';
  const { height: windowHeight } = useWindowDimensions();
  const [progress] = useState(() => (slide ? new Animated.Value(0) : null));
  const [height, setHeight] = useState(0);
  const closing = useRef(false);
  const reduceMotion = useRef(true);
  const measured = height > 0;

  useEffect(() => {
    if (!progress || !visible || !measured) return;
    let active = true;
    closing.current = false;
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => true)
      .then((reduced) => {
        if (!active || closing.current) return;
        reduceMotion.current = reduced;
        if (reduced) progress.setValue(1);
        else
          Animated.timing(progress, {
            toValue: 1,
            duration: 250,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }).start();
      });
    return () => {
      active = false;
      progress.stopAnimation();
    };
  }, [measured, progress, visible]);

  function close() {
    if (closing.current) return;
    if (!progress || reduceMotion.current) {
      onClose();
      return;
    }
    closing.current = true;
    Animated.timing(progress, {
      toValue: 0,
      duration: 180,
      easing: Easing.in(Easing.quad),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) onClose();
    });
  }

  const content = (
    <SafeAreaView
      accessibilityViewIsModal
      style={[styles.sheet, slide && styles.slidingContent, compact && { paddingHorizontal: 6 }]}
      edges={['bottom', 'left', 'right']}
    >
      <View style={styles.grip} />
      <View style={[ui.row, { flexWrap: 'nowrap' }]}>
        <Text ref={heading} accessible accessibilityRole="header" style={[ui.section, { flex: 1 }]}>
          {title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          onPress={close}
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
  );
  return (
    <Modal
      visible={visible}
      transparent
      animationType={slide ? 'none' : 'fade'}
      onRequestClose={close}
      onShow={() => focus(heading.current)}
      onDismiss={() => focus(trigger.current)}
    >
      {visible && (
        <KeyboardAvoidingView
          style={[styles.container, !slide && styles.backdrop]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {progress ? (
            <>
              <Animated.View
                pointerEvents="none"
                style={[styles.backdrop, styles.fill, { opacity: progress }]}
              />
              <Animated.View
                onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
                style={[
                  styles.slidingPanel,
                  {
                    transform: [
                      {
                        translateY: progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: [height || windowHeight, 0],
                        }),
                      },
                    ],
                  },
                ]}
              >
                {content}
              </Animated.View>
            </>
          ) : (
            content
          )}
        </KeyboardAvoidingView>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { backgroundColor: '#0E152C57' },
  fill: { position: 'absolute', top: 0, left: 0, bottom: 0, right: 0 },
  slidingPanel: { width: '100%', maxWidth: 640, maxHeight: '85%', alignSelf: 'center' },
  slidingContent: { maxHeight: '100%', flexShrink: 1 },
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
