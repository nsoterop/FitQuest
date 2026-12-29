import type { ReactNode } from 'react';
import { Image, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import plate from '../../assets/branding/plate.png';
import { colors } from './Design';

export function TrainingHero({
  title,
  children,
  meta,
  compact = false,
}: {
  title: string;
  children?: ReactNode;
  meta?: ReactNode;
  compact?: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.35;
  const size = compact ? 228 : Math.min(266, width * 0.7);
  return (
    <View style={[styles.panel, compact && styles.compact, stacked && styles.stacked]}>
      <Image
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        source={plate}
        resizeMode="contain"
        style={[
          styles.plate,
          { width: size, height: size, top: '50%', marginTop: -size / 2 },
          compact && { right: -62 },
          width < 360 && { right: -83 },
          stacked && { top: 0, marginTop: 0, width: 150, height: 150, right: -20 },
        ]}
      />
      <View style={[styles.copy, width < 360 && { width: '68%' }, stacked && { width: '100%' }]}>
        {meta}
        <Text style={[styles.title, compact && styles.shortTitle, width < 360 && { fontSize: 27 }]}>
          {title}
        </Text>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    overflow: 'hidden',
    backgroundColor: colors.hero,
    borderRadius: 23,
    minHeight: 226,
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  compact: { minHeight: 172 },
  stacked: { paddingTop: 152 },
  plate: { position: 'absolute', right: -48 },
  copy: { width: '62%', gap: 14, alignItems: 'flex-start' },
  title: {
    color: colors.surface,
    fontSize: 32,
    lineHeight: 35,
    letterSpacing: -1.1,
    fontWeight: '700',
  },
  shortTitle: { fontSize: 27, lineHeight: 29 },
});
