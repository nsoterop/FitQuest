import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import {
  alice,
  privateDrafts,
  payload,
  flush,
  input,
  text,
  press,
  exerciseInfoText,
  resetAuth,
  mount,
  renderedTrainingText,
} from './flowSetup.mjs';

import {
  trainingState,
  batchDocumentState,
  emptyFood,
  foodDay,
  JournalScreen,
  journalFixture,
  journalServer,
  journalEdit,
  weightPress,
} from './flowFixtures.mjs';

const { privateJournalDrafts } = await import('../src/features/journal/journalStorage.ts');

const { WorkoutJournalAction } = await import('../src/features/journal/WorkoutJournalAction.tsx');

test('workout action distinguishes empty, actual input, finished and local partial drafts for the exact account/session', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  let saved = null;
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      planId: j.snapshot.source.planId,
      revision: 1,
      sessions: saved ? [saved] : [],
    }),
  });
  const props = {
    userId: 'alice',
    source: j.snapshot.source,
    accessToken: async () => 'alice-token',
    onOpen() {},
  };
  let screen;
  const mount = async () => {
    await act(async () => {
      screen = TestRenderer.create(React.createElement(WorkoutJournalAction, props));
      await flush();
      await flush();
    });
  };
  await mount();
  assert(input(screen, 'Start workout'));
  await act(async () => screen.unmount());
  saved = {
    ...j.snapshot.source,
    journalId: j.id,
    hasWork: true,
    finished: false,
  };
  delete saved.planId;
  delete saved.revision;
  await mount();
  assert(input(screen, 'Continue workout'));
  await act(async () => screen.unmount());
  saved.finished = true;
  await mount();
  assert(input(screen, 'View workout'));
  await act(async () => screen.unmount());
  await privateJournalDrafts.write('alice', {
    key: j.id,
    journal: { ...j, document: { ...j.document, outcome: 'completed' } },
    source: j.snapshot.source,
    document: j.document,
    pending: null,
    fields: { partial: '12.' },
    dirty: true,
    savedAt: 1,
  });
  await mount();
  assert(input(screen, 'Continue workout'));
  await act(async () => screen.unmount());
  saved = null;
  props.userId = 'bob';
  await mount();
  assert(input(screen, 'Start workout'));
  t.after(async () => act(async () => screen.unmount()));
});

async function mountJournal(j, extra = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(JournalScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onBack: () => {},
        journalId: j.id,
        ...extra,
      }),
    );
    await flush();
    await flush();
    await flush();
  });
  return screen;
}

test('effort stays unset until selected, persists per workout and supports cancel and explicit clearing', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const server = journalServer(j);
  const request = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    assert.equal(options.headers['X-FitQuest-Effort'], '1');
    return request(url, options);
  };
  let screen = await mountJournal(j);
  t.after(() => act(() => screen.unmount()));
  const content = renderedTrainingText(screen);
  assert.match(
    content,
    /Effort · Optional[\s\S]*Not set[\s\S]*1 Easy[\s\S]*10 Very difficult[\s\S]*Notes for your coach/,
  );
  assert.equal(server.commands.length, 0);
  assert(!Object.hasOwn((await privateJournalDrafts.read('alice', j.id)).document, 'effort'));
  for (let rating = 1; rating <= 10; rating++) {
    const choice = input(screen, `Effort ${rating} of 10`);
    assert.equal(choice.props.accessibilityRole, 'radio');
    assert.equal(choice.props.accessibilityState.checked, false);
    assert.equal(choice.props.style[0].minWidth, 44);
    assert.equal(choice.props.style[0].minHeight, 44);
  }
  await weightPress(screen, 'Effort 7 of 10');
  await weightPress(screen, 'Effort 10 of 10');
  assert.equal(input(screen, 'Effort 7 of 10').props.accessibilityState.checked, false);
  assert.equal(input(screen, 'Effort 10 of 10').props.accessibilityState.checked, true);
  assert.match(renderedTrainingText(screen), /Effort 10\/10/);
  await weightPress(screen, 'Save workout');
  assert.equal(server.current.document.effort, 10);
  assert.equal(server.current.document.outcome, 'in_progress');
  assert.equal(server.current.document.results[0].groups[0].confirmed, false);
  await weightPress(screen, 'Finish session');
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.effort, 10);
  await act(() => screen.unmount());
  screen = await mountJournal(j);
  assert.match(renderedTrainingText(screen), /Effort 10\/10/);
  assert.equal(screen.root.findAllByProps({ accessibilityRole: 'radio' }).length, 0);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Clear effort' }).length, 0);
  await weightPress(screen, 'Edit log');
  await weightPress(screen, 'Effort 3 of 10');
  await weightPress(screen, 'Cancel');
  assert.match(renderedTrainingText(screen), /Effort 10\/10/);
  assert.equal(server.commands.length, 2);
  await weightPress(screen, 'Edit log');
  await weightPress(screen, 'Clear effort');
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.effort, null);
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[0].weight, 40);
  await act(() => screen.unmount());
  screen = await mountJournal(j);
  assert.match(renderedTrainingText(screen), /Not set/);
  assert.equal(server.commands.length, 3);
});

test('effort survives an interrupted save, and conflict recovery preserves the edited side', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const server = journalServer(j);
  let screen = await mountJournal(j);
  t.after(() => act(() => screen.unmount()));
  await weightPress(screen, 'Effort 8 of 10');
  server.lose();
  await weightPress(screen, 'Save workout');
  const pending = (await privateJournalDrafts.read('alice', j.id)).pending;
  assert.equal(pending.document.effort, 8);
  await act(() => screen.unmount());
  screen = await mountJournal(j);
  assert.equal(server.commands[1].operationId, pending.operationId);
  assert.equal(input(screen, 'Effort 8 of 10').props.accessibilityState.checked, true);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Local note');
  server.current.document.effort = 4;
  server.advance();
  await weightPress(screen, 'Save changes');
  assert.match(renderedTrainingText(screen), /Effort: 4\/10/);
  await weightPress(screen, 'Keep my edits on this version');
  assert.equal(input(screen, 'Effort 4 of 10').props.accessibilityState.checked, true);
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.effort, 4);
  assert.equal(server.current.document.notes, 'Local note');
  await weightPress(screen, 'Clear effort');
  server.current.document.effort = 9;
  server.advance();
  await weightPress(screen, 'Save changes');
  await weightPress(screen, 'Keep my edits on this version');
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.effort, null);
});

test('an unplanned workout records effort without adding exercise results', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { JournalHistory } = await import('../src/features/journal/JournalScreen.tsx');
  const j = journalFixture();
  j.snapshot = {
    ...j.snapshot,
    source: null,
    session: null,
    schemaVersion: null,
    acceptedAt: null,
    exercises: [],
  };
  j.document.results = [];
  const server = journalServer(j);
  const request = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    const response = (data) => ({ status: 200, json: async () => data });
    if (new URL(url).pathname === '/workout-journal')
      return response({ items: [], nextOffset: null });
    if (options.method === 'POST') {
      const cmd = JSON.parse(options.body);
      if (cmd.kind === 'begin') {
        assert.equal(cmd.source, null);
        return response({ id: cmd.operationId, journalId: j.id, revision: j.revision });
      }
    }
    return request(url, options);
  };
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(JournalHistory, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onBack() {},
      }),
    );
    await flush();
  });
  t.after(() => act(() => screen.unmount()));
  await weightPress(screen, 'Record unplanned workout');
  await weightPress(screen, 'Effort 5 of 10');
  await weightPress(screen, 'Finish session');
  assert.equal(server.current.document.effort, 5);
  assert.deepEqual(server.current.document.results, []);
  assert.equal(server.current.document.outcome, 'finished');
});

test('the effort scale wraps with accessible targets at 320 points and large text', async (t) => {
  globalThis.__fitquestSecure.clear();
  globalThis.__fitquestWidth = 320;
  globalThis.__fitquestFontScale = 2.2;
  const j = journalFixture();
  journalServer(j);
  const screen = await mountJournal(j);
  t.after(async () => {
    await act(() => screen.unmount());
    delete globalThis.__fitquestWidth;
    delete globalThis.__fitquestFontScale;
  });
  const rating = input(screen, 'Effort 10 of 10');
  assert.equal(rating.parent.props.style.flexWrap, 'wrap');
  assert.equal(rating.props.style[0].flexBasis, '30%');
  assert.equal(rating.props.style[0].minWidth, 44);
  assert.equal(rating.props.style[0].minHeight, 44);
  await weightPress(screen, 'Effort 10 of 10');
  assert.equal(input(screen, 'Effort 10 of 10').props.accessibilityState.checked, true);
  assert.equal(input(screen, 'Clear effort').props.disabled, false);
  await weightPress(screen, 'Clear effort');
  assert.match(renderedTrainingText(screen), /Not set/);
});

test('reviewing collapsed exercises reveals sets without writing and requires an explicit finish', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const server = journalServer(j);
  const screen = await mountJournal(j, { initialExercise: 1 });
  t.after(() => act(() => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat sets').props.accessibilityState.expanded, false);
  assert.equal(input(screen, 'Push-up · set 1 · Reps').props.value, '6');
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Finish session' }).length, 0);
  await weightPress(screen, 'Review all sets');
  assert.equal(server.commands.length, 0);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '40');
  await weightPress(screen, 'Finish session');
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[0].weight, 40);
  assert.equal(server.current.document.results[1].groups[0].reps, 6);
  assert(!Object.hasOwn(server.current.document, 'effort'));
});

test('the performed-date calendar preserves the original instant until a date is chosen', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.performedAt = '2026-10-04T12:00:00.000Z';
  const server = journalServer(j);
  const screen = await mountJournal(j);
  t.after(() => act(() => screen.unmount()));
  await weightPress(screen, 'Choose performed date');
  assert.equal(input(screen, 'Next month').props.disabled, true);
  await weightPress(screen, 'Close');
  assert.equal(server.commands.length, 0);
  assert.equal(input(screen, 'Performed date (YYYY-MM-DD)').props.value, '2026-10-04');
  await weightPress(screen, 'Choose performed date');
  await weightPress(screen, '2026-10-03');
  assert.equal(input(screen, 'Performed date (YYYY-MM-DD)').props.value, '2026-10-03');
  await weightPress(screen, 'Finish session');
  assert.equal(server.current.document.performedAt, null);
  assert.equal(server.current.document.performedDate, '2026-10-03');
});

test('history shows optional recorded distance from the list without fetching individual logs', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { JournalHistory } = await import('../src/features/journal/JournalScreen.tsx');
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push(new URL(url).pathname);
    assert.equal(options.headers['X-FitQuest-Run'], '1');
    return {
      status: 200,
      json: async () => ({
        items: [
          {
            id: randomUUID(),
            title: 'Run',
            outcome: 'finished',
            performedDate: foodDay,
            run: { unit: 'mi', distance: 2 },
          },
          { id: randomUUID(), title: 'Legacy run', outcome: 'completed', performedDate: foodDay },
        ],
        nextOffset: null,
      }),
    };
  };
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(JournalHistory, {
        userId: 'alice',
        accessToken: async () => 'synthetic',
        onBack() {},
      }),
    );
    await flush();
  });
  t.after(() => act(() => screen.unmount()));
  assert.deepEqual(calls, ['/workout-journal']);
  assert.equal(renderedTrainingText(screen).match(/2 mi/g)?.length, 1);
  assert.match(renderedTrainingText(screen), /Legacy run/);
});

test('swaps keep planned details in info and never seed the replacement with prescribed values', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const server = journalServer(j);
  const fetchJournal = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!String(url).endsWith('/progress')) return fetchJournal(url, options);
    return {
      status: 200,
      json: async () => ({
        truncated: false,
        workouts: [
          {
            performedDate: foodDay,
            performedAt: null,
            title: 'Practice',
            run: null,
            results: [
              {
                name: 'Leg press',
                mode: 'weighted_reps',
                basis: 'unspecified',
                sets: [{ sets: 1, reps: 10, weight: 90, unit: 'lb' }],
              },
            ],
          },
        ],
      }),
    };
  };
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Options for Dumbbell squat');
  await weightPress(screen, 'Swap exercise');
  await weightPress(screen, 'Leg press');
  await weightPress(screen, 'Use replacement');
  assert.match(renderedTrainingText(screen), /Swapped from Dumbbell squat/);
  assert.match(await exerciseInfoText(screen, 'Leg press'), /3 × 8 at 40 lb/);
  assert.equal(input(screen, 'Leg press · set 1 · Weight (lb)').props.value, '');
  assert.equal(input(screen, 'Leg press · set 1 · Reps').props.value, '');
  await journalEdit(screen, 'Leg press · set 1 · Weight (lb)', '100');
  await journalEdit(screen, 'Leg press · set 1 · Reps', '9');
  await weightPress(screen, 'Finish session');
  const result = server.current.document.results[0];
  assert.equal(result.name, 'Dumbbell squat');
  assert.deepEqual(result.swap, { name: 'Leg press' });
  assert.deepEqual(
    result.groups.map((g) => [g.weight, g.reps, g.confirmed]),
    [
      [100, 9, true],
      [null, null, false],
      [null, null, false],
    ],
  );
  assert.deepEqual(server.current.snapshot, j.snapshot);
});

test('finished workout corrections move sets or split a superset without reopening or losing notes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.version = 2;
  j.document.outcome = 'finished';
  for (const [i, row] of j.document.results.entries()) {
    row.notes = i === 0 ? 'Used the machine' : '';
    Object.assign(row.groups[0], {
      sets: 1,
      confirmed: i < 2,
      reps: i < 2 ? 10 : null,
      weight: i === 0 ? 45 : null,
    });
    if (i < 2) j.snapshot.exercises[i].name = row.name = 'A' + (i + 1) + '. ' + row.name;
  }
  const server = journalServer(j);
  let screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Edit log');
  await weightPress(screen, 'Options for A1. Dumbbell squat');
  await weightPress(screen, 'Swap exercise');
  await journalEdit(screen, 'Replacement exercise', 'Leg press');
  await weightPress(screen, 'Move existing entries');
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.outcome, 'finished');
  assert.deepEqual(server.current.document.results[0], {
    ...j.document.results[0],
    swap: { name: 'Leg press' },
  });
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  assert.equal(input(screen, 'Leg press · set 1 · Weight (lb)').props.value, '45');
  await weightPress(screen, 'Edit log');
  await weightPress(screen, 'Options for A2. Push-up');
  await weightPress(screen, 'Swap exercise');
  await journalEdit(screen, 'Replacement exercise', 'Incline push-up');
  await weightPress(screen, 'Keep entries and start new');
  assert.equal(input(screen, 'Incline push-up · set 1 · Reps').props.value, '');
  await journalEdit(screen, 'Incline push-up · set 1 · Reps', '6');
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.outcome, 'finished');
  assert.deepEqual(server.current.document.results[1], j.document.results[1]);
  const split = server.current.document.results[2];
  assert.deepEqual(split.swap, {
    name: 'Incline push-up',
    from: j.document.results[1].id,
  });
  assert.equal(split.groups[0].reps, 6);
  assert.equal(split.groups[0].confirmed, true);
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  const card = screen.root.findByProps({ testID: 'Superset card' });
  assert.equal(input({ root: card }, 'Incline push-up · set 1 · Reps').props.value, '6');
  assert.equal(input({ root: card }, 'A2. Push-up · set 1 · Reps').props.value, '10');
  assert.equal(input({ root: card }, 'Leg press · set 1 · Weight (lb)').props.value, '45');
  assert.deepEqual(server.current.snapshot, j.snapshot);
});

test('run-only journal uses Account distance units, keeps the date and stored run stable, and drops redundant completion', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { DistanceUnitsProvider, DistanceUnitSetting } =
    await import('../src/features/account/DistanceUnitPreference.tsx');
  const { distancePreferenceCache } =
    await import('../src/features/account/productDraftStorage.ts');
  const j = journalFixture();
  j.document.title = 'Easy run';
  j.document.performedAt = '2026-10-05T02:30:00.000Z';
  j.document.timeZone = 'America/New_York';
  j.snapshot.workoutMarkdown = 'Keep the effort easy.';
  j.snapshot.exercises = [
    {
      ...j.snapshot.exercises[2],
      name: 'Easy run',
      prescription: '2 miles. Keep the effort easy.',
    },
  ];
  j.document.results = [{ ...j.document.results[2], name: 'Easy run', completed: false }];
  j.document.run = {
    distance: 2,
    unit: 'mi',
    elapsedSeconds: 1200,
    recorded: false,
  };
  j.document.version = 2;
  j.document.results[0].notes = '';
  j.document.results[0].groups[0].confirmed = false;
  const server = journalServer(j);
  const originalZone = Intl.DateTimeFormat.prototype.resolvedOptions;
  t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () {
    return { ...originalZone.call(this), timeZone: 'Asia/Tokyo' };
  });
  let screen;
  function Show({ settings = false }) {
    return React.createElement(
      DistanceUnitsProvider,
      { key: 'alice', userId: 'alice' },
      settings
        ? React.createElement(DistanceUnitSetting)
        : React.createElement(JournalScreen, {
            userId: 'alice',
            journalId: j.id,
            accessToken: async () => 'alice-token',
            onBack: () => {},
          }),
    );
  }
  await act(async () => {
    screen = TestRenderer.create(React.createElement(Show, { settings: true }));
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    press(screen, 'Kilometers (km)');
    await flush();
  });
  assert.equal(await distancePreferenceCache.read('alice'), 'km');
  assert.equal(await distancePreferenceCache.read('bob'), null);
  await act(async () => {
    screen.update(React.createElement(Show));
    await flush();
    await flush();
  });
  const date = input(screen, 'Performed date (YYYY-MM-DD)');
  assert.equal(date.props.value, '2026-10-05');
  assert.equal(input(screen, 'Run distance in kilometers').props.value, '3.219');
  assert.match(renderedTrainingText(screen), /Average pace\s+6:13 \/km/);
  assert.match(renderedTrainingText(screen), /Easy run\nⓘ\nTarget · 3\.219 km\nPerformed date/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Completed Easy run' }).length, 0);
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Run summary|Session details|Performed time zone|Saved outcome/,
  );
  const info = await exerciseInfoText(screen, 'Easy run');
  assert.match(info, /Keep the effort easy/);
  assert.match(info, /Previously marked incomplete/);
  assert.equal(server.commands.length, 0);
  await weightPress(screen, 'Effort 6 of 10');
  await journalEdit(screen, 'Elapsed minutes', '21');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.deepEqual(server.current.document.run, {
    distance: 2,
    unit: 'mi',
    elapsedSeconds: 1260,
    recorded: true,
  });
  assert.equal(server.current.document.performedDate, '2026-10-04');
  assert.equal(server.current.document.results[0].completed, false);
  assert.equal(server.current.document.performedAt, j.document.performedAt);
  assert.equal(server.current.document.effort, 6);
  assert.match(renderedTrainingText(screen), /Effort 6\/10/);
  assert.match(renderedTrainingText(screen), /3\.219 km · 21:00 · 6:31 \/km/);
  assert.match(renderedTrainingText(screen), /Target · 3\.219 km/);
  await weightPress(screen, 'Edit log');
  assert.equal(server.commands.length, 1);
  await journalEdit(screen, 'Elapsed minutes', '22');
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.run.elapsedSeconds, 1320);
  assert.equal(server.current.document.run.recorded, true);
  assert.equal(server.current.document.effort, 6);
  assert.equal(server.current.document.outcome, 'finished');
  await weightPress(screen, 'Edit log');
  assert.match(renderedTrainingText(screen), /Target · 3\.219 km/);
  assert.equal(input(screen, 'Run distance in kilometers').props.value, '3.219');
});

test('workout history localizes UTC instants while keeping manually selected days stable', async (t) => {
  const { JournalHistory } = await import('../src/features/journal/JournalScreen.tsx');
  globalThis.__fitquestSecure.clear();
  const options = Intl.DateTimeFormat.prototype.resolvedOptions;
  let zone = 'America/New_York';
  t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () {
    return { ...options.call(this), timeZone: zone };
  });
  let reads = 0;
  const instant = '2026-10-05T02:30:00.000Z';
  globalThis.fetch = async (url, request) => {
    assert.equal(request.method, 'GET');
    if (!String(url).includes('/workout-journal')) return { status: 200, json: async () => ({}) };
    reads++;
    const entry = {
      performedDate: '2026-10-04',
      revision: 1,
      outcome: 'finished',
      updatedAt: instant,
    };
    return {
      status: 200,
      json: async () => ({
        items: [
          {
            ...entry,
            id: randomUUID(),
            title: 'Automatic run',
            performedAt: instant,
          },
          { ...entry, id: randomUUID(), title: 'Manual day' },
        ],
        nextOffset: null,
      }),
    };
  };
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(JournalHistory, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onBack: () => {},
      }),
    );
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.ok(input(screen, 'Open Automatic run · 2026-10-04'));
  zone = 'Asia/Tokyo';
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  assert.ok(input(screen, 'Open Automatic run · 2026-10-05'));
  assert.ok(input(screen, 'Open Manual day · 2026-10-04'));
  assert.equal(reads, 1);
});

test('mixed run journal keeps strength, band walks and manually added activity controls', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.title = 'Trail run + strength';
  j.document.results[2].name = j.snapshot.exercises[2].name = 'Lateral band walks';
  const run = {
    ...j.document.results[2],
    id: randomUUID(),
    name: 'Walk/jog intervals',
  };
  j.document.results.push(run);
  j.snapshot.exercises.push({
    ...j.snapshot.exercises[2],
    id: run.id,
    name: run.name,
    prescription: '6 rounds: run 2 minutes, walk 1 minute.',
  });
  const cooldown = { ...run, id: randomUUID(), name: 'Cool-down jog' };
  j.document.results.push(cooldown);
  j.snapshot.exercises.push({
    ...j.snapshot.exercises[2],
    id: cooldown.id,
    name: cooldown.name,
    prescription: 'Jog easy for 8 minutes.',
  });
  const untimed = { ...run, id: randomUUID(), name: 'Recovery jog' };
  j.document.results.push(untimed);
  j.snapshot.exercises.push({
    ...j.snapshot.exercises[2],
    id: untimed.id,
    name: untimed.name,
    prescription: 'Jog very gently until breathing settles.',
  });
  const server = journalServer(j);
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Run distance in miles').props.value, '');
  assert.match(
    renderedTrainingText(screen),
    /Run summary\nWalk\/jog intervals\nTarget · 6 × \(2 min run \+ 1 min walk\)\nCool-down jog\nTarget · 8 min\nDistance/,
  );
  assert.equal(server.commands.length, 0);
  assert.ok(input(screen, 'Dumbbell squat · set 1 · Weight (lb)'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Effort 7 of 10' }).length, 1);
  assert.ok(input(screen, 'Completed Lateral band walks'));
  assert.doesNotMatch(renderedTrainingText(screen), /Recovery jog|Jog very gently/);
  assert.match(await exerciseInfoText(screen, j.document.title), /Jog very gently/);
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Completed Walk/jog intervals',
    }).length,
    0,
  );
  await act(async () => press(screen, 'Add activity'));
  await journalEdit(screen, 'Activity name', 'Run');
  await act(async () => press(screen, 'Add named activity'));
  assert.ok(input(screen, 'Options for Run'));
  assert.equal(renderedTrainingText(screen).match(/Target ·/g).length, 2);
});

test('workout and journal cards summarize explicit objective doses and preserve full prescriptions in info', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { WorkoutContent } = await import('../src/features/training/WorkoutContent.tsx');
  const commonHint = {
    version: 1,
    setCount: null,
    reps: null,
    load: null,
    description: null,
  };
  const examples = [
    {
      exercise: 'Long easy run',
      prescription: 'Run 2 miles at conversational pace, no fast finishing.',
      expected: '2 miles',
      logging: { ...commonHint, setCount: 1 },
    },
    {
      exercise: 'Recovery jog',
      prescription: '2 easy miles. Keep the stride relaxed.',
      expected: '2 miles',
    },
    {
      exercise: 'Front plank',
      prescription: '3 × 30–45 s; rest 60 seconds and keep ribs down.',
      expected: '3 × 30–45 sec',
    },
    {
      exercise: 'Side plank',
      prescription: '3 sets of 30–45 seconds per side, rest as needed.',
      expected: '3 × 30–45 sec per side',
    },
    {
      exercise: 'Crab reach',
      prescription: '2 rounds of 5–8 per side; pause 2 seconds at each reach.',
      expected: '2 × 5–8 per side',
    },
    {
      exercise: 'Run / walk intervals',
      prescription: '6 rounds: run 200 m at RPE 7, then walk 100 m for recovery.',
      expected: '6 × 200 m',
      runTarget: '6 × (200 m run + 100 m walk)',
    },
    {
      exercise: 'Loaded carry',
      prescription: '3 × 20 meters. Walk tall.',
      expected: '3 × 20 meters · 25 lbs per dumbbell',
      logging: {
        ...commonHint,
        setCount: 3,
        reps: { min: 20, max: 20 },
        load: { min: 25, max: 25, unit: 'lb', basis: 'per_dumbbell' },
      },
    },
    {
      exercise: 'Split squat',
      prescription: '3 × 8 per side; rest 30 sec between sides.',
      target: null,
      expected: '3 × 8 per side',
      loggingMode: 'reps',
      logging: { ...commonHint, setCount: 3, reps: { min: 8, max: 8 } },
    },
    {
      exercise: 'Tempo work',
      prescription: '10 min/mile if comfortable. Rest 90 seconds afterward.',
      expected: 'See exercise details',
    },
    {
      exercise: 'Balance practice',
      prescription: '10–20 min · Practice gentle reaches with control.',
      expected: 'See exercise details',
    },
    {
      exercise: 'Steady walk',
      prescription: 'Minutes 10–20: Walk 2 km, then stretch.',
      expected: '1.243 mi',
    },
    {
      exercise: 'Easy trail run',
      prescription: 'Run easy for 2 miles. Walk hills if needed.',
      expected: '2 miles',
    },
    { exercise: 'Box squat', prescription: '3 × 8', expected: '3 × 8' },
    {
      exercise: 'Bird dog',
      prescription: '3 sets of 10; hold steady.',
      expected: '3 × 10',
    },
    {
      exercise: 'Farmer hold',
      prescription: 'Hold for 30 sec.',
      expected: '3 × 30 sec',
      logging: { ...commonHint, setCount: 3 },
    },
    {
      exercise: 'Quick feet',
      prescription: '3 × 30 sec work, 15 sec rest.',
      expected: '3 × 30 sec',
    },
    {
      exercise: 'Rest break',
      prescription: '60 sec rest before starting.',
      expected: 'See exercise details',
    },
    {
      exercise: 'Cadence practice',
      prescription: '3 × 8 km/h while relaxed.',
      expected: 'See exercise details',
    },
    {
      exercise: 'Long ride',
      prescription: '1 hour 10 minutes on rolling roads.',
      expected: '1 hr 10 min',
    },
    {
      exercise: 'Long run',
      prescription: 'Cover 2 miles at a conversational pace.',
      expected: '2 miles',
    },
    {
      exercise: 'Steady run',
      prescription: 'At conversational effort, cover 2 miles.',
      target: { kind: 'distance', value: 2, unit: 'mi', max: null, side: null },
      expected: '2 miles',
    },
    {
      exercise: 'Single-leg hold',
      prescription: 'On each leg, hold for 30–45 seconds.',
      target: { kind: 'duration', value: 30, max: 45, unit: 'sec', side: 'leg' },
      logging: { ...commonHint, setCount: 3 },
      expected: '3 × 30–45 sec per leg',
    },
    {
      exercise: 'Run intervals',
      prescription: 'Alternate 2 minutes running with 1 minute walking for 6 rounds.',
      target: {
        kind: 'run_walk',
        rounds: 6,
        run: { value: 2, unit: 'min', max: null },
        walk: { value: 1, unit: 'min', max: null },
      },
      expected: '6 × (2 min run + 1 min walk)',
    },
  ];
  const rows = examples.map(({ expected, runTarget, ...row }) => ({
    loggingMode: 'completion',
    ...row,
  }));
  let workout;
  await act(async () => {
    workout = TestRenderer.create(
      React.createElement(WorkoutContent, { session: { exercises: rows } }),
    );
  });
  t.after(async () => act(async () => workout.unmount()));
  const j = journalFixture();
  j.snapshot.exercises = rows.map((row, position) => ({
    id: randomUUID(),
    position,
    name: row.exercise,
    prescription: row.prescription,
    ...(row.target === undefined ? {} : { target: row.target }),
    mode: row.loggingMode,
    ...(row.logging ? { logging: row.logging } : {}),
  }));
  j.document.results = j.snapshot.exercises.map((row) => ({
    id: row.id,
    name: row.name,
    mode: row.mode,
    groups: [{ ...j.document.results[0].groups[0], id: randomUUID() }],
    completed: null,
    removed: false,
  }));
  const server = journalServer(j);
  const journal = await mountJournal(j);
  t.after(async () => act(async () => journal.unmount()));
  const runNames = new Set([
    'Long easy run',
    'Long run',
    'Steady run',
    'Run intervals',
    'Recovery jog',
    'Run / walk intervals',
    'Easy trail run',
  ]);
  for (const screen of [workout, journal]) {
    const visible = renderedTrainingText(screen);
    for (const { exercise, prescription, expected, runTarget } of examples) {
      const cardLines = visible.split('\n');
      const start = cardLines.indexOf(exercise);
      const dose =
        screen === journal && runNames.has(exercise)
          ? `Target · ${runTarget ?? expected}`
          : expected;
      assert(start >= 0, exercise);
      assert(cardLines.slice(start + 1, start + 5).includes(dose), `${exercise}: ${dose}`);
      if (prescription !== expected) assert(!visible.includes(prescription));
    }
    for (const scenario of [examples[2], examples[8]]) {
      assert((await exerciseInfoText(screen, scenario.exercise)).includes(scenario.prescription));
    }
    for (const scenario of [examples[0], examples[5], examples.at(-4), examples.at(-3)]) {
      assert(
        (
          await exerciseInfoText(screen, screen === journal ? j.document.title : scenario.exercise)
        ).includes(scenario.prescription),
      );
    }
  }
  assert.equal(server.commands.length, 0);
});

test('explicit adjacent supersets each share a card in workout and journal while keeping independent set tables', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { WorkoutContent } = await import('../src/features/training/WorkoutContent.tsx');
  const j = journalFixture();
  const names = [
    'A1. Dumbbell squat',
    'A2) Dumbbell press',
    'B1: Cable row',
    'B2 · Cable curl',
    'C1. Step-up',
  ];
  const prescriptions = [
    '3 × 8 at 40 lb',
    '2 × 10 at 20 lb',
    '2 × 12 at 30 lb',
    '2 × 12 at 10 lb',
    '2 × 8',
  ];
  const rows = names.map((name, position) => ({
    id: randomUUID(),
    position,
    name,
    prescription: prescriptions[position],
    mode: 'weighted_reps',
  }));
  j.snapshot.exercises = rows;
  j.document.results = rows.map(({ id, name, mode }) => ({
    ...structuredClone(j.document.results[0]),
    id,
    name,
    mode,
  }));
  const server = journalServer(j);
  let workout;
  await act(async () => {
    workout = TestRenderer.create(
      React.createElement(WorkoutContent, {
        session: {
          exercises: rows.map(({ name, prescription, mode }) => ({
            exercise: name,
            prescription,
            loggingMode: mode,
          })),
        },
      }),
    );
  });
  const journal = await mountJournal(j);
  t.after(async () =>
    act(async () => {
      workout.unmount();
      journal.unmount();
    }),
  );
  for (const screen of [workout, journal]) {
    const cards = screen.root.findAllByProps({ testID: 'Superset card' });
    assert.equal(cards.length, 2);
    const cardText = (card) =>
      card
        .findAllByType('Text')
        .map((node) => node.props.children)
        .flat()
        .join(' ');
    assert.match(cardText(cards[0]), /Superset A.*A1 · Dumbbell squat.*A2 · Dumbbell press/);
    assert.match(cardText(cards[1]), /Superset B.*B1 · Cable row.*B2 · Cable curl/);
    assert.match(renderedTrainingText(screen), /C1. Step-up/);
  }
  const open = [];
  await act(async () => {
    workout.update(
      React.createElement(WorkoutContent, {
        session: {
          exercises: rows.map(({ name, prescription, mode }) => ({
            exercise: name,
            prescription,
            loggingMode: mode,
          })),
        },
        onExercise: (index) => open.push(index),
      }),
    );
  });
  assert.equal(workout.root.findAllByProps({ testID: 'Superset card' }).length, 2);
  press(workout, 'Open B2 · Cable curl in workout log');
  assert.deepEqual(open, [3]);
  const [card] = journal.root.findAllByProps({ testID: 'Superset card' });
  assert.ok(input({ root: card }, `${names[0]} · set 3 · Reps`));
  assert.ok(input({ root: card }, `${names[1]} · set 2 · Weight (lb)`));
  assert.equal(server.commands.length, 0);
  await weightPress(journal, 'Effort 7 of 10');
  await journalEdit(journal, `${names[0]} · set 1 · Reps`, '7');
  await journalEdit(journal, `${names[1]} · set 1 · Weight (lb)`, '25');
  await act(async () => {
    press(journal, 'Finish session');
    await flush();
    await flush();
  });
  const [squat, pressResult] = server.current.document.results;
  assert.equal(server.current.document.effort, 7);
  assert.equal(squat.id, rows[0].id);
  assert.equal(pressResult.id, rows[1].id);
  assert.deepEqual(
    squat.groups.map(({ reps, weight }) => [reps, weight]),
    [
      [7, 40],
      [8, 40],
      [8, 40],
    ],
  );
  assert.deepEqual(
    pressResult.groups.map(({ reps, weight }) => [reps, weight]),
    [
      [10, 25],
      [10, 20],
    ],
  );
});

test('saved superset logs independent sets through autosave, reopen and Finish while retaining original completion', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const original = j.document.results[0],
    snapshot = j.snapshot.exercises[0];
  original.name = snapshot.name = '10–20 min · Superset A — row + press';
  original.mode = snapshot.mode = 'completion';
  original.completed = true;
  snapshot.prescription =
    '2 rounds: 10 rows per side at 15 lb, then 8 presses at 10 lb. Tip: brace gently.';
  const server = journalServer(j);
  let screen = await mountJournal(j);
  assert.doesNotMatch(renderedTrainingText(screen), /10–20 min|brace gently/);
  assert.match(await exerciseInfoText(screen, original.name), /brace gently/);
  await act(async () => press(screen, 'Log individual exercises'));
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: `Completed ${original.name}`,
    }).length,
    0,
  );
  await act(async () => press(screen, `Add notes for ${original.name}`));
  await journalEdit(screen, `Notes for ${original.name}`, 'Saved original note');
  await act(async () => press(screen, `Options for ${original.name}`));
  await act(async () => press(screen, `${original.name}: Weight and reps`));
  assert.equal(input(screen, `${original.name} · set 1 · Reps`).props.value, '');
  assert.equal(input(screen, `Notes for ${original.name}`).props.value, 'Saved original note');
  await act(async () => press(screen, `Options for ${original.name}`));
  await act(async () => press(screen, `${original.name}: Completion only`));
  const row = 'Superset 1 · 1 · row',
    pressName = 'Superset 1 · 2 · press';
  const [card] = screen.root.findAllByProps({ testID: 'Superset card' });
  assert.ok(input({ root: card }, `${row} · set 1 · Reps`));
  assert.ok(input({ root: card }, `${pressName} · set 1 · Weight (lb)`));
  assert.equal(input(screen, `${row} · set 2 · Weight (lb)`).props.value, '15');
  assert.equal(input(screen, `${pressName} · set 2 · Weight (lb)`).props.value, '10');
  await journalEdit(screen, `${row} · set 1 · Reps`, '9');
  await journalEdit(screen, `${pressName} · set 1 · Weight (lb)`, '12');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  const saved = server.current.document.results.filter((r) => r.name.startsWith('Superset 1 ·'));
  assert.equal(saved.length, 2);
  assert.equal(saved[0].groups[0].weight, null);
  assert.equal(saved[1].groups[0].reps, null);
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Log individual exercises',
    }).length,
    0,
  );
  assert.equal(input(screen, `${row} · set 1 · Reps`).props.value, '9');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  const finished = server.current.document.results;
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(finished.find((r) => r.id === original.id).completed, true);
  assert.equal(finished.find((r) => r.id === original.id).notes, 'Saved original note');
  assert.deepEqual(
    finished.filter((r) => saved.some((row) => row.id === r.id)).map((r) => r.groups[0].weight),
    [15, 12],
  );
  assert.deepEqual(server.current.snapshot, j.snapshot);
});

test('ambiguous saved superset opens an inline blank strength editor and never treats minutes as reps', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.results[0].name = j.snapshot.exercises[0].name = 'Mixed superset (10–20 min)';
  j.document.results[0].mode = j.snapshot.exercises[0].mode = 'completion';
  j.snapshot.exercises[0].prescription = '3 rounds: 2 minutes movement then 3 minutes rest.';
  const server = journalServer(j);
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.doesNotMatch(renderedTrainingText(screen), /10–20 min|3 minutes rest/);
  await act(async () => press(screen, 'Log individual exercises'));
  await journalEdit(screen, 'Exercise name', 'Example lift');
  await act(async () => press(screen, 'Add strength exercise'));
  assert.match(renderedTrainingText(screen), /Example lift\n[\s\S]*No target set/);
  assert.equal(input(screen, 'Example lift · set 1 · Reps').props.value, '');
  assert.equal(input(screen, 'Example lift · set 1 · Weight (lb)').props.value, '');
  assert.equal(server.commands.length, 0);
});

test('journal uses blue editable recommendations, compact set controls and Finish recording without confirmation checkboxes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '40');
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Reps').props.value, '8');
  assert(!text(screen).includes('Push-up · set 1 · Weight'));
  assert.equal(server.commands.length, 0);
  for (const [field, value] of [
    ['Weight (lb)', '0'],
    ['Reps', '8'],
  ])
    await journalEdit(screen, 'Dumbbell squat · set 1 · ' + field, value);
  await act(async () => press(screen, 'Add set for Dumbbell squat'));
  for (const [field, value] of [
    ['Weight (lb)', '35'],
    ['Reps', '6'],
  ])
    await journalEdit(screen, 'Dumbbell squat · set 4 · ' + field, value);
  await act(async () => press(screen, 'Options for Dumbbell squat'));
  await act(async () => press(screen, 'Dumbbell squat: Completion only'));
  assert(input(screen, 'Completed Dumbbell squat'));
  await act(async () => press(screen, 'Options for Dumbbell squat'));
  await act(async () => press(screen, 'Dumbbell squat: Weight and reps'));
  await act(async () => press(screen, 'Subtract set for Dumbbell squat'));
  await act(async () => press(screen, 'Add set for Dumbbell squat'));
  assert.equal(input(screen, 'Dumbbell squat · set 4 · Reps').props.value, '6');
  await journalEdit(
    screen,
    'Notes for your coach · Optional',
    'Changed final set. Synthetic note.',
  );
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '0');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[0].weight, 0);
  assert.equal(server.current.document.results[0].groups[3].reps, 6);
  assert.equal(server.current.document.results[0].groups[1].confirmed, true);
  assert.equal(server.current.document.results[0].groups[1].weight, 40);
  assert.equal(server.current.document.results[1].groups[0].reps, 6);
  assert.equal(server.current.document.results[2].completed, null);
});

test('saved nullable hints prefill blue editable ranges, seed v2 rows and keep prescription text exclusively in the popup', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.version = 2;
  for (const r of j.document.results) {
    r.notes = '';
    for (const g of r.groups) Object.assign(g, { sets: 1, confirmed: false });
  }
  const prescription = 'Sets: 3; Reps: 8–12; Load: 20 lb per hand; rest 60 seconds.';
  Object.assign(j.snapshot.exercises[0], {
    prescription,
    logging: {
      version: 1,
      setCount: null,
      reps: null,
      load: null,
      description: null,
    },
  });
  const server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Reps').props.value, '8–12');
  const weight = input(screen, 'Dumbbell squat · set 1 · Per hand (lb)');
  assert.equal(weight.props.value, '20');
  assert.equal(weight.props.editable, true);
  assert.equal(weight.props.selectTextOnFocus, true);
  const { colors } = await import('../src/components/Design.tsx');
  assert(weight.props.style.some((s) => s?.color === colors.action));
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Confirm set 1 for Dumbbell squat',
    }).length,
    0,
  );
  assert(!renderedTrainingText(screen).includes(prescription));
  assert((await exerciseInfoText(screen, 'Dumbbell squat')).includes(prescription));
  assert(!renderedTrainingText(screen).includes(prescription));
  await journalEdit(screen, 'Dumbbell squat · set 1 · Per hand (lb)', '25');
  assert.equal(
    input(screen, 'Dumbbell squat · set 1 · Per hand (lb)').props.selectTextOnFocus,
    false,
  );
  assert.equal(server.commands.length, 0);
});

test('Finish retains recommended ranges until specific values or deliberate blanks resolve them, without inventing unknown load', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.snapshot.exercises[0].prescription = '3 sets of 8–10 reps; RPE 7.';
  const server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '8–10');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'in_progress');
  assert.match(text(screen), /Finish pending/);
  assert.match(text(screen), /Enter one number for each range or clear the field to skip it/);
  await journalEdit(screen, 'Dumbbell squat · set 1 · Reps', '9');
  await journalEdit(screen, 'Dumbbell squat · set 2 · Reps', '');
  await act(async () => {
    press(screen, 'Subtract set for Dumbbell squat');
    await flush();
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  const groups = server.current.document.results[0].groups;
  assert.equal(groups[0].reps, 9);
  assert.equal(groups[0].weight, null);
  assert.equal(groups[0].confirmed, true);
  assert.equal(groups[1].reps, null);
  assert.equal(groups[1].confirmed, false);
  assert(groups[2].removed);
});

test('finished journal edits stay local until Save, and Cancel restores the whole log', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const server = journalServer(j);
  let screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Finish session');
  const saved = structuredClone(server.current.document);
  const hidden = [
    'Reopen session',
    'Add activity',
    'Add notes for Dumbbell squat',
    'Options for Dumbbell squat',
    'Add set for Dumbbell squat',
    'Subtract set for Dumbbell squat',
    'Save changes',
    'Cancel',
  ];
  for (const accessibilityLabel of hidden)
    assert.equal(screen.root.findAllByProps({ accessibilityLabel }).length, 0, accessibilityLabel);
  await weightPress(screen, 'Edit log');
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '50');
  await weightPress(screen, 'Add set for Dumbbell squat');
  await weightPress(screen, 'Add notes for Dumbbell squat');
  await journalEdit(screen, 'Notes for Dumbbell squat', 'A correction');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    for (const listener of globalThis.__fitquestAppStateListeners) listener('background');
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  assert.equal(server.commands.length, 1);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.editable, true);
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '50');
  await weightPress(screen, 'Cancel');
  assert.equal(server.commands.length, 1);
  assert.deepEqual(server.current.document, saved);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '40');
  assert.doesNotMatch(renderedTrainingText(screen), /A correction/);
  await weightPress(screen, 'Edit log');
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '55');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Another correction');
  await weightPress(screen, 'Save changes');
  assert.equal(server.commands.length, 2);
  assert.equal(server.current.document.results[0].groups[0].weight, 55);
  assert.equal(server.current.document.results[0].groups.length, 3);
  assert.equal(server.current.document.notes, 'Another correction');
  assert.equal(server.current.document.outcome, 'finished');
  assert.ok(input(screen, 'Edit log'));
});

test('editing a finished recorded set updates its actual values without a confirmation checkbox', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  await act(async () => press(screen, 'Edit log'));
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '25');
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[0].weight, 25);
  assert.equal(server.current.document.results[0].groups[0].confirmed, true);
});

test('clearing a recommended value survives idle save, relaunch and Finish without restoring the recommendation', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Keep deliberate blank');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '');
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.results[0].groups[0].weight, null);
  assert.equal(server.current.document.results[0].groups[0].reps, 8);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '');
});

test('clearing all values on a finished set removes its actual report without row unit controls', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  await act(async () => press(screen, 'Edit log'));
  assert(
    !screen.root.findAllByProps({
      accessibilityLabel: 'Change weight unit for Dumbbell squat set 1',
    }).length,
  );
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.results[0].groups[0].unit, 'lb');
  assert.equal(server.current.document.results[0].groups[0].weight, 40);
  assert.equal(server.current.document.results[0].groups[0].confirmed, true);
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '');
  await journalEdit(screen, 'Dumbbell squat · set 1 · Reps', '');
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  const g = server.current.document.results[0].groups[0];
  assert.equal(g.weight, null);
  assert.equal(g.reps, null);
  assert.equal(g.confirmed, false);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '');
});

test('editing a finished old one-row log keeps the actuals blank and preserves the outcome', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.version = 2;
  j.document.outcome = 'finished';
  for (const r of j.document.results) {
    r.notes = '';
    for (const g of r.groups) Object.assign(g, { sets: 1, confirmed: false });
  }
  const server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Dumbbell squat · set 3 · Reps',
    }).length,
    0,
  );
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '');
  await weightPress(screen, 'Edit log');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '');
  assert.equal(server.commands.length, 0);
  assert.equal(server.current.document.outcome, 'finished');
  assert(server.current.document.results[0].groups.every((g) => !g.confirmed));
});

test('journal exercise notes expand on request, restore automatically and save with sets; info popup retains the full source', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Notes for Dumbbell squat',
    }).length,
    0,
  );
  await act(async () => press(screen, 'Add notes for Dumbbell squat'));
  await journalEdit(
    screen,
    'Notes for Dumbbell squat',
    'Synthetic technique note; not proof of performed sets.',
  );
  await act(async () => press(screen, 'Information for Dumbbell squat'));
  let popup = screen.root.findAllByType('Modal').find((n) => n.props.visible);
  assert(popup);
  assert.equal(popup.props.transparent, true);
  assert.match(text(screen), /3 × 8 at 40 lb; rest 90 seconds/);
  await act(async () => popup.props.onRequestClose());
  assert(!screen.root.findAllByType('Modal').some((n) => n.props.visible));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
    await flush();
  });
  assert.equal(server.commands.length, 1);
  assert.equal(
    server.current.document.results[0].notes,
    'Synthetic technique note; not proof of performed sets.',
  );
  assert.equal(server.current.document.results[0].groups[0].weight, null);
  await act(async () => screen.unmount());
  screen = await mountJournal(server.current);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(
    input(screen, 'Notes for Dumbbell squat').props.value,
    'Synthetic technique note; not proof of performed sets.',
  );
});

test('journal lost responses retain the same pending operation; conflicts require explicit reapply without losing corrections', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Keep this correction');
  server.lose();
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
  });
  assert(input(screen, 'Retry saved request'));
  const op = server.commands[0].operationId;
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  // Relaunch makes one bounded reconciliation attempt with the same operation.
  assert.equal(server.commands[1].operationId, op);
  assert.equal(server.current.revision, 2);
  await journalEdit(screen, 'Notes for your coach · Optional', 'New local correction');
  server.advance();
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  assert(input(screen, 'Keep my edits on this version'));
  assert.equal(
    input(screen, 'Notes for your coach · Optional').props.value,
    'New local correction',
  );
  await act(async () => press(screen, 'Keep my edits on this version'));
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.notes, 'New local correction');
  assert.equal(server.current.revision, 4);
});

test('journal rapid raw edits restore by semantic source after navigation, including incomplete numbers', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  await act(async () => {
    input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.onChangeText('12.');
    input(screen, 'Dumbbell squat · set 1 · Reps').props.onChangeText('8');
    input(screen, 'Notes for your coach · Optional').props.onChangeText('Immediately leaving');
    screen.unmount();
    await flush();
  });
  const s = j.snapshot.source;
  screen = await mountJournal(j, {
    journalId: undefined,
    source: {
      date: s.date,
      sessionIndex: s.sessionIndex,
      revision: s.revision,
      planId: s.planId,
    },
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '12.');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '8');
  assert.equal(input(screen, 'Notes for your coach · Optional').props.value, 'Immediately leaving');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.length, 1);
  assert.equal(server.current.document.results[0].groups[0].weight, null);
  assert.equal(server.current.document.results[0].groups[0].confirmed, false);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '12.');
});

test('journal idle autosave keeps newer edits editable while the first response is delayed', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let release,
    started = false;
  const gate = new Promise((r) => {
    release = r;
  });
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST' && !started) {
      started = true;
      await gate;
    }
    return base(url, options);
  };
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await journalEdit(screen, 'Notes for your coach · Optional', 'First');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(started, true);
  assert.equal(input(screen, 'Notes for your coach · Optional').props.editable, true);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Newer edit');
  await act(async () => {
    release();
    await flush();
    await flush();
  });
  assert.equal(input(screen, 'Notes for your coach · Optional').props.value, 'Newer edit');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
    await flush();
  });
  assert.equal(server.current.document.notes, 'Newer edit');
  assert.equal(server.commands.length, 2);
  assert.equal(server.commands[1].expectedRevision, 2);
});

test('journal Finish queues the latest edits behind an in-flight autosave and records visible exact recommendations', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let release,
    held = false;
  const gate = new Promise((r) => (release = r));
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST' && !held) {
      held = true;
      await gate;
    }
    return base(url, options);
  };
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await journalEdit(screen, 'Notes for your coach · Optional', 'Earlier note');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert(held);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Latest note before Finish');
  await act(async () => press(screen, 'Finish session'));
  assert.match(text(screen), /Finish pending/);
  await act(async () => {
    release();
    await flush();
    await flush();
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.notes, 'Latest note before Finish');
  assert.equal(server.commands.length, 2);
  assert.equal(server.commands[1].expectedRevision, 2);
  assert.equal(server.current.document.results[0].groups[0].weight, 40);
  assert.equal(server.current.document.results[0].groups[0].reps, 8);
  assert.equal(server.current.document.results[0].groups[0].confirmed, true);
  assert.equal(server.current.document.results[1].groups[0].weight, null);
  assert.equal(server.current.document.results[1].groups[0].reps, 6);
  assert.equal(server.current.document.results[2].completed, null);
});

test('journal offline Finish remains durable and distinct until the same operation is acknowledged on relaunch', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let offline = true;
  globalThis.fetch = async (url, options) => {
    if (offline && options.method === 'POST') throw Error('synthetic offline');
    return base(url, options);
  };
  let screen = await mountJournal(j);
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'in_progress');
  assert.match(text(screen), /Finish pending/);
  const stored = (await privateJournalDrafts.list('alice'))[0];
  assert.equal(stored.finishRequested, true);
  assert.equal(stored.pending.document.outcome, 'finished');
  const operation = stored.pending.operationId;
  await act(async () => screen.unmount());
  offline = false;
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.commands[0].operationId, operation);
  assert(!text(screen).includes('Finish pending'));
});

test('journal Finish preserves invalid raw text locally, saves valid notes, then finishes only after correction', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '12.');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Valid note while typing');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'in_progress');
  assert.equal(server.current.document.notes, 'Valid note while typing');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '12.');
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '12.5');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[0].confirmed, true);
});

test('journal relaunch replays the original operation and then syncs newer already-durable notes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let offline = true;
  globalThis.fetch = async (url, options) => {
    if (offline && options.method === 'POST') throw Error('synthetic offline');
    return base(url, options);
  };
  let screen = await mountJournal(j);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Earlier pending note');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  await journalEdit(screen, 'Notes for your coach · Optional', 'Newer already-durable note');
  const original = (await privateJournalDrafts.list('alice'))[0].pending.operationId;
  await act(async () => screen.unmount());
  offline = false;
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(
    input(screen, 'Notes for your coach · Optional').props.value,
    'Newer already-durable note',
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
    await flush();
  });
  assert.equal(server.commands[0].operationId, original);
  assert.equal(server.commands[0].document.notes, 'Earlier pending note');
  assert.equal(server.current.document.notes, 'Newer already-durable note');
  assert.equal(server.commands[1].expectedRevision, 2);
});

test('journal detects a newer remote revision after its save receipt without replacing retained edits', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let raced = false;
  globalThis.fetch = async (url, options) => {
    const response = await base(url, options);
    if (options.method === 'POST' && !raced) {
      raced = true;
      server.advance();
    }
    return response;
  };
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await journalEdit(screen, 'Notes for your coach · Optional', 'My retained note');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  assert.match(text(screen), /changed elsewhere after your save/);
  assert.equal(input(screen, 'Notes for your coach · Optional').props.value, 'My retained note');
  const stored = (await privateJournalDrafts.list('alice'))[0];
  assert(stored.conflicted);
  assert.equal(stored.pending, null);
  await act(async () => {
    press(screen, 'Keep my edits on this version');
    await flush();
  });
  await journalEdit(screen, 'Notes for your coach · Optional', 'Reviewed retained note');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.at(-1).expectedRevision, server.current.revision - 1);
  assert.equal(server.current.document.notes, 'Reviewed retained note');
});

test('journal session expiry retains pending raw edits only for the original account', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let ended = 0;
  globalThis.fetch = async (url, options) =>
    options.method === 'POST'
      ? { status: 401, json: async () => ({ code: 'session_ended' }) }
      : base(url, options);
  let screen = await mountJournal(j, { onSessionEnded: () => ended++ });
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '12.');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Private original-account note');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  assert.equal(ended, 1);
  const stored = (await privateJournalDrafts.list('alice'))[0];
  assert(stored.pending);
  assert(Object.values(stored.fields).includes('12.'));
  await act(async () => screen.unmount());
  globalThis.fetch = base;
  screen = await mountJournal(j, {
    userId: 'bob',
    accessToken: async () => 'bob-token',
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.doesNotMatch(text(screen), /Private original-account note/);
  assert.equal(server.commands.length, 0);
  assert.equal(
    (await privateJournalDrafts.list('alice'))[0].pending.operationId,
    stored.pending.operationId,
  );
});

test('journal unchanged opening and reverted edits do not make cloud saves', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.length, 0);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Temporary');
  await journalEdit(screen, 'Notes for your coach · Optional', '');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.length, 0);
});

test('journal subtraction preserves incomplete input for Undo without blocking an otherwise valid Finish', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  await journalEdit(screen, 'Dumbbell squat · set 3 · Weight (lb)', '12.');
  await act(async () => press(screen, 'Subtract set for Dumbbell squat'));
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[2].removed, true);
  await act(async () => screen.unmount());
  screen = await mountJournal(server.current);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Edit log'));
  await act(async () => press(screen, 'Add set for Dumbbell squat'));
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Weight (lb)').props.value, '12.');
});

test('journal local storage failure is actionable and does not claim Saved or dispatch cloud work', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => {
    globalThis.__fitquestSecureFailure = false;
    await act(async () => screen.unmount());
  });
  globalThis.__fitquestSecureFailure = true;
  await journalEdit(screen, 'Notes for your coach · Optional', 'Keep this in memory');
  assert.match(text(screen), /Could not save this device draft/);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.length, 0);
  assert.equal(input(screen, 'Notes for your coach · Optional').props.value, 'Keep this in memory');
});

test('journal drafts survive onboarding cleanup, remain account scoped, support larger snapshots and do not expire', async () => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    d = {
      key: j.id,
      journal: j,
      document: j.document,
      source: j.snapshot.source,
      pending: null,
      fields: {},
      dirty: true,
      savedAt: 1,
    };
  await privateJournalDrafts.write('alice', d);
  await privateDrafts.clear('alice');
  assert.deepEqual(await privateJournalDrafts.read('alice', j.id), d);
  assert.deepEqual(await privateJournalDrafts.list('bob'), []);
  const expanded = { ...d, fields: { large: 'x'.repeat(51000) } };
  await privateJournalDrafts.write('alice', expanded);
  assert.equal((await privateJournalDrafts.read('alice', j.id)).fields.large.length, 51000);
});

test('Account and Workout history keep Nutrition mounted, reuse the saved list and refresh history in place', async (t) => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const { saved } = await batchDocumentState('accepted');
  const reads = [];
  let hold, release;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method ?? 'GET', 'GET');
    const path = new URL(url).pathname;
    reads.push(path);
    if (path === '/workout-journal' && hold) await hold;
    const data = {
      '/profile': { profile: payload },
      '/training': saved,
      '/training/nutrition': { target: null },
      '/food': emptyFood(),
      '/food-library': { items: [] },
      '/workout-journal': {
        items: [
          { id: randomUUID(), title: 'Practice lift', performedDate: foodDay, outcome: 'finished' },
        ],
        nextOffset: null,
      },
    }[path];
    return { status: 200, json: async () => structuredClone(data) };
  };
  const screen = await mount();
  t.after(() => act(() => screen.unmount()));
  const tap = (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  await tap('Nutrition');
  await tap('Saved meals & recipes');
  await tap('Close saved meals & recipes');
  const diary = input(screen, 'Change diary date');
  await tap('Account');
  await tap('Workout history');
  assert.match(renderedTrainingText(screen), /Practice lift/);
  await tap('Account');
  hold = new Promise((resolve) => (release = resolve));
  await tap('Workout history');
  assert.match(renderedTrainingText(screen), /Practice lift/);
  assert.doesNotMatch(renderedTrainingText(screen), /Loading workout history/);
  await tap('Account');
  await tap('Back');
  await tap('Saved meals & recipes');
  assert.equal(input(screen, 'Change diary date'), diary);
  assert.equal(reads.filter((p) => p === '/food').length, 1);
  assert.equal(reads.filter((p) => p === '/food-library').length, 1);
  assert.equal(reads.filter((p) => p === '/profile').length, 1);
  assert.equal(reads.filter((p) => p === '/workout-journal').length, 2);
  await act(async () => {
    release();
    await flush();
  });
});

test('journal history is reachable from account before onboarding without generation', async (t) => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const state = trainingState();
  state.plans = [];
  state.onboarded = false;
  let journalReads = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (String(url).includes('/workout-journal')) {
      journalReads++;
      return {
        status: 200,
        json: async () => ({ items: [], nextOffset: null }),
      };
    }
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : state),
    };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Account'));
  await act(async () => {
    press(screen, 'Workout history');
    await flush();
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Workout history/);
  assert(input(screen, 'Record unplanned workout'));
  assert.equal(journalReads, 1);
});

test('completion icon reflects explicit journal input without recording prescribed or unsaved work', async (t) => {
  const { Icon } = await import('../src/components/Icon.tsx');
  const journal = journalFixture();
  const server = journalServer(journal);
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(JournalScreen, {
        userId: 'icon-journal',
        journalId: journal.id,
        accessToken: async () => 'synthetic',
        onBack: () => {},
        onSessionEnded: () => {},
      }),
    );
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  const checkbox = () => input(screen, 'Completed Easy walk');
  assert.equal(checkbox().props.accessibilityState.checked, false);
  assert.equal(checkbox().findByType(Icon).props.name, 'square');
  await act(async () => {
    press(screen, 'Completed Easy walk');
    await flush();
  });
  assert.equal(checkbox().props.accessibilityState.checked, true);
  assert.equal(checkbox().findByType(Icon).props.name, 'square-check');
  assert.equal(server.commands.length, 0);
  assert.equal(server.current.document.results[2].completed, null);
  await act(async () => {
    press(screen, 'Completed Easy walk');
    await flush();
  });
  assert.equal(checkbox().findByType(Icon).props.name, 'square');
  assert.equal(server.commands.length, 0);
});

test('table logging has one column header, short recommendations and inline warmups without Done, row-unit or restore controls', async (t) => {
  const oldFrame = globalThis.requestAnimationFrame,
    oldCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => {
    await act(async () => screen.unmount());
    globalThis.requestAnimationFrame = oldFrame;
    globalThis.cancelAnimationFrame = oldCancel;
  });
  const displayed = renderedTrainingText(screen);
  assert.match(displayed, /3 × 8 · 40 lbs/);
  assert.match(displayed, /Weight \(lbs\)/);
  assert.equal(
    screen.root.findAllByType('Text').filter((n) => n.children.join('') === 'Set').length,
    2,
  );
  const field = input(screen, 'Dumbbell squat · set 1 · Weight (lb)');
  await act(async () => field.props.onFocus());
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Done editing' }).length, 0);
  assert.equal(
    screen.root.findAll((n) =>
      String(n.props.accessibilityLabel ?? '').startsWith('Change weight unit'),
    ).length,
    0,
  );
  await act(async () => press(screen, 'Subtract set for Dumbbell squat'));
  assert.equal(
    screen.root.findAll((n) =>
      String(n.props.accessibilityLabel ?? '').startsWith('Undo removal of Dumbbell squat set'),
    ).length,
    0,
  );
  await act(async () => press(screen, 'Add set for Dumbbell squat'));
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Reps').props.value, '8');
  assert.equal(server.commands.length, 0);
  const { WorkoutContent } = await import('../src/features/training/WorkoutContent.tsx');
  let warmup;
  const instructions =
    '5 minutes easy movement, then 2–4 progressively heavier squat warm-up sets. Warm-up sets should not be tiring; set rack safeties before work sets.';
  await act(async () => {
    warmup = TestRenderer.create(
      React.createElement(WorkoutContent, {
        session: {
          exercises: [
            {
              exercise: 'Warm-up',
              loggingMode: 'completion',
              prescription: instructions,
            },
          ],
        },
      }),
    );
  });
  t.after(async () => act(async () => warmup.unmount()));
  assert.match(renderedTrainingText(warmup), /5 min\n/);
  assert.doesNotMatch(renderedTrainingText(warmup), /5 minutes easy movement|set rack safeties/);
  assert.match(await exerciseInfoText(warmup, 'Warm-up'), /5 minutes easy movement/);
});

test('largest standard text keeps the three input columns together and larger accessibility text can scroll without losing labels', async (t) => {
  const { JournalExercise } = await import('../src/features/journal/JournalExercise.tsx');
  const { editableJournal, loggingFor } = await import('../src/features/journal/journalSets.ts');
  const j = journalFixture(),
    result = editableJournal(j, randomUUID).results[0];
  let screen;
  t.after(async () => {
    await act(async () => screen?.unmount());
    delete globalThis.__fitquestFontScale;
  });
  const props = {
    result,
    hint: loggingFor(j, result.id),
    fields: {},
    disabled: false,
    onField() {},
    onChange() {},
  };
  globalThis.__fitquestFontScale = 1.35;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(JournalExercise, props));
  });
  assert.equal(screen.root.findAllByType('ScrollView').length, 0);
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Reps').props.value, '8');
  globalThis.__fitquestFontScale = 2.2;
  await act(async () => screen.update(React.createElement(JournalExercise, { ...props })));
  assert.equal(screen.root.findAllByType('ScrollView')[0].props.horizontal, true);
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Weight (lb)').props.value, '40');
});

test('Romanian deadlift fallback shows 3 × 6–8 and seeds three editable rows without recording or rewriting the saved log', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    r = j.document.results[0],
    e = j.snapshot.exercises[0];
  r.name = e.name = 'Barbell Romanian deadlift';
  e.prescription = '3 × 6–8 reps; rest between rounds.';
  e.logging = {
    version: 1,
    setCount: null,
    reps: null,
    load: null,
    description: null,
  };
  j.document.version = 2;
  for (const result of j.document.results) {
    result.notes = '';
    for (const g of result.groups) Object.assign(g, { sets: 1, confirmed: false });
  }
  const before = structuredClone(j),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /3 × 6–8/);
  assert.match(renderedTrainingText(screen), /Enter one number for each range or clear the field/);
  for (let n = 1; n <= 3; n++) {
    assert.equal(input(screen, `Barbell Romanian deadlift · set ${n} · Reps`).props.value, '6–8');
    assert.equal(
      input(screen, `Barbell Romanian deadlift · set ${n} · Weight (lb)`).props.value,
      '',
    );
  }
  assert.equal(server.commands.length, 0);
  assert.deepEqual(server.current, before);
});
