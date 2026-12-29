import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  foodTotal,
  foodAverage,
  foodWeek,
  foodToday,
  validFoodDocument,
  type FoodState,
} from '../../shared/foodContract.js';
import { checkFoodCommand } from '../../features/nutrition/foodStore.js';
import { checkFood, prepareFood } from '../../features/nutrition/foodProvider.js';
import { openAIProvider } from '../../ai/onboardingProvider.js';
import { buildApp } from '../../app.js';
import { foodFixture } from '../fixtures/foodFixture.js';

test('food arithmetic preserves decimals, independent calories, null vs zero and logged past-day denominators', () => {
  const d = foodFixture();
  d.servings = 1.5;
  assert(validFoodDocument(d));
  assert.equal(foodTotal([d, d], 'calories').value, 370.368);
  assert.equal(foodTotal([d], 'fat').value, 0);
  assert.equal(foodTotal([d], 'carbs').unknown, 1);
  const state: FoodState = {
    dates: foodWeek(d.date),
    today: '2026-10-09',
    days: [{ date: d.date, revision: 1, complete: true }],
    entries: [
      {
        id: randomUUID(),
        revision: 1,
        document: d,
        createdAt: 'x',
        updatedAt: 'x',
        deletedAt: null,
        undoUntil: null,
      },
    ],
  };
  assert.deepEqual(foodAverage(state, 'carbs'), { value: null, days: 0, estimated: false });
  assert.equal(foodAverage(state, 'protein').days, 1);
  assert.equal(foodAverage(state, 'fat').value, 0);
  state.days[0]!.complete = false;
  assert.equal(foodAverage(state, 'protein').days, 1);
  state.days[0]!.complete = true;
  state.entries[0]!.deletedAt = 'x';
  assert.equal(foodAverage(state, 'fat').days, 0);
});
test('logged averages exclude partial today, future, empty and deleted days independently for each nutrient', () => {
  const entry = (date: string, protein: number | null) => {
    const document = foodFixture();
    document.date = date;
    document.items[0]!.nutrients.protein = {
      value: protein,
      source: protein === null ? 'unknown' : 'supplied',
    };
    return {
      id: randomUUID(),
      revision: 1,
      document,
      createdAt: 'x',
      updatedAt: 'x',
      deletedAt: null as string | null,
      undoUntil: null,
    };
  };
  const state: FoodState = {
    dates: foodWeek('2026-10-08'),
    today: '2026-10-09',
    days: [],
    entries: [
      entry('2026-10-06', 0),
      entry('2026-10-07', 20),
      entry('2026-10-08', null),
      entry('2026-10-09', 100),
      entry('2026-10-10', 200),
    ],
  };
  assert.deepEqual(foodAverage(state, 'protein'), { value: 10, days: 2, estimated: false });
  assert.equal(foodAverage(state, 'calories').days, 3);
  state.entries[1]!.deletedAt = 'x';
  assert.equal(foodAverage(state, 'protein').value, 0);
  state.entries[1]!.deletedAt = null;
  state.entries[1]!.document.date = '2026-10-05';
  assert.equal(foodAverage(state, 'protein').value, 10);
  state.today = '2026-10-10';
  assert.equal(foodAverage(state, 'protein').days, 3);
});
test('food date, captured timezone and calendar validation handles midnight, DST, leap day and full week', () => {
  assert.equal(foodToday('America/New_York', new Date('2026-03-08T06:59:00Z')), '2026-03-08');
  assert.equal(foodToday('America/New_York', new Date('2026-11-01T06:01:00Z')), '2026-11-01');
  assert.equal(foodToday('America/Los_Angeles', new Date('2026-10-09T01:00:00Z')), '2026-10-08');
  assert.deepEqual(foodWeek('2027-01-01'), [
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ]);
  assert.deepEqual(foodWeek('2024-03-01', 'rolling'), [
    '2024-02-24',
    '2024-02-25',
    '2024-02-26',
    '2024-02-27',
    '2024-02-28',
    '2024-02-29',
    '2024-03-01',
  ]);
  for (const change of [
    { date: '2026-02-29' },
    { timeZone: 'invalid' },
    { time: '25:10' },
    { servings: NaN },
    { servings: 0 },
  ])
    assert(!validFoodDocument({ ...foodFixture(), ...change }));
});
test('bounded food candidates retain hypothetical intent, question and unknown portions; request uses current provider once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-09T12:00:00Z') });
  let calls = 0;
  const provider = openAIProvider(
    {
      key: 'synthetic',
      model: 'gpt-6.1-sol',
      capMicro: 7000000,
      inputRate: 2,
      cachedRate: 0.1,
      cacheWriteRate: 2.5,
      outputRate: 10,
    },
    async () => {
      calls++;
      return new Response(
        JSON.stringify({
          status: 'completed',
          usage: { input_tokens: 100, output_tokens: 30 },
          output: [
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    intent: 'planned',
                    question: null,
                    document: foodFixture(),
                  }),
                },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    },
  );
  const input = {
    message: 'I might have this tomorrow',
    date: '2026-10-09',
    timeZone: 'America/New_York',
    context: [],
  };
  const request = prepareFood(provider, input);
  const body = JSON.parse(request.body);
  assert.equal(body.model, 'gpt-6.1-sol');
  assert.equal(body.reasoning.effort, 'low');
  assert.equal(body.max_output_tokens, 2000);
  assert.equal(JSON.parse(body.input).message, input.message);
  assert(!request.body.includes('activityId'));
  assert(!request.body.includes('userId'));
  const result = await provider.call(request.body, new AbortController().signal);
  assert.equal(calls, 1);
  assert.equal(checkFood(result.proposal, input.timeZone).intent, 'planned');
  assert.equal(
    checkFood(
      { intent: 'unclear', question: { kind: 'amount', item: 'rice' }, document: null },
      input.timeZone,
    ).question,
    'How much rice should I include?',
  );
  assert.throws(() =>
    checkFood(
      { intent: 'consumed', question: null, document: { ...foodFixture(), date: '2026-10-10' } },
      input.timeZone,
    ),
  );
});
test('a branded serving can go straight to review regardless of intent, and questions are limited to food details', () => {
  const timeZone = 'America/New_York';
  const document = foodFixture();
  document.items[0]!.name = 'Example Brand granola';
  document.items[0]!.portion = '1 serving';
  document.items[0]!.unit = 'serving';
  document.items[0]!.nutrients.calories = { value: 150, source: 'estimated' };
  document.assumptions = ['Assumed a typical 35 g serving of granola.'];
  const input = {
    message: 'One serving of Example Brand granola',
    date: document.date,
    timeZone,
    context: [],
  };
  const provider = {
    mode: 'test' as const,
    model: 'synthetic',
    capMicro: 7000000,
    cost: () => 1,
    prepare: () => {
      throw Error('Unexpected intake');
    },
    call: async () => {
      throw Error('Unexpected dispatch');
    },
  };
  const { body } = prepareFood(provider, input);
  const wire = JSON.parse(body);
  assert.deepEqual(JSON.parse(wire.input), input);
  assert.match(wire.instructions, /Never ask whether they ate it or plan to eat it/);
  assert.match(wire.instructions, /Never ask the user to define a serving/);
  assert.match(wire.instructions, /mark inferred nutrients estimated/);
  assert.equal(wire.tools, undefined);
  for (const intent of ['consumed', 'planned', 'unclear']) {
    const reply = { intent, question: null, document };
    assert.deepEqual(checkFood(reply, timeZone), reply);
    assert.deepEqual(
      checkFood({ ...reply, question: { kind: 'amount', item: 'granola' } }, timeZone),
      reply,
    );
  }
  for (const question of [
    'Did you eat it or are you planning to?',
    { kind: 'intent', item: 'granola' },
    { kind: 'serving_size', item: 'granola' },
  ])
    assert.throws(() => checkFood({ intent: 'unclear', question, document: null }, timeZone), {
      code: 'invalid_food',
    });
});
test('food commands reject injected identity, arbitrary writes, missing explicit consumption and invalid nutrient provenance', () => {
  const cmd = {
    operationId: randomUUID(),
    kind: 'save',
    document: foodFixture(),
    entryId: null,
    expectedRevision: null,
    candidateOperation: null,
    confirmConsumed: true,
  };
  assert.equal(checkFoodCommand(cmd), cmd);
  for (const change of [
    { userId: randomUUID() },
    { confirmConsumed: false },
    { kind: 'sql' },
    { expectedRevision: 0 },
  ])
    assert.throws(() => checkFoodCommand({ ...cmd, ...change }));
  const d = foodFixture();
  d.items[0]!.nutrients.protein = { value: null, source: 'supplied' };
  assert(!validFoodDocument(d));
});
test('diary rejects unsupported, empty and repeated windows before reading entries', async (t) => {
  const unused = async () => {
    throw Error('Unexpected food service call');
  };
  const app = buildApp(false, {
    verifyAccount: async () => ({ userId: randomUUID(), sessionId: randomUUID() }),
    food: { read: unused, readOperation: unused, command: unused },
  });
  t.after(() => app.close());
  const url = '/food?date=2026-10-09&timeZone=UTC&window=';
  for (const value of ['', 'week', 'ROLLING', 'rolling&window=rolling']) {
    const r = await app.inject({
      url: url + value,
      headers: { authorization: 'Bearer synthetic' },
    });
    assert.equal(r.statusCode, 400);
    assert.equal(r.json().code, 'invalid_request');
    assert.equal(r.headers['cache-control'], 'no-store');
  }
});
test('food routes authenticate before parsing private payload and never cache or echo it', async () => {
  const app = buildApp();
  try {
    for (const path of [
      '/food?date=2026-10-09&timeZone=UTC',
      '/food?date=2026-10-09&timeZone=UTC&window=rolling',
      '/food/operations/' + randomUUID(),
    ]) {
      const r = await app.inject({ method: 'GET', url: path });
      assert.equal(r.statusCode, 401);
      assert.equal(r.headers['cache-control'], 'no-store');
    }
    const r = await app.inject({
      method: 'POST',
      url: '/food/commands',
      payload: { message: 'private food' },
    });
    assert.equal(r.statusCode, 401);
    assert(!r.body.includes('private food'));
  } finally {
    await app.close();
  }
});

test('food response rechecks distinguish temporary Auth failure from confirmed rejection without exposing the request', async () => {
  const { OnboardingError } = await import('../../features/onboarding/onboardingError.js');
  const account = { userId: randomUUID(), sessionId: randomUUID() };
  for (const outcome of ['unavailable', 'rejected']) {
    let checks = 0;
    const unused = async () => {
      throw Error('Unexpected read');
    };
    const app = buildApp(false, {
      verifyAccount: async () => {
        if (++checks === 1) return account;
        if (outcome === 'unavailable') throw Error('Synthetic Auth outage');
        return null;
      },
      food: {
        read: unused,
        readOperation: unused,
        command: async (_a, _cmd, authorize) => {
          if (!(await authorize())) throw new OnboardingError(401, 'session_ended');
          throw Error('Unexpected authorization');
        },
      },
    });
    try {
      const r = await app.inject({
        method: 'POST',
        url: '/food/commands',
        headers: { authorization: 'Bearer synthetic' },
        payload: { privateMessage: 'must not echo' },
      });
      assert.equal(r.statusCode, outcome === 'unavailable' ? 503 : 401);
      assert.equal(r.json().code, outcome === 'unavailable' ? 'auth_unavailable' : 'session_ended');
      assert.equal(r.headers['cache-control'], 'no-store');
      assert(!r.body.includes('must not echo'));
    } finally {
      await app.close();
    }
  }
});
