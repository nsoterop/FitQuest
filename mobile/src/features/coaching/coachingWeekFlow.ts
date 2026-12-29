import {
  hasCoachingProposal,
  type CoachingCommand,
  type CoachingExtras,
  type CoachingView,
} from '../../../../backend/src/shared/coachingContract';
import { documentPlanVersion } from '../../../../backend/src/shared/documentPlanContract';
import type { TrainingState } from '../training/trainingApi';

type WeekActions = {
  active: () => boolean;
  operationId: () => string;
  submit: (command: CoachingCommand) => Promise<CoachingView | null>;
  training: (
    path: string,
    acceptance?: { planId: string; planRevision: number; summaryRevision: number },
  ) => Promise<TrainingState>;
};

function completed(next: CoachingView | null, command: CoachingCommand): next is CoachingView {
  const receipt = next?.receipts.at(-1);
  return (
    !!next?.sharing &&
    next.revision === command.revision + 2 &&
    receipt?.id === command.operationId &&
    receipt.kind === command.kind &&
    receipt.status === 'completed'
  );
}

export async function openCoachingWeek(
  draft: CoachingView,
  start: string | undefined,
  actions: WeekActions,
  extras?: CoachingExtras,
) {
  if (!actions.active() || (!draft.sharing && !draft.savedPlanId)) return;
  let saved = draft;
  let newlyCreated = false;
  if (!saved.week) {
    if (!start || !saved.starts.includes(start) || !hasCoachingProposal(saved)) return;
    const command: CoachingCommand = {
      kind: 'week',
      structured: true,
      start,
      ...(extras ? { extras } : {}),
      operationId: actions.operationId(),
      revision: saved.revision,
    };
    const next = await actions.submit(command);
    if (!actions.active() || !completed(next, command) || next.week?.dates[0] !== start) return;
    saved = next;
    newlyCreated = !!saved.savedPlanId;
  }
  const week = saved.week;
  if (!week || week.dates.length !== 7) return;
  if (!saved.savedPlanId) {
    // Only a previously saved prose draft can require formatting.
    if (!draft.week || !week.text?.trim() || !actions.active()) return;
    const command: CoachingCommand = {
      kind: 'format',
      operationId: actions.operationId(),
      revision: saved.revision,
    };
    const next = await actions.submit(command);
    if (
      !actions.active() ||
      !completed(next, command) ||
      !next.savedPlanId ||
      next.week?.text !== week.text ||
      !week.dates.every((date, i) => next.week?.dates[i] === date)
    )
      return;
    saved = next;
    newlyCreated = true;
  }

  const planId = saved.savedPlanId;
  if (
    !actions.active() ||
    !planId ||
    !saved.receipts.some(
      (r) => (r.kind === 'format' || r.kind === 'week') && r.status === 'completed',
    )
  )
    return;
  let state = await actions.training('');
  let plan = state.plans.find((p) => p.id === planId);
  let offset = 0;
  while (!plan && state.nextOffset && state.nextOffset > offset && actions.active()) {
    offset = state.nextOffset;
    state = await actions.training('?offset=' + offset);
    plan = state.plans.find((p) => p.id === planId);
  }
  if (!actions.active()) return;
  if (
    state.coaching !== true ||
    !plan ||
    plan.weekStart ||
    plan.dates.length !== week.dates.length ||
    !week.dates.every((date, i) => plan.dates[i] === date)
  )
    throw Error('Saved coaching week unavailable');
  // Reopening a previously saved week only reads its current state.
  if (
    newlyCreated &&
    plan.reviewState === 'draft' &&
    plan.planRevision === 1 &&
    plan.summaryRevision === 1 &&
    state.summary?.revision === plan.summaryRevision &&
    plan.schemaVersion === documentPlanVersion &&
    plan.completeReady &&
    !plan.jobs.length &&
    !plan.reviewQuestion &&
    !plan.acceptedDocument
  ) {
    state = await actions.training('/accept', { planId, planRevision: 1, summaryRevision: 1 });
    if (!actions.active()) return;
    const accepted = state.plans.find((p) => p.id === planId);
    if (
      state.coaching !== true ||
      accepted?.reviewState !== 'accepted' ||
      accepted.planRevision !== 1 ||
      accepted.summaryRevision !== 1 ||
      accepted.dates.length !== week.dates.length ||
      !week.dates.every((date, i) => accepted.dates[i] === date)
    )
      throw Error('Acceptance could not be verified');
  }
  return { state, planId };
}
