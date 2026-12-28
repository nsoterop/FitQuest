import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { TrainingScreen, flush, input, press } from './flowSetup.mjs';

export const onboardingFixture = () => ({
  id: 'aaaaaaaa-1111-4111-8111-111111111111',
  revision: 0,
  state: 'collecting',
  confirmedRevision: null,
  context: {
    items: [
      {
        id: 'i1',
        topic: 'Goal',
        value: 'Coordination',
        origin: 'user_report',
        review: 'unreviewed',
        source: 'm1',
        quote: 'Coordination',
        supersedes: null,
        recordedAt: '2026-10-02T12:00:00Z',
      },
    ],
    skipped: [],
    readiness: 'needs_clarification',
    limitations: ['Current activity unknown'],
  },
  turns: [],
  profileChanged: false,
  generationEnabled: false,
  opening: 'What would you like to improve?',
  disclosure: 'Provisional retention details.',
  disclosureVersion: 'onboarding-planning-v2',
});

export const deletionReceipt = (id) => ({
  id,
  deleted: true,
  message:
    'Onboarding finished. This conversation and its understanding have been deleted. Your profile is unchanged.',
});

export const grantedPlanningConsent = () => ({
  version: 'openai-workout-nutrition-v1',
  scope: 'weekly-workout-nutrition-profile',
  granted: true,
  revision: 1,
  updatedAt: '2026-10-04T12:00:00Z',
});

export const trainingState = () => ({
  consent: grantedPlanningConsent(),
  summary: {
    revision: 1,
    timeZone: 'America/New_York',
    document: ['goals', 'availability', 'equipment', 'experience', 'limitations'].map(
      (category) => ({
        category,
        text: `Synthetic ${category}`,
        origin: category === 'limitations' ? 'unknown' : 'user_report',
      }),
    ),
  },
  plans: [
    {
      id: 'cccccccc-1111-4111-8111-111111111111',
      summaryRevision: 1,
      timeZone: 'America/New_York',
      dates: Array.from({ length: 7 }, (_, i) => `2026-10-${String(4 + i).padStart(2, '0')}`),
      catalogVersion: 'fitquest-2026-10-03-v1',
      outline: null,
      days: [],
      jobs: [],
    },
  ],
});

export function trainingServer(initial = trainingState()) {
  let saved = initial;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({
      url,
      method: options.method,
      body: options.body ? JSON.parse(options.body) : null,
    });
    if (url.endsWith('/training/summary')) {
      const b = JSON.parse(options.body);
      saved = {
        ...saved,
        summary: {
          revision: saved.summary.revision + 1,
          timeZone: b.timeZone,
          document: b.document,
        },
      };
    }
    if (url.endsWith('/training/generate')) {
      const b = JSON.parse(options.body);
      const p = saved.plans[0];
      if (b.target === 'week') {
        p.outline ??= {
          days: p.dates.map((date) => ({ date, sessions: [] })),
          coverage: [],
        };
        p.jobs = [
          {
            target: 'week',
            status: 'completed',
            error: null,
            attemptId: 'week-attempt',
          },
        ];
        for (const date of p.dates)
          if (!p.days.some((d) => d.date === date))
            p.days.push({
              date,
              detail: {
                date,
                coverage: [],
                sessions: [],
                activities: {},
                catalogVersion: p.catalogVersion,
              },
            });
      } else
        p.days.push({
          date: b.target,
          detail: {
            date: b.target,
            coverage: [],
            sessions: [],
            activities: {},
            catalogVersion: p.catalogVersion,
          },
        });
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  return {
    requests,
    get saved() {
      return saved;
    },
  };
}

export async function mountTraining(extra = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(TrainingScreen, {
        initialTab: 'week',
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        ...extra,
      }),
    );
    await flush();
  });
  return screen;
}

export const hasTrainingAccess = (screen) =>
  screen.root
    .findAllByType('Pressable')
    .some((n) => n.props.accessibilityRole === 'tab' && n.props.accessibilityLabel === 'Nutrition');

export function overviewUiState() {
  const s = reviewUiState(),
    p = s.plans[0];
  p.outlineFirst = true;
  p.confirmedOutlineRevision = null;
  p.outline.days[0].sessions[0] = {
    focus: 'Easy walking',
    activityIds: [],
    timing: 'morning',
    estimatedMinutes: 12,
  };
  p.days = [];
  p.jobs = [
    {
      target: 'outline',
      status: 'completed',
      error: null,
      attemptId: 'outline-attempt',
    },
  ];
  return s;
}

export function reviewUiState() {
  const s = trainingState(),
    p = s.plans[0];
  p.reviewState = 'draft';
  p.planRevision = 1;
  p.reviewNote = null;
  p.reviewQuestion = null;
  p.outline = {
    days: p.dates.map((date, i) => ({
      date,
      sessions: i === 0 ? [{ focus: 'Easy walking', activityIds: ['FQ-ACT-00148'] }] : [],
    })),
    coverage: [],
  };
  p.days = p.dates.map((date, i) => ({
    date,
    detail: {
      date,
      coverage: [],
      catalogVersion: p.catalogVersion,
      activities:
        i === 0
          ? {
              'FQ-ACT-00148': {
                name: 'Outdoor walking',
                instructions: 'Synthetic hidden instructions',
              },
            }
          : {},
      sessions:
        i === 0
          ? [
              {
                timing: 'morning',
                estimatedMinutes: 12,
                intervals: [],
                activities: [
                  {
                    id: 'FQ-ACT-00148',
                    phase: 'main',
                    sets: 1,
                    measure: 'seconds',
                    amount: 600,
                    effort: 'easy',
                    restSeconds: 0,
                    load: 'none',
                    loadKg: null,
                    side: 'both',
                  },
                ],
              },
            ]
          : [],
    },
  }));
  p.jobs = [
    {
      target: 'week',
      status: 'completed',
      error: null,
      attemptId: 'initial-week',
    },
  ];
  return s;
}

export const fixedQuestions = [
  'What would you like to achieve with your training?',
  'What does your current activity or training look like?',
  'What equipment and training facilities do you have access to?',
  "What would you like your training schedule to look like—days available, time per session, and whether you're open to multiple sessions per day? You can leave the arrangement up to the coach.",
  'Are there any injuries, pain, medical restrictions or other limitations your plan should account for? “None” is fine.',
];

export const fixedFixture = () => ({
  ...onboardingFixture(),
  intakeQuestions: fixedQuestions,
  context: {
    ...onboardingFixture().context,
    items: [],
    intake: { version: 1, answers: [] },
  },
});

export const { foodWeek } = await import('../../backend/src/shared/foodContract.ts');

export const foodDay = '2026-10-04';

export function emptyFood() {
  return { dates: foodWeek(foodDay), today: foodDay, entries: [], days: [] };
}

export async function batchDocumentState(kind = 'draft') {
  const { documentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const saved = trainingState(),
    p = saved.plans[0];
  p.dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`);
  const document = documentFixture(p.dates);
  Object.assign(p, {
    schemaVersion: 'document-week-v1',
    outlineFirst: false,
    reviewState: kind === 'accepted' ? 'accepted' : 'draft',
    planRevision: kind === 'history' ? 2 : 1,
    completeReady: true,
    documentPlan: kind === 'accepted' ? document : null,
    documentOverview: documentOverview(document),
    acceptedAt: kind === 'accepted' ? '2026-10-05T12:00:00Z' : null,
  });
  saved.onboarded = kind === 'accepted' || kind === 'history';
  if (kind === 'history') {
    p.acceptedDocument = {
      revision: 1,
      acceptedAt: '2026-10-05T12:00:00Z',
      plan: structuredClone(document),
    };
    p.documentOverview.days[0].sessions[0].title = 'New draft session';
  }
  return { saved, document };
}

export const { JournalScreen } = await import('../src/features/journal/JournalScreen.tsx');

export function journalFixture() {
  const names = ['Dumbbell squat', 'Push-up', 'Easy walk'],
    modes = ['weighted_reps', 'reps', 'completion'];
  const rows = names.map((name, i) => ({
    id: randomUUID(),
    name,
    mode: modes[i],
    groups: [
      {
        id: randomUUID(),
        weight: null,
        sets: null,
        reps: null,
        unit: 'lb',
        removed: false,
      },
    ],
    completed: null,
    removed: false,
  }));
  return {
    id: randomUUID(),
    revision: 1,
    createdAt: '2026-10-04T12:00:00Z',
    updatedAt: '2026-10-04T12:00:00Z',
    snapshot: {
      source: {
        planId: randomUUID(),
        revision: 1,
        date: foodDay,
        sessionIndex: 1,
      },
      schemaVersion: 'document-week-v4',
      acceptedAt: '2026-10-04T10:00:00Z',
      timeZone: 'UTC',
      session: { title: 'Practice' },
      fingerprint: 'synthetic',
      workoutMarkdown: null,
      exercises: rows.map((r, i) => ({
        id: r.id,
        position: i,
        name: r.name,
        prescription: [
          '3 × 8 at 40 lb; rest 90 seconds.',
          '2 × 6 reps; rest 45 seconds.',
          'Walk for 20 minutes.',
        ][i],
        mode: r.mode,
      })),
    },
    document: {
      version: 1,
      title: 'Practice',
      performedDate: foodDay,
      timeZone: 'UTC',
      outcome: 'in_progress',
      results: rows,
      notes: '',
    },
  };
}

export function journalServer(j) {
  let current = structuredClone(j),
    lost = false,
    receipts = new Map(),
    commands = [];
  globalThis.fetch = async (url, options) => {
    assert(String(url).includes('/workout-journal'));
    if (options.method === 'POST') {
      const cmd = JSON.parse(options.body);
      commands.push(cmd);
      if (receipts.has(cmd.operationId))
        return { status: 200, json: async () => receipts.get(cmd.operationId) };
      if (cmd.expectedRevision !== current.revision)
        return { status: 409, json: async () => ({ code: 'journal_changed' }) };
      current = {
        ...current,
        revision: current.revision + 1,
        document: structuredClone(cmd.document),
      };
      const receipt = {
        id: cmd.operationId,
        journalId: current.id,
        revision: current.revision,
      };
      receipts.set(cmd.operationId, receipt);
      if (lost) {
        lost = false;
        throw Error('response lost');
      }
      return { status: 200, json: async () => receipt };
    }
    return { status: 200, json: async () => structuredClone(current) };
  };
  return {
    commands,
    get current() {
      return current;
    },
    lose() {
      lost = true;
    },
    advance() {
      current.revision++;
    },
  };
}

export async function journalEdit(screen, label, value) {
  await act(async () => {
    input(screen, label).props.onChangeText(value);
    await flush();
  });
}

export const { privateWeightDrafts } = await import('../src/features/weight/weightStorage.ts');

export async function weightPress(screen, label) {
  await act(async () => {
    press(screen, label);
    await flush();
    await flush();
  });
}

export const coachingReply = (draft) => ({
  ok: true,
  status: 200,
  json: async () => structuredClone({ draft }),
});

export const draftForCoaching = () => ({
  revision: 1,
  sharing: true,
  messages: [],
  proposedPlan: null,
  week: null,
  starts: ['2026-09-28', '2026-10-05'],
  savedPlanId: null,
  receipts: [],
});
