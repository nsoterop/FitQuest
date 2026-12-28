import type { PoolClient } from 'pg';
import type { Account } from '../account/auth.js';
import { OnboardingError } from '../onboarding/onboardingDomain.js';
import { isDocumentVersion } from '../../shared/documentPlanContract.js';
import { completePlanVersion } from './completePlanning.js';
import type { PlanVersion } from './planReview.js';

export async function acceptPlan(
  c: PoolClient,
  a: Account,
  r: PlanVersion,
  summary: (c: PoolClient, a: Account) => Promise<{ revision: number }>,
  enrollAutomatic: (c: PoolClient, a: Account) => Promise<void>,
) {
  const p = (
    await c.query('SELECT * FROM fitquest.training_plans WHERE user_id=$1 AND id=$2 FOR UPDATE', [
      a.userId,
      r.planId,
    ])
  ).rows[0];
  if (!p) throw new OnboardingError(404, 'not_found');
  const s = await summary(c, a);
  if (p.review_revision !== r.planRevision) throw new OnboardingError(409, 'plan_changed');
  if (
    p.week_start
      ? p.summary_revision !== r.summaryRevision
      : s.revision !== r.summaryRevision || p.summary_revision !== s.revision
  )
    throw new OnboardingError(409, 'summary_changed');
  if (
    (
      await c.query(
        "SELECT 1 FROM fitquest.training_generations WHERE user_id=$1 AND plan_id=$2 AND status='pending'",
        [a.userId, r.planId],
      )
    ).rowCount
  )
    throw new OnboardingError(409, 'review_pending');
  const document = isDocumentVersion(p.schema_version);
  if (document) {
    if (!p.document_plan || !p.review_revision)
      throw new OnboardingError(409, 'review_unavailable');
    if (p.review_state !== 'accepted')
      await c.query(
        "UPDATE fitquest.training_plans SET review_state='accepted',accepted_at=now(),document_history=document_history||jsonb_build_array(jsonb_build_object('schemaVersion',schema_version,'revision',review_revision,'acceptedAt',now(),'plan',document_plan)) WHERE user_id=$1 AND id=$2",
        [a.userId, r.planId],
      );
  } else if (p.schema_version === completePlanVersion) {
    if (!p.complete_plan || !p.review_revision)
      throw new OnboardingError(409, 'review_unavailable');
    await c.query(
      "UPDATE fitquest.training_plans SET review_state='accepted',accepted_at=coalesce(accepted_at,now()) WHERE user_id=$1 AND id=$2",
      [a.userId, r.planId],
    );
  } else {
    if (
      p.review_state === 'legacy' ||
      !p.review_revision ||
      p.review_context ||
      !p.outline ||
      p.outline.clarification ||
      p.outline.coverage.length
    )
      throw new OnboardingError(409, 'review_unavailable');
    const days = (
      await c.query(
        'SELECT date::text,detail FROM fitquest.training_days WHERE user_id=$1 AND plan_id=$2',
        [a.userId, r.planId],
      )
    ).rows;
    if (
      !p.dates.every((date: string) =>
        days.some((d) => d.date === date && !d.detail.clarification && !d.detail.coverage.length),
      )
    )
      throw new OnboardingError(409, 'review_unavailable');
    await c.query(
      "UPDATE fitquest.training_plans SET review_state='accepted' WHERE user_id=$1 AND id=$2",
      [a.userId, r.planId],
    );
  }
  await c.query(
    "UPDATE fitquest.training_generations SET feedback=NULL WHERE user_id=$1 AND plan_id=$2 AND status<>'pending'",
    [a.userId, r.planId],
  );
  if (document) await enrollAutomatic(c, a);
}
