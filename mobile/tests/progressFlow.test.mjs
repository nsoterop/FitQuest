import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { act } from 'react-test-renderer';

import { flush, input, renderedTrainingText } from './flowSetup.mjs';

import {
  trainingState,
  mountTraining,
  emptyFood,
  batchDocumentState,
  journalEdit,
  privateWeightDrafts,
  weightPress,
} from './flowFixtures.mjs';

test('Progress suggests plan activities, charts recorded results and keeps account-specific pins and hidden rows', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { journalDocumentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { saved } = await batchDocumentState('accepted');
  const p = saved.plans[0];
  const doc = journalDocumentFixture(p.dates);
  const session = doc.days[0].sessions[0];
  session.title = 'Long easy run';
  session.exercises = [
    {
      exercise: 'A1. Dumbbell press',
      loggingMode: 'weighted_reps',
      prescription: '3 × 8 at 20 lb per hand',
    },
    {
      exercise: 'Front plank',
      loggingMode: 'completion',
      prescription: '3 × 30 sec',
    },
    {
      exercise: 'Cable row',
      loggingMode: 'weighted_reps',
      prescription: '3 × 8',
    },
  ];
  Object.assign(p, {
    schemaVersion: 'document-week-v4',
    documentPlan: doc,
    documentOverview: documentOverview(doc),
  });
  const result = {
    name: 'A2. Dumbbell press',
    mode: 'weighted_reps',
    basis: 'per_hand',
    sets: [{ weight: 25, unit: 'lb', reps: 8, sets: 1 }],
  };
  const workouts = [
    {
      performedDate: '2026-10-06',
      performedAt: null,
      title: 'Long easy run',
      run: { distance: 3, unit: 'mi', elapsedSeconds: 1800, recorded: true },
      results: [
        result,
        {
          name: 'Front plank',
          mode: 'completion',
          basis: 'unspecified',
          sets: [],
        },
      ],
    },
    {
      performedDate: '2026-10-05',
      performedAt: null,
      title: 'Easy run',
      run: {
        distance: 1.609344,
        unit: 'km',
        elapsedSeconds: 600,
        recorded: true,
      },
      results: [{ ...result, sets: [{ weight: 20, unit: 'lb', reps: 8, sets: 1 }] }],
    },
  ];
  let pending;
  const weight = {
    id: randomUUID(),
    revision: 1,
    measurement: {
      value: 155,
      unit: 'lb',
      date: '2026-10-05',
      timeZone: 'UTC',
    },
    createdAt: '2026-10-05T12:00:00Z',
    updatedAt: '2026-10-05T12:00:00Z',
    deletedAt: null,
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    const path = new URL(url).pathname;
    if (pending && ['/workout-journal/progress', '/body-weight'].includes(path)) await pending;
    const data =
      path === '/training'
        ? saved
        : path === '/workout-journal/progress'
          ? { workouts, truncated: false }
          : {
              items: path === '/body-weight' ? [weight] : [],
              nextOffset: null,
            };
    return { status: 200, json: async () => structuredClone(data) };
  };
  let release;
  pending = new Promise((resolve) => (release = resolve));
  let screen = await mountTraining({ initialTab: 'progress' });
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Loading workout progress/);
  assert.doesNotMatch(renderedTrainingText(screen), /No results yet|No runs logged yet/);
  await act(async () => {
    release();
    await flush();
  });
  assert.doesNotMatch(renderedTrainingText(screen), /Cable row|No results yet/);
  assert.equal(input(screen, 'Weekly mileage').props.accessibilityValue.text, '4 mi');
  assert.equal(input(screen, 'Long run').props.accessibilityValue.text, '3 mi · 10:00 /mi');
  assert.match(renderedTrainingText(screen), /1 session · last 28 days/);
  await weightPress(screen, 'Dumbbell press');
  assert.match(renderedTrainingText(screen), /20 lb per hand · 8 reps/);
  await weightPress(screen, 'Manage');
  await weightPress(screen, 'Pin Dumbbell press');
  await weightPress(screen, 'Hide Front plank');
  await weightPress(screen, 'Done');
  assert.doesNotMatch(renderedTrainingText(screen), /Front plank/);
  await weightPress(screen, 'Week');
  pending = new Promise((resolve) => (release = resolve));
  weight.measurement.value = 156;
  await weightPress(screen, 'Progress');
  assert.equal(input(screen, 'Weekly mileage').props.accessibilityValue.text, '4 mi');
  assert.match(renderedTrainingText(screen), /155 lb/);
  assert.doesNotMatch(renderedTrainingText(screen), /Loading workout progress|Front plank/);
  await act(async () => {
    release();
    await flush();
  });
  assert.match(renderedTrainingText(screen), /156 lb/);
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'progress' });
  assert.doesNotMatch(renderedTrainingText(screen), /Front plank/);
  assert.match(
    renderedTrainingText(screen),
    /Pinned[\s\S]*Dumbbell press[\s\S]*Suggested from your plan/,
  );
  await weightPress(screen, 'Manage');
  await weightPress(screen, 'Show Front plank');
  await weightPress(screen, 'Done');
  assert.ok(input(screen, 'Front plank'));
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'progress', userId: 'bob' });
  await weightPress(screen, 'Manage');
  assert.ok(input(screen, 'Pin Dumbbell press'));
  await weightPress(screen, 'Pin Dumbbell press');
  await weightPress(screen, 'Done');
  const recorded = workouts.splice(0);
  await weightPress(screen, 'Week');
  await weightPress(screen, 'Progress');
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Dumbbell press|Cable row|Front plank|Long run|Weekly mileage|No results yet/,
  );
  assert.match(renderedTrainingText(screen), /Finish a workout/);
  await weightPress(screen, 'Manage');
  assert.doesNotMatch(renderedTrainingText(screen), /Dumbbell press|Cable row|Front plank/);
  await weightPress(screen, 'Done');
  workouts.push(...recorded);
  await weightPress(screen, 'Week');
  await weightPress(screen, 'Progress');
  assert.match(renderedTrainingText(screen), /Pinned[\s\S]*Dumbbell press/);
});

test('Progress owns weight tools and preserves its draft across tab navigation without AI or nutrition writes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const saved = trainingState();
  saved.onboarded = true;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), method: options.method });
    assert.equal(options.method, 'GET');
    const path = new URL(String(url)).pathname;
    return {
      status: 200,
      json: async () =>
        path === '/training'
          ? saved
          : path === '/body-weight'
            ? { items: [], nextOffset: null }
            : path === '/food'
              ? emptyFood()
              : { target: null },
    };
  };
  const screen = await mountTraining();
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Nutrition');
  assert.doesNotMatch(renderedTrainingText(screen), /Body weight|Log weight|Weight history/);
  assert.equal(
    requests.some((r) => r.url.includes('/body-weight')),
    false,
  );
  await weightPress(screen, 'Progress');
  assert.match(renderedTrainingText(screen), /Progress\./);
  await weightPress(screen, 'Log weight');
  await journalEdit(screen, 'Body weight (lb)', '154.75');
  await weightPress(screen, 'Nutrition');
  assert.equal((await privateWeightDrafts.read('alice')).value, '154.75');
  await weightPress(screen, 'Progress');
  await weightPress(screen, 'Resume weight draft');
  assert.equal(input(screen, 'Body weight (lb)').props.value, '154.75');
  assert.equal(await privateWeightDrafts.read('bob'), null);
  assert.ok(requests.some((r) => r.url.includes('/body-weight')));
});
