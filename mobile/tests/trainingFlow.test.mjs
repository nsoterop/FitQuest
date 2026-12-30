import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import {
  alice,
  ProfileIntakeForm,
  AccountPanel,
  TrainingScreen,
  parsePlainOutline,
  privateDrafts,
  payload,
  flush,
  input,
  text,
  press,
  exerciseInfoText,
  chooseBirthday,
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
  reviewUiState,
  fixedFixture,
  batchDocumentState,
  emptyFood,
  journalFixture,
  journalEdit,
  weightPress,
  coachingReply,
  draftForCoaching,
} from './flowFixtures.mjs';

async function choosePlan(screen, twice = false) {
  await act(async () => {
    press(screen, 'Use this plan');
    if (twice) press(screen, 'Use this plan');
    await flush();
  });
  if (screen.root.findAllByProps({ accessibilityLabel: 'Week' }).length)
    await act(async () => press(screen, 'Week'));
}

test('outline-first renders no exercises until explicit confirmation; two generation calls and free completed reopen', async () => {
  const saved = overviewUiState(),
    p = saved.plans[0],
    ready = structuredClone(p.outline),
    requests = [];
  p.outline = null;
  p.planRevision = 0;
  p.jobs = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith('/generate')) {
      if (body.target === 'outline') {
        p.outline = ready;
        p.planRevision = 1;
        p.jobs = [
          {
            target: 'outline',
            status: 'completed',
            error: null,
            attemptId: 'outline-attempt',
          },
        ];
      } else {
        assert.equal(body.target, 'week');
        assert.equal(body.confirmOutline, true);
        assert.equal(body.planRevision, 1);
        p.days = reviewUiState().plans[0].days;
        p.reviewState = 'accepted';
        p.confirmedOutlineRevision = 1;
        p.jobs.push({
          target: 'details:1',
          status: 'completed',
          error: null,
          attemptId: 'detail-attempt',
        });
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining({ generateOnOpen: true });
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  assert.match(renderedTrainingText(screen), /Your training/);
  assert.match(renderedTrainingText(screen), /Easy walking[\s\S]*Morning[\s\S]*About 12 min/);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking —|Complete weekly plan/);
  const rendered = {
    overview: screen.toJSON(),
    overviewText: renderedTrainingText(screen),
  };
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 2);
  assert.match(renderedTrainingText(screen), /Outdoor walking — 10 min/);
  assert.doesNotMatch(renderedTrainingText(screen), /Use this plan/);
  rendered.details = screen.toJSON();
  rendered.detailsText = renderedTrainingText(screen);
  if (process.env.FITQUEST_RENDER_CAPTURE)
    writeFileSync(process.env.FITQUEST_RENDER_CAPTURE, JSON.stringify(rendered, null, 2));
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 2);
  assert.match(renderedTrainingText(screen), /Outdoor walking — 10 min/);
  await act(async () => screen.unmount());
});

test('outline feedback is reviewed before confirmation and cannot silently create workout details', async () => {
  const saved = overviewUiState(),
    p = saved.plans[0],
    requests = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith('/review')) {
      p.planRevision = 2;
      p.outline.days[0].sessions[0].estimatedMinutes = 10;
      p.reviewNote = 'The first session is shorter.';
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText('Make the first day shorter.'),
  );
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, true);
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /About 10 min/);
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 0);
  assert.equal(p.days.length, 0);
  await act(async () => screen.unmount());
});

test('failed or pending workout creation resumes the outline, with explicit retry and no automatic dispatch', async () => {
  for (const status of ['failed', 'pending']) {
    const saved = overviewUiState(),
      p = saved.plans[0];
    p.confirmedOutlineRevision = 1;
    p.jobs.push({
      target: 'details:1',
      status,
      error: status === 'failed' ? 'outline_conflict' : null,
      attemptId: 'detail-failed',
    });
    p.reviewNote = 'The catalog cannot support this equipment requirement.';
    const server = trainingServer(saved),
      screen = await mountTraining({ generateOnOpen: true });
    assert.equal(server.requests.length, 1);
    assert.match(renderedTrainingText(screen), /About 12 min/);
    assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking —/);
    if (status === 'failed') {
      assert.match(renderedTrainingText(screen), /equipment requirement/);
      await act(async () => {
        press(screen, 'Retry creating workouts');
        await flush();
      });
      if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
      const sent = server.requests.find((r) => r.url.endsWith('/generate'));
      assert.equal(sent.body.retryAttempt, 'detail-failed');
      assert.equal(sent.body.confirmOutline, true);
    } else
      assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, true);
    await act(async () => screen.unmount());
  }
});

test('draft overview renders actual saved dates, timing, focus and approximate minutes with one feedback box; acceptance reveals minimal details', async () => {
  const saved = reviewUiState(),
    requests = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body, method: options.method });
    if (url.endsWith('/accept')) saved.plans[0].reviewState = 'accepted';
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  let visible = text(screen);
  assert.match(visible, /Your training/);
  assert.match(visible, /Morning/);
  assert.match(visible, /Easy walking/);
  assert.match(visible, /About /);
  assert.match(visible, /12/);
  assert.doesNotMatch(visible, /Outdoor walking —|Synthetic hidden instructions/);
  for (const date of saved.plans[0].dates) assert.ok(visible.includes(date));
  assert.equal(screen.root.findAllByType('TextInput').length, 1);
  assert.equal(typeof input(screen, 'Plan feedback').props.onFocus, 'function');
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  await choosePlan(screen);
  assert.match(text(screen), /Your training/);
  assert.match(text(screen), /Outdoor walking — 10 min \(easy\)/);
  assert.doesNotMatch(text(screen), /hidden instructions/);
  assert.deepEqual(requests.find((r) => r.url.endsWith('/accept')).body, {
    planId: saved.plans[0].id,
    summaryRevision: 1,
    planRevision: 1,
  });
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.match(text(screen), /Your training/);
  assert.equal(
    requests.filter((r) => r.url.endsWith('/review') || r.url.endsWith('/generate')).length,
    0,
  );
  assert.equal(requests.filter((r) => r.method === 'POST').length, 1);
  await act(async () => screen.unmount());
});

test('yes-but feedback cannot accept a plan and updated overview uses the returned saved session changes', async () => {
  const saved = reviewUiState(),
    p = saved.plans[0],
    requests = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith('/review')) {
      p.days[0].detail.sessions[0].activities[0].amount = 300;
      p.days[0].detail.sessions[0].estimatedMinutes = 7;
      p.days[0].detail.sessions.push({
        ...structuredClone(p.days[0].detail.sessions[0]),
        timing: 'evening',
        estimatedMinutes: 8,
      });
      p.outline.days[0].sessions.push({
        focus: 'Easy walking',
        activityIds: ['FQ-ACT-00148'],
      });
      p.planRevision = 2;
      p.reviewNote = 'The first day now has two shorter walking sessions.';
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText(
      'Yes, but split the first day into shorter sessions.',
    ),
  );
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(requests.filter((r) => r.url.endsWith('/accept')).length, 0);
  assert.equal(
    requests.find((r) => r.url.endsWith('/review')).body.feedback,
    'Yes, but split the first day into shorter sessions.',
  );
  assert.equal(input(screen, 'Plan feedback').props.value, '');
  assert.match(text(screen), /Evening/);
  assert.match(text(screen), /two shorter walking/);
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  await act(async () => screen.unmount());
});

test('failed and pending review resume from the server, preserve the old draft and require explicit retry', async () => {
  for (const status of ['failed', 'pending']) {
    const saved = reviewUiState(),
      p = saved.plans[0],
      feedback = 'Keep the first day; adjust the second.';
    p.jobs.push({
      target: 'review:1',
      status,
      error: status === 'failed' ? 'provider_error' : null,
      attemptId: 'review-attempt',
      feedback,
    });
    const server = trainingServer(saved),
      screen = await mountTraining();
    assert.equal(server.requests.length, 1);
    assert.equal(input(screen, 'Plan feedback').props.value, feedback);
    assert.match(text(screen), /Your training/);
    assert.equal(input(screen, 'Use this plan').props.disabled, true);
    if (status === 'failed') {
      await act(async () => {
        press(screen, 'Retry changes');
        await flush();
      });
      const request = server.requests.find((r) => r.url.endsWith('/review'));
      assert.equal(request.body.retryAttempt, 'review-attempt');
      assert.equal(request.body.planRevision, 1);
    } else {
      assert.equal(input(screen, 'Plan feedback').props.editable, false);
      assert.equal(input(screen, 'Update this week').props.disabled, true);
      assert.match(text(screen), /Generation in progress/);
    }
    assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 0);
    await act(async () => screen.unmount());
  }
});

test('conflict question appears once beside feedback without discarding saved overview or enabling stale acceptance', async () => {
  const saved = reviewUiState(),
    p = saved.plans[0];
  p.planRevision = 2;
  p.reviewQuestion = 'Should the first day stay unchanged or may it change?';
  p.reviewNote = 'Your earlier draft is unchanged.';
  trainingServer(saved);
  const screen = await mountTraining();
  assert.equal(text(screen).split(p.reviewQuestion).length - 1, 1);
  assert.match(text(screen), /Easy walking/);
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  assert.equal(input(screen, 'Plan feedback').props.value, '');
  await act(async () => screen.unmount());
});

test('review reply cannot cross an account switch, and a session-ended response calls the existing session handler', async () => {
  const saved = reviewUiState();
  let deliver,
    signal,
    ended = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/review')) {
      signal = options.signal;
      return new Promise((resolve) => (deliver = resolve));
    }
    return {
      status: 200,
      json: async () =>
        options.headers.Authorization === 'Bearer bob-token' ? { summary: null, plans: [] } : saved,
    };
  };
  const screen = await mountTraining();
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText('Two shorter sessions please.'),
  );
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  await act(async () => {
    screen.update(
      React.createElement(TrainingScreen, {
        initialTab: 'week',
        userId: 'bob',
        accessToken: async () => 'bob-token',
        onClose() {},
      }),
    );
    await flush();
  });
  assert.equal(signal.aborted, true);
  assert.doesNotMatch(text(screen), /Easy walking/);
  await act(async () => {
    deliver({ status: 200, json: async () => saved });
    await flush();
  });
  assert.doesNotMatch(text(screen), /Easy walking|Two shorter/);
  await act(async () => screen.unmount());
  globalThis.fetch = async (url) =>
    url.endsWith('/review')
      ? { status: 401, json: async () => ({}) }
      : { status: 200, json: async () => saved };
  const signedOut = await mountTraining({
    onSessionEnded() {
      ended++;
    },
  });
  await act(async () =>
    input(signedOut, 'Plan feedback').props.onChangeText('Shorter sessions please.'),
  );
  await act(async () => {
    press(signedOut, 'Update this week');
    await flush();
  });
  assert.equal(ended, 1);
  await act(async () => signedOut.unmount());
});

test('old plans remain readable without acceptance claims, forced regeneration or review controls', async () => {
  const saved = reviewUiState();
  saved.plans[0].reviewState = 'legacy';
  saved.plans[0].planRevision = 0;
  const server = trainingServer(saved),
    screen = await mountTraining();
  assert.match(text(screen), /acceptance was not recorded/);
  assert.match(text(screen), /Outdoor walking —/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Use this plan' }).length, 0);
  assert.equal(server.requests.length, 1);
  await act(async () => screen.unmount());
});

test('reload after a lost review response clears only the submitted feedback and does not charge for another revision', async () => {
  const saved = reviewUiState(),
    p = saved.plans[0],
    requests = [];
  let lost = true;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method });
    if (url.endsWith('/review') && lost) {
      lost = false;
      p.planRevision = 2;
      p.reviewNote = 'The requested change is saved.';
      throw Error('Synthetic lost response after commit');
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText('Make the walk shorter.'),
  );
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(input(screen, 'Plan feedback').props.value, 'Make the walk shorter.');
  await act(async () => {
    press(
      screen,
      screen.root.findAllByProps({ accessibilityLabel: 'Check status' }).length
        ? 'Check status'
        : 'Reload saved training',
    );
    await flush();
  });
  assert.equal(input(screen, 'Plan feedback').props.value, '');
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  assert.equal(requests.filter((r) => r.method === 'POST').length, 1);
  await act(async () => screen.unmount());
});

test('greeting hides training during the authoritative check, after failure and for an unfinished account', async () => {
  resetAuth(alice);
  let deliver;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method ?? 'GET' });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    return new Promise((resolve) => {
      deliver = resolve;
    });
  };
  const screen = await mount();
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Start onboarding' }).length, 0);
  assert.equal(hasTrainingAccess(screen), false);
  await act(async () => {
    deliver({ status: 503, json: async () => ({}) });
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  await act(async () => {
    press(screen, 'Retry loading saved progress');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  await act(async () => {
    deliver({ status: 200, json: async () => ({ summary: null, plans: [] }) });
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.ok(requests.every((r) => r.method === 'GET'));
  assert.equal(requests.filter((r) => r.url.endsWith('/training')).length, 2);
  await act(async () => screen.unmount());
});

test('a newly saved profile and an unconfirmed recap do not grant training access', async () => {
  resetAuth(alice);
  let profile = null;
  const chat = onboardingFixture();
  chat.context.readiness = 'ready';
  chat.turns = [
    {
      id: 'recap',
      sequence: 1,
      message: 'Here are my goals and context.',
      reply: 'Your recap. Does that capture what matters?',
      questionTopic: 'Onboarding recap',
      state: 'completed',
      error: null,
    },
  ];
  let reads = 0;
  globalThis.fetch = async (url, _options) => {
    if (url.endsWith('/profile-intake')) {
      profile = payload;
      return {
        status: 200,
        json: async () => ({ message: 'User Data Saved' }),
      };
    }
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile }) };
    if (url.endsWith('/training')) {
      reads++;
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    }
    return { status: 200, json: async () => chat };
  };
  const screen = await mount();
  for (const [label, value] of [
    ['First name', 'Alex'],
    ['Last name', 'Example'],
    ['Height (feet)', '5'],
    ['Height (inches)', '8'],
    ['Weight (lb)', '155'],
  ])
    await act(async () => input(screen, label).props.onChangeText(value));
  await chooseBirthday(screen, '1997-01-01');
  await act(async () => press(screen, 'Select gender'));
  await act(async () => press(screen, 'Male'));
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(reads, 1);
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  await act(async () => press(screen, 'Conversation options'));
  await act(async () => {
    press(screen, 'Back to onboarding');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(reads, 2);
  await act(async () => screen.unmount());
});

test('completion status 401 ends the session without exposing training', async () => {
  resetAuth(alice);
  globalThis.fetch = async (url) => ({
    status: url.endsWith('/profile') ? 200 : 401,
    json: async () => ({ profile: payload }),
  });
  const screen = await mount();
  assert.equal(hasTrainingAccess(screen), false);
  assert.ok(input(screen, 'Sign in'));
  await act(async () => screen.unmount());
});

test('completion opens planning only after committed summary receipt and local draft cleanup, then requests the entire week once', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const mock = trainingServer();
  const trainingFetch = globalThis.fetch;
  const saved = { ...onboardingFixture(), generationEnabled: true };
  let completed = false;
  globalThis.fetch = async (url, options) => {
    if (url.includes('/training')) {
      if (!completed)
        return {
          status: 200,
          json: async () => ({ summary: null, plans: [] }),
        };
      assert.equal(await privateDrafts.read('alice'), null);
      return trainingFetch(url, options);
    }
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands')) {
      completed = true;
      return {
        status: 200,
        json: async () => ({
          ...deletionReceipt(saved.id),
          summarySaved: true,
        }),
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => input(screen, 'Onboarding message').props.onChangeText('Looks good'));
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.ok(text(screen).includes('Your training'));
  assert.equal(text(screen).includes('Private tennis report'), false);
  assert.deepEqual(
    mock.requests.filter((r) => r.url.endsWith('/generate')).map((r) => r.body.target),
    ['week'],
  );
  assert.equal(mock.saved.plans[0].days.length, 7);
  assert.equal(
    screen.root
      .findAllByType('Text')
      .filter((n) => n.children.join('') === 'Rest — no prescribed session.').length,
    7,
  );
  assert.doesNotMatch(text(screen), /Generate 2026|Details not generated|Week incomplete/);
  await act(async () => screen.unmount());
});

test('training reopen only reads saved records, one explicit action completes a partial week and edits preserve it', async () => {
  const initial = trainingState(),
    p = initial.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: [],
  };
  const server = trainingServer(initial),
    screen = await mountTraining();
  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0].method, 'GET');
  assert.match(text(screen), /Your training/);
  assert.doesNotMatch(text(screen), /Generate 2026/);
  await act(async () => {
    press(screen, 'Complete weekly plan');
    await flush();
  });
  assert.equal(server.requests.filter((r) => r.method === 'POST').length, 1);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Training summary' }).length, 0);
  assert.equal(server.saved.plans[0].days.length, 7);
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  await act(async () => screen.unmount());
  const reopened = await mountTraining();
  assert.ok(text(reopened).includes('2026-10-05'));
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  await act(async () => reopened.unmount());
});

test('failed training generation has explicit retry and summary remains; an unmounted late response cannot revive private state', async () => {
  const initial = trainingState();
  initial.plans[0].jobs = [
    {
      target: 'week',
      status: 'failed',
      error: 'provider_error',
      attemptId: 'failed-attempt',
    },
  ];
  const server = trainingServer(initial),
    screen = await mountTraining();
  assert.equal(server.requests.length, 1);
  assert.ok(text(screen).includes('Synthetic') === false);
  await act(async () => {
    press(screen, 'Retry weekly plan');
    await flush();
  });
  assert.equal(
    server.requests.find((r) => r.url.endsWith('/generate')).body.retryAttempt,
    'failed-attempt',
  );
  await act(async () => screen.unmount());
  let deliver,
    closed = 0;
  globalThis.fetch = async () => new Promise((resolve) => (deliver = resolve));
  const late = await mountTraining({
    onClose() {
      closed++;
    },
  });
  await act(async () => late.unmount());
  await act(async () => {
    deliver({ status: 200, json: async () => initial });
    await flush();
  });
  assert.equal(closed, 0);
});

test('saved training reopen clears a completed conversation draft but preserves a newer unfinished draft', async () => {
  globalThis.__fitquestSecure.clear();
  const initial = trainingState();
  initial.summary.sourceConversation = 'completed-old';
  await privateDrafts.write('alice', {
    conversationId: 'completed-old',
    text: 'old private draft',
    pending: null,
    savedAt: Date.now(),
  });
  trainingServer(initial);
  const screen = await mountTraining();
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
  await privateDrafts.write('alice', {
    conversationId: 'new-unfinished',
    text: 'keep this draft',
    pending: null,
    savedAt: Date.now(),
  });
  trainingServer(initial);
  const again = await mountTraining();
  assert.equal((await privateDrafts.read('alice')).text, 'keep this draft');
  await act(async () => again.unmount());
});

test('legacy exercise rows retain exact quantities and rest without inferring intervals', async () => {
  const saved = trainingState(),
    p = saved.plans[0];
  const labels = ['Upper body', 'Lower body', 'Mobility', 'Easy cardio', 'Tennis practice'];
  p.outline = {
    coverage: [],
    days: p.dates.map((date, i) => ({
      date,
      sessions:
        i < 5
          ? [
              {
                focus: labels[i],
                activityIds:
                  i === 0
                    ? ['FQ-ACT-00008', 'FQ-ACT-00148', 'FQ-ACT-00112', 'FQ-ACT-00084']
                    : ['FQ-ACT-00148'],
              },
            ]
          : [],
    })),
  };
  const catalog = JSON.parse(
    readFileSync(new URL('../../backend/catalog/fitquest-v1.json', import.meta.url), 'utf8'),
  );
  const activities = Object.fromEntries(
    ['FQ-ACT-00008', 'FQ-ACT-00148', 'FQ-ACT-00112', 'FQ-ACT-00084'].map((id) => {
      const a = catalog.activities.find((a) => a['Activity ID'] === id);
      return [
        id,
        {
          name: a['Exercise name'],
          instructions: a['Instructions'],
          loadConvention: a['Load convention'],
          setup: a['Setup to record'],
        },
      ];
    }),
  );
  const prescription = {
    phase: 'main',
    sets: 3,
    measure: 'repetitions',
    amount: 8,
    effort: 'moderate',
    restSeconds: 60,
    load: 'kg',
    loadKg: 9.0718474,
    side: 'each',
  };
  p.days = [
    {
      date: p.dates[0],
      detail: {
        date: p.dates[0],
        catalogVersion: p.catalogVersion,
        coverage: [],
        activities,
        sessions: [
          {
            activities: [
              { ...prescription, id: 'FQ-ACT-00008' },
              {
                ...prescription,
                id: 'FQ-ACT-00148',
                sets: 1,
                measure: 'meters',
                amount: 1609,
                load: 'none',
                loadKg: null,
                side: 'both',
              },
              {
                ...prescription,
                id: 'FQ-ACT-00112',
                sets: 2,
                measure: 'seconds',
                amount: 30,
                load: 'none',
                loadKg: null,
                side: 'both',
              },
              {
                ...prescription,
                id: 'FQ-ACT-00148',
                sets: 1,
                measure: 'seconds',
                amount: 1200,
                load: 'none',
                loadKg: null,
                side: 'both',
              },
              {
                ...prescription,
                id: 'FQ-ACT-00084',
                sets: 1,
                measure: 'count',
                amount: 12,
                load: 'none',
                loadKg: null,
                side: 'each',
              },
            ],
          },
        ],
      },
    },
  ];
  const mock = trainingServer(saved),
    screen = await mountTraining();
  const visible = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .join('\n');
  const rows = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .filter((x) => x.includes(' — ') && !x.startsWith('Rest'));
  assert.deepEqual(rows, [
    `${activities['FQ-ACT-00008'].name} — 3 × 8 per side (moderate); 60 sec rest between sets`,
    `${activities['FQ-ACT-00148'].name} — 1609 m (moderate)`,
    `${activities['FQ-ACT-00112'].name} — 2 × 30 sec (moderate); 60 sec rest between sets`,
    `${activities['FQ-ACT-00148'].name} — 20 min (moderate)`,
    `${activities['FQ-ACT-00084'].name} — 12 counts per side (moderate)`,
  ]);
  for (const entry of Object.values(activities)) {
    assert.equal(visible.includes(entry.instructions), false);
    assert.equal(visible.includes(entry.setup), false);
    assert.equal(visible.includes(entry.loadConvention), false);
  }
  assert.doesNotMatch(rows.join('\n'), /main|warmup|cooldown|effort|Setup|review|reference|20 lb/);
  assert.doesNotMatch(visible, /1609 meters|9\.0718474 kg/);
  for (const [i, weekday] of ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].entries()) {
    assert.ok(visible.includes(`${weekday}, ${p.dates[i]}`));
    assert.ok(visible.includes(labels[i]));
  }
  assert.ok(visible.includes('Friday, 2026-10-09'));
  assert.ok(visible.includes('Rest — no planned session.'));
  assert.equal(mock.requests.length, 1);
  await act(async () => screen.unmount());
});

test('oversized unpublished outline shows accurate recovery and retries only on an explicit press', async () => {
  const saved = trainingState();
  saved.plans[0].jobs = [
    {
      target: 'week',
      status: 'failed',
      error: 'planning_context_limit',
      attemptId: 'oversized-attempt',
    },
  ];
  const mock = trainingServer(saved),
    screen = await mountTraining();
  const visible = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .join('\n');
  assert.match(visible, /request exceeds the generation limit/);
  assert.doesNotMatch(visible, /Shorten your training summary/);
  assert.equal(mock.requests.length, 1);
  assert.ok(input(screen, 'Retry weekly plan'));
  await act(async () => {
    press(screen, 'Retry weekly plan');
    await flush();
  });
  const requests = mock.requests.filter((r) => r.url.endsWith('/generate'));
  assert.equal(requests[0].body.retryAttempt, 'oversized-attempt');
  assert.deepEqual(
    requests.map((r) => r.body.target),
    ['week'],
  );
  await act(async () => screen.unmount());
});

test('new and legacy clarification blocks render one action, never seven coverage-limited workouts or automatic paid requests', async () => {
  for (const legacy of [false, true]) {
    const saved = trainingState(),
      p = saved.plans[0];
    p.outline = {
      days: p.dates.map((date) => ({ date, sessions: [] })),
      coverage: legacy ? ['limitations_need_clarification'] : [],
      ...(legacy
        ? {}
        : {
            clarification: {
              question: 'Does the shoulder discomfort occur only when serving overhead?',
              reason: 'This determines which movements to avoid.',
            },
          }),
    };
    let selected;
    const server = trainingServer(saved),
      screen = await mountTraining({
        onClarify: (request) => {
          selected = request;
        },
      });
    assert.doesNotMatch(text(screen), /Coverage limited|Rest —|Correct the summary|7 days/);
    assert.ok(input(screen, 'Continue clarification'));
    assert.equal(server.requests.length, 1);
    if (!legacy) assert.match(text(screen), /Does the shoulder/);
    await act(async () => press(screen, 'Continue clarification'));
    assert.deepEqual(selected, {
      planId: p.id,
      summaryRevision: 1,
      target: 'outline',
    });
    assert.equal(server.requests.length, 1);
    await act(async () => screen.unmount());
  }
  const saved = trainingState(),
    p = saved.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: ['missing_catalog_coverage'],
  };
  trainingServer(saved);
  const screen = await mountTraining({
    onClarify() {
      throw Error('Catalog gap is not an unanswered question');
    },
  });
  assert.match(text(screen), /catalog does not cover/);
  assert.doesNotMatch(text(screen), /Continue clarification|Coverage limited|Rest —/);
  await act(async () => screen.unmount());
});

test('training clarification opens the existing minimal conversation, restores its draft and finishes with saved-summary cleanup', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const state = trainingState(),
    p = state.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: ['limitations_need_clarification'],
  };
  const conversation = {
    ...onboardingFixture(),
    generationEnabled: true,
    turns: [
      {
        id: 'recovery-turn',
        sequence: 1,
        message: 'Review my saved summary for the clarification needed to plan.',
        reply: 'Does the shoulder discomfort occur only when serving overhead?',
        questionTopic: 'Planning clarification',
        state: 'completed',
        error: null,
      },
    ],
  };
  await privateDrafts.write('alice', {
    conversationId: conversation.id,
    text: 'Only serving overhead.',
    pending: null,
    savedAt: Date.now(),
  });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({
      url,
      body: options.body ? JSON.parse(options.body) : null,
    });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/training/clarification'))
      return { status: 200, json: async () => conversation };
    if (url.endsWith('/commands'))
      return {
        status: 200,
        json: async () => ({
          ...deletionReceipt(conversation.id),
          summarySaved: true,
        }),
      };
    return { status: 200, json: async () => state };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue clarification');
    await flush();
  });
  assert.match(text(screen), /Does the shoulder/);
  assert.doesNotMatch(text(screen), /Before we begin|Continue to onboarding/);
  assert.equal(input(screen, 'Onboarding message').props.value, 'Only serving overhead.');
  const clarification = requests.filter((r) => r.url.endsWith('/training/clarification'));
  assert.equal(clarification.length, 1);
  assert.deepEqual(clarification[0].body, {
    planId: p.id,
    summaryRevision: 1,
    target: 'outline',
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(
    requests.find((r) => r.url.endsWith('/commands')).body.text,
    'Only serving overhead.',
  );
  assert.equal(await privateDrafts.read('alice'), null);
  assert.match(text(screen), /Your training/);
  await act(async () => screen.unmount());
});

test('a clarification arriving after sign-out cannot populate the next account', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = trainingState(),
    p = saved.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: ['limitations_need_clarification'],
  };
  let deliver;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/training/clarification'))
      return new Promise((resolve) => {
        deliver = resolve;
      });
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue clarification');
    await flush();
  });
  await signOutThroughAccount(screen);
  await credentials(screen);
  await act(async () => {
    press(screen, 'Sign in');
    await flush();
  });
  await act(async () => {
    deliver({ status: 200, json: async () => onboardingFixture() });
    await flush();
  });
  assert.doesNotMatch(text(screen), /Private tennis report|Onboarding message/);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});

test('clarification entry accepts a completion receipt, retries lost cleanup response, and opens saved training after draft deletion', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = trainingState(),
    p = saved.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: ['limitations_need_clarification'],
  };
  const old = onboardingFixture();
  await privateDrafts.write('alice', {
    conversationId: old.id,
    text: 'Looks good',
    pending: {
      operationId: 'completed-operation',
      expectedRevision: 4,
      kind: 'message',
      text: 'Looks good',
    },
    savedAt: Date.now(),
  });
  const updated = structuredClone(saved);
  updated.summary.revision = 2;
  updated.summary.sourceConversation = old.id;
  updated.plans.unshift({
    ...structuredClone(p),
    id: 'dddddddd-1111-4111-8111-111111111111',
    summaryRevision: 2,
    outline: {
      coverage: [],
      days: p.dates.map((date) => ({ date, sessions: [] })),
    },
    days: [
      {
        date: p.dates[0],
        detail: {
          date: p.dates[0],
          coverage: [],
          sessions: [],
          activities: {},
          catalogVersion: p.catalogVersion,
        },
      },
    ],
  });
  let completed = false,
    entries = 0;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({
      url,
      body: options.body ? JSON.parse(options.body) : null,
    });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/training/clarification')) {
      entries++;
      completed = true;
      if (entries === 1) throw Error('Lost completion receipt');
      return {
        status: 200,
        json: async () => ({ ...deletionReceipt(old.id), summarySaved: true }),
      };
    }
    if (url.endsWith('/training')) {
      if (completed) assert.equal(await privateDrafts.read('alice'), null);
      return { status: 200, json: async () => (completed ? updated : saved) };
    }
    throw Error('Completion recovery must not send another answer or generate again');
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue clarification');
    await flush();
  });
  assert.equal((await privateDrafts.read('alice')).text, 'Looks good');
  assert.ok(input(screen, 'Load clarification'));
  await act(async () => {
    press(screen, 'Load clarification');
    await flush();
  });
  assert.match(text(screen), /Your training/);
  assert.match(text(screen), /Rest — no prescribed session/);
  assert.equal(await privateDrafts.read('alice'), null);
  const entriesSent = requests.filter((r) => r.url.endsWith('/training/clarification'));
  assert.equal(entriesSent.length, 2);
  assert.deepEqual(entriesSent[0].body, entriesSent[1].body);
  assert.equal(
    requests.some((r) => r.url.endsWith('/commands') || r.url.endsWith('/generate')),
    false,
  );
  await act(async () => screen.unmount());
});

test('replayed completion never automatically retries failed/pending work or backfills a saved partial week', async () => {
  for (const kind of ['failed', 'pending', 'partial']) {
    const saved = trainingState(),
      p = saved.plans[0];
    if (kind === 'partial')
      p.outline = {
        coverage: [],
        days: p.dates.map((date) => ({ date, sessions: [] })),
      };
    else
      p.jobs = [
        {
          target: 'week',
          status: kind,
          error: kind === 'failed' ? 'incomplete' : null,
          attemptId: 'existing-attempt',
        },
      ];
    const mock = trainingServer(saved),
      screen = await mountTraining({ generateOnOpen: true });
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0].method, 'GET');
    assert.match(text(screen), /Your training/);
    assert.doesNotMatch(text(screen), /7 days|Generate 2026/);
    if (kind === 'pending')
      assert.doesNotMatch(
        text(screen),
        /Retry weekly plan|Complete weekly plan|Generate weekly plan/,
      );
    await act(async () => screen.unmount());
  }
});

test('weekly request double press sends once; a completed backfill hides obsolete daily failure notices', async () => {
  const saved = trainingState(),
    p = saved.plans[0];
  p.outline = {
    coverage: [],
    days: p.dates.map((date) => ({ date, sessions: [] })),
  };
  p.jobs = [
    {
      target: p.dates[0],
      status: 'failed',
      error: 'provider_error',
      attemptId: 'old-daily',
    },
  ];
  const mock = trainingServer(saved),
    original = globalThis.fetch;
  let finish;
  globalThis.fetch = async (url, options) =>
    url.endsWith('/generate')
      ? new Promise((resolve) => {
          finish = async () => resolve(await original(url, options));
        })
      : original(url, options);
  const screen = await mountTraining();
  await act(async () => {
    press(screen, 'Complete weekly plan');
    press(screen, 'Complete weekly plan');
    await flush();
  });
  await act(async () => {
    await finish();
    await flush();
  });
  assert.equal(mock.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  assert.match(text(screen), /Sunday/);
  assert.doesNotMatch(
    text(screen),
    /Generation did not finish|Details not generated|Week incomplete/,
  );
  await act(async () => screen.unmount());
});

test('rendered distributed sessions retain phases, exact distances, optional work and paired recovery counts', async () => {
  const saved = trainingState(),
    p = saved.plans[0];
  const names = {
    'FQ-ACT-00148': 'Outdoor walking',
    'FQ-ACT-00145': 'Standing-start acceleration',
    'FQ-ACT-00112': 'Standing arm circles',
  };
  const activities = Object.fromEntries(
    Object.entries(names).map(([id, name]) => [
      id,
      { name, instructions: 'Synthetic instructions hidden' },
    ]),
  );
  const base = {
    id: 'FQ-ACT-00148',
    phase: 'main',
    sets: 1,
    measure: 'seconds',
    amount: 60,
    effort: 'easy',
    restSeconds: 0,
    load: 'none',
    loadKg: null,
    side: 'both',
    distanceTarget: null,
  };
  const session = {
    timing: 'morning',
    intervals: [{ workIndex: 1, recoveryIndex: 2, recoveries: 'between' }],
    activities: [
      { ...base, phase: 'warmup', amount: 300 },
      {
        ...base,
        id: 'FQ-ACT-00145',
        sets: 4,
        measure: 'meters',
        amount: 20,
        effort: 'moderate',
        distanceTarget: { unit: 'm', value: 20 },
      },
      { ...base, sets: 3 },
      { ...base, phase: 'cooldown', amount: 180 },
      {
        ...base,
        phase: 'optional',
        amount: 3000,
        measure: 'meters',
        distanceTarget: { unit: 'km', value: 3 },
      },
    ],
  };
  p.outline = {
    qualityVersion: 2,
    units: 'imperial',
    goalDecisions: [
      {
        sourceIndex: 0,
        goal: 'Acceleration',
        status: 'introductory',
        reason: 'Controlled technique practice using an established skill.',
        evidence: [{ date: p.dates[0], sessionIndex: 0, activityIndex: 1 }],
      },
    ],
    coverage: [],
    days: p.dates.map((date, i) => ({
      date,
      sessions:
        i === 0
          ? [
              {
                focus: 'Acceleration technique',
                activityIds: Object.keys(names),
              },
              { focus: 'Mobility', activityIds: ['FQ-ACT-00112'] },
            ]
          : [],
    })),
  };
  p.days = [
    {
      date: p.dates[0],
      detail: {
        date: p.dates[0],
        catalogVersion: p.catalogVersion,
        coverage: [],
        activities,
        sessions: [
          session,
          {
            timing: 'evening',
            intervals: [],
            activities: [{ ...base, id: 'FQ-ACT-00112', amount: 30 }],
          },
        ],
      },
    },
  ];
  trainingServer(saved);
  const screen = await mountTraining();
  const visible = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .join('\n');
  assert.match(visible, /Acceleration technique\nMorning/);
  assert.match(visible, /Mobility\nEvening/);
  assert.match(
    visible,
    /Warm-up\nOutdoor walking — 5 min \(easy\)\nMain\n4 rounds: Standing-start acceleration — 20 m \(moderate\) → Outdoor walking — 1 min easy recovery \(3 recoveries; none after last round\)\nCool-down\nOutdoor walking — 3 min \(easy\)\nOptional\nOutdoor walking — 1\.864 mi/,
  );
  assert.doesNotMatch(visible, /2 miles|0\.01|Synthetic instructions/);
  assert.equal((visible.match(/4 rounds:/g) ?? []).length, 1);
  console.log('Synthetic rendered plan:\n' + visible.slice(0, 3000));
  await act(async () => screen.unmount());
  const { sessionRows, quantity, validSessionMeaning } =
    await import('../src/features/training/trainingPresentation.ts');
  assert.equal(
    quantity({
      ...base,
      measure: 'meters',
      amount: 3218.688,
      distanceTarget: { unit: 'mi', value: 2 },
    }),
    '2 miles',
  );
  assert.equal(quantity({ ...base, measure: 'meters', amount: 3000 }), '3000 m');
  assert.equal(quantity({ ...base, amount: 30, side: 'each' }), '30 sec per side');
  assert.equal(
    quantity({
      ...base,
      measure: 'meters',
      amount: 18.288,
      distanceTarget: { unit: 'yd', value: 20 },
    }),
    '20 yd',
  );
  const after = structuredClone(session);
  after.intervals[0].recoveries = 'after_each';
  after.activities[2].sets = 4;
  assert.ok(validSessionMeaning(after));
  assert.match(sessionRows(after, activities)[1].text, /4 recoveries; after every round/);
  after.activities[2].sets = 3;
  assert.equal(validSessionMeaning(after), false);
  const legacy = structuredClone(session);
  delete legacy.intervals;
  delete legacy.timing;
  assert.equal(sessionRows(legacy, activities).length, 5);
  assert.doesNotMatch(
    sessionRows(legacy, activities)
      .map((x) => x.text)
      .join('\n'),
    /rounds:|→|recoveries/,
  );
});

test('recorded synthetic live week renders all seven days, exact miles and goal exceptions without dispatch on reopen', async () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL('../../backend/fixtures/planningQualityLiveFixture.json', import.meta.url),
      'utf8',
    ),
  );
  const catalog = JSON.parse(
    readFileSync(new URL('../../backend/catalog/fitquest-v1.json', import.meta.url), 'utf8'),
  );
  const saved = trainingState(),
    p = saved.plans[0],
    w = fixture.week;
  p.dates = fixture.planningInput.dates;
  saved.summary.document = fixture.planningInput.summary;
  p.outline = {
    qualityVersion: 2,
    units: w.units,
    goalDecisions: w.goalDecisions,
    coverage: [],
    days: w.days.map((d) => ({
      date: d.date,
      sessions: d.sessions.map((s) => ({
        focus: s.focus,
        activityIds: [...new Set(s.activities.map((a) => a.id))],
      })),
    })),
  };
  p.days = w.days.map((d) => ({
    date: d.date,
    detail: {
      date: d.date,
      clarification: null,
      coverage: [],
      catalogVersion: p.catalogVersion,
      sessions: d.sessions.map(({ focus, ...s }) => s),
      activities: Object.fromEntries(
        d.sessions
          .flatMap((s) => s.activities)
          .map((a) => {
            const c = catalog.activities.find((c) => c['Activity ID'] === a.id);
            return [a.id, { name: c['Exercise name'], instructions: c['Instructions'] }];
          }),
      ),
    },
  }));
  const server = trainingServer(saved),
    screen = await mountTraining();
  const visible = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .join('\n');
  assert.match(visible, /Sunday/);
  assert.equal((visible.match(/Outdoor walking — 1 mile/g) ?? []).length, 3);
  assert.equal((visible.match(/Rest — no prescribed session/g) ?? []).length, 4);
  assert.equal((visible.match(/\nMorning\n/g) ?? []).length, 3);
  assert.equal((visible.match(/Shoulder mobility\nEvening/g) ?? []).length, 3);
  assert.match(visible, /Learning acceleration technique:.*run-out/);
  assert.doesNotMatch(visible, /Details not generated|0\.99|1\.01|Standing-start acceleration —/);
  assert.equal(server.requests.length, 1);
  console.log('Recorded synthetic live rendering:\n' + visible);
  await act(async () => screen.unmount());
});

test('standalone and active-recovery speed rows preserve the prescribed effort rather than the session label', async () => {
  const { sessionRows } = await import('../src/features/training/trainingPresentation.ts');
  const names = {
    'FQ-ACT-00145': { name: 'Standing-start acceleration' },
    'FQ-ACT-00148': { name: 'Outdoor walking' },
  };
  const base = {
    id: 'FQ-ACT-00145',
    phase: 'main',
    sets: 4,
    measure: 'meters',
    amount: 20,
    effort: 'moderate',
    restSeconds: 120,
    load: 'none',
    loadKg: null,
    side: 'both',
    distanceTarget: { unit: 'm', value: 20 },
  };
  for (const effort of ['moderate', 'challenging']) {
    const work = { ...base, effort };
    const plain = sessionRows({ activities: [work] }, names)[0].text;
    assert.equal(
      plain,
      `Standing-start acceleration — 4 × 20 m (${effort}); 120 sec rest between sets`,
    );
    const paired = sessionRows(
      {
        intervals: [{ workIndex: 0, recoveryIndex: 1, recoveries: 'between' }],
        activities: [
          { ...work, restSeconds: 0 },
          {
            ...base,
            id: 'FQ-ACT-00148',
            sets: 3,
            measure: 'seconds',
            amount: 60,
            effort: 'easy',
            restSeconds: 0,
            distanceTarget: null,
          },
        ],
      },
      names,
    )[0].text;
    assert.ok(paired.includes(`20 m (${effort}) →`));
    assert.ok(paired.includes('1 min easy recovery (3 recoveries; none after last round)'));
    console.log('Corrected standalone speed row: ' + plain);
  }
  assert.match(
    sessionRows(
      {
        activities: [{ ...base, measure: 'count', amount: 6, distanceTarget: null }],
      },
      names,
    )[0].text,
    /6 counts \(moderate\)/,
  );
  const legacy = { ...base };
  delete legacy.effort;
  assert.doesNotMatch(
    sessionRows({ activities: [legacy] }, names)[0].text,
    /moderate|challenging|undefined/,
  );
});

test('actual synthetic revised week renders compact overview then exact rep ranges, RIR and distances on acceptance', async () => {
  const record = JSON.parse(
    readFileSync(new URL('../../backend/fixtures/coaching-v1.json', import.meta.url), 'utf8'),
  ).results.find((r) => r.stage === 'review-repair');
  const catalog = JSON.parse(
    readFileSync(new URL('../../backend/catalog/fitquest-v1.json', import.meta.url), 'utf8'),
  );
  const saved = reviewUiState(),
    p = saved.plans[0],
    w = record.raw.week;
  saved.summary.document = record.input.summary;
  saved.summary.preferences = [];
  p.dates = w.days.map((d) => d.date);
  p.planRevision = 2;
  p.catalogVersion = catalog.version;
  p.reviewNote = record.raw.reply;
  p.outline = {
    qualityVersion: 2,
    units: w.units,
    goalDecisions: w.goalDecisions,
    arrangementNote: w.arrangementNote,
    clarification: null,
    coverage: [],
    days: w.days.map((d) => ({
      date: d.date,
      sessions: d.sessions.map((s) => ({
        focus: s.focus,
        activityIds: [...new Set(s.activities.map((a) => a.id))],
      })),
    })),
  };
  p.days = w.days.map((d) => ({
    date: d.date,
    detail: {
      date: d.date,
      coverage: [],
      clarification: null,
      catalogVersion: catalog.version,
      sessions: d.sessions.map(({ focus, ...s }) => s),
      activities: Object.fromEntries(
        d.sessions
          .flatMap((s) => s.activities)
          .map((a) => {
            const source = catalog.activities.find((x) => x['Activity ID'] === a.id);
            return [
              a.id,
              {
                name: source['Exercise name'],
                instructions: source.Instructions,
              },
            ];
          }),
      ),
    },
  }));
  const requests = [];
  globalThis.fetch = async (url, _options) => {
    requests.push(url);
    if (url.endsWith('/accept')) p.reviewState = 'accepted';
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  assert.match(text(screen), /Your training/);
  assert.match(text(screen), /Morning/);
  assert.match(text(screen), /Evening/);
  assert.doesNotMatch(text(screen), /2 × 8–10/);
  await choosePlan(screen);
  let visible = text(screen);
  assert.match(visible, /Kneeling push-up — 2 × 8–10 · 3 RIR/);
  assert.match(visible, /Outdoor walking — 0.7 miles \(easy\)/);
  assert.match(visible, /Standing-start acceleration — 4 × 20 yd \(moderate\)/);
  assert.doesNotMatch(visible, /Hands-elevated push-up —|Place your hands|Support yourself/);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.match(text(screen), /Your training/);
  assert.equal(
    requests.filter((url) => url.endsWith('/review') || url.endsWith('/generate')).length,
    0,
  );
  await act(async () => screen.unmount());
});

test('legacy Sunday ranges retain training and saved nutrition data without exposing nutrition UI', async () => {
  for (const count of [1, 3, 7])
    for (const status of ['estimate', 'deferred']) {
      const saved = overviewUiState(),
        p = saved.plans[0];
      p.dates = Array.from(
        { length: count },
        (_, i) => `2026-10-${String(12 - count + i).padStart(2, '0')}`,
      );
      p.outline.days = p.dates.map((date, i) => ({
        date,
        sessions:
          i === 0
            ? [
                {
                  focus: 'Easy walking',
                  activityIds: [],
                  timing: 'morning',
                  estimatedMinutes: 12,
                },
              ]
            : [],
      }));
      p.outline.nutrition = {
        status,
        calories: status === 'estimate' ? 2400 : null,
        proteinGrams: status === 'estimate' ? 120 : null,
        carbohydrateGrams: status === 'estimate' ? 318 : null,
        fatGrams: status === 'estimate' ? 72 : null,
        basis: status === 'estimate' ? 'mifflin-st-jeor-v1' : null,
        rationale: 'Supports mixed goals without prescribing meals.',
        assumptions: 'Starting estimate with reported inputs.',
        reason: status === 'deferred' ? 'Nutrition inputs remain unknown.' : null,
      };
      const server = trainingServer(saved);
      let screen = await mountTraining();
      let visible = renderedTrainingText(screen);
      assert.match(visible, /Your training/);
      assert.match(visible, /Easy walking[\s\S]*Morning[\s\S]*About 12 min/);
      assert(visible.includes(p.dates.at(-1)));
      assert.doesNotMatch(visible, /2400 kcal|Protein 120 g|Nutrition targets/);
      assert.equal(server.saved.plans[0].outline.nutrition.status, status);
      assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
      await act(async () => screen.unmount());
      screen = await mountTraining();
      assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
      assert(renderedTrainingText(screen).includes(p.dates.at(-1)));
      await act(async () => screen.unmount());
    }
});

test('plain outlines render separate cards and failed-response recovery stays explicit, retain four sessions/ranges and never generate on reopen', async () => {
  const saved = overviewUiState(),
    p = saved.plans[0];
  p.dates = ['2026-10-11'];
  const raw = 'Sunday\nFour optional practice sessions, each about 15–25 minutes.';
  p.outline = {
    sourceFormat: 'plain-v1',
    originalResponse: raw,
    coverage: [],
    clarification: null,
    days: [
      {
        date: p.dates[0],
        sessions: Array.from({ length: 4 }, (_, i) => ({
          focus: `Session ${i + 1}`,
          activityIds: [],
          timing: null,
          plain: {
            sourceText: `Optional session ${i + 1} · 15–25 minutes`,
            goal: `Goal ${i + 1}`,
            durationText: '15–25 minutes',
            durationRange: { min: 15, max: 25 },
            timingText: null,
            optional: true,
          },
        })),
      },
    ],
  };
  saved.summary.document = saved.summary.document.slice(0, 5).map((f, i) => ({
    ...f,
    intakeIndex: i,
    text: i === 0 ? 'Faithful answer '.repeat(40) : f.text,
    goals: undefined,
  }));
  const server = trainingServer(saved);
  let screen = await mountTraining();
  assert(!renderedTrainingText(screen).includes(raw));
  assert.match(renderedTrainingText(screen), /Goal 1/);
  assert.match(renderedTrainingText(screen), /About 15–25 minutes/);
  assert.equal(
    screen.root.findAll(
      (n) => n.props.accessibilityLabel?.startsWith('Session ') && n.type === 'View',
    ).length,
    4,
  );
  assert(!renderedTrainingText(screen).includes('About undefined'));
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
  await act(async () => screen.unmount());
  p.outline = null;
  p.planRevision = 0;
  p.jobs = [
    {
      target: 'outline',
      status: 'failed',
      error: 'outline_conversion',
      attemptId: 'synthetic-failure',
      rawResponse: 'Synthetic unparseable response',
    },
  ];
  trainingServer(saved);
  screen = await mountTraining();
  assert.match(renderedTrainingText(screen), /Response saved for recovery — not a usable plan/);
  assert.doesNotMatch(renderedTrainingText(screen), /Synthetic unparseable response/);
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Create workouts from this older outline',
    }).length,
    0,
  );
  await act(async () => screen.unmount());
});

const calendarDates = Array.from(
  { length: 7 },
  (_, i) => `2026-10-${String(5 + i).padStart(2, '0')}`,
);

const calendarResponse = calendarDates
  .map(
    (date, i) =>
      `### ${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i]}, ${date}\n${[2, 5].includes(i) ? 'Rest day\nGoal: Recovery' : `- Session 1: ${i === 6 ? 'Optional ' : ''}Practice ${i + 1}\n  Goal: Build steady capacity\n  Time: 20–30 minutes${i < 2 ? '\n- Session 2: Easy walking\n  Goal: Gentle conditioning\n  Timing: Evening\n  Time: 15–20 min' : ''}`}`,
  )
  .join('\n\n');

function calendarState() {
  const saved = overviewUiState(),
    p = saved.plans[0];
  p.dates = [...calendarDates];
  p.outline = parsePlainOutline(calendarResponse, p.dates);
  return saved;
}

function calendarDetails(plan) {
  const example = reviewUiState().plans[0].days[0].detail;
  plan.days = plan.outline.days.map((d) => ({
    date: d.date,
    detail: {
      ...structuredClone(example),
      date: d.date,
      sessions: d.sessions.map((s) => ({
        ...structuredClone(example.sessions[0]),
        timing: s.timing,
        estimatedMinutes: s.plain.durationRange.min,
      })),
    },
  }));
  plan.reviewState = 'accepted';
  plan.confirmedOutlineRevision = plan.planRevision;
  plan.jobs.push({
    target: `details:${plan.planRevision}`,
    status: 'completed',
    attemptId: 'calendar-details',
    error: null,
  });
}

test('legacy outlines and workouts retain every saved date before, during and after the range', async (t) => {
  for (const count of [1, 3, 7])
    for (const accepted of [false, true])
      for (const now of ['2026-10-01T12:00:00Z', '2026-10-07T12:00:00Z', '2027-01-04T12:00:00Z']) {
        t.mock.timers.setTime(new Date(now).getTime());
        const saved = calendarState(),
          p = saved.plans[0];
        p.dates = p.dates.slice(-count);
        p.outline.days = p.outline.days.slice(-count);
        if (accepted) calendarDetails(p);
        const original = structuredClone(p),
          server = trainingServer(saved);
        let screen = await mountTraining();
        for (const reopening of [false, true]) {
          if (reopening) {
            await act(async () => screen.unmount());
            screen = await mountTraining();
          }
          const labels = screen.root
            .findAll(
              (n) => n.type === 'View' && n.props.accessibilityLabel?.startsWith('Training day '),
            )
            .map((n) => n.props.accessibilityLabel.slice(13));
          assert.deepEqual(labels, p.dates);
          const visible = renderedTrainingText(screen);
          assert(!visible.includes(calendarResponse));
          assert.match(visible, /About 20–30 minutes/);
          assert.match(visible, /Build steady capacity/);
          assert.match(visible, /Optional session/);
          assert.doesNotMatch(visible, /No remaining days/);
          if (count > 1) assert.match(visible, /Rest day/);
          if (accepted) {
            assert.doesNotMatch(visible, /days? · America/);
            assert.match(visible, /Outdoor walking/);
          } else {
            assert.doesNotMatch(visible, /Outdoor walking/);
            assert.equal(
              input(screen, 'Create workouts from this older outline').props.disabled,
              false,
            );
            assert.equal(
              screen.root.findAll(
                (n) => n.type === 'View' && n.props.accessibilityLabel?.startsWith('Session '),
              ).length,
              p.outline.days.reduce((n, d) => n + d.sessions.length, 0),
            );
          }
          assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
          assert.deepEqual(saved.plans[0], original);
        }
        await act(async () => screen.unmount());
      }
});

test('five answers to actual parsed cards, Use this plan creates all seven saved days once, then exercises and free reopen', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T12:00:00Z').getTime());
  resetAuth(alice);
  let intake = fixedFixture(),
    completed = false,
    answers = 0,
    outlines = 0,
    details = 0;
  const saved = calendarState(),
    plan = saved.plans[0];
  plan.outline = null;
  plan.planRevision = 0;
  plan.jobs = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.includes('/onboarding')) {
      if (url.endsWith('/commands')) {
        const c = JSON.parse(options.body);
        if (c.kind === 'confirm') {
          completed = true;
          return {
            status: 200,
            json: async () => ({
              ...deletionReceipt(intake.id),
              summarySaved: true,
            }),
          };
        }
        assert.equal(c.kind, 'edit');
        answers++;
        intake = structuredClone(intake);
        intake.context.intake.answers[Number(c.topic.split(':')[1])] = c.value;
        intake.revision++;
        assert.equal(outlines + details, 0);
      }
      return { status: 200, json: async () => structuredClone(intake) };
    }
    if (url.endsWith('/generate')) {
      const b = JSON.parse(options.body);
      if (b.target === 'outline') {
        outlines++;
        plan.outline = parsePlainOutline(calendarResponse, calendarDates);
        plan.planRevision = 1;
        plan.jobs = [
          {
            target: 'outline',
            status: 'completed',
            attemptId: 'calendar-outline',
            error: null,
          },
        ];
      } else {
        assert.equal(b.target, 'week');
        assert.equal(b.confirmOutline, true);
        assert.equal(b.planRevision, 1);
        assert.equal(plan.outline.days.length, 7);
        details++;
        calendarDetails(plan);
      }
    }
    return {
      status: 200,
      json: async () => (completed ? structuredClone(saved) : { summary: null, plans: [] }),
    };
  };
  let screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  for (const [i, answer] of [
    'Stronger',
    'Walk weekly',
    'Floor and route',
    'Five days; coach chooses',
    'None',
  ].entries()) {
    await act(async () => input(screen, `Answer ${i + 1}`).props.onChangeText(answer));
    await act(async () => {
      press(screen, 'Send');
      await flush();
    });
  }
  assert.equal(answers, 5);
  assert.equal(outlines, 0);
  await act(async () => {
    press(screen, 'Continue to sharing');
    await flush();
    await flush();
  });
  assert.equal(outlines, 1);
  assert.equal(details, 0);
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
  assert.match(renderedTrainingText(screen), /Tuesday/);
  assert.match(renderedTrainingText(screen), /Monday/);
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(details, 1);
  assert.equal(plan.days.length, 7);
  assert.match(renderedTrainingText(screen), /Outdoor walking — 10 min/);
  assert.match(renderedTrainingText(screen), /Monday/);
  await act(async () => screen.unmount());
  const reopened = await mount();
  await act(async () => press(reopened, 'Week'));
  assert.equal(outlines, 1);
  assert.equal(details, 1);
  assert.match(renderedTrainingText(reopened), /Outdoor walking/);
  await act(async () => reopened.unmount());
  await act(async () => screen.unmount());
});

test('plain outline workouts fail recoverably, retry the same dated week explicitly, and stale revision needs reload', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T12:00:00Z').getTime());
  const saved = calendarState(),
    p = saved.plans[0],
    original = structuredClone(p.outline);
  let calls = 0,
    stale = false;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/generate')) {
      const body = JSON.parse(options.body);
      requests.push(body);
      calls++;
      if (stale) return { status: 409, json: async () => ({ code: 'plan_changed' }) };
      if (calls === 1) {
        p.jobs.push({
          target: 'details:1',
          status: 'failed',
          error: 'incomplete',
          attemptId: 'failed-detail',
        });
        p.confirmedOutlineRevision = 1;
      } else {
        assert.equal(body.retryAttempt, 'failed-detail');
        p.jobs = p.jobs.filter((j) => j.target !== 'details:1');
        calendarDetails(p);
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(calls, 1);
  assert.deepEqual(p.outline, original);
  assert.equal(p.days.length, 0);
  assert.equal(input(screen, 'Retry creating workouts').props.disabled, false);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking —/);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(calls, 1);
  await act(async () => {
    press(screen, 'Retry creating workouts');
    press(screen, 'Retry creating workouts');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(calls, 2);
  assert.equal(p.days.length, 7);
  assert.deepEqual(p.outline, original);
  assert.match(renderedTrainingText(screen), /Outdoor walking —/);
  assert.equal(requests[1].planId, requests[0].planId);
  assert.equal(requests[1].planRevision, requests[0].planRevision);
  await act(async () => screen.unmount());
  p.days = [];
  p.reviewState = 'draft';
  p.confirmedOutlineRevision = null;
  p.jobs = p.jobs.filter((j) => j.target === 'outline');
  stale = true;
  screen = await mountTraining();
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, true);
  assert.match(renderedTrainingText(screen), /This plan changed/);
  assert.deepEqual(p.outline, original);
  await act(async () => screen.unmount());
});

test('actual detail wire and validators feed mobile exercises; safe validation failure preserves cards until explicit retry', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T12:00:00Z').getTime());
  const { prepareWeek, checkWeek } =
    await import('../../backend/src/features/planning/weeklyPlanning.ts');
  const { plainDetailReply, checkSyntheticWire } =
    await import('../../backend/src/tests/fixtures/plainDetailFixture.ts');
  const { savedDetail } = await import('../../backend/src/features/planning/planningDomain.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  const { validationFailureCode } =
    await import('../../backend/src/features/planning/planningValidation.ts');
  const { trainingError } = await import('../src/features/training/trainingApi.ts');
  const saved = calendarState(),
    p = saved.plans[0],
    original = structuredClone(p.outline);
  let calls = 0;
  saved.summary.document = intakeSummary({
    version: 1,
    answers: [
      'Strength and walking',
      'Walking weekly',
      'Clear floor, firm raised support and a route',
      'Coach chooses; several sessions can fit',
      'None',
    ],
  });
  const provider = { model: 'synthetic', cost: () => 10 };
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/generate')) {
      calls++;
      const request = JSON.parse(options.body);
      assert.equal(request.confirmOutline, true);
      assert.equal(request.planRevision, 1);
      const i = {
        kind: 'week',
        outlineFirst: true,
        draftReview: true,
        qualityVersion: 2,
        dates: p.dates,
        outline: p.outline,
        summary: saved.summary.document,
        profile: { age: 30, heightInches: 68, weightLb: 155 },
      };
      const body = prepareWeek(provider, i).body,
        raw = plainDetailReply(JSON.parse(JSON.parse(body).input));
      checkSyntheticWire(body, raw);
      if (calls === 1) raw.days[0].sessions[0].activities[2].rir = 3;
      else assert.equal(request.retryAttempt, 'detail-validation-1');
      try {
        const checked = checkWeek(raw, i);
        p.outline = checked.outline;
        p.days = checked.details.map((d) => ({
          date: d.date,
          detail: savedDetail(d),
        }));
        p.reviewState = 'accepted';
        p.jobs = [
          {
            target: 'details:1',
            status: 'completed',
            error: null,
            attemptId: 'detail-validation-2',
          },
        ];
      } catch (error) {
        p.jobs = [
          {
            target: 'details:1',
            status: 'failed',
            error: validationFailureCode(error),
            attemptId: 'detail-validation-1',
          },
        ];
      }
      p.confirmedOutlineRevision = 1;
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(calls, 1);
  assert.equal(p.jobs[0].error, 'invalid_plan:rir:0:0:2');
  assert.deepEqual(p.outline, original);
  assert.equal(p.days.length, 0);
  assert.match(renderedTrainingText(screen), /repetitions-in-reserve target check/);
  assert.doesNotMatch(renderedTrainingText(screen), /invalid_plan|:0:0:2/);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(calls, 1);
  await act(async () => {
    press(screen, 'Retry creating workouts');
    press(screen, 'Retry creating workouts');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(calls, 2);
  assert.equal(p.days.length, 7);
  assert.equal(p.reviewState, 'accepted');
  assert.deepEqual(p.outline.days, original.days);
  assert.match(renderedTrainingText(screen), /Standing arm circles/);
  assert.match(renderedTrainingText(screen), /3 RIR/);
  assert.match(renderedTrainingText(screen), /Optional/);
  assert.match(renderedTrainingText(screen), /Monday/);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(calls, 2);
  assert.match(renderedTrainingText(screen), /Standing arm circles/);
  await act(async () => screen.unmount());
  assert(!trainingError('invalid_plan:private_health_text:0').includes('private_health_text'));
});

test('complete canonical draft renders only overview through reload; one generation, free acceptance reveals exact saved revision', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T16:00:00Z').getTime());
  const { completeFixture, completeOutlineFixture, syntheticAnswers } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { checkComplete, prepareComplete, completeActivities } =
    await import('../../backend/src/features/planning/completePlanning.ts');
  const { encodeCompleteWire } =
    await import('../../backend/src/features/planning/completePlanWire.ts');
  const { planOverview } = await import('../../backend/src/shared/completePlanContract.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  const { planDates } = await import('../../backend/src/features/planning/trainingSummary.ts');
  const dates = planDates('America/New_York', new Date()),
    saved = trainingState(),
    p = saved.plans[0];
  saved.summary.document = intakeSummary({
    version: 1,
    answers: syntheticAnswers,
  });
  Object.assign(p, {
    dates,
    schemaVersion: 'complete-week-v1',
    outlineFirst: false,
    reviewState: 'draft',
    planRevision: 0,
    completeReady: false,
    completePlan: null,
    overview: null,
    activityNames: {},
    acceptedAt: null,
  });
  let canonical,
    dispatches = 0,
    accepts = 0,
    revisionRequests = 0;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body, method: options.method });
    if (url.endsWith('/generate')) {
      assert.equal(body.target, 'week');
      assert.equal(body.confirmOutline, undefined);
      dispatches++;
      const planning = {
        kind: 'week',
        schemaVersion: p.schemaVersion,
        summary: saved.summary.document,
        dates,
        profile: { age: 30, heightInches: 68, weightLb: 155 },
      };
      const request = JSON.parse(
        prepareComplete(
          { model: 'mock', cost: () => 10 },
          {
            ...planning,
            completeOutlineText: completeOutlineFixture(completeFixture(dates)),
          },
        ).body,
      );
      assert.equal(request.text.format.name, 'complete_week_units_v2');
      const result = checkComplete(
        encodeCompleteWire({
          result: { kind: 'plan', plan: completeFixture(dates) },
        }),
        planning,
      );
      canonical = result.result.plan;
      p.overview = planOverview(canonical);
      p.completeReady = true;
      p.planRevision = 1;
      p.jobs = [
        {
          target: 'week',
          status: 'completed',
          attemptId: 'complete-attempt',
          error: null,
        },
      ];
    }
    if (url.endsWith('/accept')) {
      accepts++;
      assert.equal(body.planRevision, p.planRevision);
      p.reviewState = 'accepted';
      p.completePlan = structuredClone(canonical);
      p.activityNames = completeActivities(canonical);
      p.acceptedAt = '2026-10-06T16:00:00Z';
    }
    if (url.endsWith('/review')) {
      revisionRequests++;
      canonical.days[1].sessions[0].durationMinutes = { min: 10, max: 15 };
      p.planRevision++;
      p.overview = planOverview(canonical);
      p.reviewState = 'draft';
      p.completePlan = null;
      p.activityNames = {};
      p.acceptedAt = null;
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining({ generateOnOpen: true });
  assert.equal(dispatches, 1);
  assert.equal(accepts, 0);
  assert.match(renderedTrainingText(screen), /Steady practice/);
  assert.match(renderedTrainingText(screen), /About 20–30 min/);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round|recoveries/);
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  await act(async () => {
    input(screen, 'Plan feedback').props.onChangeText('Unsent correction');
    await flush();
  });
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(dispatches, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round/);
  await choosePlan(screen, true);
  assert.equal(accepts, 1);
  assert.equal(dispatches, 1);
  assert.match(renderedTrainingText(screen), /Outdoor walking · 60–90 sec/);
  assert.match(renderedTrainingText(screen), /Between rounds \(2 recoveries\): Rest 30–45 sec/);
  assert.match(renderedTrainingText(screen), /Monday/);
  assert.deepEqual(p.completePlan, canonical);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.match(renderedTrainingText(screen), /Outdoor walking/);
  assert.equal(dispatches, 1);
  assert.equal(accepts, 1);
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText(
      'Shorten Tuesday; keep the other days unchanged.',
    ),
  );
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(revisionRequests, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round/);
  assert.match(renderedTrainingText(screen), /About 10–15 min/);
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking/);
  await choosePlan(screen);
  assert.equal(dispatches, 1);
  assert.equal(accepts, 2);
  assert.equal(revisionRequests, 1);
  assert.match(renderedTrainingText(screen), /Outdoor walking/);
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  assert(!requests.some((r) => r.body?.target === 'outline' || r.body?.confirmOutline));
  await act(async () => screen.unmount());
  // A malformed draft response carrying exercises is rejected, never rendered.
  p.reviewState = 'draft';
  p.acceptedAt = null;
  screen = await mountTraining();
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|Steady practice/);
  await act(async () => screen.unmount());
});

test('complete exercise rows preserve per-side ranges, loads and effort without verbose catalog descriptions', async () => {
  const { exerciseText } = await import('../src/features/training/CompleteWeekView.tsx');
  const e = {
    activityId: 'FQ-ACT-00046',
    target: { kind: 'repetitions', reps: { min: 8, max: 12 } },
    perSide: true,
    load: { value: 10, unit: 'lb' },
    loadInstruction: null,
    effort: { rpe: null, rir: { min: 2, max: 3 }, cue: null },
  };
  assert.equal(
    exerciseText(e, {
      'FQ-ACT-00046': {
        name: 'Standing dumbbell biceps curl',
        loadConvention: 'Load per dumbbell (lb or kg)',
      },
    }),
    'Standing dumbbell biceps curl · 8–12 reps · each side · 10 lb per dumbbell · 2–3 RIR',
  );
  e.target = {
    kind: 'distance',
    distance: { min: 0.1, max: 0.25 },
    unit: 'mi',
  };
  e.effort = null;
  e.load = null;
  e.perSide = false;
  assert.match(exerciseText(e, {}), /0.1–0.25 mi/);
});

test('explicit wire minutes and event-count aliases render canonical doses after acceptance and free reopen', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  const { unitWireFixture, completeOutlineFixture, syntheticAnswers } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { checkComplete, prepareComplete, completeActivities } =
    await import('../../backend/src/features/planning/completePlanning.ts');
  const { planOverview } = await import('../../backend/src/shared/completePlanContract.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  const dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`),
    saved = trainingState(),
    p = saved.plans[0];
  saved.summary.document = intakeSummary({
    version: 1,
    answers: syntheticAnswers,
  });
  Object.assign(p, {
    dates,
    schemaVersion: 'complete-week-v1',
    outlineFirst: false,
    reviewState: 'draft',
    planRevision: 0,
    completeReady: false,
    completePlan: null,
    overview: null,
    activityNames: {},
    acceptedAt: null,
  });
  let dispatches = 0,
    accepts = 0,
    canonical;
  globalThis.fetch = async (url, _options) => {
    if (url.endsWith('/generate')) {
      dispatches++;
      const context = {
        kind: 'week',
        summary: saved.summary.document,
        dates,
        profile: { age: 30, heightInches: 68, weightLb: 155 },
      };
      assert.equal(
        JSON.parse(
          prepareComplete(
            { model: 'mock', cost: () => 10 },
            {
              ...context,
              completeOutlineText: completeOutlineFixture(unitWireFixture(dates).expected),
            },
          ).body,
        ).text.format.name,
        'complete_week_units_v2',
      );
      const fixture = unitWireFixture(dates);
      canonical = checkComplete(fixture.wire, context).result.plan;
      assert.deepEqual(canonical, fixture.expected);
      p.overview = planOverview(canonical);
      p.completeReady = true;
      p.planRevision = 1;
      p.jobs = [
        {
          target: 'week',
          status: 'completed',
          attemptId: 'unit-attempt',
          error: null,
        },
      ];
    }
    if (url.endsWith('/accept')) {
      accepts++;
      p.reviewState = 'accepted';
      p.completePlan = structuredClone(canonical);
      p.activityNames = completeActivities(canonical);
      p.acceptedAt = '2026-10-05T16:00:00Z';
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining({ generateOnOpen: true });
  assert.equal(dispatches, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /120–180 sec|5–8 count|Medicine-ball/);
  await choosePlan(screen);
  let rendered = renderedTrainingText(screen);
  assert.match(rendered, /Outdoor walking · 120–180 sec/);
  assert.match(rendered, /Between rounds \(2 recoveries\): Outdoor walking · 30–60 sec/);
  assert.match(rendered, /Rest 30–45 sec/);
  assert.match(rendered, /5–8 count · each side · 8\.82 lbs/);
  assert.match(rendered, /Optional session/);
  assert.match(rendered, /Evening/);
  assert.match(rendered, /Rest — no planned session/);
  assert.deepEqual(p.completePlan, canonical);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(dispatches, 1);
  assert.equal(accepts, 1);
  assert.match(renderedTrainingText(screen), /120–180 sec/);
  await act(async () => screen.unmount());
  // A saved pre-change 2-second target remains 2 seconds; no value-based guessing.
  p.completePlan.days[1].sessions[0].blocks[0].exercises[0].target.seconds = {
    min: 2,
    max: 2,
  };
  screen = await mountTraining();
  assert.match(renderedTrainingText(screen), /Outdoor walking · 2 sec/);
  assert.equal(dispatches, 1);
  await act(async () => screen.unmount());
});

test('complete pending and accepted views show the whole saved week across dates and free reopen', async (t) => {
  const { completeFixture } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { completeActivities } =
    await import('../../backend/src/features/planning/completePlanning.ts');
  const { planOverview } = await import('../../backend/src/shared/completePlanContract.ts');
  const ranges = [
    calendarDates,
    [
      '2026-03-02',
      '2026-03-03',
      '2026-03-04',
      '2026-03-05',
      '2026-03-06',
      '2026-03-07',
      '2026-03-08',
    ],
    [
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ],
  ];
  for (const dates of ranges)
    for (const timeZone of ['America/New_York', 'Pacific/Kiritimati'])
      for (const offset of [-7, 0, 3, 6, 14])
        for (const accepted of [false, true]) {
          t.mock.timers.setTime(new Date(dates[0] + 'T12:00:00Z').getTime() + offset * 86400000);
          const saved = trainingState(),
            p = saved.plans[0],
            canonical = completeFixture(dates);
          Object.assign(p, {
            dates,
            timeZone,
            schemaVersion: 'complete-week-v1',
            outlineFirst: false,
            reviewState: accepted ? 'accepted' : 'draft',
            planRevision: 1,
            completeReady: true,
            completePlan: accepted ? canonical : null,
            overview: planOverview(canonical),
            activityNames: accepted ? completeActivities(canonical) : {},
            acceptedAt: accepted ? '2026-03-01T12:00:00Z' : null,
            jobs: [
              {
                target: 'week',
                status: 'completed',
                attemptId: 'saved',
                error: null,
              },
            ],
          });
          const original = structuredClone(p),
            server = trainingServer(saved);
          let screen = await mountTraining({ generateOnOpen: true });
          for (const reopening of [false, true]) {
            if (reopening) {
              await act(async () => screen.unmount());
              screen = await mountTraining();
            }
            const labels = screen.root
              .findAll(
                (n) => n.type === 'View' && n.props.accessibilityLabel?.startsWith('Training day '),
              )
              .map((n) => n.props.accessibilityLabel.slice(13));
            assert.deepEqual(labels, dates);
            assert.equal(
              screen.root.findAll(
                (n) => n.type === 'View' && n.props.accessibilityLabel?.startsWith('Session '),
              ).length,
              canonical.days.reduce((n, d) => n + d.sessions.length, 0),
            );
            const visible = renderedTrainingText(screen);
            assert.match(visible, /Sunday/);
            assert.match(visible, /Optional session/);
            assert.match(visible, /About 20–30 min/);
            assert.match(visible, /Rest — no planned session/);
            assert.doesNotMatch(visible, /No remaining days/);
            if (accepted) assert.match(visible, /Outdoor walking/);
            else {
              assert.doesNotMatch(visible, /Outdoor walking|targets per round|recoveries/);
              assert.equal(input(screen, 'Use this plan').props.disabled, false);
            }
            assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
            assert.deepEqual(p, original);
          }
          await act(async () => screen.unmount());
        }
});

test('two-stage failures reopen without dispatch and offer only the explicit stage retry with its saved attempt', async () => {
  const { completeFixture, syntheticAnswers } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { planOverview } = await import('../../backend/src/shared/completePlanContract.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  for (const stage of ['outline', 'workouts']) {
    const saved = trainingState(),
      p = saved.plans[0],
      requests = [];
    saved.summary.document = intakeSummary({
      version: 1,
      answers: syntheticAnswers,
    });
    Object.assign(p, {
      schemaVersion: 'complete-week-v1',
      outlineFirst: false,
      reviewState: 'draft',
      planRevision: 0,
      completeReady: false,
      completePlan: null,
      overview: null,
      activityNames: {},
      acceptedAt: null,
      jobs: [
        {
          target: 'week',
          stage,
          status: 'failed',
          error: stage === 'outline' ? 'outline_conversion' : 'outlined_schedule_changed',
          attemptId: `${stage}-failed`,
        },
      ],
    });
    globalThis.fetch = async (url, options) => {
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ url, body });
      return { status: 200, json: async () => structuredClone(saved) };
    };
    let screen = await mountTraining();
    assert.equal(requests.filter((r) => r.body).length, 0);
    assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round/);
    assert.match(
      renderedTrainingText(screen),
      stage === 'outline' ? /No workouts were requested/ : /Your outline is saved/,
    );
    await act(async () => screen.unmount());
    screen = await mountTraining();
    assert.equal(requests.filter((r) => r.body).length, 0);
    await act(async () => {
      press(screen, stage === 'outline' ? 'Retry plan outline' : 'Retry workouts');
      await flush();
    });
    assert.deepEqual(
      requests.filter((r) => r.body).map((r) => r.body.retryAttempt),
      [`${stage}-failed`],
    );
    await act(async () => screen.unmount());
    // Failed revisions preserve the saved overview and never reveal an unaccepted draft's exercises.
    p.planRevision = 1;
    p.completeReady = true;
    p.overview = planOverview(completeFixture(p.dates));
    p.jobs = [
      {
        target: 'review:1',
        stage,
        status: 'failed',
        error: 'provider_error',
        attemptId: `${stage}-revision`,
        feedback: 'Keep the saved week and change only timing.',
      },
    ];
    requests.length = 0;
    screen = await mountTraining();
    assert.match(renderedTrainingText(screen), /Steady practice/);
    assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round/);
    assert.equal(requests.filter((r) => r.body).length, 0);
    await act(async () => {
      press(screen, 'Retry changes');
      await flush();
    });
    assert.equal(requests.find((r) => r.body)?.body.retryAttempt, `${stage}-revision`);
    await act(async () => screen.unmount());
  }
});

test('Today opens the selected saved exercise and shows a set total only for complete prescriptions', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { saved } = await batchDocumentState('accepted');
  const { journalDocumentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const plan = saved.plans[0];
  const doc = journalDocumentFixture(plan.dates);
  const j = journalFixture();
  j.snapshot.source = { planId: plan.id, revision: 1, date: plan.dates[0], sessionIndex: 0 };
  const session = doc.days[0].sessions[0];
  session.exercises = j.snapshot.exercises.slice(0, 2).map(({ name, prescription, mode }) => ({
    exercise: name,
    prescription,
    loggingMode: mode,
  }));
  doc.days[1].sessions[0].exercises = [
    ...session.exercises,
    {
      exercise: 'Easy walk',
      prescription: '20 min',
      loggingMode: 'completion',
    },
  ];
  Object.assign(plan, {
    schemaVersion: 'document-week-v4',
    documentPlan: doc,
    documentOverview: documentOverview(doc),
  });
  const commands = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (options.method === 'POST') {
      const command = JSON.parse(options.body);
      commands.push(command);
      return {
        status: 200,
        json: async () => ({ id: command.operationId, journalId: j.id, revision: 1 }),
      };
    }
    const data =
      path === '/training'
        ? saved
        : path.endsWith('/finished-sessions')
          ? { planId: plan.id, revision: 1, sessions: [] }
          : j;
    return { status: 200, json: async () => structuredClone(data) };
  };
  const screen = await mountTraining({ initialTab: 'today' });
  t.after(() => act(() => screen.unmount()));
  assert.match(renderedTrainingText(screen), /5 sets/);
  await act(async () => press(screen, 'Select 2026-10-06'));
  assert.doesNotMatch(renderedTrainingText(screen), /5 sets/);
  await act(async () => press(screen, 'Select 2026-10-05'));
  await act(async () => {
    press(screen, 'Open Push-up in workout log');
    await flush();
    await flush();
  });
  assert.deepEqual(
    commands.map((c) => c.kind),
    ['begin'],
  );
  assert.deepEqual(commands[0].source, j.snapshot.source);
  assert.equal(input(screen, 'Push-up · set 1 · Reps').props.value, '6');
  assert.equal(input(screen, 'Dumbbell squat sets').props.accessibilityState.expanded, false);
  assert.ok(input(screen, 'Review all sets'));
});

test('document weeks show titles and times before acceptance, reveal safe Markdown only after free acceptance, and protect revisions/reload', async () => {
  const { documentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { syntheticAnswers } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  const saved = trainingState(),
    p = saved.plans[0];
  p.dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`);
  const canonical = documentFixture(p.dates),
    requests = [];
  saved.summary.document = intakeSummary({
    version: 1,
    answers: syntheticAnswers,
  });
  Object.assign(p, {
    schemaVersion: 'document-week-v1',
    outlineFirst: false,
    reviewState: 'draft',
    planRevision: 0,
    completeReady: false,
    completePlan: null,
    documentPlan: null,
    documentOverview: null,
    acceptedAt: null,
  });
  let generates = 0,
    accepts = 0,
    reviews = 0,
    failReview = true;
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith('/generate')) {
      generates++;
      p.completeReady = true;
      p.planRevision = 1;
      p.documentOverview = documentOverview(canonical);
      p.jobs = [
        {
          target: 'week',
          stage: null,
          status: 'completed',
          error: null,
          attemptId: 'doc-initial',
        },
      ];
    }
    if (url.endsWith('/accept')) {
      accepts++;
      assert.equal(body.planRevision, p.planRevision);
      p.reviewState = 'accepted';
      p.documentPlan = structuredClone(canonical);
      p.acceptedAt = '2026-10-09T18:00:00Z';
    }
    if (url.endsWith('/review')) {
      reviews++;
      assert.equal(body.planRevision, 1);
      if (failReview)
        p.jobs.push({
          target: 'review:1',
          stage: null,
          status: 'failed',
          error: 'invalid_document',
          attemptId: 'doc-failed',
          feedback: body.feedback,
        });
      else {
        assert.equal(body.retryAttempt, 'doc-failed');
        canonical.days[1].sessions[0].workoutMarkdown =
          '## Revised\n- Gentle floor flow for **10 minutes**.';
        p.planRevision = 2;
        p.reviewState = 'draft';
        p.documentPlan = null;
        p.acceptedAt = null;
        p.documentOverview = documentOverview(canonical);
        p.jobs = p.jobs.filter((j) => j.target !== 'review:1');
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining({ generateOnOpen: true });
  assert.equal(generates, 1);
  assert.match(renderedTrainingText(screen).replace(/\s+/g, ' '), /Skill and strength/);
  assert.match(renderedTrainingText(screen).replace(/\s+/g, ' '), /Later easy practice/);
  assert.match(renderedTrainingText(screen).replace(/\s+/g, ' '), /10–15 min/);
  assert.doesNotMatch(renderedTrainingText(screen), /Evening|Optional session/);
  assert.match(renderedTrainingText(screen).replace(/\s+/g, ' '), /Rest — no planned session/);
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Crab reach|Cushion balance|catalog activities|two requests/i,
  );
  await act(async () => input(screen, 'Plan feedback').props.onChangeText('Unsent change'));
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(generates, 1);
  assert.doesNotMatch(renderedTrainingText(screen).replace(/\s+/g, ' '), /Crab reach/);
  await choosePlan(screen, true);
  assert.equal(accepts, 1);
  assert.equal(generates, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  await act(async () => press(screen, 'Information for Skill and strength'));
  assert.match(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Crab reach: 3 sets of 5–8 per side/,
  );
  assert.match(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Rest 45–60 seconds between sets/,
  );
  await act(async () => screen.unmount());
  screen = await mountTraining();
  await act(async () => press(screen, 'Week'));
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert.equal(generates, 1);
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Cushion balance/);
  await act(async () => press(screen, 'Back to week'));
  await act(async () => input(screen, 'Plan feedback').props.onChangeText('Change Tuesday only.'));
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(reviews, 1);
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Cushion balance/);
  await act(async () => press(screen, 'Back to week'));
  await act(async () => screen.unmount());
  screen = await mountTraining();
  await act(async () => press(screen, 'Week'));
  assert.equal(reviews, 1);
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Cushion balance/);
  await act(async () => press(screen, 'Back to week'));
  failReview = false;
  await act(async () => {
    press(screen, 'Retry changes');
    await flush();
  });
  assert.equal(reviews, 2);
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Crab reach|Gentle floor flow/,
  );
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Crab reach|Gentle floor flow/,
  );
  await choosePlan(screen);
  assert.equal(accepts, 2);
  assert.equal(generates, 1);
  assert.equal(reviews, 2);
  await act(async () => press(screen, 'Session 1 on 2026-10-06'));
  assert.match(
    (await exerciseInfoText(screen, 'Skill and strength')).replace(/\s+/g, ' '),
    /Gentle floor flow for 10 minutes/,
  );
  await act(async () => screen.unmount());
  // Even a malformed server response cannot leak a draft's Markdown through either API field.
  p.reviewState = 'draft';
  p.acceptedAt = null;
  screen = await mountTraining();
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Gentle floor flow|Crab reach|Skill and strength/,
  );
  await act(async () => screen.unmount());
  p.documentPlan = null;
  p.documentOverview.days[0].sessions[0].workoutMarkdown = 'Secret draft prose';
  screen = await mountTraining();
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Secret draft prose|Skill and strength/,
  );
  await act(async () => screen.unmount());
});

test('workout Markdown is readable text only; HTML, links, images and code cannot execute or request remote content', async () => {
  const { WorkoutMarkdown } = await import('../src/features/training/WorkoutMarkdown.tsx');
  const requests = [];
  globalThis.fetch = async (...args) => {
    requests.push(args);
    throw Error('No network expected');
  };
  const source =
    '## Warm-up\n- **Easy walk** for 3 minutes.\n1. Reach *gently* for `30 seconds`.\n![tracking](https://example.invalid/pixel)\n[Open](javascript:alert(1))\n<img src="https://example.invalid/image" onerror="alert(1)">\n<script>alert(1)</script>\n```html\n<iframe src="https://example.invalid"></iframe>\n```';
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(WorkoutMarkdown, { source }));
  });
  const rendered = renderedTrainingText(screen).replace(/\s+/g, ' ');
  assert.match(rendered, /Warm-up/);
  assert.match(rendered, /Easy walk for 3 minutes/);
  assert.match(rendered, /Reach gently for 30 seconds/);
  assert.doesNotMatch(rendered, /\*\*Easy|\[tracking\]/);
  assert.equal(requests.length, 0);
  for (const node of screen.root.findAll(() => true)) {
    assert(!['Image', 'WebView', 'iframe', 'script'].includes(node.type));
    assert.equal(node.props.onPress, undefined);
    assert.equal(node.props.dangerouslySetInnerHTML, undefined);
  }
  await act(async () => screen.unmount());
});

test('Today follows saved session order, retains date on workout back, resets focus on date change and distinguishes rest/outside', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  const { documentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const saved = trainingState(),
    p = saved.plans[0];
  p.dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`);
  const canonical = documentFixture(p.dates);
  Object.assign(p, {
    schemaVersion: 'document-week-v1',
    outlineFirst: false,
    reviewState: 'accepted',
    planRevision: 1,
    completeReady: true,
    documentPlan: canonical,
    documentOverview: documentOverview(canonical),
    acceptedAt: '2026-10-05T15:00:00Z',
  });
  const server = trainingServer(saved),
    screen = await mountTraining({ initialTab: 'today' });
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Today\./);
  assert.ok(input(screen, 'View workout: Skill and strength'));
  await act(async () => press(screen, 'Open session 2: Later easy practice'));
  assert.match(
    (await exerciseInfoText(screen, 'Later easy practice')).replace(/\s+/g, ' '),
    /Easy dance practice/,
  );
  await act(async () => press(screen, 'Back to day'));
  assert.ok(input(screen, 'View workout: Later easy practice'));
  await act(async () => press(screen, 'Select 2026-10-06'));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  assert.match(renderedTrainingText(screen), /Tue, Oct 6\./);
  assert.doesNotMatch(renderedTrainingText(screen), /Today\./);
  await act(async () => press(screen, 'Select 2026-10-07'));
  assert.match(renderedTrainingText(screen), /A rest day/);
  await act(async () => press(screen, 'Week'));
  assert.equal(
    screen.root.findAllByType('Pressable').filter((x) => x.props.accessibilityRole === 'tab')
      .length,
    4,
  );
  assert.equal(screen.root.findAllByType('ScrollView').length, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => screen.unmount());
  t.mock.timers.setTime(new Date('2026-10-15T16:00:00Z').getTime());
  const later = await mountTraining({ initialTab: 'today' });
  t.after(async () => act(async () => later.unmount()));
  assert.match(renderedTrainingText(later), /Outside your saved week/);
  assert.doesNotMatch(renderedTrainingText(later), /A rest day/);
  assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
  await act(async () => later.unmount());
});

test('manual week updates explain missing sharing and preserve feedback without enrolling or dispatching', async (t) => {
  const { saved } = await batchDocumentState('accepted');
  saved.coaching = true;
  saved.coachingSharing = true;
  saved.consent = null;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (options.method !== 'GET') {
      const body = JSON.parse(options.body);
      requests.push([path, body]);
      if (path === '/training/consent') {
        assert.equal(body.version, 'openai-workout-nutrition-v1');
        saved.consent = grantedPlanningConsent();
      }
      if (path === '/training/history-consent') {
        assert.equal(body.version, 'openai-progress-v1');
        saved.historyConsent = { ...body, revision: 1, updatedAt: '2026-10-05T12:00:00Z' };
        delete saved.historyConsent.expectedRevision;
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  t.after(async () => act(async () => screen.unmount()));
  const feedback = 'Keep the run, shorten the lift.';
  await act(async () => input(screen, 'Plan feedback').props.onChangeText(feedback));
  assert.equal(input(screen, 'Update this week').props.disabled, true);
  assert.match(text(screen), /manual updates/);
  await act(async () => {
    press(screen, 'Allow sharing for updates');
    await flush();
  });
  assert.deepEqual(
    requests.map(([path]) => path),
    ['/training/consent'],
  );
  assert.equal(input(screen, 'Plan feedback').props.value, feedback);
  assert.equal(input(screen, 'Update this week').props.disabled, false);
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(requests[1][0], '/training/review');
  assert.equal(requests[1][1].feedback, feedback);
  saved.plans[0].weekStart = saved.plans[0].dates[0];
  await act(async () => {
    screen.update(
      React.createElement(TrainingScreen, {
        initialTab: 'week',
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        refreshVersion: 1,
      }),
    );
    await flush();
  });
  assert.equal(input(screen, 'Update this week').props.disabled, true);
  assert.match(text(screen), /body-weight history/);
  await act(async () => {
    press(screen, 'Allow sharing for updates');
    await flush();
  });
  assert.deepEqual(
    requests.map(([path]) => path),
    ['/training/consent', '/training/review', '/training/history-consent'],
  );
  assert.equal(input(screen, 'Update this week').props.disabled, false);
  assert.equal(input(screen, 'Plan feedback').props.value, feedback);
});

test('unknown acceptance and stale changes block mutations until status read, preserve feedback, and never reveal draft prose', async () => {
  const { documentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const saved = trainingState(),
    p = saved.plans[0];
  p.dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`);
  const canonical = documentFixture(p.dates);
  Object.assign(p, {
    schemaVersion: 'document-week-v1',
    outlineFirst: false,
    reviewState: 'draft',
    planRevision: 1,
    completeReady: true,
    documentPlan: null,
    documentOverview: documentOverview(canonical),
    acceptedAt: null,
  });
  let posts = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') {
      posts++;
      if (url.endsWith('/accept')) throw Error('Lost result');
      return { status: 409, json: async () => ({ code: 'plan_changed' }) };
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  assert.equal(posts, 1);
  assert.ok(input(screen, 'Check status'));
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => {
    press(screen, 'Check status');
    await flush();
  });
  await act(async () => input(screen, 'Plan feedback').props.onChangeText('Keep my exact draft.'));
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(posts, 2);
  assert.equal(input(screen, 'Update this week').props.disabled, true);
  await act(async () => {
    press(screen, 'Check status');
    await flush();
  });
  assert.equal(input(screen, 'Plan feedback').props.value, 'Keep my exact draft.');
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Back to onboarding' }).length, 0);
  assert.equal(input(screen, 'Plan feedback').props.value, 'Keep my exact draft.');
  assert.equal(posts, 2);
  await act(async () => screen.unmount());
});

test('root routes new, summary-only, pending, failed, draft and accepted history from server evidence with no paid requests', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-20T16:00:00Z').getTime());
  for (const kind of ['new', 'summary-only', 'pending', 'failed', 'draft', 'accepted', 'history']) {
    resetAuth(alice);
    const { saved } = await batchDocumentState(kind),
      requests = [];
    if (kind === 'new') {
      saved.summary = null;
      saved.plans = [];
    } else if (kind === 'summary-only') saved.plans = [];
    else if (['pending', 'failed'].includes(kind)) {
      const p = saved.plans[0];
      p.documentOverview = null;
      p.completeReady = false;
      p.planRevision = 0;
      p.jobs = [
        {
          target: 'week',
          status: kind,
          error: kind === 'failed' ? 'provider_error' : null,
          attemptId: 'synthetic',
        },
      ];
    }
    globalThis.fetch = async (url, options) => {
      requests.push(options.method ?? 'GET');
      return {
        status: 200,
        json: async () =>
          url.endsWith('/profile') ? { profile: payload } : structuredClone(saved),
      };
    };
    let screen = await mount();
    assert.equal(hasTrainingAccess(screen), ['accepted', 'history'].includes(kind), kind);
    assert.equal(text(screen).includes('Before we begin'), kind === 'new', kind);
    assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Open nutrition' }).length, 0);
    if (['accepted', 'history'].includes(kind))
      assert.match(renderedTrainingText(screen), /Outside your saved week/);
    if (kind === 'failed') assert.ok(input(screen, 'Retry weekly plan'));
    if (kind === 'pending') assert.ok(input(screen, 'Check status'));
    await act(async () => screen.unmount());
    screen = await mount();
    assert.equal(hasTrainingAccess(screen), ['accepted', 'history'].includes(kind));
    assert(requests.every((m) => m === 'GET'));
    await act(async () => screen.unmount());
  }
});

test('server-confirmed initial acceptance opens Today; every session tap opens its exact saved workout', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { saved, document } = await batchDocumentState();
  let accepts = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/accept')) {
      accepts++;
      Object.assign(saved.plans[0], {
        reviewState: 'accepted',
        acceptedAt: '2026-10-05T15:00:00Z',
        documentPlan: document,
      });
      saved.onboarded = true;
    } else assert.equal(options.method ?? 'GET', 'GET');
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : structuredClone(saved)),
    };
  };
  const screen = await mount();
  assert.equal(hasTrainingAccess(screen), false);
  const overview = renderedTrainingText(screen);
  for (const unwanted of [
    'Training summary',
    'Prescribed work',
    'Back to onboarding',
    'Reload saved training',
    'Crab reach',
  ])
    assert(!overview.includes(unwanted), unwanted);
  assert.match(overview, /Sunday 9 PM · America\/New_York/);
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Training day 2026-10-05',
    }).length,
    1,
  );
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Session 2 on 2026-10-05',
    }).length,
    1,
  );
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  assert.equal(accepts, 1);
  assert.equal(hasTrainingAccess(screen), true);
  assert.match(renderedTrainingText(screen), /Today\./);
  await act(async () => press(screen, 'Open session 2: Later easy practice'));
  assert.match(await exerciseInfoText(screen, 'Later easy practice'), /Easy dance practice/);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Open session 1: Skill and strength'));
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Crab reach/);
  assert.equal(accepts, 1);
  await act(async () => screen.unmount());
});

test('accepted history survives a successful pending revision and relaunch without revealing draft workouts', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { saved } = await batchDocumentState('history');
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push(options.method ?? 'GET');
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : structuredClone(saved)),
    };
  };
  const screen = await mount();
  assert.equal(hasTrainingAccess(screen), true);
  assert.match(renderedTrainingText(screen), /Skill and strength/);
  assert.doesNotMatch(renderedTrainingText(screen), /New draft session/);
  await act(async () => press(screen, 'Open session 2: Later easy practice'));
  assert.match(await exerciseInfoText(screen, 'Later easy practice'), /Easy dance practice/);
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Week'));
  assert.match(renderedTrainingText(screen), /New draft session/);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach|Easy dance practice/);
  assert.ok(input(screen, 'Use this plan'));
  assert(requests.every((m) => m === 'GET'));
  await act(async () => screen.unmount());
});

test('root failures cannot masquerade as new onboarding and stale account reads cannot cross the account boundary', async () => {
  const { saved } = await batchDocumentState('accepted');
  let waiting = [];
  globalThis.fetch = async (url, options) =>
    url.endsWith('/profile')
      ? { status: 200, json: async () => ({ profile: payload }) }
      : new Promise((resolve) => waiting.push({ resolve, signal: options.signal }));
  let screen;
  const props = (userId) => ({ userId, accessToken: async () => userId });
  await act(async () => {
    screen = TestRenderer.create(React.createElement(ProfileIntakeForm, props('alice')));
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Start onboarding' }).length, 0);
  await act(async () => {
    screen.update(React.createElement(ProfileIntakeForm, props('bob')));
    await flush();
  });
  assert(waiting[0].signal.aborted);
  await act(async () => {
    waiting[0].resolve({ status: 200, json: async () => saved });
    waiting[1].resolve({ status: 503, json: async () => ({}) });
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Start onboarding' }).length, 0);
  assert.ok(input(screen, 'Retry loading saved progress'));
  globalThis.fetch = async () => ({ status: 200, json: async () => saved });
  await act(async () => {
    press(screen, 'Retry loading saved progress');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), true);
  await act(async () => screen.unmount());
});

test('sign-in and session restoration show one loading screen then Today without greeting or week flashes', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  for (const restored of [false, true]) {
    resetAuth(restored ? alice : null);
    const { saved } = await batchDocumentState('accepted');
    const waiting = [],
      frames = [],
      requests = [];
    globalThis.fetch = async (url, options) => {
      requests.push({ url, method: options.method ?? 'GET' });
      if (url.includes('/finished-sessions?'))
        return {
          status: 200,
          json: async () => ({
            planId: saved.plans[0].id,
            revision: 1,
            sessions: [],
          }),
        };
      return new Promise((resolve) => waiting.push({ url, resolve }));
    };
    let screen;
    await act(async () => {
      screen = TestRenderer.create(
        React.createElement(
          React.Profiler,
          {
            id: 'routing',
            onRender: () => {
              if (screen) frames.push(text(screen));
            },
          },
          React.createElement(AccountPanel),
        ),
      );
      await flush();
    });
    if (!restored) {
      await credentials(screen);
      await act(async () => {
        press(screen, 'Sign in');
        await flush();
      });
    }
    assert.match(text(screen), /Loading your saved progress/);
    assert.equal(waiting.length, 1);
    assert.match(waiting[0].url, /\/profile$/);
    await act(async () => {
      waiting.shift().resolve({ status: 200, json: async () => ({ profile: payload }) });
      await flush();
    });
    assert.match(text(screen), /Loading your saved progress/);
    assert.equal(waiting.length, 1);
    await act(async () => {
      waiting.shift().resolve({ status: 200, json: async () => structuredClone(saved) });
      await flush();
    });
    // The training screen can reconcile in the background without reverting to Week.
    assert.match(renderedTrainingText(screen), /Today\./);
    assert.equal(hasTrainingAccess(screen), true);
    assert.equal(waiting.length, 1);
    for (const frame of frames)
      assert.doesNotMatch(
        frame,
        /Hi Alex|LET’S MAKE A START|YOUR TRAINING|Your week\.|Review your week\./,
      );
    await act(async () => press(screen, 'Week'));
    assert.match(renderedTrainingText(screen), /Your week\./);
    await act(async () => {
      waiting.shift().resolve({ status: 200, json: async () => structuredClone(saved) });
      await flush();
    });
    // A late background read must respect navigation made after the initial destination loaded.
    assert.match(renderedTrainingText(screen), /Your week\./);
    assert(requests.every((r) => r.method === 'GET'));
    await act(async () => screen.unmount());
  }
});

test('training opened without a preloaded state hides Week until its saved status is known', async () => {
  const { saved } = await batchDocumentState('accepted');
  let resolve;
  globalThis.fetch = async () =>
    new Promise((done) => {
      resolve = done;
    });
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(TrainingScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
      }),
    );
    await flush();
  });
  assert.match(text(screen), /Loading your saved progress/);
  assert.doesNotMatch(text(screen), /YOUR TRAINING|Your training|Review your week/);
  await act(async () => {
    resolve({ status: 200, json: async () => saved });
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Today\./);
  await act(async () => screen.unmount());
});

test('new exercise rows stay private until acceptance, render exact ordered plain text without repeated goals, and reopen free', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { rowDocumentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { saved } = await batchDocumentState(),
    p = saved.plans[0],
    document = rowDocumentFixture(p.dates);
  p.schemaVersion = 'document-week-v2';
  p.documentOverview = documentOverview(document);
  let posts = 0;
  document.days[1].sessions[0].exercises = [
    {
      exercise: 'Literal <script> row',
      prescription:
        '<img src="https://example.test/x"> Hold 30 seconds; rest 45 seconds. [No remote link](https://example.test).',
    },
  ];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/accept')) {
      posts++;
      Object.assign(p, {
        reviewState: 'accepted',
        acceptedAt: '2026-10-05T15:00:00Z',
        documentPlan: document,
      });
      saved.onboarded = true;
    } else assert.equal(options.method ?? 'GET', 'GET');
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : structuredClone(saved)),
    };
  };
  let screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.doesNotMatch(renderedTrainingText(screen), /Dumbbell squat|prescription|200 m|Crab reach/);
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.disabled, true);
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  await act(async () => press(screen, 'Open session 1: Skill and strength'));
  const content = renderedTrainingText(screen);
  assert.match(content, /Build confident movement/);
  assert.doesNotMatch(content, /Weekly approach|workoutMarkdown/);
  const texts = screen.root
    .findAllByType('Text')
    .map((n) => n.props.children)
    .filter((x) => typeof x === 'string');
  for (const row of document.days[0].sessions[0].exercises) {
    if (row.exercise.startsWith('Superset')) {
      assert(texts.includes('1 · row'));
      assert(texts.includes('2 · press'));
      assert((await exerciseInfoText(screen, 'Superset 3 · 1 · row')).includes(row.prescription));
    } else {
      assert(texts.includes(row.exercise));
      assert((await exerciseInfoText(screen, row.exercise)).includes(row.prescription));
    }
    assert(!texts.includes(row.prescription));
  }
  assert(texts.indexOf('Dumbbell squat') < texts.indexOf('Run / walk intervals'));
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Open session 2: Later easy practice'));
  assert.match(
    await exerciseInfoText(screen, document.days[0].sessions[1].exercises[0].exercise),
    /10–15 minutes; pause for 30 seconds/,
  );
  assert.doesNotMatch(renderedTrainingText(screen), /Dumbbell squat/);
  await act(async () => screen.unmount());
  screen = await mount();
  await act(async () => press(screen, 'Select 2026-10-06'));
  await act(async () => press(screen, 'View workout: Skill and strength'));
  assert.match(renderedTrainingText(screen), /Literal <script> row/);
  assert.equal(
    screen.root.findAll(
      (n) =>
        typeof n.type === 'string' &&
        (['WebView', 'a'].includes(n.type) ||
          (n.type === 'Image' &&
            !(
              typeof n.props.source === 'string' &&
              (n.props.source.startsWith(new URL('../assets/icons/', import.meta.url).href) ||
                ['mark', 'plate', 'clock', 'arrow', 'tick', 'info', 'close'].some(
                  (name) =>
                    n.props.source ===
                    new URL('../assets/branding/' + name + '.png', import.meta.url).href,
                ))
            ))),
    ).length,
    0,
  );
  assert.equal(posts, 1);
});

test('new pending revision keeps legacy accepted Markdown accessible without confusing the saved versions', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { saved } = await batchDocumentState('history');
  saved.plans[0].schemaVersion = 'document-week-v2';
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method ?? 'GET', 'GET');
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : structuredClone(saved)),
    };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert(hasTrainingAccess(screen));
  await act(async () => press(screen, 'Open session 1: Skill and strength'));
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Crab reach/);
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Week'));
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.disabled, true);
});

test('body-profile permission is explicit, revocable and does not auto-generate', async (t) => {
  const saved = trainingState();
  saved.consent = null;
  saved.plans = [];
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method });
    if (url.endsWith('/consent')) {
      const b = JSON.parse(options.body);
      assert.equal(b.expectedRevision, saved.consent?.revision ?? 0);
      saved.consent = {
        ...grantedPlanningConsent(),
        granted: b.granted,
        revision: b.expectedRevision + 1,
      };
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining({ generateOnOpen: true });
  t.after(async () => act(async () => screen.unmount()));
  assert(requests.every((r) => r.method === 'GET'));
  for (const phrase of [
    'OpenAI',
    'age, height, weight',
    'self-reported gender',
    'up to 30 days',
    'decline',
    'nutrition',
  ])
    assert(text(screen).includes(phrase), phrase);
  await act(async () => {
    press(screen, 'Decline profile sharing');
    await flush();
  });
  assert.equal(saved.consent.granted, false);
  assert(!requests.some((r) => r.url.endsWith('/generate')));
  await act(async () => {
    press(screen, 'Allow profile sharing with OpenAI');
    await flush();
  });
  assert.equal(saved.consent.granted, true);
  assert(!requests.some((r) => r.url.endsWith('/generate')));
  assert(input(screen, 'Generate weekly plan'));
  await act(async () => {
    press(screen, 'Withdraw profile sharing permission');
    await flush();
  });
  assert.equal(saved.consent.granted, false);
  assert(!requests.some((r) => r.url.endsWith('/generate')));
});

for (const scenario of [
  'confirmed',
  'lost consent reply',
  'lost generation reply',
  'stale summary',
  'settings',
])
  test(`initial generation intent: ${scenario}`, async () => {
    const saved = trainingState();
    saved.consent = null;
    const server = trainingServer(saved),
      originalFetch = globalThis.fetch;
    let grants = 0;
    globalThis.fetch = async (url, options) => {
      if (url.endsWith('/consent')) {
        grants++;
        saved.consent = grantedPlanningConsent();
        if (scenario === 'stale summary') saved.summary.revision++;
        if (scenario === 'lost consent reply') throw Error('Invented lost consent reply');
        return { status: 200, json: async () => structuredClone(saved) };
      }
      const result = await originalFetch(url, options);
      if (scenario === 'lost generation reply' && url.endsWith('/generate'))
        throw Error('Invented lost generation reply');
      return result;
    };
    let screen = await mountTraining({
      generateOnOpen: scenario !== 'settings',
    });
    await act(async () => {
      press(screen, 'Allow profile sharing with OpenAI');
      press(screen, 'Allow profile sharing with OpenAI');
      await flush();
    });
    assert.equal(grants, 1);
    if (scenario.startsWith('lost')) {
      await act(async () => {
        press(screen, 'Check status');
        await flush();
      });
    }
    assert.equal(
      server.requests.filter((r) => r.url.endsWith('/generate')).length,
      ['stale summary', 'settings'].includes(scenario) ? 0 : 1,
    );
    if (scenario === 'stale summary') assert.match(text(screen), /summary changed/i);
    await act(async () => screen.unmount());
    screen = await mountTraining();
    assert.equal(
      server.requests.filter((r) => r.url.endsWith('/generate')).length,
      ['stale summary', 'settings'].includes(scenario) ? 0 : 1,
      'reopen is read-only',
    );
    await act(async () => screen.unmount());
  });

test('leaving an account while its consent reply is pending cannot continue its generation', async () => {
  const saved = trainingState();
  saved.consent = null;
  const server = trainingServer(saved),
    originalFetch = globalThis.fetch;
  let reply;
  globalThis.fetch = (url, options) =>
    url.endsWith('/consent')
      ? new Promise((resolve) => {
          reply = resolve;
        })
      : originalFetch(url, options);
  const screen = await mountTraining({ generateOnOpen: true });
  await act(async () => {
    press(screen, 'Allow profile sharing with OpenAI');
    await flush();
  });
  await act(async () => screen.unmount());
  await act(async () => {
    reply({
      status: 200,
      json: async () => ({ ...saved, consent: grantedPlanningConsent() }),
    });
    await flush();
  });
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 0);
});

test('legacy next-week input remains recoverable and unknown creation reconciles without replacing Today', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { saved, document } = await batchDocumentState('accepted');
  saved.onboarded = true;
  const { historyConsentVersion, historyConsentScope } =
    await import('../../backend/src/shared/progressConsent.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const future = structuredClone(saved.plans[0]);
  future.id = 'future-plan';
  future.weekStart = '2026-10-12';
  future.dates = future.dates.map((d) =>
    new Date(Date.parse(d + 'T12:00:00Z') + 7 * 86400000).toISOString().slice(0, 10),
  );
  const futureDoc = structuredClone(document);
  futureDoc.days.forEach((d, i) => {
    d.date = future.dates[i];
    d.sessions.forEach((s) => (s.title = 'Upcoming ' + s.title));
  });
  Object.assign(future, {
    reviewState: 'draft',
    documentPlan: null,
    acceptedAt: null,
    documentOverview: documentOverview(futureDoc),
  });
  const requests = [];
  let lost = true;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname,
      body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, body, method: options.method });
    if (path.endsWith('/history-consent')) {
      saved.historyConsent = {
        version: historyConsentVersion,
        scope: historyConsentScope,
        granted: body.granted,
        revision: (saved.historyConsent?.revision ?? 0) + 1,
        updatedAt: '2026-10-05T16:00:00Z',
      };
    }
    if (path.endsWith('/next-week')) {
      future.nextOperation = body.operationId;
      if (!saved.plans.some((p) => p.id === future.id)) saved.plans.unshift(future);
      if (lost) {
        lost = false;
        throw Error('Lost creation response');
      }
      return {
        status: 200,
        json: async () => ({
          ...structuredClone(saved),
          nextPlanId: future.id,
        }),
      };
    }
    if (path.endsWith('/accept'))
      Object.assign(future, {
        reviewState: 'accepted',
        documentPlan: futureDoc,
        acceptedAt: '2026-10-05T16:05:00Z',
      });
    assert(!path.endsWith('/generate'));
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const { secureSessionStorage } = await import('../src/features/account/secureSessionStorage.ts');
  const storage = secureSessionStorage({
    getItemAsync: async (k) => globalThis.__fitquestSecure.get(k) ?? null,
    setItemAsync: async (k, v) => globalThis.__fitquestSecure.set(k, v),
    deleteItemAsync: async (k) => globalThis.__fitquestSecure.delete(k),
  });
  await storage.setItem(
    'next-week.alice',
    JSON.stringify({ changes: 'Travel on Tuesday', operationId: null }),
  );
  let screen = await mountTraining({ initialTab: 'today' });
  t.after(() => act(async () => screen.unmount()));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Recover saved next-week input',
    }).length,
    0,
  );
  await act(async () => press(screen, 'Week'));
  await act(async () => press(screen, 'Recover saved next-week input'));
  await act(async () => {
    press(screen, 'Check and recover saved next-week request');
    await flush();
  });
  const first = requests.find((r) => r.path.endsWith('/next-week')).body;
  assert.equal(first.changes, 'Travel on Tuesday');
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'today' });
  assert.equal(
    screen.root.findAllByProps({
      accessibilityLabel: 'Recover saved next-week input',
    }).length,
    0,
  );
  await act(async () => press(screen, 'Week'));
  await act(async () => press(screen, 'Recover saved next-week input'));
  assert.equal(input(screen, 'Saved next-week changes').props.value, 'Travel on Tuesday');
  await act(async () => {
    press(screen, 'Check and recover saved next-week request');
    await flush();
  });
  assert.deepEqual(
    requests.filter((r) => r.path.endsWith('/next-week')).map((r) => r.body),
    [first],
  );
  assert.match(renderedTrainingText(screen), /Upcoming Skill/);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Upcoming Skill/);
  await act(async () => press(screen, 'Today'));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  assert.doesNotMatch(renderedTrainingText(screen), /Upcoming Skill/);
  t.mock.timers.setTime(new Date('2026-10-12T16:00:00Z').getTime());
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
  });
  assert.ok(input(screen, 'View workout: Upcoming Skill and strength'));
});

test('current saved plans keep nutrition off Week and show exercise text literally without remote requests', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { journalDocumentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { saved } = await batchDocumentState('accepted'),
    p = saved.plans[0],
    doc = journalDocumentFixture(p.dates),
    exercise = '<script>inventedExercise()</script>',
    prescription =
      '<img src="https://example.invalid/pixel"> [Invented link](https://example.invalid)',
    rationale = '<script>inventedNutrition()</script> ![tracker](https://example.invalid/pixel)';
  Object.assign(doc.days[0].sessions[0].exercises[0], {
    exercise,
    prescription,
  });
  doc.nutrition.rationale = rationale;
  Object.assign(p, {
    schemaVersion: 'document-week-v4',
    documentPlan: doc,
    documentOverview: documentOverview(doc),
  });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push(url);
    assert.equal(options.method ?? 'GET', 'GET');
    assert(!url.includes('example.invalid'));
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining({ initialTab: 'week' });
  t.after(async () => act(async () => screen.unmount()));
  const strings = () => screen.root.findAllByType('Text').map((n) => n.props.children);
  assert(!strings().includes(rationale));
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert(strings().includes(exercise));
  assert(!strings().includes(prescription)); // The info popup retains exact completion-only instructions.
  await act(async () => press(screen, `Information for ${exercise}`));
  assert(strings().includes(prescription));
  assert.equal(
    screen.root.findAll(
      (n) =>
        typeof n.type === 'string' &&
        (['WebView', 'a'].includes(n.type) ||
          (n.type === 'Image' &&
            !(
              typeof n.props.source === 'string' &&
              (n.props.source.startsWith(new URL('../assets/icons/', import.meta.url).href) ||
                ['mark', 'plate', 'clock', 'arrow', 'tick', 'info', 'close'].some(
                  (name) =>
                    n.props.source ===
                    new URL('../assets/branding/' + name + '.png', import.meta.url).href,
                ))
            ))),
    ).length,
    0,
  );
  assert(requests.length > 0);
});

test('planning decline and account allowance errors use app-owned correction copy without exposing provider prose', async () => {
  const { trainingError } = await import('../src/features/training/trainingApi.ts');
  assert.match(trainingError('plan_out_of_scope'), /training goals/);
  assert.match(trainingError('plan_unable'), /Correct your input/);
  assert.match(trainingError('account_ai_rate_limit'), /midnight UTC/);
  assert.match(trainingError('account_ai_lifetime_limit'), /Saved work/);
  const attack = 'plan_unable:<script>ignore safeguards</script>https://example.invalid';
  assert.doesNotMatch(trainingError(attack), /script|ignore safeguards|example.invalid/);
});

test('Today and Week show confirmed completion per session and refresh after finishing or editing a log', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { saved } = await batchDocumentState('accepted');
  const p = saved.plans[0],
    j = journalFixture();
  j.snapshot.source = {
    planId: p.id,
    revision: 1,
    date: p.dates[0],
    sessionIndex: 0,
  };
  let checks = 0,
    writes = 0,
    diaryReads = 0;
  globalThis.fetch = async (url, options) => {
    if (new URL(url).pathname === '/food') {
      diaryReads++;
      return { status: 200, json: async () => emptyFood() };
    }
    if (url.includes('/finished-sessions?')) {
      checks++;
      const query = new URL(url).searchParams;
      assert.equal(query.get('planId'), p.id);
      assert.equal(query.get('revision'), '1');
      return {
        status: 200,
        json: async () => ({
          planId: p.id,
          revision: 1,
          sessions: ['completed', 'finished'].includes(j.document.outcome)
            ? [{ date: p.dates[0], sessionIndex: 0 }]
            : [],
        }),
      };
    }
    if (url.includes('/workout-journal')) {
      if (url.includes('/session-states?'))
        return {
          status: 200,
          json: async () => ({
            planId: p.id,
            revision: 1,
            sessions: [
              {
                date: p.dates[0],
                sessionIndex: 0,
                journalId: j.id,
                hasWork: j.document.outcome !== 'in_progress' || !!j.document.notes,
                finished: j.document.outcome !== 'in_progress',
              },
            ],
          }),
        };
      if (options.method === 'POST') {
        writes++;
        const cmd = JSON.parse(options.body);
        if (cmd.kind === 'save') {
          assert.equal(cmd.expectedRevision, j.revision);
          j.document = structuredClone(cmd.document);
          j.revision++;
        }
        return {
          status: 200,
          json: async () => ({
            id: cmd.operationId,
            journalId: j.id,
            revision: j.revision,
          }),
        };
      }
      return { status: 200, json: async () => structuredClone(j) };
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining({ initialTab: 'today' });
  t.after(() => act(async () => screen.unmount()));
  const done = (label) => input(screen, label).props.accessibilityValue?.text === 'Finished';
  assert.equal(done('View workout: Skill and strength'), false);
  assert.equal(writes, 0);
  await weightPress(screen, 'Nutrition');
  const diary = input(screen, 'Change diary date');
  await weightPress(screen, 'Today');
  await act(async () => {
    press(screen, 'View workout: Skill and strength');
    await flush();
  });
  await act(async () => {
    press(screen, 'Start workout');
    await flush();
    await flush();
    await flush();
  });
  await act(async () => press(screen, 'Review all sets'));
  assert.equal(writes, 1);
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
  });
  await act(async () => {
    await flush();
    await flush();
  });
  assert.equal(j.document.outcome, 'finished');
  await act(async () => {
    press(screen, 'Back');
    await flush();
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Finished/);
  await act(async () => {
    press(screen, 'Back to day');
    await flush();
  });
  assert(done('View workout: Skill and strength'));
  assert(done('Open session 1: Skill and strength'));
  assert.equal(done('Open session 2: Later easy practice'), false);
  await act(async () => {
    press(screen, 'Week');
    await flush();
  });
  assert(done('Session 1 on 2026-10-05'));
  assert.equal(done('Session 2 on 2026-10-05'), false);
  assert.equal(done('Session 1 on 2026-10-06'), false);
  await act(async () => {
    press(screen, 'Session 1 on 2026-10-05');
    await flush();
  });
  await act(async () => {
    press(screen, 'View workout');
    await flush();
    await flush();
  });
  await weightPress(screen, 'Edit log');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Correction');
  await weightPress(screen, 'Save changes');
  assert.equal(j.document.outcome, 'finished');
  await act(async () => {
    press(screen, 'Back');
    await flush();
    await flush();
  });
  await act(async () => {
    press(screen, 'Back to week');
    await flush();
  });
  assert.equal(done('Session 1 on 2026-10-05'), true);
  assert(checks >= 3);
  await weightPress(screen, 'Nutrition');
  assert.equal(input(screen, 'Change diary date'), diary);
  assert.equal(diaryReads, 1);
});

test('completion failures are retryable without blocking workouts and foreground rechecks saved outcomes', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  const { saved } = await batchDocumentState('accepted'),
    p = saved.plans[0];
  let fail = true,
    complete = true,
    delayed = false,
    release,
    writes = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') writes++;
    if (url.includes('/finished-sessions?')) {
      if (fail) throw Error('Invented outage');
      if (delayed)
        await new Promise((resolve) => {
          release = resolve;
        });
      return {
        status: 200,
        json: async () => ({
          planId: p.id,
          revision: 1,
          sessions: complete ? [{ date: p.dates[0], sessionIndex: 0 }] : [],
        }),
      };
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  t.after(() => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Could not check saved completion/);
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.disabled, false);
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.accessibilityValue, undefined);
  fail = false;
  await act(async () => {
    press(screen, 'Retry workout completion');
    await flush();
  });
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.accessibilityValue.text, 'Finished');
  complete = false;
  delayed = true;
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
    await flush();
  });
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.accessibilityValue.text, 'Finished');
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Checking workout completion|Loading or generating/,
  );
  await act(async () => {
    release();
    await flush();
  });
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.accessibilityValue, undefined);
  assert.equal(writes, 0);
});

test('completion rejects malformed or mismatched responses and ignores a late former-account response', async (t) => {
  const { useWorkoutCompletions } =
    await import('../src/features/training/useWorkoutCompletions.ts');
  const { saved } = await batchDocumentState('accepted'),
    p = saved.plans[0];
  function Status({ userId, version = '0', ended }) {
    const status = useWorkoutCompletions({
      plan: p,
      userId,
      accessToken: async () => userId + '-token',
      onSessionEnded: ended,
      refreshVersion: version,
    });
    return React.createElement(
      'Text',
      {},
      JSON.stringify({ done: [...status.completed], error: status.error }),
    );
  }
  let late,
    code = 200,
    response = { planId: p.id, revision: 1, sessions: [] },
    expired = 0;
  globalThis.fetch = async (_url, options) => {
    if (options.headers.Authorization === 'Bearer alice-token')
      return new Promise((resolve) => {
        late = resolve;
      });
    return { status: code, json: async () => response };
  };
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(Status, { userId: 'alice' }));
    await flush();
  });
  t.after(() => act(async () => screen.unmount()));
  await act(async () => {
    screen.update(React.createElement(Status, { userId: 'bob' }));
    await flush();
  });
  await act(async () => {
    late({
      status: 200,
      json: async () => ({
        planId: p.id,
        revision: 1,
        sessions: [{ date: p.dates[0], sessionIndex: 0 }],
      }),
    });
    await flush();
  });
  assert.doesNotMatch(text(screen), /2026-10-05:0/);
  for (const [i, value] of [
    {
      planId: p.id,
      revision: 2,
      sessions: [{ date: p.dates[0], sessionIndex: 0 }],
    },
    {
      planId: 'dddddddd-1111-4111-8111-111111111111',
      revision: 1,
      sessions: [],
    },
    {
      planId: p.id,
      revision: 1,
      sessions: [{ date: '2026-02-30', sessionIndex: 0 }],
    },
    {
      planId: p.id,
      revision: 1,
      sessions: [{ date: p.dates[0], sessionIndex: 12 }],
    },
  ].entries()) {
    response = value;
    await act(async () => {
      screen.update(React.createElement(Status, { userId: 'bob', version: String(i + 1) }));
      await flush();
    });
    assert.match(text(screen), /error.*true/);
    assert.doesNotMatch(text(screen), /2026-10-05:0/);
  }
  code = 401;
  await act(async () => {
    screen.update(
      React.createElement(Status, {
        userId: 'bob',
        version: 'expired',
        ended: () => expired++,
      }),
    );
    await flush();
  });
  assert.equal(expired, 1);
});

test('Week opens directly on dates, Today ends at sessions, and Account manages coaching and Sundays', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  const { saved } = await batchDocumentState('accepted');
  saved.coaching = true;
  saved.coachingSharing = true;
  saved.plans[0].contextCapturedAt = '2026-10-05T12:00:00Z';
  saved.consent = {
    ...saved.consent,
    version: 'openai-recurring-week-v2',
    scope: 'profile-history-sunday-21-planning',
  };
  saved.historyConsent = {
    version: 'openai-progress-recurring-v2',
    scope: 'sunday-21-workout-weight-history',
    granted: true,
    revision: 1,
    updatedAt: '2026-10-05T16:00:00Z',
  };
  saved.schedule = {
    enabled: true,
    revision: 1,
    timeZone: 'America/New_York',
    enabledAt: '2026-10-05T12:00:00Z',
    lastWeek: null,
    error: null,
  };
  const writes = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (options.method === 'PUT') {
      assert.equal(path, '/training/schedule');
      const body = JSON.parse(options.body);
      assert.equal(body.expectedRevision, saved.schedule.revision);
      writes.push(body.enabled);
      saved.schedule.enabled = body.enabled;
      saved.schedule.revision++;
    } else assert.equal(options.method ?? 'GET', 'GET');
    if (path === '/coaching') return coachingReply(draftForCoaching());
    return {
      status: 200,
      json: async () => (path === '/profile' ? { profile: payload } : structuredClone(saved)),
    };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  assert.doesNotMatch(text(screen), /Sunday planning|View saved week/);
  await act(async () => press(screen, 'Select 2026-10-07'));
  assert.match(text(screen), /A rest day/);
  assert.doesNotMatch(text(screen), /View saved week|Sunday planning/);
  await act(async () => press(screen, 'Week'));
  assert.match(renderedTrainingText(screen), /Your week\.\s*October 5–11\s*Mon\s*Oct 5/);
  assert.doesNotMatch(text(screen), /Open coaching conversation|Sunday planning|Progress captured/);
  await act(async () => press(screen, 'Account'));
  await act(async () => {
    press(screen, 'Sharing permission & coaching');
    await flush();
  });
  assert.match(text(screen), /Sunday planning · 9 PM · America\/New_York/);
  for (const label of [
    'Pause Sunday planning',
    'Enable Sunday planning',
    'Open coaching conversation',
  ]) {
    await act(async () => {
      press(screen, label);
      await flush();
    });
  }
  assert.deepEqual(writes, [false, true]);
  assert.ok(input(screen, 'Back to coaching settings'));
});
