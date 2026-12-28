import { TrainingError, type TrainingState } from './trainingApi';

export type SubmittedFeedback = { planId: string; planRevision: number; feedback: string };

export function reviewRecovery(
  state: TrainingState,
  selected: string,
  sent: SubmittedFeedback | null,
) {
  const result = sent && state.plans.find((p) => p.id === sent.planId);
  const completed = result && result.planRevision !== sent.planRevision ? sent : null;
  const plan =
    state.plans.find((x) => x.id === selected) ??
    state.plans.find((x) => x.summaryRevision === state.summary?.revision);
  const job = plan?.jobs.find(
    (j) => j.target === `review:${plan.planRevision}` && j.status !== 'completed',
  );
  return { completed, feedback: job?.feedback };
}

export function trainingFailure(e: unknown, aborted: boolean, methodUsed: string) {
  const unknown = aborted || !(e instanceof TrainingError) || e.code === 'unavailable';
  const stale =
    e instanceof TrainingError &&
    ['plan_changed', 'summary_changed', 'review_pending', 'consent_changed'].includes(e.code);
  return {
    blocked: unknown || stale,
    message: unknown
      ? methodUsed === 'GET'
        ? 'Couldn’t load your training. Check your connection and reload saved training.'
        : 'The connection ended before we received a result. Check status before trying again. Your saved work remains available.'
      : (e as TrainingError).message,
  };
}
