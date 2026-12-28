import type { PoolClient } from 'pg';
import type { Account } from '../account/auth.js';
import { OnboardingError } from '../onboarding/onboardingDomain.js';
import { weeklyScheduleVersion } from '../../shared/weeklyScheduleContract.js';
import { hasPlanningConsent, hasRecurringPlanningConsent } from '../../shared/planningConsent.js';
import { hasHistoryConsent, hasRecurringHistoryConsent } from '../../shared/progressConsent.js';

async function hasAcceptedWeek(c: PoolClient, a: Account) {
  return (
    await c.query(
      'SELECT 1 FROM fitquest.training_plans WHERE user_id=$1 AND jsonb_array_length(document_history)>0 LIMIT 1',
      [a.userId],
    )
  ).rowCount;
}

export async function disableConsentSchedule(c: PoolClient, a: Account) {
  await c.query(
    "UPDATE fitquest.weekly_schedules SET enabled=false,revision=revision+1 WHERE user_id=$1 AND enabled AND (auto_enrolled OR EXISTS (SELECT 1 FROM fitquest.training_summaries s WHERE s.user_id=$1 AND jsonb_typeof(to_jsonb(s)->'coaching_source')='object'))",
    [a.userId],
  );
}

export function scheduleSettings({
  summary,
  profile,
  coachingPermission,
  clock,
}: {
  summary: (c: PoolClient, a: Account) => Promise<{ time_zone: string; coaching_source?: unknown }>;
  profile: (
    c: PoolClient,
    a: Account,
  ) => Promise<{ planning_consent: unknown; history_consent: unknown }>;
  coachingPermission: (c: PoolClient, a: Account) => Promise<number | undefined>;
  clock: () => Date;
}) {
  async function enrollAutomatic(c: PoolClient, a: Account, reenable = false) {
    const p = await profile(c, a);
    if (
      !hasRecurringPlanningConsent(p.planning_consent) ||
      !hasRecurringHistoryConsent(p.history_consent)
    )
      return;
    const s = (
      await c.query(
        "SELECT time_zone,to_jsonb(s)->'coaching_source' AS coaching_source FROM fitquest.training_summaries s WHERE user_id=$1",
        [a.userId],
      )
    ).rows[0];
    if (!s || !(await hasAcceptedWeek(c, a))) return;
    if (s.coaching_source && (await coachingPermission(c, a)) === undefined) return;
    await c.query(
      `INSERT INTO fitquest.weekly_schedules(user_id,enabled,revision,time_zone,enabled_at,auto_enrolled) VALUES($1,true,1,$2,$3,true)
      ON CONFLICT(user_id) ${reenable ? `DO UPDATE SET enabled=true,revision=weekly_schedules.revision+1,time_zone=EXCLUDED.time_zone,enabled_at=EXCLUDED.enabled_at,auto_enrolled=true,error_code=NULL WHERE weekly_schedules.enabled OR weekly_schedules.auto_enrolled` : 'DO NOTHING'}`,
      [a.userId, s.time_zone, clock()],
    );
  }

  async function updateSchedule(
    c: PoolClient,
    a: Account,
    r: { version: string; enabled: boolean; expectedRevision: number },
  ) {
    if (
      r.version !== weeklyScheduleVersion ||
      typeof r.enabled !== 'boolean' ||
      !Number.isSafeInteger(r.expectedRevision) ||
      r.expectedRevision < 0
    )
      throw new OnboardingError(400, 'invalid_request');
    const old = (
      await c.query('SELECT * FROM fitquest.weekly_schedules WHERE user_id=$1', [a.userId])
    ).rows[0];
    if (Number(old?.revision ?? 0) !== r.expectedRevision)
      throw new OnboardingError(409, 'consent_changed');
    let zone = old?.time_zone ?? 'UTC';
    if (r.enabled) {
      const s = await summary(c, a),
        p = await profile(c, a);
      zone = s.time_zone;
      if (!hasPlanningConsent(p.planning_consent))
        throw new OnboardingError(409, 'planning_consent_required');
      if (!hasHistoryConsent(p.history_consent))
        throw new OnboardingError(409, 'history_consent_required');
      if (s.coaching_source) {
        if (!hasRecurringPlanningConsent(p.planning_consent))
          throw new OnboardingError(409, 'planning_consent_required');
        if (!hasRecurringHistoryConsent(p.history_consent))
          throw new OnboardingError(409, 'history_consent_required');
        if ((await coachingPermission(c, a)) === undefined)
          throw new OnboardingError(409, 'coaching_consent_required');
      }
      if (!(await hasAcceptedWeek(c, a))) throw new OnboardingError(409, 'accepted_week_required');
    }
    await c.query(
      `INSERT INTO fitquest.weekly_schedules(user_id,enabled,revision,time_zone,enabled_at) VALUES($1,$2,1,$3,$4)
        ON CONFLICT(user_id) DO UPDATE SET enabled=EXCLUDED.enabled,revision=weekly_schedules.revision+1,time_zone=EXCLUDED.time_zone,auto_enrolled=false,enabled_at=CASE WHEN EXCLUDED.enabled THEN EXCLUDED.enabled_at ELSE weekly_schedules.enabled_at END`,
      [a.userId, r.enabled, zone, clock()],
    );
  }

  return { enrollAutomatic, updateSchedule };
}
