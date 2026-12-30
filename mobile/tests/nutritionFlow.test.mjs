import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import {
  alice,
  TrainingScreen,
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
  mountTraining,
  foodWeek,
  foodDay,
  emptyFood,
  batchDocumentState,
} from './flowFixtures.mjs';

const { NutritionScreen, FoodTrends: _FoodTrends } =
  await import('../src/features/nutrition/NutritionScreen.tsx');

const { privateFoodDrafts } = await import('../src/features/onboarding/onboardingDraftStorage.ts');

const { libraryFromEntry, libraryFood } = await import('../../backend/src/shared/foodContract.ts');

const { foodFixture } = await import('../../backend/src/tests/fixtures/foodFixture.ts');

async function mountFood(extra = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(NutritionScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onTab: () => {},
        ...extra,
      }),
    );
    await flush();
    await flush();
  });
  return screen;
}

test('Nutrition opens a bottom drawer with serving totals, then keeps ingredients and assumptions in details', async (t) => {
  globalThis.__fitquestSecure.clear();
  const document = libraryFromEntry(foodFixture());
  Object.assign(document, {
    name: 'Test bowl',
    meal: 'Lunch',
    yield: 2,
    defaultServings: 1.5,
    assumptions: ['Synthetic portion assumption'],
  });
  document.ingredients[0].item.nutrients.calories = { value: 400, source: 'estimated' };
  document.ingredients[0].item.name = 'Test oats';
  const item = { id: randomUUID(), revision: 2, document };
  const posts = [];
  globalThis.fetch = async (url, options) => {
    if (options.method !== 'GET') posts.push(options.body);
    const path = new URL(url).pathname;
    const result = path.endsWith('/food-library')
      ? { items: [item] }
      : path.endsWith('/training/nutrition')
        ? { target: null }
        : emptyFood();
    return { status: 200, json: async () => structuredClone(result) };
  };
  const screen = await mountFood();
  t.after(() => act(() => screen.unmount()));
  const tap = async (label) =>
    act(async () => {
      press(screen, label);
      await flush();
      await flush();
    });
  const diary = input(screen, 'Change diary date');
  await tap('Saved meals & recipes');
  const drawer = screen.root.findByType('Modal');
  assert.equal(drawer.props.visible, true);
  assert.equal(drawer.props.animationType, 'none');
  const [backdrop, panel] = drawer.findAllByType('AnimatedView');
  const dim = Object.assign({}, ...backdrop.props.style);
  const motion = Object.assign({}, ...panel.props.style).transform[0].translateY;
  assert.equal(dim.position, 'absolute');
  assert.equal(dim.transform, undefined);
  assert.equal(dim.opacity, motion.value);
  await act(async () => {
    panel.props.onLayout({ nativeEvent: { layout: { height: 320 } } });
    await flush();
  });
  assert.deepEqual(
    Object.assign({}, ...panel.props.style).transform[0].translateY.outputRange,
    [320, 0],
  );
  assert.equal(dim.opacity.value, 1);
  assert.equal(input(screen, 'Change diary date'), diary);
  assert.equal(
    input(screen, 'Test bowl · v2').props.accessibilityValue.text,
    'Lunch · 1.5 servings, ≈ 300 kcal',
  );
  await tap('Test bowl · v2');
  assert.match(renderedTrainingText(screen), /≈ 300 kcal/);
  assert.match(renderedTrainingText(screen), /Unknown/);
  assert.doesNotMatch(renderedTrainingText(screen), /Test oats|Synthetic portion assumption/);
  await tap('Ingredient details');
  assert.match(renderedTrainingText(screen), /Test oats/);
  assert.match(renderedTrainingText(screen), /Synthetic portion assumption/);
  assert.match(renderedTrainingText(screen), /300 kcal · AI estimate/);
  await tap('Close');
  assert.doesNotMatch(renderedTrainingText(screen), /Test oats|Synthetic portion assumption/);
  await tap('Library');
  const panelOnReturn = screen.root.findAllByType('AnimatedView')[1];
  await act(async () => {
    panelOnReturn.props.onLayout({ nativeEvent: { layout: { height: 320 } } });
    await flush();
  });
  const exit = Object.assign({}, ...panelOnReturn.props.style).transform[0].translateY.value;
  await tap('Close saved meals & recipes');
  assert.equal(exit.value, 0);
  assert.equal(input(screen, 'Change diary date'), diary);
  assert.equal(input(screen, 'Saved meals & recipes').props.accessibilityState.expanded, false);
  const { AccessibilityInfo, Animated } = await import('react-native');
  t.mock.method(AccessibilityInfo, 'isReduceMotionEnabled', async () => true);
  const timing = t.mock.method(Animated, 'timing');
  await tap('Saved meals & recipes');
  const reducedPanel = screen.root.findAllByType('AnimatedView')[1];
  await act(async () => {
    reducedPanel.props.onLayout({ nativeEvent: { layout: { height: 320 } } });
    await flush();
  });
  const reduced = Object.assign({}, ...reducedPanel.props.style).transform[0].translateY;
  assert.equal(reduced.value.value, 1);
  await tap('Close saved meals & recipes');
  assert.equal(timing.mock.callCount(), 0);
  assert.deepEqual(posts, []);
});

test('the drawer and picker reuse the same saved list, refresh once and retain it on failure', async (t) => {
  globalThis.__fitquestSecure.clear();
  const item = {
    id: randomUUID(),
    revision: 1,
    document: { ...libraryFromEntry(foodFixture()), name: 'Lunch bowl' },
  };
  const reads = [];
  let hold,
    fail = false;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    const path = new URL(url).pathname;
    reads.push(path);
    if (path === '/food-library' && hold) await hold;
    if (path === '/food-library' && fail)
      return { status: 503, json: async () => ({ code: 'unavailable' }) };
    const data =
      path === '/food-library'
        ? { items: [item] }
        : path === '/food'
          ? emptyFood()
          : { target: null };
    return { status: 200, json: async () => structuredClone(data) };
  };
  const screen = await mountFood();
  t.after(() => act(() => screen.unmount()));
  const tap = (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  const open = () => tap('Saved meals & recipes');
  const close = () => tap('Close saved meals & recipes');
  await open();
  assert.ok(input(screen, 'Lunch bowl · v1'));
  await close();
  await open();
  await close();
  await tap('Log a meal');
  await tap('Add from saved meals & recipes');
  assert.ok(input(screen, 'Lunch bowl'));
  await tap('Back to meal');
  await tap('Food diary');
  assert.equal(reads.filter((path) => path === '/food').length, 1);
  assert.equal(reads.filter((path) => path === '/food-library').length, 1);

  t.mock.timers.setTime(Date.now() + 30_001);
  let release;
  hold = new Promise((resolve) => (release = resolve));
  await open();
  assert.ok(input(screen, 'Lunch bowl · v1'));
  assert.doesNotMatch(text(screen), /Loading your library|Restoring your draft/);
  await close();
  await open();
  assert.equal(reads.filter((path) => path === '/food-library').length, 2);
  fail = true;
  await act(async () => {
    release();
    await flush();
  });
  assert.ok(input(screen, 'Lunch bowl · v1'));
  assert.match(renderedTrainingText(screen), /Showing the last saved list/);
  fail = false;
  item.revision = 2;
  await tap('Reload library');
  assert.ok(input(screen, 'Lunch bowl · v2'));
  assert.doesNotMatch(renderedTrainingText(screen), /Showing the last saved list/);
  await close();
  await tap('Log a meal');
  t.mock.timers.setTime(Date.now() + 30_001);
  hold = new Promise((resolve) => (release = resolve));
  await tap('Add from saved meals & recipes');
  await tap('Lunch bowl');
  item.revision = 3;
  await act(async () => {
    release();
    await flush();
  });
  assert.equal(input(screen, 'Add to diary').props.disabled, true);
  assert.match(renderedTrainingText(screen), /A selected meal changed/);
});

test('editing a saved recipe invalidates the shared list, even if the previous read arrives late', async (t) => {
  globalThis.__fitquestSecure.clear();
  const item = {
    id: randomUUID(),
    revision: 1,
    document: { ...libraryFromEntry(foodFixture()), name: 'Original bowl' },
  };
  const diary = nutritionCacheFixture('Original bowl');
  diary.entries[0].document = libraryFood(item, 1, foodDay, null, 'UTC');
  const logged = structuredClone(diary.entries[0].document);
  let diaryReads = 0;
  let reads = 0,
    release;
  const commands = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const respond = (data) => ({ status: 200, json: async () => structuredClone(data) });
    if (path === '/food-library/commands') {
      const cmd = JSON.parse(options.body);
      commands.push(cmd);
      item.document = cmd.document;
      item.revision++;
      return respond({ id: cmd.operationId, libraryId: item.id, entryId: null });
    }
    if (path === '/food-library') {
      const result = structuredClone({ items: [item] });
      if (++reads === 2) await new Promise((resolve) => (release = resolve));
      return respond(result);
    }
    if (path === '/food') {
      diaryReads++;
      return respond(diary);
    }
    return respond({ target: null });
  };
  const screen = await mountFood();
  t.after(() => act(() => screen.unmount()));
  const tap = (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  await tap('Saved meals & recipes');
  await tap('Close saved meals & recipes');
  t.mock.timers.setTime(Date.now() + 30_001);
  await tap('Saved meals & recipes');
  await tap('Original bowl · v1');
  await tap('Edit saved recipe');
  await act(async () => input(screen, 'Recipe name').props.onChangeText('Updated bowl'));
  await tap('Save new recipe version');
  assert.equal(commands.length, 1);
  assert.equal(commands[0].expectedRevision, 1);
  assert.ok(input(screen, 'Updated bowl · v2'));
  await act(async () => {
    release();
    await flush();
  });
  await tap('Close saved meals & recipes');
  await tap('Saved meals & recipes');
  assert.ok(input(screen, 'Updated bowl · v2'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Original bowl · v1' }).length, 0);
  await tap('Close saved meals & recipes');
  assert.equal(diaryReads, 1, 'only the library changed');
  await tap('Log a meal');
  await tap('Add from saved meals & recipes');
  assert.ok(input(screen, 'Updated bowl'));
  assert.doesNotMatch(text(screen), /Original bowl/);
  await tap('Back to meal');
  await tap('Food diary');
  await tap('Open Original bowl');
  assert.match(renderedTrainingText(screen), /Saved recipe version 1/);
  assert.deepEqual(diary.entries[0].document, logged);
  assert.equal(diaryReads, 2, 'returning to the expired diary revalidates it once');
  assert.equal(reads, 3);
});

test('a late library response cannot populate a different account or reset version', async (t) => {
  globalThis.__fitquestSecure.clear();
  let release,
    reads = 0;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const name = options.headers.Authorization === 'Bearer alice-token' ? 'Alice meal' : 'Bob meal';
    if (path === '/food-library' && ++reads === 2)
      await new Promise((resolve) => (release = resolve));
    const data =
      path === '/food-library'
        ? {
            items: [
              {
                id: randomUUID(),
                revision: 1,
                document: { ...libraryFromEntry(foodFixture()), name },
              },
            ],
          }
        : path === '/food'
          ? emptyFood()
          : { target: null };
    return { status: 200, json: async () => data };
  };
  const screen = await mountFood();
  t.after(() => act(() => screen.unmount()));
  const tap = (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  await tap('Saved meals & recipes');
  assert.ok(input(screen, 'Alice meal · v1'));
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  for (const userId of ['bob', 'bob-reset']) {
    await act(async () => {
      screen.update(
        React.createElement(NutritionScreen, {
          userId,
          accessToken: async () => userId,
          onTab() {},
        }),
      );
      await flush();
    });
    assert.doesNotMatch(text(screen), /Alice meal|Bob meal/);
    await tap('Saved meals & recipes');
    assert.ok(input(screen, 'Bob meal · v1'));
  }
  await act(async () => {
    release();
    await flush();
  });
  assert.doesNotMatch(text(screen), /Alice meal/);
  assert.ok(input(screen, 'Bob meal · v1'));
  assert.equal(reads, 4);
});

test('saving a diary meal refreshes only the library, and deleting it invalidates both diary windows', async (t) => {
  globalThis.__fitquestSecure.clear();
  const diary = nutritionCacheFixture('Test lunch');
  const saved = [];
  const reads = [];
  const writes = [];
  globalThis.fetch = async (url, options) => {
    const request = new URL(url);
    const path = request.pathname;
    const reply = (data) => ({ status: 200, json: async () => structuredClone(data) });
    if (options.method === 'GET') {
      reads.push(path + request.search);
      if (path === '/food-library') return reply({ items: saved });
      if (path === '/food')
        return reply({
          ...diary,
          dates: foodWeek(foodDay, request.searchParams.get('window') ?? undefined),
        });
      return reply({ target: null });
    }
    const cmd = JSON.parse(options.body);
    writes.push(cmd.kind);
    if (cmd.kind === 'saveEntry') {
      const item = {
        id: randomUUID(),
        revision: 1,
        document: libraryFromEntry(diary.entries[0].document),
      };
      saved.push(item);
      return reply({ id: cmd.operationId, libraryId: item.id, entryId: null });
    }
    assert.equal(cmd.kind, 'delete');
    diary.entries[0].deletedAt = new Date().toISOString();
    return reply({
      id: cmd.operationId,
      status: 'completed',
      error: null,
      candidate: null,
      entryId: cmd.entryId,
    });
  };
  const screen = await mountFood();
  t.after(() => act(() => screen.unmount()));
  const tap = (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  await tap('Weekly trends');
  await tap('Food diary');
  await tap('Open Test lunch');
  await tap('Save meal to library');
  await tap('Confirm save meal to library');
  await tap('Food diary');
  await tap('Food diary');
  await tap('Saved meals & recipes');
  assert.ok(input(screen, 'Test lunch · v1'));
  assert.equal(reads.filter((path) => path === '/food-library').length, 2);
  assert.equal(reads.filter((path) => path.startsWith('/food?')).length, 2);
  await tap('Close saved meals & recipes');
  await tap('Open Test lunch');
  await tap('Delete entry');
  await tap('Confirm delete entry');
  assert.doesNotMatch(renderedTrainingText(screen), /Test lunch/);
  await tap('Weekly trends');
  assert.equal(reads.filter((path) => path.includes('window=rolling')).length, 2);
  await tap('Food diary');
  assert.equal(reads.filter((path) => path.startsWith('/food?')).length, 4);
  assert.deepEqual(writes, ['saveEntry', 'delete']);
});

test('saved meal picker adds multiple portions together, preserves the date and returns to the diary', async (t) => {
  globalThis.__fitquestSecure.clear();
  const items = ['Test lunch', 'Test snack'].map((name, i) => ({
    id: i ? '55555555-5555-4555-8555-555555555555' : '66666666-6666-4666-8666-666666666666',
    revision: i + 1,
    document: { ...libraryFromEntry(foodFixture()), name, defaultServings: 1 },
  }));
  const posts = [];
  const state = emptyFood();
  let response;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const reply = (result) => ({
      status: 200,
      json: async () => structuredClone(result),
    });
    if (options.method === 'GET') {
      if (path.endsWith('/food-library')) return reply({ items });
      if (path.endsWith('/operations/' + response?.id)) return reply(response);
      return reply(state);
    }
    const command = JSON.parse(options.body);
    posts.push(command);
    assert.ok(path.endsWith('/food-library/commands'));
    state.entries = command.items.map((i, index) => ({
      id: items[index].id,
      revision: 1,
      document: {
        ...foodFixture(),
        name: items[index].document.name,
        date: command.date,
        servings: i.servings,
      },
      createdAt: '2026-10-03T12:00:00Z',
      updatedAt: '2026-10-03T12:00:00Z',
      deletedAt: null,
      undoUntil: null,
    }));
    response = {
      id: command.operationId,
      libraryId: items[0].id,
      entryId: state.entries[0].id,
    };
    throw Error('Lost confirmation');
  };
  let screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  const tap = async (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  const diary = renderedTrainingText(screen);
  assert.match(diary, /Your meals\s*No meals logged for this date\./);
  assert.match(diary, /Log a meal\s*Today\s*Week\s*Nutrition\s*Progress/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Log a meal' }).length, 1);
  assert.doesNotMatch(diary, /Tell AI what I ate|Add manually|Enter manually/);
  await tap('Change diary date');
  await tap('2026-10-03');
  await tap('Log a meal');
  assert.ok(input(screen, 'What I ate'));
  assert.ok(input(screen, 'Review with AI'));
  assert.ok(input(screen, 'Enter manually'));
  await act(async () => input(screen, 'What I ate').props.onChangeText('Unsent description'));
  await tap('Add from saved meals & recipes');
  await tap('Back to meal');
  assert.equal(input(screen, 'What I ate').props.value, 'Unsent description');
  await tap('Add from saved meals & recipes');
  const controls = screen.root.findAllByType('Pressable').map((n) => n.props.accessibilityLabel);
  assert.deepEqual(controls, ['Back to meal', 'Test lunch', 'Test snack', 'Add to diary']);
  assert.equal(input(screen, 'Add to diary').props.disabled, true);
  await tap('Test lunch');
  await tap('Test snack');
  await act(async () => input(screen, 'Servings for Test snack').props.onChangeText('0'));
  assert.equal(input(screen, 'Add to diary').props.disabled, true);
  await act(async () => input(screen, 'Servings for Test snack').props.onChangeText('0.5'));
  assert.equal(posts.length, 0);
  await tap('Add to diary');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].kind, 'logBatch');
  assert.equal(posts[0].date, '2026-10-03');
  assert.deepEqual(
    posts[0].items,
    items.map((item, i) => ({
      libraryId: item.id,
      expectedRevision: item.revision,
      servings: i ? 0.5 : 1,
    })),
  );
  await act(async () => screen.unmount());
  screen = await mountFood();
  await tap('Change diary date');
  await tap('2026-10-03');
  await tap('Log a meal');
  await tap('Add from saved meals & recipes');
  await tap('Check saved meals');
  assert.equal(posts.length, 1);
  assert.ok(input(screen, 'Log a meal'));
  assert.ok(input(screen, 'Open Test lunch'));
  assert.ok(input(screen, 'Open Test snack'));
  assert.equal((await privateFoodDrafts.read('alice')).message, 'Unsent description');
});

test('weekly trends request the seven days ending on the selected date and support older APIs', async (t) => {
  globalThis.__fitquestSecure.clear();
  const queries = [];
  let legacy = false;
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    assert.equal(options.method, 'GET');
    if (parsed.pathname === '/training/nutrition')
      return { status: 200, json: async () => ({ target: null }) };
    const { date, window } = Object.fromEntries(parsed.searchParams);
    queries.push([date, window]);
    if (legacy && window) return { status: 400, json: async () => ({ code: 'invalid_request' }) };
    return { status: 200, json: async () => ({ ...emptyFood(), dates: foodWeek(date, window) }) };
  };
  const screen = await mountFood();
  t.after(() => act(() => screen.unmount()));
  const tap = async (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  await tap('Change diary date');
  await tap('2026-10-02');
  await tap('Weekly trends');
  assert.deepEqual(queries.at(-1), ['2026-10-02', 'rolling']);
  assert.match(renderedTrainingText(screen), /2026-09-26 – 2026-10-02/);
  const reads = queries.length;
  await tap('Food diary');
  assert.match(renderedTrainingText(screen), /Your meals/);
  await tap('Weekly trends');
  assert.match(renderedTrainingText(screen), /2026-09-26 – 2026-10-02/);
  assert.equal(queries.length, reads, 'the two windows remain independently available');
  await tap('Food diary');
  legacy = true;
  t.mock.timers.setTime(Date.now() + 30_001);
  await tap('Weekly trends');
  assert.deepEqual(queries.slice(-2), [
    ['2026-10-02', 'rolling'],
    ['2026-10-02', undefined],
  ]);
  assert.match(renderedTrainingText(screen), /Showing the calendar week/);
});

test('the composer keeps a selected Snack through clarification, lost response and final confirmation', async (t) => {
  globalThis.__fitquestSecure.clear();
  const state = nutritionCacheFixture('Existing meal');
  const commands = [];
  const operations = new Map();
  let offline = false;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const reply = (data) => ({ status: 200, json: async () => structuredClone(data) });
    if (path === '/training/nutrition') return reply({ target: null });
    if (path === '/food') return reply(state);
    if (path.includes('/operations/')) {
      if (offline) throw Error('Status unavailable');
      return reply(operations.get(path.split('/').at(-1)));
    }
    const command = JSON.parse(options.body);
    commands.push(command);
    const operation = {
      id: command.operationId,
      status: 'completed',
      error: null,
      candidate: null,
      entryId: null,
    };
    if (command.kind === 'save') {
      operation.entryId = randomUUID();
      state.entries.push({
        ...state.entries[0],
        id: operation.entryId,
        document: command.document,
      });
    } else {
      assert.equal(command.kind, 'interpret');
      operation.candidate = command.previousOperation
        ? {
            intent: 'consumed',
            question: null,
            document: {
              ...foodFixture(),
              meal: 'Dinner',
              name: 'Yogurt bowl',
              date: command.date,
              timeZone: command.timeZone,
            },
          }
        : { intent: 'unclear', question: 'What size was the bowl?', document: null };
    }
    operations.set(operation.id, operation);
    if (command.previousOperation) {
      offline = true;
      throw Error('Lost response');
    }
    return reply(operation);
  };
  let screen = await mountFood();
  t.after(() => act(() => screen.unmount()));
  const tap = (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  const describe = (value) =>
    act(async () => {
      input(screen, 'What I ate').props.onChangeText(value);
      await flush();
    });
  await tap('Log a meal');
  const category = () => input(screen, 'Meal category').props;
  assert.equal(category().accessibilityValue.text, 'Other');
  assert.equal(category().accessibilityState.expanded, false);
  assert.match(renderedTrainingText(screen), /Consumed date[\s\S]*Meal category[\s\S]*What I ate/);
  await tap('Meal category');
  assert.equal(category().accessibilityState.expanded, true);
  assert.equal(input(screen, 'Other').props.accessibilityState.checked, true);
  await tap('Snack');
  assert.equal(category().accessibilityValue.text, 'Snack');
  assert.equal(category().accessibilityState.expanded, false);
  assert.equal(commands.length, 0);
  await describe('A bowl of yogurt');
  await tap('Review with AI');
  assert.match(renderedTrainingText(screen), /What size was the bowl/);
  assert.equal(category().accessibilityValue.text, 'Snack');
  await act(() => screen.unmount());
  screen = await mountFood();
  await tap('Log a meal');
  assert.equal(category().accessibilityValue.text, 'Snack');
  await describe('One cup');
  await tap('Send clarification');
  assert.equal(category().disabled, true);
  assert.equal((await privateFoodDrafts.read('alice')).mealCategory, 'Snack');
  assert.equal(commands[1].previousOperation, commands[0].operationId);
  assert.equal(commands[1].date, commands[0].date);
  assert.equal(commands[1].timeZone, commands[0].timeZone);
  await act(() => screen.unmount());
  offline = false;
  screen = await mountFood();
  const restored = await privateFoodDrafts.read('alice');
  assert.equal(restored.candidate.candidate.document.meal, 'Dinner');
  assert.equal(restored.document.meal, 'Snack');
  assert.equal(commands.length, 2);
  assert.equal(state.entries.length, 1);
  assert.match(renderedTrainingText(screen), /Yogurt bowl[\s\S]*Snack/);
  await tap('Edit values manually');
  assert.equal(category().accessibilityValue.text, 'Snack');
  await tap('Food diary');
  await tap('Log a meal');
  await tap('Confirm and add to food diary');
  assert.deepEqual(
    commands.map((c) => c.kind),
    ['interpret', 'interpret', 'save'],
  );
  assert.equal(commands[2].candidateOperation, commands[1].operationId);
  assert.equal(commands[2].document.meal, 'Snack');
  assert.equal(commands[2].document.date, commands[0].date);
  assert.equal(commands[2].document.timeZone, commands[0].timeZone);
  assert.match(input(screen, 'Open Yogurt bowl').props.accessibilityValue.text, /^Snack/);
  assert.equal((await privateFoodDrafts.read('alice')).mealCategory, undefined);
});

test('every explicit category overrides the proposal, including Other, while untouched entries use the suggestion', async () => {
  const categories = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Other'];
  for (const choice of [...categories, undefined]) {
    globalThis.__fitquestSecure.clear();
    const posts = [];
    globalThis.fetch = async (url, options) => {
      const path = new URL(url).pathname;
      const respond = (data) => ({ status: 200, json: async () => structuredClone(data) });
      if (path === '/training/nutrition') return respond({ target: null });
      if (path === '/food') return respond(emptyFood());
      const cmd = JSON.parse(options.body);
      posts.push(cmd);
      return respond({
        id: cmd.operationId,
        status: 'completed',
        error: null,
        entryId: null,
        candidate: {
          intent: 'consumed',
          question: null,
          document: { ...foodFixture(), date: cmd.date, meal: 'Dinner' },
        },
      });
    };
    const screen = await mountFood();
    const tap = (label) =>
      act(async () => {
        press(screen, label);
        await flush();
      });
    await tap('Log a meal');
    if (choice) {
      await tap('Meal category');
      const options = screen.root
        .findAllByType('Pressable')
        .filter((node) => node.props.accessibilityRole === 'radio');
      assert.deepEqual(
        options.map((node) => node.props.accessibilityLabel),
        categories,
      );
      await tap(choice);
      assert.equal(input(screen, 'Meal category').props.accessibilityValue.text, choice);
    }
    await act(() => input(screen, 'What I ate').props.onChangeText('An apple'));
    await tap('Review with AI');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].message, 'An apple');
    const draft = await privateFoodDrafts.read('alice');
    assert.equal(draft.document.meal, choice ?? 'Dinner');
    assert.equal(draft.candidate.candidate.document.meal, 'Dinner');
    await tap('Correct or clarify with AI');
    assert.equal(input(screen, 'Meal category').props.accessibilityValue.text, choice ?? 'Dinner');
    await tap('Meal category');
    await tap('Lunch');
    await tap('Review current candidate');
    assert.match(renderedTrainingText(screen), /Lunch/);
    assert.equal((await privateFoodDrafts.read('alice')).document.meal, 'Lunch');
    assert.equal(posts.length, 1);
    await act(() => screen.unmount());
  }
});

test('editing a saved meal starts with its category and carries an explicit change through AI and manual save', async (t) => {
  globalThis.__fitquestSecure.clear();
  const state = nutritionCacheFixture('Test sandwich');
  const entry = state.entries[0];
  const commands = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const respond = (data) => ({ status: 200, json: async () => structuredClone(data) });
    if (path === '/training/nutrition') return respond({ target: null });
    if (path === '/food') return respond(state);
    const command = JSON.parse(options.body);
    commands.push(command);
    if (command.kind === 'save') {
      entry.revision++;
      entry.document = command.document;
    }
    return respond({
      id: command.operationId,
      status: 'completed',
      error: null,
      entryId: entry.id,
      candidate:
        command.kind === 'save'
          ? null
          : {
              intent: 'consumed',
              question: null,
              document: { ...entry.document, meal: 'Breakfast', servings: 2 },
            },
    });
  };
  const screen = await mountFood();
  t.after(() => act(() => screen.unmount()));
  const tap = (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  await tap('Open Test sandwich');
  await tap('Correct this entry with AI');
  assert.equal(input(screen, 'Meal category').props.accessibilityValue.text, 'Breakfast');
  await tap('Meal category');
  await tap('Dinner');
  await act(() => input(screen, 'What I ate').props.onChangeText('I ate two portions'));
  await tap('Review with AI');
  await tap('Edit values manually');
  assert.equal(input(screen, 'Meal category').props.accessibilityValue.text, 'Dinner');
  await tap('Meal category');
  await tap('Lunch');
  await tap('Save entry changes');
  assert.equal(commands.length, 2);
  assert.equal(commands[1].entryId, entry.id);
  assert.equal(commands[1].expectedRevision, 1);
  assert.equal(commands[1].candidateOperation, commands[0].operationId);
  assert.equal(entry.document.meal, 'Lunch');
  assert.equal(entry.document.servings, 2);
  assert.equal(state.entries.length, 1);
  assert.match(input(screen, 'Open Test sandwich').props.accessibilityValue.text, /^Lunch/);
});

test('nutrition manual entry preserves unknowns, saves once and past-day trends update without completion writes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const state = emptyFood(),
    ops = new Map();
  let interpretations = 0,
    posts = 0;
  globalThis.fetch = async (url, options) => {
    url = String(url);
    assert.equal(options.headers['X-FitQuest-Food'], '1');
    if (options.method === 'GET') {
      if (!url.includes('/operations/')) state.today = new Date().toISOString().slice(0, 10);
      return {
        status: 200,
        json: async () =>
          structuredClone(url.includes('/operations/') ? ops.get(url.split('/').at(-1)) : state),
      };
    }
    posts++;
    const cmd = JSON.parse(options.body);
    if (cmd.kind === 'interpret') interpretations++;
    const op = {
      id: cmd.operationId,
      status: 'completed',
      error: null,
      candidate: null,
      entryId: '33333333-3333-4333-8333-333333333333',
    };
    if (cmd.kind === 'save') {
      state.entries = [
        {
          id: op.entryId,
          revision: 1,
          document: cmd.document,
          createdAt: '2026-10-04T12:00:00Z',
          updatedAt: '2026-10-04T12:00:00Z',
          deletedAt: null,
          undoUntil: null,
        },
      ];
      state.days = [{ date: foodDay, revision: 1, complete: false }];
    }
    ops.set(op.id, op);
    return { status: 200, json: async () => op };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /Calories Logged/);
  assert.equal(input(screen, 'Change diary date').props.accessibilityValue.text, '2026-10-04');
  await act(async () => press(screen, 'Change diary date'));
  assert.equal(input(screen, '2026-10-05').props.disabled, true);
  assert.equal(input(screen, 'Today, 2026-10-04').props.accessibilityState.selected, true);
  await act(async () => press(screen, 'Change diary date'));
  assert.doesNotMatch(text(screen), /Diary date ·|Today · partial logged intake|No food logged/);
  await act(async () => press(screen, 'Log a meal'));
  await act(async () => press(screen, 'Meal category'));
  await act(async () => press(screen, 'Lunch'));
  await act(async () => press(screen, 'Enter manually'));
  assert.equal(input(screen, 'Meal category').props.accessibilityValue.text, 'Lunch');
  for (const [label, value] of [
    ['Meal name', 'Synthetic lunch'],
    ['Food 1', 'Test sandwich'],
    ['Portion 1', '1 sandwich'],
    ['Calories 1 (kcal, optional)', '420.25'],
    ['Protein 1 (g, optional)', '22'],
    ['Fiber 1 (g, optional)', '3.5'],
    ['Total sugar 1 (g, optional)', '0'],
  ])
    await act(async () => {
      input(screen, label).props.onChangeText(value);
      await flush();
    });
  assert.equal(input(screen, 'Add to food diary').props.disabled, false);
  await act(async () => {
    press(screen, 'Add to food diary');
    await flush();
    await flush();
  });
  assert.equal(posts, 1);
  assert.equal(interpretations, 0);
  assert.equal(state.entries[0].document.meal, 'Lunch');
  assert.equal(state.entries[0].document.items[0].nutrients.carbs.value, null);
  assert.match(text(screen), /420.3|420\.3/);
  assert.match(text(screen), /Fiber: 3\.5 g/);
  assert.match(text(screen), /Total sugar: 0 g/);
  await act(async () => press(screen, 'Open Synthetic lunch'));
  assert.match(text(screen), /Fiber: 3\.5 g/);
  assert.match(text(screen), /Total sugar: 0 g/);
  await act(async () => press(screen, 'Food diary'));
  assert.doesNotMatch(text(screen), /Mark day complete|Reopen this day/);
  await act(async () => {
    t.mock.timers.setTime(new Date('2026-10-05T12:00:00Z').getTime());
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
    await flush();
    await flush();
  });
  assert.match(text(screen), /2026-10-05/);
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-04');
    await flush();
    await flush();
  });
  await act(async () => press(screen, 'Weekly trends'));
  assert.match(text(screen), /qualifying logged past/);
  assert.match(text(screen), /No known logged past-day data/);
  assert.equal(posts, 1);
});

test('food lost save response checks existing operation and never reinterprets; a draft survives navigation and reopen', async (t) => {
  globalThis.__fitquestSecure.clear();
  const state = emptyFood();
  let savedOp;
  let posts = 0;
  let statusReads = 0;
  globalThis.fetch = async (url, options) => {
    url = String(url);
    if (options.method === 'GET') {
      if (url.includes('/operations/') && ++statusReads === 1)
        throw Error('Synthetic status read temporarily unavailable');
      return {
        status: 200,
        json: async () => (url.includes('/operations/') ? savedOp : state),
      };
    }
    posts++;
    const cmd = JSON.parse(options.body);
    savedOp = {
      id: cmd.operationId,
      status: 'completed',
      error: null,
      candidate: {
        intent: 'unclear',
        question: 'How much pasta did you eat?',
        document: null,
      },
      entryId: null,
    };
    throw Error('lost response');
  };
  let screen = await mountFood();
  await act(async () => press(screen, 'Log a meal'));
  await act(async () => {
    input(screen, 'What I ate').props.onChangeText('I had pasta.');
    await flush();
  });
  await act(async () => press(screen, 'Food diary'));
  assert.match(text(screen), /Log a meal/);
  await act(async () => screen.unmount());
  screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Log a meal'));
  assert.equal(input(screen, 'What I ate').props.value, 'I had pasta.');
  await act(async () => {
    press(screen, 'Review with AI');
    await flush();
  });
  assert.equal(posts, 1);
  assert.equal(input(screen, 'Review with AI').props.disabled, true);
  await act(async () => {
    press(screen, 'Check food status');
    await flush();
  });
  assert.equal(posts, 1);
  assert.match(text(screen), /How much pasta/);
  assert.equal((await privateFoodDrafts.read('alice')).pending, null);
});

test('diary opens today while preserving an old draft and keeps its consumed date across midnight', async (t) => {
  globalThis.__fitquestSecure.clear();
  const intervals = [];
  const originalInterval = globalThis.setInterval;
  t.mock.method(globalThis, 'setInterval', (fn, ms, ...args) => {
    if (ms === 1000) intervals.push(fn);
    return originalInterval(fn, ms, ...args);
  });
  const originalOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () {
    return { ...originalOptions.call(this), timeZone: 'America/New_York' };
  });
  const queries = [],
    commands = [];
  globalThis.fetch = async (url, options) => {
    if (options.method !== 'GET') {
      commands.push(JSON.parse(options.body));
      throw Error('unexpected mutation');
    }
    const u = new URL(String(url));
    const date = u.searchParams.get('date') ?? foodDay;
    if (u.pathname === '/api/food') queries.push(date);
    return {
      status: 200,
      json: async () => ({
        dates: foodWeek(date),
        today: new Date().toISOString().slice(0, 10),
        days: [],
        entries: [],
      }),
    };
  };
  await privateFoodDrafts.write('alice', {
    message: 'Synthetic unfinished meal',
    document: null,
    candidate: null,
    pending: null,
    editingId: null,
    editingRevision: null,
    date: '2026-10-02',
    timeZone: 'America/Los_Angeles',
    savedAt: Date.now() - 3 * 86400000,
  });
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /2026-10-04/);
  assert.match(text(screen), /Log a meal/);
  assert.equal((await privateFoodDrafts.read('alice')).date, '2026-10-02');
  await act(async () => press(screen, 'Log a meal'));
  assert.equal(input(screen, 'What I ate').props.value, 'Synthetic unfinished meal');
  await act(async () => {
    t.mock.timers.setTime(new Date('2026-10-05T04:00:01Z').getTime());
    for (const fn of intervals) fn();
    await flush();
  });
  assert.match(text(screen), /2026-10-02/);
  assert.equal((await privateFoodDrafts.read('alice')).date, '2026-10-02');
  await act(async () => {
    press(screen, 'Food diary');
    await flush();
    await flush();
    await flush();
  });
  assert.match(text(screen), /2026-10-05/);
  assert.equal(commands.length, 0);
});

test('historical diary browsing survives foreground and timezone change while new entries use the selected date', async (t) => {
  globalThis.__fitquestSecure.clear();
  let zone = 'America/New_York';
  const originalOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () {
    return { ...originalOptions.call(this), timeZone: zone };
  });
  const reads = [];
  globalThis.fetch = async (url) => {
    reads.push(new URL(String(url)).searchParams.get('timeZone'));
    const date = new URL(String(url)).searchParams.get('date') ?? foodDay;
    return {
      status: 200,
      json: async () => ({
        dates: foodWeek(date),
        today: foodDay,
        entries: [],
        days: [],
      }),
    };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-03');
    await flush();
    await flush();
  });
  await act(async () => {
    zone = 'America/Los_Angeles';
    t.mock.timers.setTime(new Date('2026-10-05T12:00:00Z').getTime());
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
    await flush();
  });
  assert.match(text(screen), /2026-10-03/);
  assert.doesNotMatch(text(screen), /America\/Los_Angeles/);
  assert(reads.includes('America/Los_Angeles'));
  await act(async () => press(screen, 'Log a meal'));
  await act(async () => press(screen, 'Enter manually'));
  assert.equal(input(screen, 'Consumed date (YYYY-MM-DD)').props.value, '2026-10-03');
});

test('unreadable food draft is preserved through restore failure and retry', async (t) => {
  globalThis.__fitquestSecure.clear();
  await privateFoodDrafts.write('alice', {
    date: foodDay,
    timeZone: 'America/New_York',
    savedAt: Date.now(),
  });
  const before = new Map(globalThis.__fitquestSecure);
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => emptyFood(),
  });
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /It has not been removed/);
  await act(async () => {
    press(screen, 'Retry restoring food draft');
    await flush();
  });
  assert.deepEqual(globalThis.__fitquestSecure, before);
  assert.doesNotMatch(text(screen), /Log a meal/);
});

test('food drafts are cleared with account cleanup and never read under a different account', async () => {
  globalThis.__fitquestSecure.clear();
  const d = {
    message: 'Private food draft',
    date: foodDay,
    timeZone: 'UTC',
    document: null,
    candidate: null,
    pending: null,
    editingId: null,
    editingRevision: null,
    savedAt: Date.now(),
  };
  await privateFoodDrafts.write('alice', d);
  assert.equal(await privateFoodDrafts.read('bob'), null);
  await privateDrafts.clear('alice');
  assert.equal(await privateFoodDrafts.read('alice'), null);
});

const { FoodLibraryScreen } = await import('../src/features/nutrition/FoodLibraryScreen.tsx');
const { useMealLibrary } = await import('../src/features/nutrition/useMealLibrary.ts');

const { privateLibraryDrafts } =
  await import('../src/features/onboarding/onboardingDraftStorage.ts');

function LibraryFixture(props) {
  const library = useMealLibrary(true, props.accessToken, props.onSessionEnded);
  return React.createElement(FoodLibraryScreen, { ...props, library, onDiaryChanged() {} });
}

async function mountLibrary(extra = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(LibraryFixture, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onTab: () => {},
        onBack: () => {},
        date: foodDay,
        sourceEntry: null,
        ...extra,
      }),
    );
    await flush();
    await flush();
  });
  return screen;
}

test('meal builder estimates a batch once, recovers the lost reply and saves without logging', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { recipePortion } = await import('../../backend/src/shared/foodContract.ts');
  const posts = [];
  let estimate, saved;
  const id = '66666666-6666-4666-8666-666666666666';
  const reply = (value) => ({
    status: 200,
    json: async () => structuredClone(value),
  });
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/food-library')) return reply({ items: saved ? [saved] : [] });
    if (path.endsWith('/food/operations/' + estimate?.id)) return reply(estimate);
    const cmd = JSON.parse(options.body);
    posts.push(cmd);
    if (cmd.kind === 'estimateRecipe') {
      const items = cmd.ingredients.map((input, i) => ({
        ...recipePortion(input),
        nutrients: Object.fromEntries(
          Object.entries({
            calories: 200 - i * 100,
            protein: 10,
            carbs: 28,
            fat: 5,
            fiber: 3,
            sugar: 2,
          }).map(([key, value]) => [key, { value, source: 'estimated' }]),
        ),
      }));
      estimate = {
        id: cmd.operationId,
        status: 'completed',
        entryId: null,
        error: null,
        candidate: {
          intent: 'planned',
          question: null,
          document: { ...foodFixture(), items, assumptions: ['Plain milk'] },
        },
      };
      throw Error('Lost response');
    }
    assert.equal(cmd.kind, 'save');
    saved = { id, revision: 1, document: cmd.document };
    return reply({ id: cmd.operationId, libraryId: id, entryId: null });
  };
  let screen = await mountLibrary();
  t.after(async () => act(async () => screen.unmount()));
  const tap = async (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  const fill = async (label, value) =>
    act(async () => input(screen, label).props.onChangeText(value));
  await tap('Create meal');
  await fill('Name', 'Morning bowl');
  await tap('Meal category');
  assert.deepEqual(
    screen.root
      .findAllByType('Pressable')
      .filter((n) => n.props.accessibilityRole === 'radio')
      .map((n) => n.props.accessibilityLabel),
    ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Other'],
  );
  await tap('Other');
  assert.equal(input(screen, 'Meal category').props.accessibilityValue.text, 'Other');
  assert.equal(input(screen, 'Meal category').props.accessibilityState.expanded, false);
  await tap('Add ingredient');
  await fill('Ingredient 1, name', 'Oats');
  await fill('Ingredient 1, brand name (optional)', 'Example');
  await fill('Ingredient 1, serving size', '50');
  await tap('Add ingredient');
  await fill('Ingredient 2, name', 'Milk');
  await tap('Unit 2: g');
  await tap('cup');
  await fill('Ingredient 2, serving size', '0.5');
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Ingredient name \d|Brand name \d|Serving size \d/,
  );
  assert.equal(
    screen.root.findAllByType('Text').filter((n) => n.props.children === 'Serving size').length,
    2,
  );
  await fill('Servings in this recipe', '2');
  assert.equal(posts.length, 0);
  await tap('Estimate nutrition with AI');
  assert.deepEqual(posts[0].ingredients, [
    { name: 'Oats', brand: 'Example', quantity: 50, unit: 'g' },
    { name: 'Milk', brand: '', quantity: 0.5, unit: 'cup' },
  ]);
  await act(async () => screen.unmount());
  screen = await mountLibrary();
  await tap('Check estimate status');
  await tap('Resume library draft');
  assert.match(renderedTrainingText(screen), /300 kcal/);
  assert.match(renderedTrainingText(screen), /150 kcal/);
  assert.match(text(screen), /Plain milk/);
  assert.equal(posts.length, 1);
  await tap('Save meal');
  assert.equal(posts[1].estimateOperation, posts[0].operationId);
  assert.equal(saved.document.meal, 'Other');
  assert.equal(saved.document.ingredients[0].item.name, 'Oats · Example');
  assert.equal(saved.document.ingredients[1].item.portion, '0.5 cup');
  assert.equal(posts.length, 2);
  assert.ok(input(screen, 'Morning bowl · v1'));
});

test('library preserves editor draft, supplied/unknown nutrients, ingredient scaling, fractional logging and explicit receipts', async (t) => {
  globalThis.__fitquestSecure.clear();
  const items = [];
  const posts = [];
  const id = '66666666-6666-4666-8666-666666666666';
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET')
      return {
        status: 200,
        json: async () => ({ items: structuredClone(items) }),
      };
    const c = JSON.parse(options.body);
    posts.push(c);
    if (c.kind === 'save')
      items.splice(0, items.length, {
        id,
        revision: (items[0]?.revision ?? 0) + 1,
        document: c.document,
      });
    return {
      status: 200,
      json: async () => ({
        id: c.operationId,
        libraryId: id,
        entryId: c.kind === 'log' ? '77777777-7777-4777-8777-777777777777' : null,
      }),
    };
  };
  let screen = await mountLibrary();
  await act(async () => press(screen, 'Enter recipe manually'));
  await act(async () => press(screen, 'Meal category'));
  await act(async () => press(screen, 'Lunch'));
  for (const [key, value] of [
    ['Recipe name', 'Test bowl'],
    ['Ingredient 1, Ingredient name', 'Oats'],
    ['Ingredient 1, Base portion', '100 g'],
    ['Ingredient 1, Calories (kcal, optional)', '480'],
    ['Batch yield (servings)', '2'],
  ])
    await act(async () => {
      input(screen, key).props.onChangeText(value);
      await flush();
    });
  await act(async () => screen.unmount());
  screen = await mountLibrary();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Resume library draft'));
  assert.equal(input(screen, 'Recipe name').props.value, 'Test bowl');
  assert.equal(input(screen, 'Meal category').props.accessibilityValue.text, 'Lunch');
  assert.equal(input(screen, 'Batch yield (servings)').props.value, '2');
  await act(async () => {
    press(screen, 'Save recipe');
    await flush();
  });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].document.ingredients[0].item.nutrients.protein.value, null);
  assert.match(text(screen), /Earlier diary entries are unchanged/);
  await act(async () => press(screen, 'Test bowl · v1'));
  await act(async () => press(screen, 'Edit saved recipe'));
  await act(async () => press(screen, 'Meal category'));
  assert.equal(input(screen, 'Lunch').props.accessibilityState.checked, true);
  await act(async () => press(screen, 'Snack'));
  await act(async () => {
    press(screen, 'Save new recipe version');
    await flush();
  });
  assert.equal(posts.at(-1).expectedRevision, 1);
  assert.equal(posts.at(-1).document.meal, 'Snack');
  await act(async () => press(screen, 'Test bowl · v2'));
  await act(async () => press(screen, 'Log this meal'));
  await act(async () => press(screen, '0.5 servings'));
  assert.match(text(screen), /120/);
  await act(async () => {
    press(screen, 'Confirm eaten — add to diary');
    await flush();
  });
  assert.equal(posts.at(-1).servings, 0.5);
  assert.equal(posts.at(-1).confirmConsumed, true);
  assert.match(text(screen), /Added to your food diary/);
});

test('unknown library result survives reopen and is recovered without duplicate save or AI; account cleanup clears it', async () => {
  globalThis.__fitquestSecure.clear();
  const item = {
    id: '66666666-6666-4666-8666-666666666666',
    revision: 1,
    document: libraryFromEntry(foodFixture()),
  };
  let posts = 0,
    receipt;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET')
      return {
        status: 200,
        json: async () => (String(url).includes('/operations/') ? receipt : { items: [item] }),
      };
    posts++;
    const c = JSON.parse(options.body);
    receipt = {
      id: c.operationId,
      libraryId: item.id,
      entryId: '77777777-7777-4777-8777-777777777777',
    };
    throw Error('lost acknowledgement');
  };
  let screen = await mountLibrary();
  await act(async () => press(screen, `${item.document.name} · v1`));
  await act(async () => press(screen, 'Log this meal'));
  await act(async () => {
    press(screen, 'Confirm eaten — add to diary');
    await flush();
  });
  assert.equal(posts, 1);
  assert.match(text(screen), /Check library status/);
  await act(async () => screen.unmount());
  screen = await mountLibrary();
  await act(async () => {
    press(screen, 'Check library status');
    await flush();
  });
  assert.equal(posts, 1);
  assert.match(text(screen), /Added to your food diary/);
  assert.equal((await privateLibraryDrafts.read('alice')).pending, null);
  assert.equal(await privateLibraryDrafts.read('bob'), null);
  await act(async () => screen.unmount());
  await privateDrafts.clear('alice');
  assert.equal(await privateLibraryDrafts.read('alice'), null);
});

test('week review and acceptance keep nutrition targets off the calendar and preserve saved values', async (t) => {
  const { nutritionDocumentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { saved } = await batchDocumentState(),
    p = saved.plans[0],
    doc = nutritionDocumentFixture(p.dates);
  p.schemaVersion = 'document-week-v3';
  p.documentOverview = documentOverview(doc);
  let accepts = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/accept')) {
      accepts++;
      p.documentPlan = doc;
      p.reviewState = 'accepted';
      p.acceptedAt = '2026-10-05T12:00:00Z';
      saved.onboarded = true;
    } else assert.equal(options.method, 'GET');
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  assert.doesNotMatch(text(screen), /Recommended nutrition targets|2350/);
  assert(!text(screen).includes('Dumbbell squat'));
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  assert.equal(accepts, 1);
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'week' });
  t.after(async () => act(async () => screen.unmount()));
  assert.doesNotMatch(text(screen), /Recommended nutrition targets|2350/);
  assert.equal(p.documentOverview.nutrition.caloriesKcal, 2350);
  assert.equal(accepts, 1);
});

test('nutrition compares consumed values only to the accepted dated version; unknown values and late dates cannot become zero or leak', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { nutritionDocumentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const state = emptyFood(),
    doc = nutritionDocumentFixture(state.dates);
  const target = {
    planId: 'synthetic-plan',
    planRevision: 3,
    schemaVersion: 'document-week-v3',
    acceptedAt: '2026-10-04T12:00:00Z',
    dates: state.dates,
    timeZone: 'UTC',
    nutrition: doc.nutrition,
  };
  let targetMode = 'valid',
    oldReply;
  globalThis.fetch = async (url, options) => {
    url = String(url);
    assert.equal(options.method, 'GET');
    if (url.includes('/training/nutrition')) {
      if (targetMode === 'late')
        return new Promise((resolve) => {
          oldReply = resolve;
        });
      return {
        status: 200,
        json: async () => ({ target: targetMode === 'valid' ? target : null }),
      };
    }
    return { status: 200, json: async () => state };
  };
  state.entries.push({
    id: '99999999-1111-4111-8111-111111111111',
    revision: 1,
    createdAt: '2026-10-04T12:00:00Z',
    updatedAt: '2026-10-04T12:00:00Z',
    deletedAt: null,
    undoUntil: null,
    document: {
      name: 'Unknown snack',
      meal: 'Snack',
      date: foodDay,
      time: null,
      timeZone: 'UTC',
      servings: 1,
      assumptions: [],
      items: [
        {
          name: 'Snack',
          portion: '1 portion',
          quantity: null,
          unit: null,
          nutrients: {
            calories: { value: null, source: 'unknown' },
            protein: { value: null, source: 'unknown' },
            carbs: { value: null, source: 'unknown' },
            fat: { value: null, source: 'unknown' },
          },
        },
      ],
    },
  });
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert(text(screen).includes('/ 2350 kcal'));
  assert.match(renderedTrainingText(screen), /Protein\s*—\s*\/ 140 g/);
  for (const goal of ['/ 140 g', '/ 70 g', '/ 2350 kcal']) {
    const targetLabel = screen.root
      .findAllByType('Text')
      .find((node) => node.props.children === goal);
    assert.equal(targetLabel.props.numberOfLines, 1);
    assert.equal(targetLabel.props.adjustsFontSizeToFit, true);
  }
  assert(!text(screen).includes('accepted plan revision 3')); // Owner removed this verbose status line.
  assert(!text(screen).includes('0 / 2350'));
  targetMode = 'none';
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-03');
    await flush();
  });
  assert(!text(screen).includes('/ 2350 kcal'));
  assert(!text(screen).includes('2350'));
  targetMode = 'late';
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-02');
    await flush();
  });
  targetMode = 'none';
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-01');
    await flush();
  });
  await act(async () => {
    oldReply({ status: 200, json: async () => ({ target }) });
    await flush();
  });
  assert(!text(screen).includes('2350'));
});

test('simplified weekly charts expose dated unknown, zero, estimated, partial and future states without repeated visual rows', async (t) => {
  const state = emptyFood();
  state.today = '2026-10-02';
  for (const date of ['2026-09-28', '2026-09-29', '2026-10-02', '2026-10-03']) {
    const document = foodFixture();
    document.date = date;
    if (date === '2026-09-29')
      document.items[0].nutrients.protein = { value: 8, source: 'estimated' };
    state.entries.push({
      id: randomUUID(),
      revision: 1,
      document,
      createdAt: 'x',
      updatedAt: 'x',
      deletedAt: null,
      undoUntil: null,
    });
  }
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(_FoodTrends, { state }));
  });
  t.after(async () => act(async () => screen.unmount()));
  const labels = screen.root
    .findAllByType('View')
    .filter((n) => n.props.accessible)
    .map((n) => n.props.accessibilityLabel);
  assert.equal(labels.length, 28);
  assert.ok(labels.includes('Carbs, 2026-09-28: Unknown, excluded from average'));
  assert.ok(labels.includes('Fat, 2026-09-28: 0 g, past logged intake'));
  assert.ok(labels.some((l) => l.includes('Protein, 2026-09-29: 8 g, includes estimates')));
  assert.ok(labels.some((l) => l.includes('2026-10-02:') && l.includes('today partial')));
  assert.ok(labels.includes('Calories, 2026-10-03: Future, excluded'));
  assert.ok(labels.includes('Calories, 2026-09-30: Not logged, excluded'));
  const visible = renderedTrainingText(screen);
  assert.doesNotMatch(visible, /2026-09-28:|2026-10-02:|Complete|In progress/);
  assert.match(visible, /10.1 g \/ day/);
  assert.match(visible, /0 g \/ day/);
});

function nutritionCacheFixture(name, date = foodDay) {
  const document = { ...foodFixture(), name, date };
  return {
    dates: foodWeek(date),
    today: date,
    days: [],
    entries: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        revision: 1,
        document,
        createdAt: '2026-10-04T12:00:00Z',
        updatedAt: '2026-10-04T12:00:00Z',
        deletedAt: null,
        undoUntil: null,
      },
    ],
  };
}

test('nutrition tab retains loaded data, avoids repeat reads for 30 seconds and refreshes without a loading flash', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { saved } = await batchDocumentState('accepted');
  let diary = nutritionCacheFixture('Cached synthetic meal'),
    calories = 2400,
    delay = false;
  const reads = { diary: 0, target: 0 },
    waiting = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET', 'tab visits never send commands or AI requests');
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/training/nutrition')) reads.target++;
    else if (path.endsWith('/food')) reads.diary++;
    else return { status: 200, json: async () => structuredClone(saved) };
    if (delay)
      await new Promise((resolve, reject) => {
        waiting.push(resolve);
        options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
      });
    return {
      status: 200,
      json: async () =>
        path.endsWith('/food')
          ? structuredClone(diary)
          : {
              target: {
                planId: saved.plans[0].id,
                planRevision: 1,
                schemaVersion: 'document-week-v3',
                acceptedAt: '2026-10-04T12:00:00Z',
                dates: foodWeek(foodDay),
                timeZone: 'America/New_York',
                nutrition: {
                  version: 1,
                  status: 'available',
                  caloriesKcal: calories,
                  proteinGrams: 150,
                  carbohydrateGrams: 300,
                  fatGrams: 70,
                  rationale: null,
                },
              },
            },
    };
  };
  const screen = await mountTraining({
    initialState: saved,
    initialTab: 'today',
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.deepEqual(reads, { diary: 0, target: 0 }, 'nutrition loads lazily');
  await act(async () => {
    press(screen, 'Nutrition');
    await flush();
    await flush();
  });
  const mounted = screen.root.findByType(NutritionScreen);
  assert.match(text(screen), /Cached synthetic meal/);
  assert.match(text(screen), /2400/);
  assert.deepEqual(reads, { diary: 1, target: 1 });
  await act(async () => press(screen, 'Today'));
  assert.equal(mounted.props.active, false);
  assert.equal(mounted.parent.props.accessibilityElementsHidden, true);
  assert.equal(mounted.parent.props.style.display, 'none');
  await act(async () => {
    press(screen, 'Nutrition');
    await flush();
  });
  assert.equal(screen.root.findByType(NutritionScreen), mounted);
  assert.deepEqual(reads, { diary: 1, target: 1 });
  assert.doesNotMatch(text(screen), /Restoring your food draft|Loading your food diary/);
  await act(async () => press(screen, 'Today'));
  delay = true;
  t.mock.timers.setTime(Date.now() + 30_001);
  await act(async () => {
    press(screen, 'Nutrition');
    await flush();
  });
  assert.deepEqual(reads, { diary: 2, target: 2 });
  assert.match(text(screen), /Cached synthetic meal/);
  assert.match(text(screen), /2400/);
  assert.doesNotMatch(text(screen), /Restoring your food draft|Loading your food diary/);
  await act(async () => press(screen, 'Today'));
  await act(async () => {
    press(screen, 'Nutrition');
    await flush();
  });
  assert.deepEqual(reads, { diary: 2, target: 2 }, 'pending refreshes are reused');
  diary = nutritionCacheFixture('Refreshed synthetic meal');
  calories = 2500;
  await act(async () => {
    for (const resolve of waiting) resolve();
    await flush();
    await flush();
  });
  assert.match(text(screen), /Refreshed synthetic meal/);
  assert.match(text(screen), /2500/);
  assert.doesNotMatch(text(screen), /Cached synthetic meal/);
  assert.deepEqual(reads, { diary: 2, target: 2 }, 'no duplicate refresh is queued');
  delay = false;
  await act(async () => {
    screen.update(
      React.createElement(TrainingScreen, {
        initialState: saved,
        initialTab: 'today',
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        refreshVersion: 1,
      }),
    );
    await flush();
    await flush();
  });
  assert.deepEqual(reads, { diary: 2, target: 3 }, 'profile/plan refresh revalidates targets');
});

test('nutrition refresh failure keeps saved data visible and a retry checks the server', async (t) => {
  globalThis.__fitquestSecure.clear();
  let fail = false,
    reads = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (String(url).includes('/training/nutrition'))
      return { status: 200, json: async () => ({ target: null }) };
    reads++;
    return {
      status: fail ? 503 : 200,
      json: async () =>
        fail ? { code: 'unavailable' } : nutritionCacheFixture('Still saved meal'),
    };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  fail = true;
  await act(async () => {
    for (const fn of globalThis.__fitquestAppStateListeners) fn('active');
    await flush();
  });
  assert.match(text(screen), /Still saved meal/);
  assert.doesNotMatch(text(screen), /Loading your food diary/);
  assert.match(text(screen), /result could not be confirmed/);
  fail = false;
  await act(async () => {
    press(screen, 'Reload food diary');
    await flush();
  });
  assert.equal(reads, 3);
  assert.doesNotMatch(text(screen), /result could not be confirmed/);
});

test('returning to nutrition after midnight loads the new day without presenting yesterday as today', async (t) => {
  globalThis.__fitquestSecure.clear();
  const queries = [],
    waiting = [];
  let delay = false;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    const u = new URL(String(url));
    if (u.pathname.endsWith('/training/nutrition'))
      return { status: 200, json: async () => ({ target: null }) };
    const date = u.searchParams.get('date');
    queries.push(date);
    if (delay)
      await new Promise((resolve, reject) => {
        waiting.push(resolve);
        options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
      });
    return {
      status: 200,
      json: async () =>
        nutritionCacheFixture(date === foodDay ? 'Yesterday meal' : 'New day meal', date),
    };
  };
  const props = {
    userId: 'alice',
    accessToken: async () => 'alice-token',
    onTab() {},
  };
  const screen = await mountFood(props);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () =>
    screen.update(React.createElement(NutritionScreen, { ...props, active: false })),
  );
  t.mock.timers.setTime(new Date('2026-10-05T18:00:00Z').getTime());
  delay = true;
  await act(async () => {
    screen.update(React.createElement(NutritionScreen, props));
    await flush();
  });
  assert.match(text(screen), /2026-10-05/);
  assert.doesNotMatch(text(screen), /Yesterday meal/);
  await act(async () => {
    delay = false;
    for (const resolve of waiting) resolve();
    await flush();
    await flush();
  });
  assert.equal(queries.at(-1), '2026-10-05');
  assert.match(text(screen), /New day meal/);
  assert.doesNotMatch(text(screen), /Yesterday meal/);
});

test('nutrition memory belongs to the mounted account and late refreshes cannot cross an account switch', async (t) => {
  globalThis.__fitquestSecure.clear();
  let delayAlice = false,
    late;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (String(url).includes('/training/nutrition'))
      return { status: 200, json: async () => ({ target: null }) };
    const isAlice = options.headers.Authorization === 'Bearer alice-token';
    if (isAlice && delayAlice)
      await new Promise((resolve) => {
        late = resolve;
      });
    return {
      status: 200,
      json: async () =>
        nutritionCacheFixture(isAlice ? 'Alice synthetic meal' : 'Bob synthetic meal'),
    };
  };
  const screen = await mountFood();
  t.after(async () => {
    if (late) late();
    await act(async () => screen.unmount());
  });
  assert.match(text(screen), /Alice synthetic meal/);
  delayAlice = true;
  await act(async () => {
    press(screen, 'Reload food diary');
    await flush();
  });
  await act(async () => {
    screen.update(
      React.createElement(NutritionScreen, {
        userId: 'bob',
        accessToken: async () => 'bob-token',
        onTab() {},
      }),
    );
    await flush();
    await flush();
  });
  assert.doesNotMatch(text(screen), /Alice synthetic meal/);
  assert.match(text(screen), /Bob synthetic meal/);
  await act(async () => {
    late();
    await flush();
  });
  assert.doesNotMatch(text(screen), /Alice synthetic meal/);
  assert.match(text(screen), /Bob synthetic meal/);
});

test('food interpretation recovers a completed clarification with one status GET after an expired response token or lost response, without a second POST or sign-out', async (t) => {
  const { foodFixture } = await import('../../backend/src/tests/fixtures/foodFixture.ts');
  for (const failure of ['expired-token', 'lost-response']) {
    globalThis.__fitquestSecure.clear();
    let posted = false,
      ended = 0,
      command;
    const calls = [];
    const document = { ...foodFixture(), date: foodDay };
    globalThis.fetch = async (url, options) => {
      calls.push({
        url: String(url),
        method: options.method,
        token: options.headers.Authorization,
      });
      if (options.method === 'POST') {
        assert(!posted, 'never replay a paid POST');
        posted = true;
        command = JSON.parse(options.body);
        if (failure === 'lost-response') throw Error('synthetic network interruption');
        return { status: 401, json: async () => ({ code: 'session_ended' }) };
      }
      if (String(url).includes('/operations/')) {
        assert.equal(options.headers.Authorization, 'Bearer fresh-token');
        return {
          status: 200,
          json: async () => ({
            id: command.operationId,
            status: 'completed',
            error: null,
            entryId: null,
            candidate: {
              intent: 'consumed',
              question: 'Synthetic portion clarification?',
              document,
            },
          }),
        };
      }
      return {
        status: 200,
        json: async () =>
          String(url).includes('/training/nutrition') ? { target: null } : emptyFood(),
      };
    };
    const screen = await mountFood({
      accessToken: async () => (posted ? 'fresh-token' : 'old-token'),
      onSessionEnded: () => ended++,
    });
    t.after(async () => act(async () => screen.unmount()));
    await act(async () => press(screen, 'Log a meal'));
    await act(async () =>
      input(screen, 'What I ate').props.onChangeText('Synthetic breakfast and lunch.'),
    );
    await act(async () => {
      press(screen, 'Review with AI');
      await flush();
    });
    assert.match(text(screen), /Synthetic portion clarification/);
    assert.doesNotMatch(text(screen), /result could not be confirmed/);
    assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
    assert.equal(calls.filter((c) => c.url.includes('/operations/')).length, 1);
    assert.equal(ended, 0);
    const draft = await privateFoodDrafts.read('alice');
    assert.equal(draft.pending, null);
    assert.equal(draft.candidate.id, command.operationId);
    assert.deepEqual(draft.document, document);
    await act(async () => screen.unmount());
  }
});

test('returning to nutrition checks the exact saved pending food operation and restores its review without dispatch', async (t) => {
  globalThis.__fitquestSecure.clear();
  const command = {
    kind: 'interpret',
    operationId: randomUUID(),
    message: 'Synthetic held meal.',
    date: foodDay,
    timeZone: 'UTC',
    previousOperation: null,
    entryId: null,
    expectedRevision: null,
  };
  await privateFoodDrafts.write('alice', {
    message: command.message,
    document: null,
    candidate: null,
    pending: command,
    editingId: null,
    editingRevision: null,
    date: foodDay,
    timeZone: 'UTC',
    savedAt: Date.now(),
  });
  let statusReads = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (String(url).includes('/operations/')) {
      statusReads++;
      assert(String(url).endsWith(command.operationId));
      return {
        status: 200,
        json: async () => ({
          id: command.operationId,
          status: 'completed',
          error: null,
          candidate: {
            intent: 'unclear',
            question: 'Synthetic saved clarification?',
            document: null,
          },
          entryId: null,
        }),
      };
    }
    return {
      status: 200,
      json: async () =>
        String(url).includes('/training/nutrition') ? { target: null } : emptyFood(),
    };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /Synthetic saved clarification/);
  assert.equal(statusReads, 1);
  assert.equal((await privateFoodDrafts.read('alice')).pending, null);
});

test('transient Auth verification hides private screens for a retry while preserving the stored session and pending food draft', async (t) => {
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  const command = {
    kind: 'interpret',
    operationId: randomUUID(),
    message: 'Synthetic private meal.',
    date: foodDay,
    timeZone: 'UTC',
    previousOperation: null,
    entryId: null,
    expectedRevision: null,
  };
  const draft = {
    message: command.message,
    document: null,
    candidate: null,
    pending: command,
    editingId: null,
    editingRevision: null,
    date: foodDay,
    timeZone: 'UTC',
    savedAt: Date.now(),
  };
  await privateFoodDrafts.write('alice', draft);
  mock.verify = async () => {
    throw Error('synthetic Auth network failure');
  };
  let reads = 0;
  globalThis.fetch = async (url) => {
    reads++;
    return {
      status: 200,
      json: async () =>
        String(url).endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] },
    };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert(input(screen, 'Retry session verification'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Sign in' }).length, 0);
  assert.equal(reads, 0);
  assert.equal(mock.session, alice);
  assert.deepEqual(await privateFoodDrafts.read('alice'), draft);
  mock.verify = async () => ({ data: { user: alice.user }, error: null });
  await act(async () => {
    press(screen, 'Retry session verification');
    await flush();
  });
  assert.match(text(screen), /Before we begin/);
  assert.deepEqual(await privateFoodDrafts.read('alice'), draft);
});

test('food recovery retains the same request after a missing receipt and retries a command only on an explicit tap', async (t) => {
  globalThis.__fitquestSecure.clear();
  const commands = [];
  let ended = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') {
      commands.push(JSON.parse(options.body));
      if (commands.length === 1) return { status: 401, json: async () => ({}) };
      return {
        status: 200,
        json: async () => ({
          id: commands[0].operationId,
          status: 'completed',
          error: null,
          entryId: null,
          candidate: {
            intent: 'unclear',
            question: 'Synthetic retry clarification?',
            document: null,
          },
        }),
      };
    }
    if (String(url).includes('/operations/'))
      return {
        status: 404,
        json: async () => ({ code: 'food_operation_missing' }),
      };
    return {
      status: 200,
      json: async () =>
        String(url).includes('/training/nutrition') ? { target: null } : emptyFood(),
    };
  };
  const screen = await mountFood({ onSessionEnded: () => ended++ });
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Log a meal'));
  await act(async () => input(screen, 'What I ate').props.onChangeText('Synthetic meal.'));
  await act(async () => {
    press(screen, 'Review with AI');
    await flush();
  });
  assert.equal(commands.length, 1);
  assert.equal(ended, 0);
  assert.deepEqual((await privateFoodDrafts.read('alice')).pending, commands[0]);
  await act(async () => {
    press(screen, 'Retry saved request');
    await flush();
  });
  assert.deepEqual(commands, [commands[0], commands[0]]);
  assert.match(text(screen), /Synthetic retry clarification/);
});

test('food recovery never accepts another operation receipt and a second confirmed unauthorized read ends the session', async (t) => {
  for (const outcome of ['mismatched', 'unauthorized']) {
    globalThis.__fitquestSecure.clear();
    let command,
      posts = 0,
      ended = 0;
    globalThis.fetch = async (url, options) => {
      if (options.method === 'POST') {
        posts++;
        command = JSON.parse(options.body);
        return { status: 401, json: async () => ({}) };
      }
      if (String(url).includes('/operations/'))
        return outcome === 'unauthorized'
          ? { status: 401, json: async () => ({}) }
          : {
              status: 200,
              json: async () => ({
                id: randomUUID(),
                status: 'completed',
                error: null,
                entryId: null,
                candidate: {
                  intent: 'unclear',
                  question: 'Must not display this other receipt.',
                  document: null,
                },
              }),
            };
      return {
        status: 200,
        json: async () =>
          String(url).includes('/training/nutrition') ? { target: null } : emptyFood(),
      };
    };
    const screen = await mountFood({ onSessionEnded: () => ended++ });
    t.after(async () => act(async () => screen.unmount()));
    await act(async () => press(screen, 'Log a meal'));
    await act(async () => input(screen, 'What I ate').props.onChangeText('Synthetic meal.'));
    await act(async () => {
      press(screen, 'Review with AI');
      await flush();
    });
    assert.equal(posts, 1);
    assert.equal(ended, outcome === 'unauthorized' ? 1 : 0);
    assert.doesNotMatch(text(screen), /Must not display/);
    if (outcome === 'mismatched')
      assert.deepEqual((await privateFoodDrafts.read('alice')).pending, command);
    await act(async () => screen.unmount());
  }
});

test('a transient refreshed-session verification preserves the pending food identity and retries the latest session before revealing private screens', async (t) => {
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  globalThis.fetch = async (url) => ({
    status: 200,
    json: async () =>
      String(url).endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] },
  });
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  const pending = {
    kind: 'interpret',
    operationId: randomUUID(),
    message: 'Synthetic retained meal.',
    date: foodDay,
    timeZone: 'UTC',
    previousOperation: null,
    entryId: null,
    expectedRevision: null,
  };
  await privateFoodDrafts.write('alice', {
    message: pending.message,
    document: null,
    candidate: null,
    pending,
    editingId: null,
    editingRevision: null,
    date: foodDay,
    timeZone: 'UTC',
    savedAt: Date.now(),
  });
  mock.verify = async () => ({
    data: { user: null },
    error: { name: 'AuthRetryableFetchError', status: 503 },
  });
  await act(async () => {
    mock.session = { ...alice, access_token: 'fresh-alice-token' };
    mock.authListener('TOKEN_REFRESHED', mock.session);
    await flush();
  });
  assert(input(screen, 'Retry session verification'));
  assert.doesNotMatch(text(screen), /Before we begin/);
  assert.equal((await privateFoodDrafts.read('alice')).pending.operationId, pending.operationId);
  mock.verify = async (token) => {
    assert.equal(token, 'fresh-alice-token');
    return { data: { user: alice.user }, error: null };
  };
  await act(async () => {
    press(screen, 'Retry session verification');
    await flush();
  });
  assert.match(text(screen), /Before we begin/);
  assert.equal((await privateFoodDrafts.read('alice')).pending.operationId, pending.operationId);
});

test('an expired saved food candidate preserves the original message instead of clearing it during automatic status recovery', async (t) => {
  globalThis.__fitquestSecure.clear();
  const pending = {
    kind: 'interpret',
    operationId: randomUUID(),
    message: 'Synthetic recoverable original meal.',
    date: foodDay,
    timeZone: 'UTC',
    previousOperation: null,
    entryId: null,
    expectedRevision: null,
  };
  await privateFoodDrafts.write('alice', {
    message: pending.message,
    document: null,
    candidate: null,
    pending,
    editingId: null,
    editingRevision: null,
    date: foodDay,
    timeZone: 'UTC',
    savedAt: Date.now(),
  });
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    return {
      status: 200,
      json: async () =>
        String(url).includes('/operations/')
          ? {
              id: pending.operationId,
              status: 'completed',
              error: null,
              candidate: null,
              entryId: null,
            }
          : String(url).includes('/training/nutrition')
            ? { target: null }
            : emptyFood(),
    };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /conversation expired/);
  assert.equal(input(screen, 'What I ate').props.value, pending.message);
  assert.equal((await privateFoodDrafts.read('alice')).message, pending.message);
});
