import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.') && !specifier.endsWith('.ts'))
        return next(specifier + '.ts', context);
      throw error;
    }
  },
});
const { openCoachingWeek } = await import('../src/features/coaching/coachingWeekFlow.ts');
const dates = Array.from({ length: 7 }, (_, i) => `2026-12-${21 + i}`);
const week = { dates, text: 'Monday easy run, 20 minutes total.' };
const proposed = {
  revision: 3,
  sharing: true,
  proposedPlan: 'Run and lift',
  starts: [dates[0]],
  week: null,
  savedPlanId: null,
  receipts: [],
};
const original = {
  id: 'coaching-plan',
  summaryRevision: 1,
  planRevision: 1,
  dates,
  reviewState: 'draft',
  schemaVersion: 'document-week-v4',
  completeReady: true,
  jobs: [],
};
function fixture(legacy = false) {
  let draft = structuredClone(legacy ? { ...proposed, week } : proposed),
    plan = { ...original },
    calls = [];
  let active = true,
    interrupted = null;
  const actions = {
    active: () => active,
    operationId: () => `operation-${calls.length + 1}`,
    submit: async (command) => {
      calls.push(command);
      assert.equal(command.revision, draft.revision);
      draft = {
        ...draft,
        revision: command.revision + 2,
        week: legacy ? week : { dates },
        savedPlanId: plan.id,
        receipts: [
          ...draft.receipts,
          { id: command.operationId, kind: command.kind, status: 'completed' },
        ],
      };
      if (interrupted === command.kind) throw Error('Lost response');
      return draft;
    },
    training: async (path, acceptance) => {
      calls.push({ path, acceptance });
      if (acceptance) {
        assert.deepEqual(acceptance, { planId: original.id, planRevision: 1, summaryRevision: 1 });
        plan = { ...plan, reviewState: 'accepted' };
        if (interrupted === 'accept') throw Error('Lost response');
      }
      return { coaching: true, summary: { revision: 1 }, plans: [plan] };
    },
  };
  return {
    actions,
    run: () => openCoachingWeek(draft, dates[0], actions),
    plan: (changes) => {
      plan = { ...plan, ...changes };
    },
    stop: () => {
      active = false;
    },
    drop: (stage) => {
      interrupted = stage;
    },
    stages: () => calls.map((call) => call.kind ?? call.path),
  };
}

test('one request creates a structured week and accepts its exact initial revision for free', async () => {
  const f = fixture();
  const result = await f.run();
  assert.deepEqual(f.stages(), ['week', '', '/accept']);
  assert.equal(result.planId, original.id);
  assert.equal(result.state.plans[0].reviewState, 'accepted');
  await f.run();
  assert.deepEqual(f.stages(), ['week', '', '/accept', '']);
});

test('pre-existing text drafts resume from formatting without regenerating the workouts', async () => {
  const f = fixture(true);
  const result = await f.run();
  assert.equal(result.state.plans[0].reviewState, 'accepted');
  assert.deepEqual(f.stages(), ['format', '', '/accept']);
});

test('resume after any lost reply uses only missing work and never restarts a metered step', async () => {
  for (const stage of ['week', 'format', 'accept']) {
    const f = fixture(stage === 'format');
    f.drop(stage);
    await assert.rejects(f.run(), /Lost response/);
    const before = [...f.stages()];
    assert.equal(before.at(-1), stage === 'accept' ? '/accept' : stage);
    f.drop(null);
    const resumed = await f.run();
    assert.equal(resumed.state.plans[0].reviewState, stage === 'accept' ? 'accepted' : 'draft');
    assert.deepEqual(f.stages(), [...before, '']);
  }
});

test('only the exact successful receipt continues paid work while sharing and the screen are active', async () => {
  for (const patch of [
    (result) => {
      result.receipts[0].id = 'unrelated';
    },
    (result) => {
      result.receipts[0].kind = 'send';
    },
    (result) => {
      result.receipts[0].status = 'pending';
    },
    (result) => {
      result.receipts[0].status = 'failed';
    },
    (result) => {
      result.sharing = false;
    },
    (result) => {
      result.revision++;
    },
    (result) => {
      result.week = { ...week, dates: ['wrong', ...dates.slice(1)] };
    },
    (_result, f) => f.stop(),
  ]) {
    const f = fixture();
    const submit = f.actions.submit;
    f.actions.submit = async (command) => {
      const result = structuredClone(await submit(command));
      patch(result, f);
      return result;
    };
    assert.equal(await f.run(), undefined);
    assert.deepEqual(f.stages(), ['week']);
  }
});

test('opening any saved draft or an accepted week reads it without submitting acceptance', async () => {
  for (const patch of [
    {},
    { planRevision: 2 },
    { reviewState: 'accepted' },
    { jobs: [{ status: 'pending' }] },
  ]) {
    const f = fixture();
    f.drop('week');
    await assert.rejects(f.run(), /Lost response/);
    f.drop(null);
    f.plan(patch);
    assert.equal((await f.run()).planId, original.id);
    assert.deepEqual(f.stages(), ['week', '']);
  }
});
