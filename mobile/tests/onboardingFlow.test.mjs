import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFileSync } from 'node:fs';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import {
  alice,
  OnboardingScreen,
  privateDrafts,
  payload,
  flush,
  input,
  text,
  press,
  signOutThroughAccount,
  resetAuth,
  mount,
  credentials,
  renderedTrainingText,
} from './flowSetup.mjs';

import {
  onboardingFixture,
  deletionReceipt,
  grantedPlanningConsent,
  trainingState,
  trainingServer,
  mountTraining,
  hasTrainingAccess,
  overviewUiState,
  fixedQuestions,
  fixedFixture,
} from './flowFixtures.mjs';

async function mountOnboarding(props = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(OnboardingScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        ...props,
      }),
    );
    await flush();
  });
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  return screen;
}

test('disclosure precedes a minimal conversation; structured context is never silently confirmed', async () => {
  resetAuth(alice);
  let saved = { ...onboardingFixture(), generationEnabled: true };
  let commands = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands')) commands.push(JSON.parse(options.body));
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  assert.ok(text(screen).includes('adults 18+'));
  assert.ok(text(screen).includes('OpenAI'));
  assert.ok(text(screen).includes('Provider retention'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Onboarding message' }).length, 0);
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  assert.ok(text(screen).includes(saved.opening));
  for (const extra of [
    'Review understanding',
    'Your understanding',
    'Current activity unknown',
    'Athlete report',
    'Provisional retention',
    'Refresh conversation',
    'Skip this topic',
    'Delete conversation',
    'Draft saved',
    'Confirm this understanding',
  ])
    assert.equal(text(screen).includes(extra), false, extra);
  assert.deepEqual(
    screen.root
      .findAllByType('Pressable')
      .map((x) => x.props.accessibilityLabel)
      .filter((x) => x !== 'Sign out'),
    ['Back to onboarding', 'Account', 'Conversation options', 'Send'],
  );
  assert.equal(commands.length, 0);
  assert.equal(saved.state, 'collecting');
  await act(async () => screen.unmount());
});

test('lost response retains an encrypted operation; reopen replays the same ID rather than sending a new message', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = onboardingFixture();
  let sent = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const command = JSON.parse(options.body);
      sent.push(command);
      throw Error('synthetic lost response');
    }
    return { status: 200, json: async () => saved };
  };
  let screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('My schedule varies');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    press(screen, 'Send');
    await flush();
  });
  assert.equal(sent.length, 1);
  assert.ok(text(screen).includes('Try again'));
  assert.equal((await privateDrafts.read('alice')).pending.operationId, sent[0].operationId);
  assert.equal(await privateDrafts.read('bob'), null);
  await act(async () => screen.unmount());
  screen = await mountOnboarding();
  assert.equal(input(screen, 'Onboarding message').props.value, 'My schedule varies');
  assert.equal(text(screen).includes('Recovered your secure device draft'), false);
  globalThis.fetch = async (_url, options) => {
    const command = JSON.parse(options.body);
    sent.push(command);
    return {
      status: 200,
      json: async () => ({
        ...saved,
        revision: 1,
        turns: [
          {
            id: 'turn',
            sequence: 1,
            message: command.text,
            reply: null,
            questionTopic: null,
            state: 'failed',
            error: 'ai_disabled',
          },
        ],
      }),
    };
  };
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(sent[1].operationId, sent[0].operationId);
  assert.equal(sent.length, 2);
  assert.equal(await privateDrafts.read('alice'), null);
  assert.ok(text(screen).includes('AI replies are unavailable'));
  await act(async () => screen.unmount());
});

test('corrections are ordinary messages; secure write failure prevents dispatch', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = { ...onboardingFixture(), generationEnabled: true };
  const commands = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const c = JSON.parse(options.body);
      commands.push(c);
      saved = {
        ...saved,
        revision: saved.revision + 1,
        turns: [
          {
            id: 't',
            sequence: 1,
            message: c.text,
            reply: 'What matters most?',
            questionTopic: 'Goals',
            state: 'completed',
            error: null,
          },
        ],
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText(
      'Actually, balance and coordination matter equally.',
    );
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(commands[0].kind, 'message');
  assert.equal(commands[0].text, 'Actually, balance and coordination matter equally.');
  assert.ok(text(screen).includes('What matters most?'));
  assert.equal(text(screen).includes('Draft saved'), false);
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Private unsent draft');
    await flush();
  });
  globalThis.__fitquestSecureFailure = true;
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(commands.length, 1);
  assert.ok(text(screen).includes('Could not save your answer on this device'));
  assert.ok(input(screen, 'Try again'));
  globalThis.__fitquestSecureFailure = false;
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(commands.length, 2);
  assert.equal(commands[1].text, 'Private unsent draft');
  await act(async () => screen.unmount());
});

test('persisted replies and an unsent draft reopen quietly; navigation stays in the secondary menu', async () => {
  globalThis.__fitquestSecure.clear();
  let closed = 0;
  const saved = {
    ...onboardingFixture(),
    generationEnabled: true,
    turns: [
      {
        id: 't',
        sequence: 1,
        message: 'I enjoy tennis',
        reply: 'What would you like to improve in tennis?',
        questionTopic: 'Goals',
        state: 'completed',
        error: null,
      },
    ],
  };
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    requests.push(options);
    return { status: 200, json: async () => saved };
  };
  let screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('My serve');
    await flush();
  });
  await act(async () => screen.unmount());
  screen = await mountOnboarding({
    onClose() {
      closed++;
    },
  });
  assert.ok(text(screen).includes(saved.turns[0].reply));
  assert.equal(input(screen, 'Onboarding message').props.value, 'My serve');
  assert.equal(text(screen).includes('Draft saved'), false);
  assert.equal(text(screen).includes('Try again'), false);
  assert.ok(requests.every((r) => !JSON.parse(r.body).kind));
  await act(async () => {
    press(screen, 'Conversation options');
  });
  assert.ok(input(screen, 'Delete conversation'));
  await act(async () => {
    press(screen, 'Back to onboarding');
  });
  assert.equal(closed, 1);
  await act(async () => screen.unmount());
});

test('failed and pending replies have only the needed recovery action and never retry automatically', async () => {
  globalThis.__fitquestSecure.clear();
  let commands = [];
  let saved = {
    ...onboardingFixture(),
    generationEnabled: true,
    turns: [
      {
        id: 't',
        sequence: 1,
        message: 'Tennis',
        reply: null,
        questionTopic: null,
        state: 'pending',
        error: null,
      },
    ],
  };
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET')
      saved = {
        ...saved,
        turns: [{ ...saved.turns[0], state: 'failed', error: 'provider_error' }],
      };
    if (url.endsWith('/commands')) {
      commands.push(JSON.parse(options.body));
      saved = {
        ...saved,
        turns: [
          {
            ...saved.turns[0],
            state: 'completed',
            error: null,
            reply: 'What would you like to improve?',
          },
        ],
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding();
  assert.ok(text(screen).includes('Thinking'));
  assert.ok(input(screen, 'Check for reply'));
  assert.equal(input(screen, 'Onboarding message').props.editable, false);
  assert.equal(commands.length, 0);
  await act(async () => {
    press(screen, 'Check for reply');
    await flush();
  });
  assert.equal(commands.length, 0);
  assert.ok(input(screen, 'Retry reply'));
  assert.ok(text(screen).includes('Your answer is saved'));
  await act(async () => {
    press(screen, 'Retry reply');
    await flush();
  });
  assert.equal(commands.length, 1);
  assert.equal(commands[0].kind, 'retry');
  assert.equal(commands[0].turnId, 't');
  assert.equal(text(screen).includes('Retry reply'), false);
  assert.equal(text(screen).includes('Check for reply'), false);
  assert.equal(input(screen, 'Onboarding message').props.editable, true);
  await act(async () => screen.unmount());
});

test('sign out clears onboarding UI and encrypted draft; late response cannot populate the next account', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  let complete;
  let saved = onboardingFixture();
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/profile'))
      return {
        status: 200,
        json: async () => ({
          profile: options.headers.Authorization === 'Bearer alice-token' ? payload : null,
        }),
      };
    if (url.endsWith('/commands'))
      return new Promise((resolve) => {
        complete = resolve;
      });
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Private Alice goal');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.ok(await privateDrafts.read('alice'));
  await signOutThroughAccount(screen);
  assert.equal(await privateDrafts.read('alice'), null);
  assert.equal(text(screen).includes('Private Alice'), false);
  await credentials(screen);
  await act(async () => {
    press(screen, 'Sign in');
    await flush();
  });
  await act(async () => {
    complete({
      status: 200,
      json: async () => ({
        ...saved,
        turns: [
          {
            id: 't',
            sequence: 1,
            message: 'Private Alice goal',
            reply: 'Private reply',
            questionTopic: null,
            state: 'completed',
            error: null,
          },
        ],
      }),
    });
    await flush();
  });
  assert.equal(text(screen).includes('Private Alice'), false);
  assert.equal(text(screen).includes('Private reply'), false);
  assert.equal(input(screen, 'First name').props.value, '');
  await act(async () => screen.unmount());
});

test('onboarding session rejection returns to sign in; explicit deletion removes local draft and leaves profile flow', async () => {
  resetAuth(alice);
  globalThis.fetch = async (url) =>
    url.endsWith('/profile')
      ? { status: 200, json: async () => ({ profile: payload }) }
      : url.endsWith('/training')
        ? { status: 200, json: async () => ({ summary: null, plans: [] }) }
        : { status: 401, json: async () => ({}) };
  let screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  assert.ok(input(screen, 'Sign in'));
  await act(async () => screen.unmount());
  globalThis.__fitquestSecure.clear();
  let closed = 0;
  let saved = onboardingFixture();
  let late;
  globalThis.fetch = async (url, options) =>
    url.endsWith('/commands')
      ? new Promise((resolve) => {
          late = resolve;
        })
      : {
          status: options.method === 'DELETE' ? 204 : 200,
          json: async () => saved,
        };
  screen = await mountOnboarding({
    onClose() {
      closed++;
    },
  });
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Unsent goal');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  await act(async () => {
    press(screen, 'Conversation options');
  });
  await act(async () => {
    press(screen, 'Delete conversation');
  });
  assert.ok(text(screen).includes('Your profile and account remain'));
  await act(async () => {
    press(screen, 'Delete conversation permanently');
    await flush();
  });
  assert.equal(closed, 1);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => {
    late({ status: 200, json: async () => saved });
    await flush();
  });
  assert.equal(text(screen).includes('Unsent goal'), false);
  await act(async () => screen.unmount());
});

test('explicit context rejection preserves editable draft and permits a shorter conversational answer', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = onboardingFixture();
  let reject = true;
  const sent = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const command = JSON.parse(options.body);
      sent.push(command);
      if (reject) return { status: 422, json: async () => ({ code: 'context_limit' }) };
      saved = {
        ...saved,
        revision: saved.revision + 1,
        ...(command.kind === 'confirm'
          ? { state: 'confirmed', confirmedRevision: command.reviewedRevision }
          : {}),
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText(
      'A detailed answer I may need to shorten',
    );
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.ok(text(screen).includes('This answer was not saved'));
  assert.equal(
    input(screen, 'Onboarding message').props.value,
    'A detailed answer I may need to shorten',
  );
  assert.equal(input(screen, 'Onboarding message').props.editable, true);
  assert.equal((await privateDrafts.read('alice')).pending, null);
  assert.equal(text(screen).includes('Try again'), false);
  reject = false;
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Keep both goals.');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.notEqual(sent[0].operationId, sent[1].operationId);
  assert.equal(sent[1].expectedRevision, 0);
  assert.ok(sent.every((c) => c.kind === 'message'));
  assert.equal(saved.state, 'collecting');
  await act(async () => screen.unmount());
});

test('revision conflict reloads saved replies before resending the preserved answer', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = { ...onboardingFixture(), generationEnabled: true };
  const sent = [];
  let reject = true;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET') saved = { ...saved, revision: 2 };
    if (url.endsWith('/commands')) {
      sent.push(JSON.parse(options.body));
      if (reject)
        return {
          status: 409,
          json: async () => ({ code: 'revision_conflict' }),
        };
      saved = { ...saved, revision: 3 };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Keep tennis first');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal((await privateDrafts.read('alice')).pending, null);
  assert.equal(input(screen, 'Send').props.disabled, true);
  assert.ok(input(screen, 'Check for reply'));
  await act(async () => {
    press(screen, 'Check for reply');
    await flush();
  });
  assert.equal(sent.length, 1);
  assert.equal(input(screen, 'Onboarding message').props.value, 'Keep tennis first');
  reject = false;
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(sent[1].expectedRevision, 2);
  assert.notEqual(sent[0].operationId, sent[1].operationId);
  await act(async () => screen.unmount());
});

test('completion waits for the server, clears draft/transcript, returns to greeting and next start is fresh', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  let saved = {
    ...onboardingFixture(),
    generationEnabled: true,
    turns: [
      {
        id: 't',
        sequence: 1,
        message: 'Private tennis report',
        reply: 'Recap: tennis first. Reply Looks good to finish.',
        questionTopic: 'Onboarding recap',
        state: 'completed',
        error: null,
      },
    ],
  };
  let complete;
  let commands = 0;
  globalThis.fetch = async (url, _options) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands')) {
      commands++;
      return new Promise((resolve) => {
        complete = resolve;
      });
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  const oldInput = input(screen, 'Onboarding message').props.onChangeText;
  await act(async () => {
    oldInput('Looks good');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(text(screen).includes('Onboarding finished'), false);
  assert.ok(await privateDrafts.read('alice'));
  await act(async () => {
    complete({ status: 200, json: async () => deletionReceipt(saved.id) });
    await flush();
  });
  assert.ok(text(screen).includes('Before we begin'));
  assert.ok(text(screen).includes('Onboarding finished'));
  assert.equal(text(screen).includes('Private tennis report'), false);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => {
    oldInput('late private draft');
    await flush();
  });
  assert.equal(await privateDrafts.read('alice'), null);
  saved = {
    ...onboardingFixture(),
    id: 'bbbbbbbb-1111-4111-8111-111111111111',
  };
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  assert.equal(input(screen, 'Onboarding message').props.value, '');
  assert.equal(text(screen).includes('Private tennis report'), false);
  assert.equal(commands, 1);
  await act(async () => screen.unmount());
});

test('failed device cleanup hides deleted content and retries only local cleanup before closing', async () => {
  globalThis.__fitquestSecure.clear();
  const saved = onboardingFixture();
  let closed = 0,
    commands = 0,
    fail = true;
  const drafts = {
    ...privateDrafts,
    clear: async (...args) => {
      if (fail) throw Error('synthetic secure deletion failure');
      return privateDrafts.clear(...args);
    },
  };
  globalThis.fetch = async (url) => {
    if (url.endsWith('/commands')) {
      commands++;
      return { status: 200, json: async () => deletionReceipt(saved.id) };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding({
    drafts,
    onClose() {
      closed++;
    },
  });
  const late = input(screen, 'Onboarding message').props.onChangeText;
  await act(async () => {
    late('Looks good');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(closed, 0);
  assert.ok(input(screen, 'Finish cleanup'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Onboarding message' }).length, 0);
  await act(async () => {
    late('Do not resurrect deleted draft');
    await flush();
  });
  assert.equal((await privateDrafts.read('alice')).text, 'Looks good');
  fail = false;
  await act(async () => {
    press(screen, 'Finish cleanup');
    await flush();
  });
  assert.equal(closed, 1);
  assert.equal(commands, 1);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});

test('failed server deletion retains the pending operation; retry uses the same ID and a lost committed response recovers from not_found', async () => {
  globalThis.__fitquestSecure.clear();
  const saved = onboardingFixture();
  const sent = [];
  let closed = '';
  let step = 0;
  globalThis.fetch = async (url, options) => {
    if (!url.endsWith('/commands')) return { status: 200, json: async () => saved };
    sent.push(JSON.parse(options.body));
    step++;
    if (step === 1) return { status: 503, json: async () => ({ code: 'unavailable' }) };
    if (step === 2) throw Error('deletion committed, response lost');
    return { status: 404, json: async () => ({ code: 'not_found' }) };
  };
  const screen = await mountOnboarding({
    onClose(message) {
      closed = message;
    },
  });
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Looks good');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(closed, '');
  assert.ok(input(screen, 'Try again'));
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(closed, '');
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(closed, 'This conversation is no longer stored.');
  assert.equal(await privateDrafts.read('alice'), null);
  assert.ok(sent.every((x) => x.operationId === sent[0].operationId && x.kind === 'message'));
  await act(async () => screen.unmount());
});

test('reopen after completion cleanup discards an old pending draft and does not replay it against a fresh conversation', async () => {
  globalThis.__fitquestSecure.clear();
  const old = onboardingFixture();
  const next = { ...old, id: 'bbbbbbbb-1111-4111-8111-111111111111' };
  await privateDrafts.write('alice', {
    conversationId: old.id,
    text: 'Looks good',
    pending: {
      operationId: 'old',
      expectedRevision: 4,
      kind: 'message',
      text: 'Looks good',
    },
    savedAt: Date.now(),
  });
  let commands = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/commands')) commands++;
    return { status: 200, json: async () => next };
  };
  const screen = await mountOnboarding();
  assert.equal(input(screen, 'Onboarding message').props.value, '');
  assert.equal(text(screen).includes('Try again'), false);
  assert.equal(await privateDrafts.read('alice'), null);
  assert.equal(commands, 0);
  await act(async () => screen.unmount());
});

test('a completion receipt arriving after account switch cannot close or populate the next account', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = onboardingFixture();
  let complete;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands'))
      return new Promise((resolve) => {
        complete = resolve;
      });
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Looks good');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  await signOutThroughAccount(screen);
  await credentials(screen);
  await act(async () => {
    press(screen, 'Sign in');
    await flush();
  });
  await act(async () => {
    complete({ status: 200, json: async () => deletionReceipt(saved.id) });
    await flush();
  });
  assert.equal(text(screen).includes('Onboarding finished'), false);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});

function readyRecapFixture(revision = 2) {
  const base = onboardingFixture();
  return {
    ...base,
    revision,
    confirmableRevision: revision,
    generationEnabled: true,
    context: { ...base.context, readiness: 'ready_with_limits' },
    turns: [
      {
        id: 'recap',
        sequence: 1,
        message: 'Synthetic goals and schedule.',
        reply: 'Recap: two flexible sessions. Send changes, or choose Continue.',
        questionTopic: 'Onboarding recap',
        state: 'completed',
        error: null,
      },
    ],
  };
}

test('ready recap Continue sits below clarification input, preserves unsent corrections and confirms the updated revision once', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = readyRecapFixture(),
    resolveConfirm;
  const commands = [];
  let closed = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const c = JSON.parse(options.body);
      commands.push(c);
      if (c.kind === 'confirm')
        return new Promise((resolve) => {
          resolveConfirm = resolve;
        });
      saved = {
        ...readyRecapFixture(4),
        turns: [
          ...saved.turns,
          {
            ...saved.turns[0],
            id: 'updated',
            sequence: 2,
            message: c.text,
            reply: 'Updated recap: one flexible session. Choose Continue.',
          },
        ],
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding({
    onClose(_message, summarySaved) {
      assert.equal(summarySaved, true);
      closed++;
    },
  });
  const view = screen.root
    .findAllByType('View')
    .find((v) =>
      v.children.some((c) => typeof c === 'object' && c.props.accessibilityLabel === 'Continue'),
    );
  const continueIndex = view.children.findIndex(
    (c) => typeof c === 'object' && c.props.accessibilityLabel === 'Continue',
  );
  const inputIndex = view.children.findIndex(
    (c) =>
      typeof c === 'object' &&
      c.findAllByProps({ accessibilityLabel: 'Onboarding message' }).length,
  );
  assert.ok(inputIndex >= 0 && continueIndex > inputIndex);
  assert.equal(input(screen, 'Continue').props.disabled, false);
  if (process.env.FITQUEST_CONTINUE_RENDER_CAPTURE)
    writeFileSync(
      process.env.FITQUEST_CONTINUE_RENDER_CAPTURE,
      JSON.stringify(screen.toJSON(), null, 2),
    );
  const oldContinue = input(screen, 'Continue').props.onPress;
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Only one session.');
    oldContinue();
    await flush();
  });
  assert.equal(commands.length, 0);
  assert.equal(input(screen, 'Continue').props.disabled, true);
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(commands[0].kind, 'message');
  assert.match(text(screen), /Updated recap/);
  assert.equal(input(screen, 'Onboarding message').props.value, '');
  await act(async () => {
    oldContinue();
    await flush();
  });
  assert.equal(commands.length, 1);
  await act(async () => {
    press(screen, 'Continue');
    press(screen, 'Continue');
    await flush();
  });
  assert.equal(commands.length, 2);
  assert.equal(input(screen, 'Continue').props.disabled, true);
  assert.equal(commands[1].kind, 'confirm');
  assert.equal(commands[1].expectedRevision, 4);
  assert.equal(commands[1].reviewedRevision, 4);
  assert.equal('text' in commands[1], false);
  assert.equal(closed, 0);
  await act(async () => {
    resolveConfirm({
      status: 200,
      json: async () => ({ ...deletionReceipt(saved.id), summarySaved: true }),
    });
    await flush();
  });
  assert.equal(closed, 1);
  assert.equal(await privateDrafts.read('alice'), null);
  assert.doesNotMatch(text(screen), /Synthetic goals|Updated recap/);
  await act(async () => screen.unmount());
});

test('Continue fails closed for old-server responses, ordinary questions, essential clarification, stale readiness, profile change and failed or pending work', async () => {
  for (const patch of [
    { confirmableRevision: undefined },
    { confirmableRevision: null },
    {
      context: {
        ...readyRecapFixture().context,
        readiness: 'needs_clarification',
      },
    },
    { profileChanged: true },
    { turns: [] },
    ...['pending', 'failed'].map((state) => ({
      turns: [{ ...readyRecapFixture().turns[0], state }],
    })),
    {
      turns: [{ ...readyRecapFixture().turns[0], questionTopic: 'Equipment' }],
    },
    { turns: [{ ...readyRecapFixture().turns[0], reply: null }] },
  ]) {
    globalThis.__fitquestSecure.clear();
    const saved = { ...readyRecapFixture(), ...patch };
    globalThis.fetch = async () => ({ status: 200, json: async () => saved });
    const screen = await mountOnboarding();
    assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Continue' }).length, 0);
    await act(async () => screen.unmount());
  }
});

test('Continue lost response reuses its operation, reopens through a read receipt, and waits for device cleanup before closing', async () => {
  globalThis.__fitquestSecure.clear();
  const saved = readyRecapFixture(),
    sent = [];
  let committed = false,
    closed = 0,
    failCleanup = false;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      sent.push(JSON.parse(options.body));
      committed = true;
      throw Error('lost committed reply');
    }
    if (options.method === 'GET' && committed)
      return {
        status: 200,
        json: async () => ({
          ...deletionReceipt(saved.id),
          summarySaved: true,
        }),
      };
    return { status: 200, json: async () => saved };
  };
  const drafts = {
    ...privateDrafts,
    clear: async (...args) => {
      if (failCleanup) throw Error('local cleanup failed');
      return privateDrafts.clear(...args);
    },
  };
  const props = {
    drafts,
    onClose(_message, saved) {
      assert.equal(saved, true);
      closed++;
    },
  };
  let screen = await mountOnboarding(props);
  await act(async () => {
    press(screen, 'Continue');
    await flush();
  });
  assert.equal(closed, 0);
  assert.equal(input(screen, 'Continue').props.disabled, true);
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.deepEqual(sent[0], sent[1]);
  assert.equal((await privateDrafts.read('alice')).pending.kind, 'confirm');
  await act(async () => screen.unmount());
  failCleanup = true;
  screen = await mountOnboarding(props);
  assert.equal(sent.length, 2);
  assert.equal(closed, 0);
  assert.ok(input(screen, 'Finish cleanup'));
  assert.doesNotMatch(text(screen), /Synthetic goals/);
  failCleanup = false;
  await act(async () => {
    press(screen, 'Finish cleanup');
    await flush();
  });
  assert.equal(closed, 1);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});

test('rejected Continue reloads the current recap before a new confirmation and account changes abort late completion', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = readyRecapFixture(),
    reject = true,
    deliver;
  const sent = [];
  let closed = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET') saved = readyRecapFixture(4);
    if (url.endsWith('/commands')) {
      sent.push(JSON.parse(options.body));
      if (reject) return { status: 409, json: async () => ({ code: 'review_changed' }) };
      return new Promise((resolve) => {
        deliver = resolve;
      });
    }
    return { status: 200, json: async () => saved };
  };
  const props = {
    userId: 'alice',
    accessToken: async () => 'alice-token',
    onClose() {
      closed++;
    },
  };
  const screen = await mountOnboarding(props);
  await act(async () => {
    press(screen, 'Continue');
    await flush();
  });
  assert.equal((await privateDrafts.read('alice')).pending, null);
  assert.equal(input(screen, 'Continue').props.disabled, true);
  await act(async () => {
    press(screen, 'Check for reply');
    await flush();
  });
  assert.equal(input(screen, 'Continue').props.disabled, false);
  reject = false;
  await act(async () => {
    press(screen, 'Continue');
    await flush();
  });
  assert.equal(sent[1].reviewedRevision, 4);
  assert.notEqual(sent[0].operationId, sent[1].operationId);
  await act(async () => {
    screen.update(
      React.createElement(OnboardingScreen, {
        ...props,
        userId: 'bob',
        accessToken: async () => 'bob-token',
      }),
    );
    await flush();
  });
  assert.ok(input(screen, 'Continue to onboarding'));
  assert.doesNotMatch(text(screen), /Synthetic goals/);
  await act(async () => {
    deliver({
      status: 200,
      json: async () => ({ ...deletionReceipt(saved.id), summarySaved: true }),
    });
    await flush();
  });
  assert.equal(closed, 0);
  assert.equal(await privateDrafts.read('bob'), null);
  await act(async () => screen.unmount());
});

test('Continue completion opens existing outline generation once after saved-summary cleanup, with free training reopen', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = readyRecapFixture(),
    training = overviewUiState();
  const outline = training.plans[0].outline;
  training.summary.sourceConversation = saved.id;
  Object.assign(training.plans[0], {
    outline: null,
    jobs: [],
    days: [],
    planRevision: 0,
  });
  let completed = false,
    confirmations = 0,
    generations = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands')) {
      assert.equal(JSON.parse(options.body).kind, 'confirm');
      confirmations++;
      completed = true;
      return {
        status: 200,
        json: async () => ({
          ...deletionReceipt(saved.id),
          summarySaved: true,
        }),
      };
    }
    if (url.includes('/training')) {
      if (url.endsWith('/generate')) {
        assert.equal(await privateDrafts.read('alice'), null);
        assert.equal(JSON.parse(options.body).target, 'outline');
        generations++;
        Object.assign(training.plans[0], {
          outline,
          planRevision: 1,
          jobs: [
            {
              target: 'outline',
              status: 'completed',
              attemptId: 'synthetic',
              error: null,
            },
          ],
        });
      }
      return {
        status: 200,
        json: async () => (completed ? training : { summary: null, plans: [] }),
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => {
    press(screen, 'Continue');
    press(screen, 'Continue');
    await flush();
    await flush();
  });
  assert.equal(confirmations, 1);
  assert.equal(generations, 1);
  assert.ok(input(screen, 'Create workouts from this older outline'));
  await act(async () => screen.unmount());
  const reopened = await mount();
  assert.equal(generations, 1);
  await act(async () => reopened.unmount());
  await act(async () => screen.unmount());
});

test('ready clarification recovery offers the same Continue control; outline confirmation stays blocked after an uncertain request until reload', async () => {
  globalThis.__fitquestSecure.clear();
  const ready = readyRecapFixture();
  globalThis.fetch = async () => ({ status: 200, json: async () => ready });
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(OnboardingScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        recovery: {
          summaryRevision: 1,
          planId: 'synthetic',
          target: 'outline',
        },
      }),
    );
    await flush();
  });
  assert.equal(input(screen, 'Continue').props.disabled, false);
  await act(async () => screen.unmount());
  const saved = overviewUiState();
  let attempts = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/generate')) {
      attempts++;
      throw Error('lost response');
    }
    return { status: 200, json: async () => saved };
  };
  screen = await mountTraining();
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(attempts, 1);
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, true);
  await act(async () => {
    press(
      screen,
      screen.root.findAllByProps({ accessibilityLabel: 'Check status' }).length
        ? 'Check status'
        : 'Reload saved training',
    );
    await flush();
  });
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
  await act(async () => screen.unmount());
});

test('fixed intake reveals exactly five questions progressively, edits/resumes verbatim, and only final Continue to sharing completes', async () => {
  resetAuth(alice);
  let saved = fixedFixture(),
    commands = [],
    creates = [],
    closed = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const c = JSON.parse(options.body);
      commands.push(c);
      if (c.kind === 'confirm')
        return {
          status: 200,
          json: async () => ({
            id: saved.id,
            deleted: true,
            summarySaved: true,
            message: 'Answers saved.',
          }),
        };
      assert.equal(c.kind, 'edit');
      saved = structuredClone(saved);
      saved.context.intake.answers[Number(c.topic.split(':')[1])] = c.value;
      saved.revision++;
    } else if (options.method === 'POST') creates.push(JSON.parse(options.body));
    return { status: 200, json: async () => saved };
  };
  let screen = await mountOnboarding({
    onClose: (...args) => closed.push(args),
  });
  assert.equal(creates[0].intakeVersion, 1);
  assert.equal(commands.length, 0);
  const answers = [
    'Strong and mobile. ' + 'Exact details '.repeat(35),
    'Walk twice weekly.',
    'Floor and route.',
    'No preference',
    'None',
  ];
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) assert.equal(text(screen).includes(fixedQuestions[j]), j === i);
    assert.equal(
      screen.root.findAllByProps({ accessibilityLabel: 'Continue to sharing' }).length,
      0,
    );
    const field = input(screen, `Answer ${i + 1}`);
    assert(field.props.onFocus);
    assert(field.props.onContentSizeChange);
    assert.equal(field.props.multiline, true);
    assert.equal(Object.assign({}, ...field.props.style).maxHeight, 180);
    await act(async () => field.props.onChangeText(answers[i]));
    await act(async () => {
      press(screen, 'Send');
      await flush();
    });
  }
  assert.equal(commands.length, 5);
  assert(commands.every((c) => c.kind === 'edit'));
  assert(!text(screen).includes('Onboarding recap'));
  assert(!text(screen).includes('Nutrition'));
  assert.equal(input(screen, 'Continue to sharing').props.disabled, false);
  await act(async () => {
    press(screen, 'Edit answer 2');
  });
  await act(async () =>
    input(screen, 'Answer 2').props.onChangeText('Changed activity, still unsent.'),
  );
  assert.equal(input(screen, 'Continue to sharing').props.disabled, true);
  await flush();
  await act(async () => screen.unmount());
  screen = await mountOnboarding({ onClose: (...args) => closed.push(args) });
  assert.equal(input(screen, 'Answer 2').props.value, 'Changed activity, still unsent.');
  assert.equal(commands.length, 5);
  await act(async () => {
    press(screen, 'Save answer');
    await flush();
  });
  assert.equal(saved.context.intake.answers[1], 'Changed activity, still unsent.');
  assert.equal(saved.context.intake.answers[0], answers[0]);
  await act(async () => {
    press(screen, 'Continue to sharing');
    await flush();
  });
  assert.equal(commands.filter((c) => c.kind === 'confirm').length, 1);
  assert.equal(closed[0][1], true);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});

test('fixed intake pending answer retries the same operation, and account switch cannot show prior answers', async () => {
  resetAuth(alice);
  let saved = fixedFixture(),
    sent = [],
    fail = true;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const c = JSON.parse(options.body);
      sent.push(c);
      if (fail) throw Error('connection lost');
      saved = {
        ...saved,
        revision: 1,
        context: {
          ...saved.context,
          intake: { version: 1, answers: [c.value] },
        },
      };
    }
    return { status: 200, json: async () => saved };
  };
  let screen = await mountOnboarding();
  await act(async () => input(screen, 'Answer 1').props.onChangeText('Synthetic goals'));
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  fail = false;
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(sent[0].operationId, sent[1].operationId);
  assert.equal(saved.context.intake.answers[0], 'Synthetic goals');
  await act(async () => {
    screen.update(
      React.createElement(OnboardingScreen, {
        userId: 'bob',
        accessToken: async () => 'bob-token',
        onClose() {},
      }),
    );
    await flush();
  });
  assert.doesNotMatch(text(screen), /Synthetic goals/);
  await act(async () => screen.unmount());
});

test('five reviewed answers lead directly to sharing, one consent-driven generation, and free reopen', async (t) => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = trainingState();
  saved.consent = null;
  const server = trainingServer(saved),
    trainingFetch = globalThis.fetch;
  let intake = fixedFixture(),
    complete = false,
    grants = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.includes('/onboarding')) {
      if (url.endsWith('/commands')) {
        const c = JSON.parse(options.body);
        if (c.kind === 'confirm') {
          complete = true;
          return {
            status: 200,
            json: async () => ({
              ...deletionReceipt(intake.id),
              summarySaved: true,
            }),
          };
        }
        intake = structuredClone(intake);
        intake.context.intake.answers[Number(c.topic.split(':')[1])] = c.value;
        intake.revision++;
      }
      return { status: 200, json: async () => structuredClone(intake) };
    }
    if (!complete) return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/consent')) {
      grants++;
      saved.consent = grantedPlanningConsent();
      return { status: 200, json: async () => structuredClone(saved) };
    }
    return trainingFetch(url, options);
  };
  let screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Before we begin/);
  assert.doesNotMatch(renderedTrainingText(screen), /Hi Alex|LET’S MAKE A START/);
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  for (let i = 0; i < 5; i++) {
    await act(async () =>
      input(screen, `Answer ${i + 1}`).props.onChangeText(`Exact synthetic answer ${i + 1}`),
    );
    await act(async () => {
      press(screen, 'Send');
      await flush();
    });
  }
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 0);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Generate plan' }).length, 0);
  await act(async () => {
    press(screen, 'Continue to sharing');
    press(screen, 'Continue to sharing');
    await flush();
  });
  assert(input(screen, 'Allow profile sharing with OpenAI'));
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 0);
  await act(async () => {
    press(screen, 'Allow profile sharing with OpenAI');
    press(screen, 'Allow profile sharing with OpenAI');
    await flush();
  });
  assert.equal(grants, 1);
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  await act(async () => screen.unmount());
  screen = await mount();
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
});

test('earlier-answer chevrons follow the actual expanded state without changing saved answers', async (t) => {
  const { FixedIntakeForm } = await import('../src/features/onboarding/FixedIntakeForm.tsx');
  const { Icon } = await import('../src/components/Icon.tsx');
  const answers = ['Synthetic original answer'];
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(FixedIntakeForm, {
        questions: ['Goals?', 'Activity?', 'Equipment?', 'Schedule?', 'Limits?'],
        answers,
        text: '',
        editIndex: null,
        disabled: false,
        canContinue: true,
        onText: () => {},
        onEdit: () => {},
        onCancel: () => {},
        onSave: () => {},
        onContinue: () => {},
      }),
    );
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Earlier answers').props.accessibilityState.expanded, false);
  assert.equal(input(screen, 'Earlier answers').findByType(Icon).props.name, 'chevron-down');
  await act(async () => press(screen, 'Earlier answers'));
  assert.equal(input(screen, 'Hide earlier answers').props.accessibilityState.expanded, true);
  assert.equal(input(screen, 'Hide earlier answers').findByType(Icon).props.name, 'chevron-up');
  assert.match(renderedTrainingText(screen), /Synthetic original answer/);
  assert.deepEqual(answers, ['Synthetic original answer']);
});
