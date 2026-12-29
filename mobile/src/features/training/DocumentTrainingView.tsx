import { useEffect, useRef } from 'react';
import { Icon } from '../../components/Icon';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { TrainingPlan } from './trainingApi';
import { Notice, colors, ui } from '../../components/Design';
import { rangeText } from './CompleteWeekView';
import { WorkoutContent } from './WorkoutContent';
import { completionKey } from './useWorkoutCompletions';
import { TrainingHero } from '../../components/TrainingHero';
import { WorkoutCompletionBadge } from './WorkoutCompletionBadge';
export const dateLabel = (date: string, long = false) =>
  new Intl.DateTimeFormat('en-US', {
    weekday: long ? 'long' : 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(date + 'T12:00:00Z'));
export function localToday(timeZone?: string) {
  const d = new Date();
  if (timeZone) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
        .formatToParts(d)
        .map((p) => [p.type, p.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export type WorkoutSelection = { date: string; index: number };
const shortDate = (date: string) => dateLabel(date).split(', ')[1]!;
const monthDate = (date: string) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

export function weekRange(dates: string[]) {
  const start = dates[0]!,
    end = dates.at(-1)!;
  return (
    monthDate(start) +
    '–' +
    (start.slice(0, 7) === end.slice(0, 7) ? Number(end.slice(-2)) : monthDate(end))
  );
}

export function DocumentToday({
  plan,
  onOpen,
  selection,
  onSelect,
  completed,
  onExercise,
}: {
  plan: TrainingPlan;
  selection: WorkoutSelection;
  onSelect: (value: WorkoutSelection) => void;
  onOpen: (selection: WorkoutSelection) => void;
  completed: ReadonlySet<string>;
  onExercise?: (index: number) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const today = localToday(plan.timeZone),
    selectedDate = selection.date,
    featured = selection.index;
  const overview = plan.documentOverview,
    day = overview?.days.find((d) => d.date === selectedDate),
    session = day?.sessions[featured],
    details = plan.documentPlan?.days.find((d) => d.date === selectedDate)?.sessions[featured],
    finished = completed.has(completionKey(selectedDate, featured));
  const strip = useRef<ScrollView>(null);
  const scrollable = width < 366 || fontScale > 1.15;
  const dateWidth = Math.max(44, Math.ceil(35 * fontScale));
  const selectedIndex = overview?.days.findIndex((d) => d.date === selectedDate) ?? -1;
  const revealSelected = () => {
    if (scrollable && selectedIndex >= 0) {
      const offset = (selectedIndex + 0.5) * (dateWidth + 3) - (width - 40) / 2;
      strip.current?.scrollTo({ x: Math.max(0, offset), animated: false });
    }
  };
  useEffect(revealSelected, [selectedIndex, width, dateWidth, scrollable]);
  const dates = overview?.days.map((d) => {
    const selected = selectedDate === d.date;
    return (
      <Pressable
        key={d.date}
        accessibilityRole="button"
        accessibilityLabel={'Select ' + d.date}
        accessibilityState={{ selected }}
        onPress={() => onSelect({ date: d.date, index: 0 })}
        style={[
          styles.date,
          scrollable && { width: dateWidth, flexGrow: 0 },
          selected && styles.dateSelected,
        ]}
      >
        <Text style={[styles.dateText, selected && styles.light]}>
          {dateLabel(d.date).slice(0, 3)}
        </Text>
        <Text style={[styles.dayNumber, selected && styles.light]}>{Number(d.date.slice(-2))}</Text>
      </Pressable>
    );
  });
  return (
    <>
      <View style={ui.row}>
        <Text accessibilityRole="header" style={[ui.title, { flexShrink: 1 }]}>
          {selectedDate === today ? 'Today.' : dateLabel(selectedDate) + '.'}
        </Text>
        {selectedDate === today && <Text style={ui.supporting}>{monthDate(selectedDate)}</Text>}
      </View>
      {scrollable ? (
        <ScrollView
          ref={strip}
          horizontal
          style={{ flexGrow: 0, minHeight: Math.ceil(41 * fontScale) + 20 }}
          onLayout={revealSelected}
          onContentSizeChange={revealSelected}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.dates}
        >
          {dates}
        </ScrollView>
      ) : (
        <View style={styles.dates}>{dates}</View>
      )}
      {!day ? (
        <Notice title="Outside your saved week.">
          Your saved plan runs from {plan.dates[0]} to {plan.dates.at(-1)}. There is no saved
          session for this date.
        </Notice>
      ) : plan.reviewState !== 'accepted' ? (
        <Notice title="Your week is ready to review.">Open Week to review your plan.</Notice>
      ) : !day.sessions.length ? (
        <View style={styles.rest}>
          <Text accessibilityRole="header" style={[ui.title, styles.light, { fontSize: 30 }]}>
            A rest day.
          </Text>
          <Text style={[ui.copy, { color: '#E1E4EB' }]}>
            No sessions planned for {dateLabel(selectedDate, true)}.
          </Text>
        </View>
      ) : (
        <>
          {session && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'View workout: ' + session.title}
              accessibilityValue={finished ? { text: 'Finished' } : undefined}
              onPress={() => onOpen(selection)}
              style={({ pressed }) => pressed && { opacity: 0.85 }}
            >
              <TrainingHero
                title={session.title}
                meta={
                  <View style={styles.duration}>
                    <Icon name="clock" color="#E0E5F0" />
                    <Text style={[ui.label, styles.light, { flexShrink: 1 }]}>
                      {rangeText(session.durationMinutes)} min
                      {session.optional ? ' · Optional' : ''}
                      {session.timing ? ' · ' + session.timing : ''}
                    </Text>
                  </View>
                }
              >
                {finished && <Text style={[ui.label, { color: colors.highlight }]}>Finished</Text>}
                <View style={[styles.heroAction, width < 360 && { paddingHorizontal: 9, gap: 5 }]}>
                  <Text
                    style={[
                      ui.item,
                      { color: '#171F0B', flexShrink: 1 },
                      width < 360 && { fontSize: 15 },
                    ]}
                  >
                    {finished ? 'View log' : 'View workout'}
                  </Text>
                  <Icon name="arrow" color="#171F0B" />
                </View>
              </TrainingHero>
            </Pressable>
          )}
          {(day.sessions.length > 1 || !details || !('exercises' in details)) && (
            <View>
              <Text style={ui.section}>Sessions</Text>
              {day.sessions.map((s, i) => (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityLabel={'Open session ' + (i + 1) + ': ' + s.title}
                  accessibilityState={{ selected: featured === i }}
                  accessibilityValue={
                    completed.has(completionKey(selectedDate, i)) ? { text: 'Finished' } : undefined
                  }
                  onPress={() => {
                    onSelect({ date: selectedDate, index: i });
                    onOpen({ date: selectedDate, index: i });
                  }}
                  style={styles.session}
                >
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={ui.item}>{s.title}</Text>
                    <Text style={ui.supporting}>
                      {rangeText(s.durationMinutes)} min{s.optional ? ' · Optional' : ''}
                    </Text>
                  </View>
                  {completed.has(completionKey(selectedDate, i)) && (
                    <Icon name="tick" color="#166534" />
                  )}
                  <Icon name="chevron-right" color={colors.action} />
                </Pressable>
              ))}
            </View>
          )}
          {details && 'exercises' in details && onExercise && (
            <WorkoutContent session={details} onExercise={onExercise} />
          )}
        </>
      )}
    </>
  );
}

export function DocumentWeek({
  plan,
  onOpen,
  completed,
}: {
  plan: TrainingPlan;
  onOpen: (selection: WorkoutSelection) => void;
  completed: ReadonlySet<string>;
}) {
  const today = localToday(plan.timeZone);
  const accepted = plan.reviewState === 'accepted';
  return (
    <View style={{ borderTopWidth: 1, borderColor: colors.line }}>
      {plan.documentOverview?.days.map((d) => {
        const current = d.date === today;
        const accent = current && { color: colors.action };
        return (
          <View
            key={d.date}
            accessibilityLabel={'Training day ' + d.date}
            style={[styles.day, current && styles.currentDay]}
          >
            <View style={{ width: 60, gap: 3, paddingVertical: 9 }}>
              <Text
                accessibilityRole="header"
                accessibilityLabel={dateLabel(d.date, true)}
                style={[ui.item, accent]}
              >
                {dateLabel(d.date).slice(0, 3)}
              </Text>
              <Text style={[ui.supporting, accent]}>{shortDate(d.date)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              {!d.sessions.length && (
                <Text style={[ui.supporting, { paddingVertical: 16 }]}>
                  Rest — no planned session.
                </Text>
              )}
              {d.sessions.map((s, i) => {
                const finished = completed.has(completionKey(d.date, i));
                return (
                  <Pressable
                    key={i}
                    accessibilityLabel={'Session ' + (i + 1) + ' on ' + d.date}
                    accessibilityHint={
                      s.title +
                      '. About ' +
                      rangeText(s.durationMinutes) +
                      ' minutes.' +
                      (s.optional ? ' Optional session.' : '')
                    }
                    accessibilityRole={accepted ? 'button' : undefined}
                    accessibilityValue={finished ? { text: 'Finished' } : undefined}
                    disabled={!accepted}
                    onPress={() => onOpen({ date: d.date, index: i })}
                    style={[
                      styles.session,
                      i > 0 && { borderTopWidth: 1, borderColor: colors.line },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={ui.item}>{s.title}</Text>
                      <Text style={[ui.supporting, accent]}>
                        {rangeText(s.durationMinutes)} min{s.optional ? ' · Optional' : ''}
                      </Text>
                    </View>
                    {finished && <Icon name="tick" color="#166534" />}
                    {accepted && <Icon name="chevron-right" color={colors.action} />}
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </View>
  );
}
export function DocumentWorkout({
  plan,
  selection,
  completed,
}: {
  plan: TrainingPlan;
  selection: WorkoutSelection;
  completed: ReadonlySet<string>;
}) {
  if (plan.reviewState !== 'accepted') return null;
  const s = plan.documentPlan?.days.find((d) => d.date === selection.date)?.sessions[
    selection.index
  ];
  if (!s) return <Notice>This saved session is no longer available. Return to your week.</Notice>;
  return (
    <>
      <Text accessibilityRole="header" style={ui.title}>
        {s.title}
      </Text>
      {completed.has(completionKey(selection.date, selection.index)) && <WorkoutCompletionBadge />}
      <View style={ui.row}>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <Icon name="clock" color={colors.action} />
          <Text style={[ui.item, { color: colors.action }]}>
            {rangeText(s.durationMinutes)} min
          </Text>
        </View>
        {!!s.timing && <Text style={ui.supporting}>{s.timing}</Text>}
        {s.optional && <Text style={ui.badge}>Optional session</Text>}
      </View>
      <Text style={ui.copy}>{s.goal}</Text>

      <WorkoutContent session={s} />
    </>
  );
}
const styles = StyleSheet.create({
  dates: { flexDirection: 'row', gap: 3, justifyContent: 'space-between' },
  date: {
    minWidth: 44,
    flexGrow: 1,
    paddingVertical: 8,
    paddingHorizontal: 3,
    gap: 3,
    alignItems: 'center',
    borderRadius: 14,
  },
  dateSelected: { backgroundColor: colors.action },
  dateText: { fontSize: 13, fontWeight: '500', color: colors.muted },
  dayNumber: { fontSize: 19, fontWeight: '600', color: colors.ink },
  light: { color: colors.surface },
  duration: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heroAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: colors.highlight,
  },
  rest: {
    borderRadius: 23,
    backgroundColor: colors.hero,
    padding: 20,
    minHeight: 200,
    gap: 12,
    justifyContent: 'center',
  },
  day: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  currentDay: { borderRadius: 15, backgroundColor: colors.actionWash, borderBottomWidth: 0 },
  session: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    gap: 8,
  },
});
