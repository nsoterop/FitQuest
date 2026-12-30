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
  resetAuth,
  mount,
  mock,
  renderedTrainingText,
} from './flowSetup.mjs';

import {
  foodDay,
  batchDocumentState,
  JournalScreen,
  journalFixture,
  journalServer,
  journalEdit,
  privateWeightDrafts,
  weightPress,
} from './flowFixtures.mjs';

const { WeightUnitsProvider, WeightUnitSetting } =
  await import('../src/features/account/WeightUnitPreference.tsx');

const { BodyWeight } = await import('../src/features/weight/BodyWeight.tsx');

function weightServer() {
  let entries = [],
    receipts = new Map(),
    lost = false;
  const commands = [];
  globalThis.fetch = async (url, options) => {
    assert(String(url).includes('/body-weight'), 'Weight must not call AI or unrelated APIs');
    if (options.method === 'POST') {
      const c = JSON.parse(options.body);
      commands.push(c);
      if (receipts.has(c.operationId))
        return { status: 200, json: async () => receipts.get(c.operationId) };
      let e = entries.find((e) => e.id === c.entryId);
      if (c.entryId && (!e || e.deletedAt || e.revision !== c.expectedRevision))
        return { status: 409, json: async () => ({ code: 'weight_changed' }) };
      if (!e) {
        e = {
          id: randomUUID(),
          revision: 0,
          createdAt: '2026-10-04T12:00:00Z',
          updatedAt: '2026-10-04T12:00:00Z',
          deletedAt: null,
          measurement: null,
        };
        entries.push(e);
      }
      e.revision++;
      e.measurement = c.kind === 'delete' ? null : structuredClone(c.measurement);
      e.deletedAt = c.kind === 'delete' ? '2026-10-04T12:00:00Z' : null;
      const r = { id: c.operationId, entryId: e.id, revision: e.revision };
      receipts.set(c.operationId, r);
      if (lost) {
        lost = false;
        throw Error('lost response');
      }
      return { status: 200, json: async () => r };
    }
    const path = new URL(url).pathname;
    if (path === '/body-weight')
      return {
        status: 200,
        json: async () => ({
          items: structuredClone(
            entries
              .filter((e) => !e.deletedAt)
              .sort((a, b) => b.measurement.date.localeCompare(a.measurement.date)),
          ),
          nextOffset: null,
        }),
      };
    return {
      status: 200,
      json: async () => structuredClone(entries.find((e) => e.id === path.split('/').at(-1))),
    };
  };
  return {
    commands,
    entries,
    lose() {
      lost = true;
    },
  };
}

async function mountWeight(extra = {}, withUnits = false) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      withUnits
        ? React.createElement(
            WeightUnitsProvider,
            {
              userId: 'alice',
              accessToken: async () => 'alice-token',
              onSessionEnded() {},
            },
            React.createElement(WeightUnitSetting),
            React.createElement(BodyWeight, {
              userId: 'alice',
              accessToken: async () => 'alice-token',
              ...extra,
            }),
          )
        : React.createElement(BodyWeight, {
            userId: 'alice',
            accessToken: async () => 'alice-token',
            ...extra,
          }),
    );
    await flush();
    await flush();
  });
  return screen;
}

test('body weight is blank by default, persists unsaved decimals/date/units across relaunch and cleanup, saves/edits/deletes explicitly', async (t) => {
  globalThis.__fitquestSecure.clear();
  const server = weightServer();
  let screen = await mountWeight({}, true);
  await weightPress(screen, 'Log weight');
  assert.equal(input(screen, 'Body weight (lb)').props.value, '');
  assert.equal(input(screen, 'Measurement date (YYYY-MM-DD)').props.value, foodDay);
  await journalEdit(screen, 'Body weight (lb)', '154.75');
  await journalEdit(screen, 'Measurement date (YYYY-MM-DD)', '2026-10-03');
  await act(async () => screen.unmount());
  await privateDrafts.clear('alice');
  assert.deepEqual(await privateWeightDrafts.read('bob'), null);
  screen = await mountWeight({}, true);
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Resume weight draft');
  assert.equal(input(screen, 'Body weight (lb)').props.value, '154.75');
  assert.equal(server.commands.length, 0);
  await weightPress(screen, 'Save weight');
  assert(text(screen).includes('Latest measurement: 154.75 lb · 2026-10-03'));
  await weightPress(screen, 'Weight history');
  await weightPress(screen, 'Edit weight 2026-10-03 · 154.75 lb');
  await weightPress(screen, 'Kilograms (kg)');
  await journalEdit(screen, 'Body weight (kg)', '70.125');
  await weightPress(screen, 'Save weight correction');
  assert.equal(server.entries[0].measurement.value, 70.125);
  assert.equal(server.entries[0].measurement.unit, 'kg');
  await weightPress(screen, 'Edit weight 2026-10-03 · 70.125 kg');
  await weightPress(screen, 'Delete weight measurement');
  assert.equal(server.commands.length, 2);
  await weightPress(screen, 'Keep weight measurement');
  assert.equal(server.commands.length, 2);
  await weightPress(screen, 'Delete weight measurement');
  await weightPress(screen, 'Confirm delete weight');
  assert.equal(server.entries[0].measurement, null);
  assert(text(screen).includes('No weight measurements yet.'));
  assert.equal(await privateWeightDrafts.read('alice'), null);
});

test('a confirmed weight deletion invalidates the warm list even if the follow-up read fails', async (t) => {
  globalThis.__fitquestSecure.clear();
  const server = weightServer();
  let cached;
  const screen = await mountWeight({
    onLoaded: (list) => {
      cached = list;
    },
  });
  t.after(() => act(() => screen.unmount()));
  await weightPress(screen, 'Log weight');
  await journalEdit(screen, 'Body weight (lb)', '150');
  await weightPress(screen, 'Save weight');
  assert.equal(cached.items.length, 1);
  await weightPress(screen, 'Weight history');
  await weightPress(screen, 'Edit weight 2026-10-04 · 150 lb');
  await weightPress(screen, 'Delete weight measurement');
  const request = globalThis.fetch;
  globalThis.fetch = (url, options) =>
    options.method === 'GET'
      ? Promise.resolve({ status: 503, json: async () => ({ code: 'unavailable' }) })
      : request(url, options);
  await weightPress(screen, 'Confirm delete weight');
  assert.equal(server.entries[0].measurement, null);
  assert.equal(cached, null);
  assert.doesNotMatch(text(screen), /150 lb|No weight measurements yet|Loading weight/);
  assert.match(text(screen), /Weight history unavailable/);
  globalThis.fetch = request;
  await weightPress(screen, 'Reload weight history');
  assert.equal(cached.items.length, 0);
  assert.equal(server.commands.length, 2);
});

test('weight lost response retry uses same operation after relaunch; conflicts retain edits until explicit reapply', async (t) => {
  globalThis.__fitquestSecure.clear();
  const server = weightServer();
  let screen = await mountWeight();
  await weightPress(screen, 'Log weight');
  await journalEdit(screen, 'Body weight (lb)', '160.25');
  server.lose();
  await weightPress(screen, 'Save weight');
  const op = server.commands[0].operationId;
  assert(input(screen, 'Retry saved weight request'));
  await act(async () => screen.unmount());
  screen = await mountWeight();
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Resume weight draft');
  await weightPress(screen, 'Retry saved weight request');
  assert.equal(server.commands[1].operationId, op);
  assert.equal(server.entries.length, 1);
  await weightPress(screen, 'Weight history');
  await weightPress(screen, `Edit weight ${foodDay} · 160.25 lb`);
  await journalEdit(screen, 'Body weight (lb)', '159.5');
  server.entries[0].revision++;
  server.entries[0].measurement.value = 161;
  await weightPress(screen, 'Save weight correction');
  assert(input(screen, 'Keep my weight edits on this version'));
  assert.equal(input(screen, 'Body weight (lb)').props.value, '159.5');
  assert(text(screen).includes('161 lb'));
  await weightPress(screen, 'Keep my weight edits on this version');
  await weightPress(screen, 'Save weight correction');
  assert.equal(server.entries[0].measurement.value, 159.5);
  assert.equal(server.entries[0].revision, 3);
});

test('weight durable request failure makes no network mutation; account change hides prior results and ignores late replies', async (t) => {
  globalThis.__fitquestSecure.clear();
  const server = weightServer();
  let screen = await mountWeight();
  await weightPress(screen, 'Log weight');
  await journalEdit(screen, 'Body weight (lb)', '150');
  globalThis.__fitquestSecureFailure = true;
  try {
    await weightPress(screen, 'Save weight');
    assert.equal(server.commands.length, 0);
    assert(input(screen, 'Retry saved weight request'));
  } finally {
    globalThis.__fitquestSecureFailure = false;
  }
  await weightPress(screen, 'Retry saved weight request');
  assert.equal(server.entries.length, 1);
  await act(async () => screen.unmount());
  let late;
  globalThis.fetch = async (url, options) =>
    options.headers.Authorization === 'Bearer alice-token'
      ? new Promise((resolve) => {
          late = resolve;
        })
      : { status: 200, json: async () => ({ items: [], nextOffset: null }) };
  screen = await mountWeight();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    screen.update(
      React.createElement(BodyWeight, {
        userId: 'bob',
        accessToken: async () => 'bob-token',
      }),
    );
    await flush();
    await flush();
  });
  await act(async () => {
    late({
      status: 200,
      json: async () => ({ items: server.entries, nextOffset: null }),
    });
    await flush();
  });
  assert(!text(screen).includes('150 lb'));
  assert(text(screen).includes('No weight measurements yet.'));
});

test('weight setting synchronizes across fresh clients, preserves original records, and reconciles a lost save response without a second write', async (t) => {
  globalThis.__fitquestSecure.clear();
  const previous = mock.preferenceHandler;
  let saved = { weightUnit: 'lb', revision: 0 },
    writes = 0,
    lose = false;
  mock.preferenceHandler = async (_url, options) => {
    if (options.method === 'PUT') {
      writes++;
      const change = JSON.parse(options.body);
      if (change.expectedRevision !== saved.revision)
        return { status: 409, json: async () => ({}) };
      saved = { weightUnit: change.weightUnit, revision: saved.revision + 1 };
      if (lose) {
        lose = false;
        throw Error('Synthetic response lost');
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  t.after(() => {
    mock.preferenceHandler = previous;
  });
  const j = journalFixture(),
    original = structuredClone(j);
  journalServer(j);
  const screens = [];
  t.after(async () => {
    for (const screen of screens) await act(async () => screen.unmount());
  });
  const mountUnitJournal = async () => {
    let s;
    await act(async () => {
      s = TestRenderer.create(
        React.createElement(
          WeightUnitsProvider,
          {
            userId: 'alice',
            accessToken: async () => 'alice-token',
            onSessionEnded() {},
          },
          React.createElement(WeightUnitSetting),
          React.createElement(JournalScreen, {
            userId: 'alice',
            journalId: j.id,
            accessToken: async () => 'alice-token',
            onBack() {},
          }),
        ),
      );
      await flush();
      await flush();
      await flush();
    });
    screens.push(s);
    return s;
  };
  let screen = await mountUnitJournal();
  await weightPress(screen, 'Kilograms (kg)');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (kg)').props.value, '18.14');
  assert.match(renderedTrainingText(screen), /3 × 8 · 18.14 kg/);
  assert.deepEqual(j, original, 'preference change does not write the saved journal or plan');
  await act(async () => screen.unmount());
  screens.pop();
  globalThis.__fitquestSecure.clear(); // Fresh synthetic device, same server account.
  screen = await mountUnitJournal();
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (kg)').props.value, '18.14');
  lose = true;
  await weightPress(screen, 'Pounds (lbs)');
  assert.match(renderedTrainingText(screen), /Could not sync/);
  assert.equal(writes, 2);
  await weightPress(screen, 'Reload weight units');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '40');
  assert.equal(writes, 2, 'readback reconciles unknown response without resubmitting');
  // A concurrent device changed revision; stale setting must not overwrite it.
  saved = { weightUnit: 'kg', revision: saved.revision + 1 };
  await weightPress(screen, 'Kilograms (kg)');
  assert.match(renderedTrainingText(screen), /changed on another device/);
  await weightPress(screen, 'Reload weight units');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (kg)').props.value, '18.14');
});

test('offline account preferences keep cached units usable and a late former-account read cannot switch the next account', async (t) => {
  globalThis.__fitquestSecure.clear();
  globalThis.__fitquestSecure.set(
    'weight-preferences.alice',
    JSON.stringify({ weightUnit: 'kg', revision: 3 }),
  );
  const previous = mock.preferenceHandler;
  mock.preferenceHandler = async () => {
    throw Error('Synthetic offline');
  };
  t.after(() => {
    mock.preferenceHandler = previous;
  });
  let screen;
  const tree = (userId) =>
    React.createElement(
      WeightUnitsProvider,
      {
        key: userId,
        userId,
        accessToken: async () => userId + '-token',
        onSessionEnded() {},
      },
      React.createElement(WeightUnitSetting),
    );
  await act(async () => {
    screen = TestRenderer.create(tree('alice'));
    await flush();
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Kilograms (kg)').props.accessibilityState.selected, true);
  assert.match(renderedTrainingText(screen), /Could not sync/);
  let deliver;
  mock.preferenceHandler = async (_url, options) =>
    options.headers.Authorization === 'Bearer alice-token'
      ? new Promise((resolve) => {
          deliver = resolve;
        })
      : { status: 200, json: async () => ({ weightUnit: 'lb', revision: 1 }) };
  await act(async () => {
    press(screen, 'Reload weight units');
    await flush();
  });
  await act(async () => {
    screen.update(tree('bob'));
    await flush();
    await flush();
  });
  assert.equal(input(screen, 'Pounds (lbs)').props.accessibilityState.selected, true);
  await act(async () => {
    deliver({
      status: 200,
      json: async () => ({ weightUnit: 'kg', revision: 99 }),
    });
    await flush();
  });
  assert.equal(input(screen, 'Pounds (lbs)').props.accessibilityState.selected, true);
  assert.equal(
    JSON.parse(globalThis.__fitquestSecure.get('weight-preferences.bob')).weightUnit,
    'lb',
  );
});

test('slow uncached weight preferences do not serialize saved profile/plan loading or block Today', async (t) => {
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  const previous = mock.preferenceHandler;
  let deliverPreferences;
  mock.preferenceHandler = async () =>
    new Promise((resolve) => {
      deliverPreferences = resolve;
    });
  t.after(() => {
    mock.preferenceHandler = previous;
  });
  const { saved } = await batchDocumentState('accepted');
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method ?? 'GET' });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.includes('/finished-sessions?'))
      return {
        status: 200,
        json: async () => ({
          planId: saved.plans[0].id,
          revision: 1,
          sessions: [],
        }),
      };
    assert(url.endsWith('/training'));
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert(deliverPreferences);
  assert(requests.some((r) => r.url.endsWith('/profile')));
  assert(requests.some((r) => r.url.endsWith('/training')));
  assert.match(renderedTrainingText(screen), /Today\./);
  assert.doesNotMatch(renderedTrainingText(screen), /Loading your saved progress/);
  assert(requests.every((r) => r.method === 'GET'));
  await act(async () => {
    deliverPreferences({
      status: 200,
      json: async () => ({ weightUnit: 'kg', revision: 1 }),
    });
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Today\./);
});

test('a profile reload finishing after the unit response keeps its physical weight and matching input label', async (t) => {
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  const previous = mock.preferenceHandler;
  let deliverPreferences,
    deliverProfile,
    reads = 0;
  mock.preferenceHandler = async () =>
    new Promise((resolve) => {
      deliverPreferences = resolve;
    });
  t.after(() => {
    mock.preferenceHandler = previous;
  });
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method ?? 'GET', 'GET');
    if (url.endsWith('/profile')) {
      if (++reads === 1) return { status: 200, json: async () => ({ profile: payload }) };
      return new Promise((resolve) => {
        deliverProfile = resolve;
      });
    }
    assert(url.endsWith('/training'));
    return { status: 200, json: async () => ({ summary: null, plans: [] }) };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Before we begin/);
  await act(async () => {
    press(screen, 'Back to profile setup');
    await flush();
  });
  assert(deliverProfile);
  await act(async () => {
    deliverPreferences({
      status: 200,
      json: async () => ({ weightUnit: 'kg', revision: 1 }),
    });
    await flush();
  });
  await act(async () => {
    deliverProfile({ status: 200, json: async () => ({ profile: payload }) });
    await flush();
  });
  assert.equal(input(screen, 'Weight (kg)').props.value, '70.53');
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Weight (lb)' }).length, 0);
});
