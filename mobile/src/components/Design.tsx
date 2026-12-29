import type { ReactNode, RefObject } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import brandMark from '../../assets/branding/mark.png';
import { Icon, type IconName } from './Icon';
import { ConversationScrollView } from './ConversationScrollView';
export const colors = {
  canvas: '#F3F5F8',
  surface: '#FFFFFF',
  ink: '#191B20',
  muted: '#626670',
  action: '#244DE5',
  actionWash: '#EDF1FF',
  hero: '#1C2230',
  highlight: '#DCFA7A',
  line: '#E4E6EB',
  error: '#9B302C',
};
export const ui = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 18,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    gap: 12,
  },
  title: {
    fontSize: 35,
    lineHeight: 40,
    letterSpacing: -1.45,
    fontWeight: '800',
    color: colors.ink,
  },
  section: {
    fontSize: 22,
    lineHeight: 26,
    letterSpacing: -0.65,
    fontWeight: '700',
    color: colors.ink,
  },
  copy: { fontSize: 16, lineHeight: 23, letterSpacing: -0.15, color: colors.muted },
  label: { fontSize: 14, lineHeight: 19, fontWeight: '600', color: colors.ink },
  supporting: { fontSize: 14, lineHeight: 19, color: colors.muted },
  item: {
    fontSize: 16,
    lineHeight: 21,
    letterSpacing: -0.25,
    fontWeight: '600',
    color: colors.ink,
  },
  eyebrow: {
    fontSize: 12,
    lineHeight: 17,
    letterSpacing: 1,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: '#8793A8',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  button: {
    minHeight: 52,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 15,
    backgroundColor: colors.action,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: 17,
    lineHeight: 22,
    letterSpacing: -0.25,
    fontWeight: '600',
    color: '#fff',
    textAlign: 'center',
  },
  secondary: { backgroundColor: colors.actionWash },
  secondaryText: { color: colors.action },
  disabled: { opacity: 0.5 },
  link: { color: colors.action, fontWeight: '600', fontSize: 15, lineHeight: 20 },
  choice: { minHeight: 52, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#8793A8' },
  selected: { backgroundColor: colors.actionWash, borderColor: colors.action },
  actions: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 8,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  divider: { height: 1, backgroundColor: colors.line },
  panel: {
    padding: 16,
    backgroundColor: colors.actionWash,
    borderRadius: 15,
    gap: 8,
  },
  error: { color: colors.error, fontSize: 16, lineHeight: 24 },
  badge: {
    backgroundColor: colors.canvas,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
});
export function Action({
  label,
  onPress,
  disabled = false,
  secondary = false,
  busy = false,
  icon,
  accessibilityLabel,
  compact = false,
  selected,
  expanded,
  buttonRef,
  link = false,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  busy?: boolean;
  icon?: IconName;
  accessibilityLabel?: string;
  compact?: boolean;
  selected?: boolean;
  expanded?: boolean;
  buttonRef?: RefObject<View | null>;
  link?: boolean;
  danger?: boolean;
}) {
  const accent = secondary || link;
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{
        disabled: disabled || busy,
        busy,
        ...(selected === undefined ? {} : { selected }),
        ...(expanded === undefined ? {} : { expanded }),
      }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        ui.button,
        secondary && ui.secondary,
        danger && { backgroundColor: colors.error },
        link && {
          minHeight: 44,
          minWidth: 44,
          paddingHorizontal: 0,
          backgroundColor: 'transparent',
          alignSelf: 'flex-start',
        },
        compact && {
          alignSelf: 'flex-start',
          minWidth: 44,
          minHeight: 44,
          paddingVertical: 10,
          paddingHorizontal: 14,
        },
        (disabled || busy || pressed) && ui.disabled,
      ]}
    >
      {icon && <Icon name={icon} color={accent ? colors.action : colors.surface} />}
      <Text style={[ui.buttonText, accent && ui.secondaryText, link && ui.link, { flexShrink: 1 }]}>
        {label}
      </Text>
    </Pressable>
  );
}
export function Page({
  children,
  footer,
  onBack,
  backLabel = 'Back',
  onAccount,
  context,
  scrollKey,
}: {
  children: ReactNode;
  footer?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  onAccount?: () => void;
  context?: string;
  scrollKey?: string;
}) {
  return (
    <View style={ui.screen}>
      <View style={styles.header}>
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            onPress={onBack}
            style={styles.back}
          >
            <Icon name="chevron-left" color={colors.ink} />
            <Text style={styles.backText}>{backLabel}</Text>
          </Pressable>
        ) : (
          <View accessible accessibilityLabel="FitQuest" style={styles.brandRow}>
            <Image
              source={brandMark}
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              resizeMode="contain"
              style={styles.brandMark}
            />
            <Text accessible={false} maxFontSizeMultiplier={1.3} style={styles.brand}>
              fitquest<Text style={{ color: colors.action }}>.</Text>
            </Text>
          </View>
        )}
        {onAccount ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Account"
            onPress={onAccount}
            style={styles.account}
          >
            <Icon name="user-round" size={24} color={colors.ink} />
          </Pressable>
        ) : context ? (
          <Text style={styles.context}>{context}</Text>
        ) : null}
      </View>
      <ConversationScrollView
        key={scrollKey}
        contentContainerStyle={ui.content}
        footer={footer && <View style={styles.footer}>{footer}</View>}
      >
        {children}
      </ConversationScrollView>
    </View>
  );
}
export type MainTab = 'today' | 'week' | 'nutrition' | 'progress';
export function Tabs({
  value,
  onChange,
  nutrition = false,
}: {
  value: MainTab;
  onChange: (value: MainTab) => void;
  nutrition?: boolean;
}) {
  return (
    <View style={styles.tabs}>
      {(
        (nutrition ? ['today', 'week', 'nutrition', 'progress'] : ['today', 'week']) as MainTab[]
      ).map((tab) => (
        <Pressable
          key={tab}
          accessibilityRole="tab"
          accessibilityLabel={
            tab === 'today'
              ? 'Today'
              : tab === 'week'
                ? 'Week'
                : tab === 'nutrition'
                  ? 'Nutrition'
                  : 'Progress'
          }
          accessibilityState={{ selected: value === tab }}
          onPress={() => onChange(tab)}
          style={styles.tab}
        >
          <View style={styles.tabBacking}>
            <Icon
              name={
                tab === 'today'
                  ? 'sun'
                  : tab === 'week'
                    ? 'calendar-days'
                    : tab === 'nutrition'
                      ? 'utensils'
                      : 'chart-column'
              }
              size={24}
              color={value === tab ? colors.action : colors.muted}
            />
          </View>
          <Text
            maxFontSizeMultiplier={1.3}
            style={[styles.tabText, value === tab && { color: colors.action, fontWeight: '700' }]}
          >
            {tab === 'today'
              ? 'Today'
              : tab === 'week'
                ? 'Week'
                : tab === 'nutrition'
                  ? 'Nutrition'
                  : 'Progress'}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Notice({
  title,
  children,
  error = false,
}: {
  title?: string;
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <View
      accessibilityLiveRegion={error ? 'assertive' : 'polite'}
      style={[ui.panel, error && { backgroundColor: '#FFF0ED' }]}
    >
      {title && (
        <Text accessibilityRole={error ? 'alert' : 'header'} style={ui.section}>
          {title}
        </Text>
      )}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Icon name="info" color={error ? colors.error : '#253D77'} />
        <Text
          accessibilityRole={error && !title ? 'alert' : undefined}
          style={[
            ui.copy,
            { color: error ? colors.error : '#253D77', flex: 1, fontSize: 15, lineHeight: 21 },
          ]}
        >
          {children}
        </Text>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 20,
    paddingVertical: 6,
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  brandRow: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandMark: { width: 36, height: 36, flexShrink: 0 },
  brand: { flexShrink: 1, fontSize: 25, fontWeight: '800', letterSpacing: -1.4, color: colors.ink },
  back: { flexShrink: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4 },
  backText: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: colors.ink },
  context: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.ink,
    flexShrink: 1,
    textAlign: 'center',
  },
  account: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 24,
  },
  footer: { borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  tabs: { flexDirection: 'row', justifyContent: 'space-around', paddingTop: 5, paddingBottom: 4 },
  tab: { minHeight: 52, flex: 1, minWidth: 0, paddingHorizontal: 2, alignItems: 'center', gap: 4 },
  tabText: { fontSize: 12, color: colors.muted, textAlign: 'center', maxWidth: '100%' },
  tabBacking: {
    width: 46,
    height: 26,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
