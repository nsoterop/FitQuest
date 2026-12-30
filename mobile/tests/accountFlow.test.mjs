import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import {
  alice,
  bob,
  ProfileIntakeForm,
  BirthdayPicker,
  AccountPanel,
  App,
  privateDrafts,
  payload,
  flush,
  input,
  text,
  press,
  chooseBirthday,
  signOutThroughAccount,
  resetAuth,
  mount,
  credentials,
  mock,
  renderedTrainingText,
} from './flowSetup.mjs';

import { mountTraining, fixedFixture, batchDocumentState } from './flowFixtures.mjs';

test('profile loading hides the form; failed save keeps fields and confirmed save opens onboarding', async () => {
  let deliver;
  globalThis.fetch = async () =>
    new Promise((resolve) => {
      deliver = resolve;
    });
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(ProfileIntakeForm, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
      }),
    );
    await flush();
  });
  assert.ok(text(screen).includes('Loading your saved progress'));
  assert.equal(text(screen).includes('First name'), false);
  await act(async () => {
    deliver({ status: 200, json: async () => ({ profile: null }) });
    await flush();
  });
  await act(async () => {
    input(screen, 'First name').props.onChangeText(' Renée ');
  });
  for (const [label, value] of [
    ['Last name', 'Example'],
    ['Height (feet)', '5'],
    ['Height (inches)', '8'],
    ['Weight (lb)', '155.5'],
  ]) {
    await act(async () => {
      input(screen, label).props.onChangeText(value);
    });
  }
  await chooseBirthday(screen, '1997-01-01');
  await act(async () => press(screen, 'Select gender'));
  await act(async () => press(screen, 'Male'));
  globalThis.fetch = async () => ({ status: 503, json: async () => ({}) });
  await act(async () => {
    input(screen, 'Submit profile').props.onPress();
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, ' Renée ');
  assert.equal(text(screen).includes('Hi '), false);
  let finishSave;
  globalThis.fetch = async (_url, options) => {
    if (options.method === 'GET')
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    assert.equal(JSON.parse(options.body).firstName, 'Renée');
    assert.equal(JSON.parse(options.body).birthday, '1997-01-01');
    return new Promise((resolve) => {
      finishSave = resolve;
    });
  };
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.equal(text(screen).includes('Hi '), false);
  await act(async () => {
    finishSave({
      status: 200,
      json: async () => ({ message: 'User Data Saved' }),
    });
    await flush();
  });
  assert.equal(
    screen.root.findByProps({ accessibilityRole: 'header' }).children.join(''),
    'Before we begin',
  );
  assert.equal(text(screen).includes('First name'), false);
  await act(async () => screen.unmount());
});

test('actual account screen clears profile on logout and rejects old response after Bob signs in', async () => {
  resetAuth(alice);
  const requests = [];
  globalThis.fetch = async (_url, options) =>
    new Promise((resolve) => requests.push({ resolve, token: options.headers.Authorization }));
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(AccountPanel));
    await flush();
  });
  assert.equal(requests[0].token, 'Bearer alice-token');
  assert.ok(text(screen).includes('Loading your saved progress'));
  await signOutThroughAccount(screen);
  assert.equal(text(screen).includes('Private Alice Draft'), false);
  assert.equal(text(screen).includes('First name'), false);
  await act(async () => {
    input(screen, 'Email').props.onChangeText('bob@example.test');
    input(screen, 'Password').props.onChangeText('synthetic-password');
  });
  const signIn = screen.root
    .findAllByType('Pressable')
    .find((x) => x.findByType('Text').children.join('') === 'Sign in');
  await act(async () => {
    signIn.props.onPress();
    await flush();
  });
  assert.equal(requests[1].token, 'Bearer bob-token');
  await act(async () => {
    requests[1].resolve({ status: 200, json: async () => ({ profile: null }) });
    requests[0].resolve({
      status: 200,
      json: async () => ({ profile: payload }),
    });
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, '');
  assert.equal(text(screen).includes('Alex'), false);
  await act(async () => screen.unmount());
});

test('app opens at sign in, offers a signup switch, with a single padded page shell and no developer connection label', async () => {
  resetAuth();
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ service: 'fitquest-api', status: 'ok' }),
  });
  const screen = await mount(App);
  assert.ok(input(screen, 'Sign in'));
  assert.ok(input(screen, 'Switch to create account'));
  assert.equal(text(screen).includes('First name'), false);
  const words = screen.root
    .findAllByType('Text')
    .map((x) => x.children.join(''))
    .join('|');
  assert.equal(words.includes('Backend:'), false);
  assert.equal(screen.root.findAllByType('ScrollView').length, 1);
  assert.equal(screen.root.findAllByType('KeyboardAvoidingView').length, 1);
  assert.equal(words.includes('Welcome to FitQuest.'), false);
  await act(async () => {
    press(screen, 'Switch to create account');
  });
  assert.ok(input(screen, 'Create account'));
  assert.ok(input(screen, 'Switch to sign in'));
  assert.equal(input(screen, 'Password').props.textContentType, 'newPassword');
  await act(async () => screen.unmount());
});

test('signup waits for confirmation; an authenticated confirmation link opens the empty profile form', async () => {
  resetAuth();
  let reads = 0;
  globalThis.fetch = async () => {
    reads++;
    return { status: 200, json: async () => ({ profile: null }) };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Switch to create account');
  });
  await credentials(screen);
  await act(async () => {
    press(screen, 'Create account');
    await flush();
  });
  assert.equal(mock.signupCalls, 1);
  assert.equal(reads, 0);
  assert.equal(text(screen).includes('First name'), false);
  assert.ok(text(screen).includes('Check your inbox'));
  assert.equal(screen.root.findAllByType('TextInput').length, 0);
  await act(async () => {
    globalThis.__fitquestLinkListener({
      url: 'fitquest-dev://auth#access_token=alice-token&refresh_token=synthetic-refresh',
    });
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, '');
  assert.equal(reads, 1);
  await act(async () => screen.unmount());
});

test('incorrect credentials and unconfirmed email keep the profile hidden with clear feedback', async () => {
  for (const [code, feedback] of [
    ['invalid_credentials', 'Check your email and password'],
    ['email_not_confirmed', 'Confirm your email'],
  ]) {
    resetAuth();
    mock.loginError = { code };
    let reads = 0;
    globalThis.fetch = async () => {
      reads++;
      throw Error('Unexpected profile read');
    };
    const screen = await mount();
    await credentials(screen);
    await act(async () => {
      press(screen, 'Sign in');
      await flush();
    });
    assert.ok(text(screen).includes(feedback));
    assert.equal(text(screen).includes('First name'), false);
    assert.equal(reads, 0);
    await act(async () => screen.unmount());
  }
});

test('reopen verifies the stored session before displaying and restoring only its saved profile', async () => {
  resetAuth(alice);
  let finishVerification;
  let reads = 0;
  mock.verify = async () =>
    new Promise((resolve) => {
      finishVerification = resolve;
    });
  globalThis.fetch = async (url) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    reads++;
    return { status: 200, json: async () => ({ profile: payload }) };
  };
  const screen = await mount();
  assert.ok(text(screen).includes('Restoring your session'));
  assert.equal(reads, 0);
  assert.equal(text(screen).includes('First name'), false);
  await act(async () => {
    finishVerification({ data: { user: alice.user }, error: null });
    await flush();
  });
  assert.equal(
    screen.root.findByProps({ accessibilityRole: 'header' }).children.join(''),
    'Before we begin',
  );
  assert.equal(text(screen).includes('First name'), false);
  assert.equal(reads, 1);
  assert.equal(text(screen).includes('Switch to create account'), false);
  await act(async () => screen.unmount());
});

test('a rejected, mismatched or unconfirmed restored session never displays private inputs', async () => {
  for (const result of [
    { data: { user: null }, error: { code: 'invalid_token' } },
    { data: { user: bob.user }, error: null },
    {
      data: { user: { ...alice.user, email_confirmed_at: null } },
      error: null,
    },
  ]) {
    resetAuth(alice);
    mock.verify = async () => result;
    let reads = 0;
    globalThis.fetch = async () => {
      reads++;
      throw Error('Unexpected profile read');
    };
    const screen = await mount();
    assert.ok(input(screen, 'Sign in'));
    assert.equal(text(screen).includes('First name'), false);
    assert.equal(reads, 0);
    await act(async () => screen.unmount());
  }
});

test('late initial session restoration cannot replace a newer signed-in account', async () => {
  resetAuth();
  let finishRestore;
  let restoreCalls = 0;
  mock.restore = async () =>
    ++restoreCalls === 1
      ? new Promise((resolve) => {
          finishRestore = resolve;
        })
      : { data: { session: mock.session }, error: null };
  const tokens = [];
  globalThis.fetch = async (_url, options) => {
    tokens.push(options.headers.Authorization);
    return { status: 200, json: async () => ({ profile: null }) };
  };
  const screen = await mount();
  await act(async () => {
    mock.session = bob;
    mock.authListener('SIGNED_IN', bob);
    await flush();
  });
  await act(async () => {
    finishRestore({ data: { session: alice }, error: null });
    await flush();
  });
  assert.deepEqual(tokens, ['Bearer bob-token']);
  assert.equal(text(screen).includes('alice@example.test'), false);
  await act(async () => screen.unmount());
});

test('session refresh keeps onboarding; signing out clears it before another account opens its form', async () => {
  resetAuth(alice);
  let reads = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    reads++;
    return { status: 200, json: async () => ({ profile: payload }) };
  };
  const screen = await mount();
  await act(async () => {
    mock.session = { ...alice, access_token: 'refreshed-token' };
    mock.authListener('TOKEN_REFRESHED', mock.session);
    await flush();
  });
  assert.equal(
    screen.root.findByProps({ accessibilityRole: 'header' }).children.join(''),
    'Before we begin',
  );
  assert.equal(reads, 1);
  await signOutThroughAccount(screen);
  assert.equal(text(screen).includes('Hi Alex'), false);
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ profile: null }),
  });
  await credentials(screen);
  await act(async () => {
    press(screen, 'Sign in');
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, '');
  assert.equal(text(screen).includes('Hi Alex'), false);
  await act(async () => screen.unmount());
});

test('backend session rejection clears the form and returns to sign in', async () => {
  resetAuth(alice);
  globalThis.fetch = async () => ({ status: 401, json: async () => ({}) });
  const screen = await mount();
  assert.ok(input(screen, 'Sign in'));
  assert.equal(text(screen).includes('First name'), false);
  assert.ok(text(screen).includes('Your session ended'));
  assert.equal(mock.session, null);
  await act(async () => screen.unmount());
});

test('failed profile read cannot open the greeting or empty form; retry opens onboarding', async () => {
  resetAuth(alice);
  globalThis.fetch = async () => ({ status: 503, json: async () => ({}) });
  const screen = await mount();
  assert.equal(text(screen).includes('Hi '), false);
  assert.equal(text(screen).includes('First name'), false);
  globalThis.fetch = async (url) => ({
    status: 200,
    json: async () =>
      url.endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] },
  });
  await act(async () => {
    press(screen, 'Retry profile loading');
    await flush();
  });
  assert.equal(
    screen.root.findByProps({ accessibilityRole: 'header' }).children.join(''),
    'Before we begin',
  );
  await act(async () => screen.unmount());
});

test('failed sign out cannot revive private state from later auth notifications', async () => {
  resetAuth(alice);
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ profile: payload }),
  });
  const screen = await mount();
  mock.logoutError = { code: 'network' };
  await signOutThroughAccount(screen);
  await act(async () => {
    mock.authListener('SIGNED_IN', alice);
    await flush();
  });
  assert.equal(text(screen).includes('First name'), false);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Sign in' }).length, 0);
  const retry = screen.root
    .findAllByType('Pressable')
    .find((x) => x.findByType('Text').children.join('') === 'Retry sign out');
  mock.logoutError = null;
  await act(async () => {
    retry.props.onPress();
    await flush();
  });
  assert.equal(input(screen, 'Sign in').props.disabled, false);
  assert.equal(mock.session, null);
  await act(async () => screen.unmount());
});

test('account navigation preserves intake text, saved profile is read-only, and sign-out cancellation preserves the session', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = fixedFixture();
  globalThis.fetch = async (url) => ({
    status: 200,
    json: async () =>
      url.endsWith('/profile')
        ? { profile: payload }
        : url.includes('/onboarding')
          ? saved
          : { summary: null, plans: [] },
  });
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => {
    input(screen, 'Answer 1').props.onChangeText('Exact unsent goals.');
    await flush();
  });
  await act(async () => press(screen, 'Account'));
  await act(async () => {
    press(screen, 'Saved profile');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Age as recorded|AGE AS RECORDED/);
  assert.equal(
    screen.root
      .findAllByType('TextInput')
      .filter((x) => x.props.accessibilityLabel === 'Age (years)').length,
    0,
  );
  await act(async () => press(screen, 'Account'));
  await act(async () => press(screen, 'Sign out'));
  await act(async () => press(screen, 'Stay signed in'));
  assert.equal(mock.session.user.id, 'alice');
  await act(async () => press(screen, 'Back'));
  assert.equal(input(screen, 'Answer 1').props.value, 'Exact unsent goals.');
  assert.equal((await privateDrafts.read('alice')).text, 'Exact unsent goals.');
  await act(async () => screen.unmount());
});

test('saved profile stays readable on return until the current account refresh finishes', async (t) => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  let hold, release;
  let profile = payload;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method ?? 'GET', 'GET');
    if (url.endsWith('/profile') && hold) await hold;
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile } : { summary: null, plans: [] }),
    };
  };
  const screen = await mount();
  t.after(() => act(() => screen.unmount()));
  const tap = (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  await tap('Account');
  await tap('Saved profile');
  assert.match(renderedTrainingText(screen), /Alex Example/);
  await tap('Account');
  await tap('Back');
  hold = new Promise((resolve) => (release = resolve));
  await tap('Account');
  await tap('Saved profile');
  assert.match(renderedTrainingText(screen), /Alex Example/);
  assert.doesNotMatch(renderedTrainingText(screen), /Loading your profile/);
  assert.equal(input(screen, 'Edit profile').props.disabled, true);
  profile = { ...payload, firstName: 'Sam' };
  await act(async () => {
    release();
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Sam Example/);
  assert.equal(input(screen, 'Edit profile').props.disabled, false);
});

test('recurring permission in Account updates scheduling without generation and reconciles an uncertain reply', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { saved } = await batchDocumentState('accepted');
  saved.historyConsent = {
    version: 'openai-progress-v1',
    scope: 'weekly-workout-weight-history',
    granted: true,
    revision: 1,
    updatedAt: '2026-10-05T16:00:00Z',
  };
  const writes = [];
  let lost = true;
  globalThis.fetch = async (url, options) => {
    assert(!url.endsWith('/generate'));
    assert(!url.endsWith('/schedule'));
    if (options.method === 'PUT') {
      const b = JSON.parse(options.body);
      writes.push(b);
      assert.equal(b.version, 'openai-recurring-week-v2');
      assert.equal(b.expectedRevision, saved.consent.revision);
      assert.equal(b.expectedHistoryRevision, saved.historyConsent.revision);
      saved.consent = {
        version: b.version,
        scope: b.scope,
        granted: b.granted,
        revision: b.expectedRevision + 1,
        updatedAt: '2026-10-05T16:00:00Z',
      };
      saved.historyConsent = {
        version: 'openai-progress-recurring-v2',
        scope: 'sunday-21-workout-weight-history',
        granted: b.granted,
        revision: b.expectedHistoryRevision + 1,
        updatedAt: '2026-10-05T16:00:00Z',
      };
      saved.schedule = {
        enabled: b.granted,
        autoEnrolled: true,
        revision: (saved.schedule?.revision ?? 0) + 1,
        timeZone: 'America/New_York',
        enabledAt: '2026-10-05T16:00:00Z',
        lastWeek: null,
        error: null,
      };
      if (lost) {
        lost = false;
        throw Error('Invented lost permission reply');
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const { PlanningSettings } = await import('../src/features/account/PlanningSettings.tsx');
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(PlanningSettings, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onBack() {},
        onSessionEnded() {},
      }),
    );
    await flush();
  });
  assert.match(text(screen), /health or pain feedback/);
  assert.match(text(screen), /Sunday at 9 PM/);
  assert.equal(writes.length, 0);
  await act(async () => {
    press(screen, 'Allow profile sharing with OpenAI');
    await flush();
  });
  assert.equal(writes.length, 1);
  await act(async () => {
    press(screen, 'Check saved permission');
    await flush();
  });
  assert.match(text(screen), /Sunday planning · 9 PM · America\/New_York/);
  await act(async () => {
    press(screen, 'Withdraw profile sharing permission');
    await flush();
  });
  assert.equal(saved.historyConsent.granted, false);
  assert.equal(saved.schedule.enabled, false);
  assert.equal(writes.length, 2);
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'today' });
  t.after(() => act(async () => screen.unmount()));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  for (const label of [
    'Generate next week',
    'Enable Sunday 9 PM planning',
    'Pause automatic weekly plans',
    'Generate saved upcoming week',
  ])
    assert.equal(screen.root.findAllByProps({ accessibilityLabel: label }).length, 0, label);
});

test('fresh profile has no selected gender and offers only Male/Female; legacy profile editing never invents a birthday', async (t) => {
  resetAuth(alice);
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ profile: null }),
  });
  let screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'Not selected');
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Age (years)' }).length, 0);
  await act(async () => press(screen, 'Select gender'));
  const choices = screen.root
    .findAllByType('Pressable')
    .filter((n) => n.props.accessibilityRole === 'radio');
  assert.deepEqual(
    choices.map((n) => n.props.accessibilityLabel),
    ['Male', 'Female'],
  );
  assert(choices.every((n) => !n.props.accessibilityState.checked));
  await act(async () => screen.unmount());
  globalThis.fetch = async (url) => ({
    status: 200,
    json: async () =>
      url.endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] },
  });
  screen = await mount();
  await act(async () => press(screen, 'Account'));
  await act(async () => {
    press(screen, 'Saved profile');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Prefer not to say|Birthday|Not recorded/i);
  await act(async () => press(screen, 'Edit profile'));
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'Not selected');
  await act(async () => press(screen, 'Select gender'));
  assert(
    screen.root
      .findAllByType('Pressable')
      .filter((n) => n.props.accessibilityRole === 'radio')
      .every((n) => !n.props.accessibilityState.checked),
  );
  await act(async () => press(screen, 'Cancel profile editing'));
  assert.match(renderedTrainingText(screen), /Prefer not to say/);
});

test('birthday picker commits only on Done and cancels without changing saved or missing birthdays', async (t) => {
  const changes = [];
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(BirthdayPicker, {
        value: '',
        disabled: false,
        onChange: (value) => changes.push(value),
      }),
    );
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(screen.root.findAllByType('TextInput').length, 0);
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, 'Year 2000'));
  await act(async () => press(screen, 'Cancel'));
  assert.deepEqual(changes, []);
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'Not selected');
  await chooseBirthday(screen, '2000-02-29');
  assert.deepEqual(changes, ['2000-02-29']);
  await act(async () =>
    screen.update(
      React.createElement(BirthdayPicker, {
        value: '2000-02-29',
        disabled: false,
        onChange: (value) => changes.push(value),
      }),
    ),
  );
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'February 29, 2000');
  await act(async () => press(screen, 'Choose birthday'));
  assert.equal(input(screen, 'Day 29').props.accessibilityState.checked, true);
  await act(async () => press(screen, 'Year 1999'));
  await act(async () => screen.root.findByType('Modal').props.onRequestClose());
  assert.deepEqual(changes, ['2000-02-29']);
  await act(async () => press(screen, 'Choose birthday'));
  assert.equal(input(screen, 'Year 2000').props.accessibilityState.checked, true);
});

test('birthday picker clamps leap days and short months and excludes future and over-age dates', async (t) => {
  const changes = [];
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(BirthdayPicker, {
        value: '2000-02-29',
        disabled: false,
        onChange: (value) => changes.push(value),
      }),
    );
  });
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, 'Year 2001'));
  assert.equal(input(screen, 'Day 28').props.accessibilityState.checked, true);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Day 29' }).length, 0);
  await act(async () => press(screen, 'Done'));
  assert.deepEqual(changes, ['2001-02-28']);
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, 'Month March'));
  await act(async () => press(screen, 'Day 31'));
  await act(async () => press(screen, 'Month April'));
  await act(async () => press(screen, 'Done'));
  assert.equal(changes.at(-1), '2000-04-30');
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, 'Year 2026'));
  await act(async () => press(screen, 'Month October'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Month November' }).length, 0);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Day 5' }).length, 0);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Year 1894' }).length, 0);
  await act(async () => press(screen, 'Year 1895'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Day 4' }).length, 0);
  await act(async () => press(screen, 'Day 5'));
  await act(async () => press(screen, 'Done'));
  assert.equal(changes.at(-1), '1895-10-05');
});

test('Before we begin goes back to saved profile setup and a confirmed update returns to onboarding without generation', async (t) => {
  resetAuth(alice);
  let profile = { ...payload, birthday: '1997-01-01', gender: 'Male' };
  const requests = [];
  let failSave = true;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method ?? 'GET' });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile }) };
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    assert(url.endsWith('/profile-intake'));
    if (failSave) return { status: 503, json: async () => ({}) };
    const saved = JSON.parse(options.body);
    assert.equal(saved.birthday, '1997-01-01');
    profile = { ...profile, ...saved };
    return { status: 200, json: async () => ({ message: 'User Data Saved' }) };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Before we begin/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Back to onboarding' }).length, 0);
  // Returning to setup reloads the current profile, including an intervening saved change.
  profile = { ...profile, weight: { value: 160, unit: 'lb' } };
  await act(async () => {
    press(screen, 'Back to profile setup');
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, 'Alex');
  assert.equal(input(screen, 'Last name').props.value, 'Example');
  assert.equal(input(screen, 'Height (feet)').props.value, '5');
  assert.equal(input(screen, 'Height (inches)').props.value, '8');
  assert.equal(input(screen, 'Weight (lb)').props.value, '160');
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'January 1, 1997');
  assert.match(renderedTrainingText(screen), /Male/);
  assert(requests.every((r) => r.method === 'GET'));
  await act(async () => input(screen, 'Last name').props.onChangeText('Updated'));
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.equal(input(screen, 'Last name').props.value, 'Updated');
  assert.doesNotMatch(renderedTrainingText(screen), /Before we begin/);
  failSave = false;
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Before we begin/);
  assert(input(screen, 'Back to profile setup'));
  assert.equal(profile.lastName, 'Updated');
  assert.equal(requests.filter((r) => r.method !== 'GET').length, 2);
  assert(requests.every((r) => !r.url.includes('/onboarding') && !r.url.endsWith('/generate')));
});

test('failed profile reload from Before we begin retries into setup instead of automatically returning to onboarding', async (t) => {
  resetAuth(alice);
  let failRead = false;
  globalThis.fetch = async (url) => ({
    status: url.endsWith('/profile') && failRead ? 503 : 200,
    json: async () =>
      url.endsWith('/profile')
        ? { profile: { ...payload, birthday: '1997-01-01', gender: 'Female' } }
        : { summary: null, plans: [] },
  });
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  failRead = true;
  await act(async () => {
    press(screen, 'Back to profile setup');
    await flush();
  });
  assert(input(screen, 'Retry profile loading'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'First name' }).length, 0);
  failRead = false;
  await act(async () => {
    press(screen, 'Retry profile loading');
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, 'Alex');
  assert.match(renderedTrainingText(screen), /Female/);
  assert.doesNotMatch(renderedTrainingText(screen), /Before we begin/);
});

test('Lucide navigation keeps visible labels, semantic selection, decorative images and exact destinations', async (t) => {
  const { Tabs, Page, colors } = await import('../src/components/Design.tsx');
  const { Icon } = await import('../src/components/Icon.tsx');
  const expected = {
    Today: 'sun',
    Week: 'calendar-days',
    Nutrition: 'utensils',
    Progress: 'chart-column',
  };
  const selected = [];
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(
        Page,
        {
          onBack: () => selected.push('back'),
          backLabel: 'Back to day',
          onAccount: () => selected.push('account'),
        },
        React.createElement(Tabs, {
          value: 'today',
          nutrition: true,
          onChange: (v) => selected.push(v),
        }),
      ),
    );
  });
  t.after(async () => act(async () => screen.unmount()));
  for (const [label, name] of Object.entries(expected)) {
    const tab = input(screen, label);
    const icon = tab.findByType(Icon);
    assert.equal(icon.props.name, name);
    assert.equal(icon.props.size, 24);
    assert.equal(tab.props.accessibilityRole, 'tab');
    assert.equal(tab.props.accessibilityState.selected, label === 'Today');
    assert(tab.findAllByType('Text').some((n) => n.props.children === label));
    await act(async () => press(screen, label));
  }
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Account'));
  assert.deepEqual(selected, ['today', 'week', 'nutrition', 'progress', 'back', 'account']);
  for (const image of screen.root.findAllByType('Image')) {
    assert.equal(image.props.accessible, false);
    assert.equal(image.props.accessibilityElementsHidden, true);
    assert.equal(image.props.importantForAccessibility, 'no-hide-descendants');
    assert(image.props.source.startsWith(new URL('../assets/icons/', import.meta.url).href));
  }
  for (const value of ['today', 'week', 'nutrition', 'progress']) {
    await act(async () =>
      screen.update(
        React.createElement(Tabs, {
          value,
          nutrition: true,
          onChange: () => {},
        }),
      ),
    );
    const checked = screen.root
      .findAllByType('Pressable')
      .filter((n) => n.props.accessibilityState.selected);
    assert.equal(checked.length, 1);
    assert.equal(checked[0].findByType(Icon).props.color, colors.action);
    assert.match(JSON.stringify(checked[0].props.style), /minHeight/);
  }
});

test('every bundled icon has crisp point-size density variants and retained upstream notices', () => {
  const dir = new URL('../assets/icons/', import.meta.url);
  const names = [
    'sun',
    'calendar-days',
    'utensils',
    'chart-column',
    'user-round',
    'chevron-left',
    'chevron-right',
    'chevron-down',
    'chevron-up',
    'ellipsis',
    'square',
    'square-check',
  ];
  for (const name of names)
    for (const size of [20, 24])
      for (const scale of [1, 2, 3]) {
        const file = readFileSync(
          new URL(`${name}-${size}${scale === 1 ? '' : `@${scale}x`}.png`, dir),
        );
        assert.equal(file.readUInt32BE(16), size * scale);
        assert.equal(file.readUInt32BE(20), size * scale);
        assert.equal(file[25], 6, 'RGBA alpha mask');
      }
  const license = readFileSync(new URL('LICENSE', dir), 'utf8');
  assert.match(license, /Lucide Icons and Contributors/);
  assert.match(license, /Cole Bemis/);
});

test('approved brand has one accessible header label and preserves the existing account and back controls', async (t) => {
  const { Page } = await import('../src/components/Design');
  let back = 0,
    account = 0;
  let renderer;
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(Page, { onAccount: () => account++ }, 'Synthetic'),
    );
  });
  t.after(() => act(() => renderer.unmount()));
  const brand = renderer.root.findAll(
    (n) => n.type === 'View' && n.props.accessible && n.props.accessibilityLabel === 'FitQuest',
  );
  assert.equal(brand.length, 1);
  const mark = brand[0].findByType('Image');
  assert.equal(mark.props.source, new URL('../assets/branding/mark.png', import.meta.url).href);
  assert.equal(mark.props.accessible, false);
  assert.equal(mark.props.style.width, 36);
  assert.equal(mark.props.style.tintColor, undefined);
  await act(() =>
    renderer.root
      .findByProps({
        accessibilityLabel: 'Account',
        accessibilityRole: 'button',
      })
      .props.onPress(),
  );
  assert.equal(account, 1);
  await act(() =>
    renderer.update(
      React.createElement(
        Page,
        { onBack: () => back++, backLabel: 'Back to profile setup' },
        'Synthetic',
      ),
    ),
  );
  assert.equal(
    renderer.root.findAll((n) => n.type === 'View' && n.props.accessibilityLabel === 'FitQuest')
      .length,
    0,
  );
  await act(() =>
    renderer.root
      .findByProps({
        accessibilityLabel: 'Back to profile setup',
        accessibilityRole: 'button',
      })
      .props.onPress(),
  );
  assert.equal(back, 1);
});

test('native app icon stays opaque while header density exports preserve transparency and app identity', () => {
  const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url))).expo;
  assert.equal(config.icon, './assets/branding/app-icon.png');
  assert.equal(config.ios.bundleIdentifier, 'com.nsoterop.fitquest.dev');
  assert.equal(config.scheme, 'fitquest-dev');
  assert.equal(config.extra.eas.projectId, 'ee3a68db-3a8a-4bed-9472-01e90acdc1da');
  for (const [name, size, transparent] of [
    ['source-v3', 1254, false],
    ['app-icon', 1024, false],
    ['source-blue-transparent', 1254, true],
    ['mark', 36, true],
    ['mark@2x', 72, true],
    ['mark@3x', 108, true],
  ]) {
    const png = readFileSync(new URL(`../assets/branding/${name}.png`, import.meta.url));
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
    assert.equal(png[24], 8, '8-bit channels');
    assert.equal(png[25], transparent ? 6 : 2, `${name}: header RGBA, native icon RGB`);
    if (transparent) {
      assert.equal(png[28], 0, 'noninterlaced PNG');
      const chunks = [];
      for (let offset = 8; offset < png.length;) {
        const length = png.readUInt32BE(offset);
        if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
          chunks.push(png.subarray(offset + 8, offset + 8 + length));
        }
        offset += length + 12;
      }
      // Every PNG filter predicts zero for the first pixel of the first row.
      const scanlines = inflateSync(Buffer.concat(chunks));
      assert.equal(scanlines[4], 0, `${name}: transparent top-left corner`);
    }
  }
});

test('self-service reset confirms after a lost reply and reloads the signed-in profile with a new version', async (t) => {
  globalThis.__fitquestSecure.clear();
  const owner = { ...alice, user: { ...alice.user, id: 'reset-success' } };
  resetAuth(owner);
  const resetRequests = [];
  const version = randomUUID();
  let completed = null;
  const reply = (value) => ({ ok: true, status: 200, json: async () => value });
  mock.resetHandler = async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer alice-token');
    if (options.method === 'POST') {
      resetRequests.push(JSON.parse(options.body));
      completed = resetRequests[0].operationId;
      throw Error('Synthetic lost reply after commit');
    }
    return reply({
      dataVersion: completed ? version : null,
      operationId: completed,
    });
  };
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, headers: options.headers });
    return reply(
      url.endsWith('/profile')
        ? { profile: completed ? null : payload }
        : { summary: null, plans: [] },
    );
  };
  const screen = await mount();
  t.after(async () => {
    mock.resetHandler = async () => reply({ dataVersion: null, operationId: null });
    await act(async () => screen.unmount());
  });
  await privateDrafts.write(owner.user.id, {
    conversationId: null,
    pending: null,
    text: 'Draft before reset',
    savedAt: Date.now(),
  });
  await act(async () => press(screen, 'Account'));
  await act(async () => press(screen, 'Reset my data'));
  assert.equal(input(screen, 'Permanently reset my data').props.disabled, true);
  await act(async () => press(screen, 'I understand this is permanent'));
  await act(async () => {
    press(screen, 'Permanently reset my data');
    await flush();
  });
  await act(flush);
  assert.equal(resetRequests.length, 1);
  assert.equal(resetRequests[0].acknowledged, true);
  assert.equal(mock.session.user.id, owner.user.id);
  assert.equal(await privateDrafts.read(owner.user.id), null);
  assert.ok(
    requests.some(
      ({ url, headers }) =>
        url.endsWith('/profile') &&
        headers.Authorization === 'Bearer alice-token' &&
        headers['X-FitQuest-Data-Version'] === version,
    ),
  );
  assert.ok(text(screen).includes('Start with you.'));
  assert.ok(text(screen).includes('Account data reset.'));
});

test('an uncertain reset is checked without replay, can be cancelled and preserves unsubmitted drafts', async (t) => {
  globalThis.__fitquestSecure.clear();
  const owner = { ...alice, user: { ...alice.user, id: 'reset-cancel' } };
  resetAuth(owner);
  let submitted = 0;
  let cancelled = 0;
  let requestId;
  let offline = false;
  const reply = (value) => ({ ok: true, status: 200, json: async () => value });
  mock.resetHandler = async (url, options) => {
    if (offline) throw Error('Offline');
    if (url.endsWith('/cancel')) {
      cancelled++;
      assert.equal(JSON.parse(options.body).operationId, requestId);
    } else if (options.method === 'POST') {
      submitted++;
      requestId = JSON.parse(options.body).operationId;
      throw Error('Synthetic unconfirmed request');
    }
    return reply({ dataVersion: null, operationId: null });
  };
  globalThis.fetch = async (url) =>
    reply(url.endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] });
  const screen = await mount();
  t.after(async () => {
    mock.resetHandler = async () => reply({ dataVersion: null, operationId: null });
    await act(async () => screen.unmount());
  });
  await act(async () => press(screen, 'Account'));
  await act(async () => press(screen, 'Reset my data'));
  await act(async () => press(screen, 'I understand this is permanent'));
  await privateDrafts.write(owner.user.id, {
    conversationId: null,
    pending: null,
    text: 'Keep this draft',
    savedAt: Date.now(),
  });
  await act(async () => {
    press(screen, 'Permanently reset my data');
    await flush();
  });
  await act(async () => {
    press(screen, 'Check status');
    await flush();
  });
  assert.equal(submitted, 1);
  await act(async () => {
    press(screen, 'Cancel pending reset');
    await flush();
  });
  assert.equal(cancelled, 1);
  assert.equal(submitted, 1);
  assert.equal((await privateDrafts.read(owner.user.id)).text, 'Keep this draft');
  offline = true;
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  assert.ok(text(screen).includes('Couldn’t verify reset status'));
  assert.ok(screen.root.findAllByProps({ accessibilityElementsHidden: true }).length > 0);
  assert.equal((await privateDrafts.read(owner.user.id)).text, 'Keep this draft');
  offline = false;
  await act(async () => {
    press(screen, 'Check status');
    await flush();
  });
  assert.equal(mock.session.user.id, owner.user.id);
  assert.equal((await privateDrafts.read(owner.user.id)).text, 'Keep this draft');
});

test('an unchanged foreground check lets callers keep their original credential after verification', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { AccountDataGate } = await import('../src/features/account/AccountDataGate.tsx');
  const initial = {
    ok: true,
    status: 200,
    json: async () => ({ dataVersion: null, operationId: null }),
  };
  mock.resetHandler = async () => initial;
  let scope;
  const screen = await mount(() =>
    React.createElement(AccountDataGate, {
      userId: 'resume-user',
      accessToken: async () => 'same-token',
      onSessionEnded() {},
      onScope() {},
      children: (value) => {
        scope = value;
        return React.createElement('Text', {}, 'Current private screen');
      },
    }),
  );
  t.after(async () => {
    mock.resetHandler = async () => initial;
    await act(async () => screen.unmount());
  });
  let releaseStatus;
  mock.resetHandler = async () =>
    new Promise((resolve) => {
      releaseStatus = resolve;
    });
  let waiting;
  let resolved = false;
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    waiting = scope.accessToken().then((token) => {
      resolved = true;
      return token;
    });
    await flush();
  });
  assert.equal(resolved, false);
  assert.match(renderedTrainingText(screen), /Current private screen/);
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Loading account|Checking your saved account status/,
  );
  await act(async () => {
    releaseStatus(initial);
    await flush();
  });
  assert.equal(await waiting, 'same-token');
});
