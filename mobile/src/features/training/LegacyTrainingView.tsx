import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { RunDistanceUnit } from '../../../../backend/src/shared/journalContract';
import { needsClarification, type TrainingDay, type TrainingPlan } from './trainingApi';
import { sessionRows } from './trainingPresentation';
import { trainingStyles as styles } from './trainingStyles';

export const coverageText: Record<string, string> = {
  missing_catalog_coverage: 'The catalog does not cover the requested work.',
  equipment_or_facility_unknown: 'Equipment or facility access needs clarification.',
  skill_partner_or_supervision_unknown:
    'Skill, partner or supervision requirements need clarification.',
  limitations_need_clarification: 'Relevant limitations need clarification.',
  summary_needs_correction: 'Update the training summary before planning.',
};
const calendarDate = (date: string) =>
  `${new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))}, ${date}`;

export function LegacyClarification({
  value,
  action,
}: {
  value: { clarification?: { question: string; reason: string } | null; coverage: string[] };
  action: ReactNode;
}) {
  return (
    <View style={styles.day}>
      <Text style={styles.copy}>
        {value.clarification?.reason ??
          'This saved plan needs a clarification check before it can be used.'}
      </Text>
      {value.clarification && <Text style={styles.label}>{value.clarification.question}</Text>}
      {action}
    </View>
  );
}

export function LegacyDays({
  shown,
  distanceUnit,
  clarification,
}: {
  shown: TrainingPlan;
  distanceUnit: RunDistanceUnit;
  clarification: (value: TrainingDay['detail'], target: string) => ReactNode;
}) {
  function sessionSummary(
    session: NonNullable<TrainingPlan['outline']>['days'][number]['sessions'][number],
    detail?: TrainingDay['detail']['sessions'][number],
  ) {
    const timing = session.plain?.timingText ?? session.timing ?? detail?.timing,
      minutes = session.estimatedMinutes ?? detail?.estimatedMinutes;
    return (
      <View style={styles.exercise}>
        <Text style={styles.label}>{session.focus}</Text>
        {session.plain?.optional && <Text style={styles.small}>Optional session</Text>}
        {!!session.plain?.goal && <Text style={styles.copy}>{session.plain.goal}</Text>}
        {!!timing && <Text style={styles.small}>{timing[0]!.toUpperCase() + timing.slice(1)}</Text>}
        {session.plain?.durationText ? (
          <Text style={styles.copy}>About {session.plain.durationText}</Text>
        ) : (
          minutes !== undefined && <Text style={styles.copy}>About {minutes} min</Text>
        )}
      </View>
    );
  }
  function showDay(day: TrainingDay) {
    const d = day.detail;
    if (needsClarification(d)) return clarification(d, day.date);
    return (
      <View key={day.date} style={styles.day}>
        {d.coverage.map((code) => (
          <Text key={code} style={styles.copy}>
            {coverageText[code] ?? 'Catalog coverage is limited.'}
          </Text>
        ))}
        {!d.sessions.length &&
          !d.coverage.length &&
          !shown?.outline?.days.find((x) => x.date === day.date)?.restText && (
            <Text style={styles.copy}>Rest — no prescribed session.</Text>
          )}
        {d.sessions.map((s, i) => (
          <View key={i} style={styles.day}>
            {sessionSummary(
              shown?.outline?.days.find((x) => x.date === day.date)?.sessions[i] ?? {
                focus: `Session ${i + 1}`,
                activityIds: [],
              },
              s,
            )}
            {sessionRows(s, d.activities, distanceUnit).map((row, j, rows) => (
              <View key={j} style={styles.exercise}>
                {(j === 0 || rows[j - 1]?.phase !== row.phase) && row.phase !== 'main' && (
                  <Text style={styles.small}>
                    {(
                      { warmup: 'Warm-up', cooldown: 'Cool-down', optional: 'Optional' } as Record<
                        string,
                        string
                      >
                    )[row.phase] ?? row.phase}
                  </Text>
                )}
                {j > 0 && rows[j - 1]?.phase !== row.phase && row.phase === 'main' && (
                  <Text style={styles.small}>Main</Text>
                )}
                <Text style={styles.copy}>{row.text}</Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    );
  }
  return (
    shown.outline &&
    !needsClarification(shown.outline) &&
    !shown.outline.coverage.length &&
    shown.outline.days.map((d) => (
      <View key={d.date} accessibilityLabel={`Training day ${d.date}`} style={styles.day}>
        <Text accessibilityRole="header" style={styles.label}>
          {calendarDate(d.date)}
        </Text>
        {d.restText && <Text style={styles.copy}>{d.restText}</Text>}
        {shown.days.some((x) => x.date === d.date) && shown.reviewState !== 'draft' ? (
          showDay(shown.days.find((x) => x.date === d.date)!)
        ) : (
          <>
            {!d.sessions.length && !d.restText && (
              <Text style={styles.copy}>Rest — no planned session.</Text>
            )}
            {d.sessions.map((session, i) => (
              <View
                key={i}
                accessibilityLabel={`Session ${i + 1} on ${d.date}`}
                style={styles.session}
              >
                {sessionSummary(
                  session,
                  shown.days.find((x) => x.date === d.date)?.detail.sessions[i],
                )}
              </View>
            ))}
          </>
        )}
      </View>
    ))
  );
}
