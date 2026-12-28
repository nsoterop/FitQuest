import assert from 'node:assert/strict';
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
  chooseBirthday,
  resetAuth,
  mount,
} from './flowSetup.mjs';

import {
  onboardingFixture,
  batchDocumentState,
  coachingReply,
  draftForCoaching,
} from './flowFixtures.mjs';

test('after profile setup, one consent-and-send and one Create week reach a trackable current week', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T12:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  resetAuth({ ...alice, user: { ...alice.user, id: 'coach-prompt-first' } });
  const { saved } = await batchDocumentState();
  const { journalDocumentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const plan = saved.plans[0];
  const document = journalDocumentFixture(plan.dates);
  Object.assign(plan, {
    schemaVersion: 'document-week-v4',
    documentOverview: documentOverview(document),
  });
  saved.coaching = true;
  saved.coachingAvailable = true;
  let profileSaved = false,
    draft = null;
  const writes = [];
  const prompt = 'Run three days and lift twice.';
  const questions = [
    'How much time can you reliably set aside for each lifting session, even on a busy workday when you have to fit it in around other commitments?',
    'What equipment can you use on those days, and is it the same equipment every week or does it depend on where you train?',
    'Which weekdays can you reliably train, including any days that need to stay free because of work or existing commitments?',
  ];
  const question = questions.map((item, index) => `${index + 1}. ${item}`).join('\n');
  assert(question.length > 360);
  const followUp = '1. Keep lifting under 30 minutes.\n2. Dumbbells and a bench.\n3. Weekdays.';
  const summary = 'Easy runs build endurance. Short strength work supports steady running.';
  const schedule = [
    ['Mon', 'AM Easy run (build endurance) + PM Upper A — strength work'],
    ['Tue', 'Lift'],
    ['Wed', 'Easy run'],
    ['Thu', 'Lift'],
    ['Fri', 'Rest'],
    ['Sat', 'Long run'],
    ['Sun', 'Rest'],
  ];
  const preview = {
    summary: ['Easy runs build endurance.', 'Short strength work supports steady running.'],
    schedule: schedule.map(([day, workout]) => `${day} · ${workout}`),
  };
  const revised = [...preview.schedule, '', ...preview.summary].join('\n');
  const view = () =>
    coachingReply(
      draft && {
        ...draft,
        hasProposal: !!draft.proposedPlan,
        proposedPlan: null,
      },
    );
  const response = (value) => ({
    ok: true,
    status: 200,
    json: async () => structuredClone(value),
  });
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/profile') return response({ profile: profileSaved ? payload : null });
    if (path === '/profile-intake') {
      profileSaved = true;
      return response({ message: 'User Data Saved' });
    }
    if (path === '/training')
      return response(
        draft?.savedPlanId ? saved : { summary: null, plans: [], coachingAvailable: true },
      );
    if (path === '/coaching') return view();
    if (path === '/coaching/consent') {
      writes.push('consent');
      assert.equal(JSON.parse(options.body).granted, true);
      assert.equal(JSON.parse(options.body).version, 'openai-coaching-v2');
      draft = { ...draftForCoaching(), starts: ['2026-10-05', '2026-10-12'] };
      return view();
    }
    if (path === '/coaching/commands') {
      const command = JSON.parse(options.body);
      assert.equal(command.revision, draft.revision);
      writes.push(command.kind);
      if (command.kind === 'send') {
        assert.equal(command.text, draft.messages.length ? followUp : prompt);
        draft.proposedPlan = draft.messages.length ? revised : null;
        draft.messages.push(
          { role: 'user', content: command.text },
          draft.proposedPlan
            ? {
                role: 'assistant',
                content: '',
                replyKind: 'proposal',
                templateOnly: true,
                planPreview: preview,
              }
            : {
                role: 'assistant',
                content: question,
                replyKind: 'clarification',
                questions,
              },
        );
      } else if (command.kind === 'week') {
        assert.equal(command.start, '2026-10-05');
        assert.equal(command.extras, 'within');
        draft.week = {
          dates: plan.dates,
          text: 'Monday easy run. Tuesday strength.',
        };
      } else if (command.kind === 'format') {
        draft.savedPlanId = plan.id;
      }
      draft.revision += 2;
      draft.receipts.push({
        id: command.operationId,
        kind: command.kind,
        status: 'completed',
      });
      return view();
    }
    if (path === '/training/accept') {
      writes.push('accept');
      assert.deepEqual(JSON.parse(options.body), {
        planId: plan.id,
        summaryRevision: 1,
        planRevision: 1,
      });
      Object.assign(plan, {
        documentPlan: document,
        reviewState: 'accepted',
        acceptedAt: '2026-10-05T12:00:00Z',
      });
      saved.onboarded = true;
      return response(saved);
    }
    if (path === '/workout-journal/session-states')
      return response({ planId: plan.id, revision: 1, sessions: [] });
    throw Error('Unexpected path ' + path);
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  for (const [label, value] of [
    ['First name', 'Alex'],
    ['Last name', 'Example'],
    ['Height (feet)', '5'],
    ['Height (inches)', '8'],
    ['Weight (lb)', '155.5'],
  ])
    await act(async () => input(screen, label).props.onChangeText(value));
  await chooseBirthday(screen, '1997-01-01');
  await act(async () => press(screen, 'Select gender'));
  await act(async () => press(screen, 'Male'));
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.doesNotMatch(text(screen), /Before we begin|Try conversational planning/);
  assert.ok(input(screen, 'Message to coach'));
  assert.match(text(screen), /saved height, age, weight, and gender to OpenAI/);
  assert.equal(input(screen, 'Allow sharing & send').props.disabled, true);
  await act(async () => input(screen, 'Message to coach').props.onChangeText(prompt));
  await act(async () => {
    assert.match(text(screen), /saved height, age, weight, and gender/);
    press(screen, 'Allow sharing & send');
    press(screen, 'Allow sharing & send');
    await flush();
  });
  assert.deepEqual(writes, ['consent', 'send']);
  assert.ok(text(screen).includes(questions[0]));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Create week' }).length, 0);
  assert.ok(input(screen, 'Coaching options'));
  for (const label of [
    'Change start date',
    'Include both within time limit',
    'Refine the plan',
    'Show conversation history',
    'Stop coaching sharing',
    'Guided setup',
  ])
    assert.equal(screen.root.findAllByProps({ accessibilityLabel: label }).length, 0, label);

  assert.equal(input(screen, 'Send').props.disabled, true);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Message to coach' }).length, 0);
  const field = (i) => input(screen, `Answer ${i + 1}. ${questions[i]}`);
  await act(async () => field(1).props.onChangeText('Dumbbells and a bench.'));
  await act(async () => field(0).props.onChangeText('Keep lifting under 30 minutes.'));
  await act(async () => field(2).props.onChangeText('Weekdays.'));
  assert.equal(field(1).props.value, 'Dumbbells and a bench.');
  assert.deepEqual(writes, ['consent', 'send']);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Create week' }).length, 0);
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  const thread = screen.root
    .findAllByType('Text')
    .flatMap((node) => (typeof node.props.children === 'string' ? [node.props.children] : []));
  assert.match(text(screen), /Questions/);
  for (const item of questions) assert.ok(text(screen).includes(item));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'View full reply' }).length, 0);
  const expectedTurns = [prompt, followUp, summary];
  assert.deepEqual(
    thread.filter((value) => expectedTurns.includes(value)),
    expectedTurns,
  );
  assert.equal(
    screen.root
      .findAllByType('Pressable')
      .filter((node) => node.props.accessibilityLabel === 'Create week').length,
    1,
  );
  assert.match(text(screen), /Uses two metered OpenAI requests/);
  for (const heading of ['Weekly template', 'Day', 'Training', 'Why this fits'])
    assert.ok(thread.includes(heading));
  for (const [day, workout] of schedule) {
    assert.ok(thread.includes(day));
    if (day !== 'Mon') assert.ok(thread.includes(workout));
  }
  assert.ok(thread.includes('Easy run'));
  assert.ok(thread.includes('Upper A'));
  assert.doesNotMatch(text(screen), /build endurance\)|— strength work|AM Easy run|PM Upper A/);
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: `Answer 1. ${questions[0]}` }).length,
    0,
  );
  assert.equal(input(screen, 'Message to coach').props.placeholder, 'Reply…');
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'View full plan' }).length, 0);
  assert.equal(draft.proposedPlan, revised);
  assert.deepEqual(writes, ['consent', 'send', 'send']);
  assert.doesNotMatch(text(screen), /Choose a week|Use this plan|Format week for tracking/);
  await act(async () => press(screen, 'Coaching options'));
  await act(async () => press(screen, 'Include both within time limit'));
  assert.deepEqual(writes, ['consent', 'send', 'send']);
  await act(async () => {
    press(screen, 'Create week');
    await flush();
  });
  assert.deepEqual(writes, ['consent', 'send', 'send', 'week', 'format', 'accept']);
  assert.equal(plan.reviewState, 'accepted');
  const card = input(screen, 'Session 1 on 2026-10-05');
  const session = document.days[0].sessions[0];
  const { min, max } = session.durationMinutes;
  assert.deepEqual(
    card.findAllByType('Text').map((node) => [node.props.children].flat().join('')),
    [session.title, `${min === max ? min : `${min}–${max}`} min`],
  );
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert.ok(screen.root.findAllByType('Text').some((node) => node.props.children === session.goal));
});

test('a proposal left open during the Sunday cutoff refreshes its start before any paid work', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { CoachingScreen } = await import('../src/features/coaching/CoachingScreen.tsx');
  const draft = draftForCoaching();
  draft.proposedPlan = 'Monday: Strength\nTuesday: Run';
  draft.messages = [{ role: 'assistant', content: draft.proposedPlan, replyKind: 'proposal' }];
  draft.starts = ['2026-10-05', '2026-10-12'];
  const commands = [];
  globalThis.fetch = async (_url, options) => {
    if (options.method === 'POST') commands.push(JSON.parse(options.body));
    return coachingReply(draft);
  };
  const screen = await mount(() =>
    React.createElement(CoachingScreen, {
      userId: 'sunday-cutoff',
      accessToken: async () => 'synthetic-token',
      onReview() {},
    }),
  );
  t.after(async () => act(async () => screen.unmount()));
  draft.starts = ['2026-10-12', '2026-10-19'];
  await act(async () => {
    press(screen, 'Create week');
    await flush();
  });
  assert.deepEqual(commands, []);
  assert.match(text(screen), /start date changed/);
  assert.match(text(screen), /Oct 12/);
  await act(async () => {
    press(screen, 'Create week');
    await flush();
  });
  assert.equal(commands.length, 1);
  assert.equal(commands[0].start, '2026-10-12');
});

test('individual answers survive reopening, send together and stay with their original questions', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { CoachingScreen } = await import('../src/features/coaching/CoachingScreen.tsx');
  const draft = draftForCoaching();
  const questions = ['Which days?', 'What equipment?', 'Which activities?'];
  const ask = (items) => ({
    role: 'assistant',
    replyKind: 'clarification',
    questions: items,
    content: items.map((question, i) => `${i + 1}. ${question}`).join('\n'),
  });
  draft.messages = [{ role: 'user', content: 'Plan my training.' }, ask(questions)];
  const sent = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const command = JSON.parse(options.body);
      sent.push(command.text);
      draft.messages.push({ role: 'user', content: command.text }, ask(['How long?']));
      draft.receipts.push({ id: command.operationId, kind: 'send', status: 'completed' });
      draft.revision++;
    }
    return coachingReply(draft);
  };
  const open = () =>
    mount(() =>
      React.createElement(CoachingScreen, {
        userId: 'clarification-recovery',
        accessToken: async () => 'synthetic-token',
        onReview: () => {},
      }),
    );
  let screen = await open();
  const equipment = 'Answer 2. What equipment?';
  await act(async () => {
    input(screen, equipment).props.onChangeText('A bench\nand dumbbells');
    input(screen, 'Answer 3. Which activities?').props.onChangeText('Running');
    await flush();
  });
  await act(async () => screen.unmount());
  screen = await open();
  t.after(async () => act(async () => screen.unmount()));
  assert.deepEqual(sent, []);
  assert.equal(input(screen, equipment).props.value, 'A bench\nand dumbbells');
  assert.equal(input(screen, 'Answer 3. Which activities?').props.value, 'Running');
  await act(async () => {
    press(screen, 'Send');
    press(screen, 'Send');
    await flush();
  });
  assert.deepEqual(sent, ['2. A bench\nand dumbbells\n3. Running']);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: equipment }).length, 0);
  assert.equal(input(screen, 'Answer 1. How long?').props.value, '');
  assert.equal(input(screen, 'Send').props.disabled, true);
  assert.ok(text(screen).includes('Which activities?'));
});

test('older coaching proposals give faithful excerpts while saved clarification remains fully readable', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { CoachingScreen } = await import('../src/features/coaching/CoachingScreen.tsx');
  const draft = draftForCoaching();
  const legacyPlan = [
    '# Weekly outline',
    '| Day | Session |',
    '| --- | --- |',
    '| Mon | Easy run |',
    '| Tue | Rest |',
    'An optional detail about the original Saturday route.',
  ].join('\n');
  const clarification = [
    'Monday: confirm what equipment you can use.',
    'Tuesday: tell me if you want strength or an easier run.',
    'Clarification ends here without a question mark.',
  ].join('\n');
  const unrecognized = [
    'Build consistency with short practice sessions.',
    '',
    'Example strength session',
    'Detailed notes deliberately kept behind the full reply. '.repeat(8),
    'What equipment can you use?',
  ].join('\n');
  draft.messages = [
    { role: 'user', content: 'Plan a running week.' },
    { role: 'assistant', content: legacyPlan },
    { role: 'user', content: 'Tell me more about the sessions.' },
    { role: 'assistant', content: unrecognized, replyKind: 'clarification' },
    { role: 'user', content: 'My weekdays changed.' },
    { role: 'assistant', content: clarification },
  ];
  let reads = 0;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.method, 'GET');
    reads++;
    return coachingReply(draft);
  };
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(CoachingScreen, {
        userId: 'legacy-coaching-preview',
        accessToken: async () => 'synthetic-token',
        onReview: () => {},
      }),
    );
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /Mon · Easy run/);
  assert.match(text(screen), /Clarification ends here without a question mark/);
  assert.match(text(screen), /What equipment can you use/);
  assert.doesNotMatch(text(screen), /Detailed notes deliberately kept/);
  await act(async () => press(screen, 'View full reply'));
  assert.match(text(screen), /Detailed notes deliberately kept/);
  await act(async () => press(screen, 'Hide full reply'));
  assert.doesNotMatch(text(screen), /optional detail about the original Saturday route/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Create week' }).length, 0);
  await act(async () => press(screen, 'View full plan'));
  assert.match(text(screen), /optional detail about the original Saturday route/);
  await act(async () => press(screen, 'Hide full plan'));
  assert.doesNotMatch(text(screen), /optional detail about the original Saturday route/);
  assert.equal(reads, 1);
});

test('leaving while first consent is in flight preserves the typed prompt and never sends it on return', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { CoachingScreen } = await import('../src/features/coaching/CoachingScreen.tsx');
  const prompt = 'Help me build running endurance.';
  let approve,
    draft = null,
    paid = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/consent'))
      return new Promise((resolve) => {
        approve = resolve;
      });
    if (url.endsWith('/commands')) paid++;
    return coachingReply(draft);
  };
  const screen = await mount(() =>
    React.createElement(CoachingScreen, {
      userId: 'consent-interruption',
      accessToken: async () => 'alice-token',
      onReview() {},
    }),
  );
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => input(screen, 'Message to coach').props.onChangeText(prompt));
  await act(async () => {
    press(screen, 'Allow sharing & send');
    await flush();
  });
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('background');
    draft = draftForCoaching();
    approve(coachingReply(draft));
    await flush();
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  assert.equal(paid, 0);
  assert.equal(input(screen, 'Message to coach').props.value, prompt);
  assert.ok(input(screen, 'Send'));
});

test('guided intake already on this device stays available and a remote one blocks paid coaching without losing the prompt', async () => {
  const { privateCoachingDrafts } =
    await import('../src/features/onboarding/onboardingDraftStorage.ts');
  for (const local of [true, false]) {
    globalThis.__fitquestSecure.clear();
    const userId = local ? 'guided-local' : 'guided-remote';
    resetAuth({ ...alice, user: { ...alice.user, id: userId } });
    const guided = onboardingFixture();
    if (local)
      await privateDrafts.write(userId, {
        conversationId: guided.id,
        text: 'Existing answer',
        pending: null,
        savedAt: Date.now(),
      });
    let consent = 0,
      coachingReads = 0,
      paid = 0;
    const response = (value) => ({
      ok: true,
      status: 200,
      json: async () => value,
    });
    globalThis.fetch = async (url) => {
      if (url.endsWith('/profile')) return response({ profile: payload });
      if (url.endsWith('/training'))
        return response({ summary: null, plans: [], coachingAvailable: true });
      if (url.endsWith('/coaching')) {
        coachingReads++;
        return coachingReply(null);
      }
      if (url.endsWith('/coaching/consent')) {
        consent++;
        return {
          ok: false,
          status: 409,
          json: async () => ({ code: 'coaching_existing_draft' }),
        };
      }
      if (url.endsWith('/coaching/commands')) paid++;
      if (url.endsWith('/onboarding')) return response(guided);
      throw Error('Unexpected path');
    };
    const screen = await mount();
    try {
      if (local) {
        assert.match(text(screen), /Before we begin/);
        assert.equal(coachingReads, 0);
        assert.equal((await privateDrafts.read(userId)).text, 'Existing answer');
      } else {
        await act(async () =>
          input(screen, 'Message to coach').props.onChangeText('Keep this prompt.'),
        );
        await act(async () => {
          press(screen, 'Allow sharing & send');
          await flush();
        });
        assert.equal(consent, 1);
        assert.equal(paid, 0);
        await act(async () => press(screen, 'Resume guided setup'));
        assert.match(text(screen), /Before we begin/);
        assert.equal((await privateCoachingDrafts.read(userId)).text, 'Keep this prompt.');
      }
    } finally {
      await act(async () => screen.unmount());
    }
  }
});
