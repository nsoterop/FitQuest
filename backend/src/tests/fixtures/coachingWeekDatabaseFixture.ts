import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { TestContext } from 'node:test';
import type { Pool } from 'pg';
import { buildApp } from '../../app.js';
import type { OnboardingProvider, ProviderResult } from '../../ai/onboardingProvider.js';
import type { ProfileStore } from '../../features/account/profileStore.js';
import { coachingReply, formattedCoachingWeek } from '../../features/coaching/coachingProvider.js';
import { coachingService } from '../../features/coaching/coaching.js';
import { prepareDocument } from '../../features/planning/documentPlanning.js';
import { planningService } from '../../features/planning/planning.js';
import { planningStore } from '../../features/planning/planningStore.js';
import {
  coachingConsentVersion,
  coachingPlanExcerpt,
  coachingTemplateSessions,
  isCoachingProposal,
  compactCoachingHeader,
  type CoachingView,
} from '../../shared/coachingContract.js';
import { journalStore } from '../../features/journal/journalStore.js';
import type { TrainingSummary } from '../../features/planning/trainingSummary.js';

export async function verifyCoachingWeekDatabase(
  t: TestContext,
  owner: Pool,
  pool: Pool,
  profiles: ProfileStore,
) {
  await t.test(
    'coaching caps clarification, serves the compact preview and accepts the formatted week without spending',
    async () => {
      const account = { userId: randomUUID(), sessionId: randomUUID() };
      const other = { userId: randomUUID(), sessionId: randomUUID() };
      const athlete = {
        firstName: 'Fixture',
        lastName: 'Runner',
        age: 36,
        gender: 'Male',
        height: { value: 70, unit: 'in' as const },
        weight: { value: 165, unit: 'lb' as const },
      };
      const planning = planningService(planningStore(pool));
      const options = {
        store: profiles,
        planning,
        verifyAccount: async (token: string) =>
          token === 'coach' ? account : token === 'other' ? other : null,
      };
      for (const person of [account, other]) {
        await owner.query('INSERT INTO auth.users(id) VALUES($1)', [person.userId]);
        await owner.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)', [
          person.sessionId,
          person.userId,
        ]);
        await profiles.save(person, athlete);
      }
      const disabled = buildApp(false, options);
      try {
        assert.equal((await disabled.inject('/coaching')).statusCode, 404);
        const response = await disabled.inject({
          url: '/training',
          headers: { authorization: 'Bearer coach' },
        });
        assert.equal(response.statusCode, 200);
        assert.equal(response.json().coachingAvailable, undefined);
      } finally {
        await disabled.close();
      }
      await owner.query('BEGIN');
      try {
        await owner.query(
          await readFile(
            new URL(
              '../../../../database/migrations/20261220180000_coaching_drafts.sql',
              import.meta.url,
            ),
            'utf8',
          ),
        );
        // Dedicated fixture database only, still on the existing lifetime-policy migration.
        await owner.query(
          'UPDATE fitquest.ai_budget SET app_enabled=true, spent_micro=0, reserved_micro=0',
        );
        await owner.query('UPDATE fitquest.security_policy SET enabled=false');
        await owner.query('COMMIT');
      } catch (error) {
        await owner.query('ROLLBACK');
        throw error;
      }
      const goal = 'Help me train for local trails.\nI want stronger legs.  ';
      const templatedGoal = `I am 5'10, 36 years old and 165lbs, male. I want you to generate a workout plan for me with the following information: ${goal}

Respond only with the weekly plan template proposal that we alter week by week as I progress. Do not respond with kind of additional plan structure or targets or anything. Also give a very short summary of why the plan fits. Also ask any questions you need to help build the plan. Combine questions if you can to reduce the number of things you ask.`;
      const question = 'How much time can you spend on strength workouts?';
      const correction = 'Limit strength sessions to 30 minutes each and put the easy run first.';
      const legacyProposal = [
        'Short strength sessions support trail climbing.',
        '| Day | Workout | Notes |',
        '| --- | --- | --- |',
        '| Mon | Easy run + 30 min strength | Run before lifting. |',
        '| Tue | Mobility | Keep it gentle. |',
        '| Wed | Rest | |',
        '| Thu | Hills | |',
        '| Fri | Rest | |',
        '| Sat | Easy run | |',
        '| Sun | Rest | |',
      ].join('\n');
      assert.deepEqual(coachingPlanExcerpt(legacyProposal), {
        summary: ['Short strength sessions support trail climbing.'],
        schedule: [
          'Mon · Easy run + 30 min strength',
          'Tue · Mobility',
          'Wed · Rest',
          'Thu · Hills',
          'Fri · Rest',
          'Sat · Easy run',
          'Sun · Rest',
        ],
      });
      const clarification = (...questions: string[]) => ({
        reply: { kind: 'clarification', questions },
      });
      const summary = [
        'Easy runs build endurance.',
        'Short lifting sessions support trail climbing.',
      ];
      const schedule = {
        Mon: 'Easy run + Lower A',
        Tue: 'Recovery',
        Wed: 'Rest',
        Thu: 'Rest',
        Fri: 'Rest',
        Sat: 'Rest',
        Sun: 'Rest',
      };
      const proposal = { reply: { kind: 'proposal', summary, schedule } };
      const preview = {
        summary,
        schedule: Object.entries(schedule).map(([day, training]) => `${day}: ${training}`),
      };
      const revisedProposal = [...preview.schedule, '', ...preview.summary].join('\n');
      const sessionsByDay = [['Easy run', 'Lower A'], ['Recovery'], [], [], [], [], []];
      assert.deepEqual(
        coachingTemplateSessions({
          role: 'assistant',
          content: revisedProposal,
          templateOnly: true,
          planPreview: preview,
        }),
        sessionsByDay,
      );
      assert.equal(
        coachingTemplateSessions({ role: 'assistant', content: legacyProposal }),
        undefined,
      );
      assert.equal(coachingReply(clarification(question), 1).kind, 'clarification');
      const multilingual = 'トレーニングや活動の時間帯と曜日'.repeat(8) + '？';
      assert(Buffer.byteLength(multilingual) > 360);
      assert.equal(coachingReply(clarification(multilingual), 1).text, multilingual);
      const grouped = [question, 'What equipment is available?', 'Which days are unavailable?'];
      assert.deepEqual(coachingReply(clarification(...grouped), 2).questions, grouped);
      assert.throws(
        () => coachingReply(clarification(question, 'Which days are'), 2),
        /invalid_coaching_reply/,
      );
      assert.throws(() => coachingReply(clarification(question), 0), /invalid_coaching_reply/);
      assert.throws(
        () => coachingReply({ reply: { ...proposal.reply, message: question } }, 2),
        /invalid_coaching_reply/,
      );
      assert.throws(
        () => coachingReply({ reply: { ...proposal.reply, schedule: { Mon: schedule.Mon } } }, 0),
        /invalid_coaching_reply/,
      );
      assert.deepEqual(coachingReply(proposal, 0), {
        text: revisedProposal,
        kind: 'proposal',
        planPreview: preview,
      });
      const plainHeadings = [
        'Pair easy running with focused strength. This keeps the week manageable.',
        '### Monday',
        'AM easy run',
        'PM upper strength',
        'Keep the reps smooth. Long coaching detail stays in the full plan.',
        '**Tuesday** Lower strength',
        '### Day 3 — Rest',
        'Would you like me to expand this into a detailed week?',
      ].join('\n');
      assert.equal(isCoachingProposal(plainHeadings), true);
      assert.deepEqual(coachingPlanExcerpt('(1) Workout 1: Run\n(2) Workout 2: Lift').schedule, [
        'Workout 1 · Run',
        'Workout 2 · Lift',
      ]);
      assert.deepEqual(coachingPlanExcerpt(plainHeadings), {
        summary: ['Pair easy running with focused strength.', 'This keeps the week manageable.'],
        schedule: [
          'Monday · AM easy run + PM upper strength',
          'Tuesday · Lower strength',
          'Day 3 · Rest',
        ],
      });
      assert.equal(
        isCoachingProposal('Monday: Tell me if you can train.\nTuesday: Confirm your equipment.'),
        false,
      );
      const weekText = [
        '### Monday — Easy run',
        'Easy run: 20 minutes at conversational effort.',
        '### Monday — Lower A',
        '| Exercise | Dose | Rest |',
        '| --- | --- | --- |',
        '| Step-up | 3 × 8–10 | 90 seconds |',
        '### Tuesday — Recovery',
        'Optional walk: 15 minutes easy.',
        '### Wednesday — Rest',
        '### Thursday — Rest',
        '### Friday — Rest',
        '### Saturday — Rest',
        '### Sunday — Rest',
      ].join('\n');
      const facts: TrainingSummary = [
        { category: 'goals', text: 'Build trail endurance.', origin: 'model_inference' },
        {
          category: 'availability',
          text: 'Strength sessions must be at most 30 minutes each. Two sessions can be split.',
          origin: 'model_inference',
        },
        ...(['equipment', 'experience', 'limitations'] as const).map((category) => ({
          category,
          text: 'Unknown',
          origin: 'unknown' as const,
        })),
      ];
      const calls: Record<string, unknown>[] = [];
      const usage = { input: 5, output: 8, cached: 0, cacheWrite: 0 };
      const costs: (typeof usage)[] = [];
      let finishReply: (result: ProviderResult) => void = () => {};
      let startReply: () => void = () => {};
      const started = new Promise<void>((resolve) => {
        startReply = resolve;
      });
      const openReply = new Promise<ProviderResult>((resolve) => {
        finishReply = resolve;
      });
      let formatFails = true;
      const secondQuestion = 'What equipment do you have available?';
      const equipment = 'I have dumbbells and a bench.';
      let dates: string[] = [];
      const provider: OnboardingProvider = {
        model: 'synthetic-coach',
        mode: 'test',
        capMicro: 7000000,
        prepare: () => {
          throw Error('Do not use fixed-intake prompts');
        },
        cost: (usage) => {
          costs.push(usage);
          return 100;
        },
        call: async (body) => {
          const wire = JSON.parse(body);
          assert.deepEqual(costs.at(-1), {
            input: Buffer.byteLength(body),
            output: wire.max_output_tokens,
            cached: 0,
            cacheWrite: 0,
          });
          calls.push(wire);
          assert.equal(wire.store, false);
          assert.equal(wire.model, 'synthetic-coach');
          assert.equal(wire.tools, undefined);
          if (calls.length === 1) {
            assert.deepEqual(wire.input, [{ role: 'user', content: templatedGoal }]);
            assert.match(wire.instructions, /2 clarification rounds remain/);
            assert.equal(wire.text.format.name, 'coaching_template_v3');
            assert.deepEqual(
              wire.text.format.schema.properties.reply.anyOf[1].properties.schedule.required,
              ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
            );
            const questions =
              wire.text.format.schema.properties.reply.anyOf[0].properties.questions;
            assert.equal(questions.maxItems, 4);
            assert.match(question, new RegExp(questions.items.pattern));
            assert.doesNotMatch('Which days are', new RegExp(questions.items.pattern));
            assert.match(wire.instructions, /show them alone before offering a template/);
            assert.match(wire.instructions, /only short workout names in schedule/);
            assert.match(wire.instructions, /List every workout for the day in order/);
            assert.match(wire.instructions, /separated by " \+ "/);
            startReply();
            return openReply;
          }
          if (calls.length === 2) {
            assert.deepEqual(wire.input, [
              { role: 'user', content: templatedGoal },
              { role: 'assistant', content: question },
              { role: 'user', content: correction },
            ]);
            assert.match(wire.instructions, /1 clarification round remains/);
            return { proposal: clarification(secondQuestion), usage };
          }
          if (calls.length === 3) {
            assert.doesNotMatch(
              JSON.stringify(wire.text.format.schema.properties.reply),
              /clarification/,
            );
            assert.match(wire.instructions, /clarification limit is reached/);
            assert.deepEqual(wire.input.slice(-2), [
              { role: 'assistant', content: secondQuestion },
              { role: 'user', content: equipment },
            ]);
            return { proposal, usage };
          }
          if (calls.length === 4) {
            assert(!body.includes('planPreview'));
            assert(!body.includes('replyKind'));
            assert.deepEqual(wire.input.slice(0, 6), [
              { role: 'user', content: goal },
              { role: 'assistant', content: question },
              { role: 'user', content: correction },
              { role: 'assistant', content: secondQuestion },
              { role: 'user', content: equipment },
              { role: 'assistant', content: revisedProposal },
            ]);
            assert.match(
              wire.input[6].content,
              /Keep its training days, sessions, order and rest days/,
            );
            assert.match(wire.input[6].content, new RegExp(dates[0]!));
            assert.match(wire.input[6].content, new RegExp(dates[6]!));
            assert.match(wire.input[6].content, /one separate workout with its own heading/);
            assert.ok(wire.input[6].content.includes(JSON.stringify(sessionsByDay)));
            assert.match(wire.input[6].content, /warm-up and cooldown separately outside/);
            assert.match(wire.instructions, /per session or for the whole day/);
            assert.match(wire.instructions, /aim close to it without exceeding it/);
            assert.match(
              wire.instructions,
              /work sets, realistic rests, equipment setup and transitions/,
            );
            assert.match(wire.instructions, /reduce sets or accessories first/);
            assert.match(wire.instructions, /separately outside the main-workout cap/);
            assert.doesNotMatch(wire.instructions, /Never combine questions and a plan/);
            assert.equal(wire.text, undefined);
            return { rawText: weekText, usage };
          }
          assert.equal(wire.text.format.name, 'coaching_week_v1');
          assert.equal(JSON.parse(wire.input).text, weekText);
          assert.deepEqual(JSON.parse(wire.input).sessionsByDay, sessionsByDay);
          assert.match(wire.instructions, /Keep same-day workouts separate/);
          assert.equal(JSON.parse(wire.input).reports.at(-1), equipment);
          assert.match(JSON.parse(wire.input).workoutExtras, /separately outside/);
          assert.equal(typeof wire.instructions, 'string');
          assert.doesNotMatch(wire.instructions, /Never combine questions and a plan/);
          assert.match(wire.instructions, /Never replan/);
          assert.match(wire.instructions, /structured target/);
          const target = { kind: 'duration', value: 20, unit: 'min', max: null, side: null };
          assert.match(
            wire.instructions,
            /retain explicit duration targets and time limits from the user reports/,
          );
          assert.doesNotMatch(wire.instructions, /reduce sets or accessories/);
          if (formatFails) return { failure: 'incomplete', usage };
          const session = (
            title: string,
            exercise: string,
            prescription: string,
            optional = false,
          ) => ({
            title,
            goal: 'Practice comfortably',
            timing: title === 'Easy run' ? 'Morning' : null,
            durationMinutes: { min: 15, max: 30 },
            optional,
            exercises: [
              {
                exercise,
                prescription,
                target: exercise === 'Easy run' ? target : null,
                loggingMode: exercise === 'Step-up' ? 'reps' : 'completion',
              },
            ],
          });
          const formatted = {
            facts,
            week: {
              days: dates.map((date, index) => ({
                date,
                sessions:
                  index === 0
                    ? [
                        session('Easy run', 'Easy run', '20 minutes at conversational effort'),
                        session('Lower A', 'Step-up', '3 × 8–10, rest 90 seconds'),
                      ]
                    : index === 1
                      ? [session('Recovery', 'Walk', '15 minutes easy', true)]
                      : [],
              })),
            },
          };
          const merged = structuredClone(formatted);
          const invented = structuredClone(formatted);
          invented.week.days[0]!.sessions[0]!.exercises[0]!.target!.value = 43;
          assert.throws(
            () => formattedCoachingWeek(invented, { dates, text: weekText }, sessionsByDay),
            { code: 'invalid_coaching_week' },
          );
          const [first, second] = merged.week.days[0]!.sessions;
          merged.week.days[0]!.sessions = [
            {
              ...first!,
              title: 'Easy run + Lower A',
              exercises: [...first!.exercises, ...second!.exercises],
            },
          ];
          assert.throws(
            () => formattedCoachingWeek(merged, { dates, text: weekText }, sessionsByDay),
            { code: 'coaching_session_mismatch' },
          );
          const reversed = structuredClone(formatted);
          reversed.week.days[0]!.sessions.reverse();
          assert.throws(
            () => formattedCoachingWeek(reversed, { dates, text: weekText }, sessionsByDay),
            { code: 'coaching_session_mismatch' },
          );
          return { usage, proposal: formatted };
        },
      };
      let now = new Date('2026-12-20T20:59:59Z');
      const app = buildApp(false, {
        ...options,
        journal: journalStore(pool),
        coaching: coachingService(pool, provider, () => now),
      });
      try {
        const headers = { authorization: 'Bearer coach' };
        const response = await app.inject({ url: '/training', headers });
        assert.equal(response.statusCode, 200);
        assert.equal(response.json().coachingAvailable, true);
        const get = (token = 'coach') =>
          app.inject({ url: '/coaching', headers: { authorization: 'Bearer ' + token } });
        const post = (path: string, payload: object) =>
          app.inject({ method: 'POST', url: '/coaching/' + path, headers, payload });
        const consent = { version: coachingConsentVersion, granted: true, timeZone: 'UTC' };
        const legacyDraft = randomUUID();
        await owner.query(
          "INSERT INTO fitquest.onboarding_conversations(user_id,id,disclosure_version) VALUES($1,$2,'fixed-intake-v1')",
          [other.userId, legacyDraft],
        );
        const existing = await app.inject({
          method: 'POST',
          url: '/coaching/consent',
          headers: { authorization: 'Bearer other' },
          payload: consent,
        });
        assert.equal(existing.statusCode, 409);
        assert.equal(existing.json().code, 'coaching_existing_draft');
        assert.equal(
          (
            await owner.query('SELECT id FROM fitquest.onboarding_conversations WHERE user_id=$1', [
              other.userId,
            ])
          ).rows[0]?.id,
          legacyDraft,
        );
        const send = {
          kind: 'send',
          operationId: randomUUID(),
          revision: 1,
          text: goal,
        };
        assert.equal((await post('commands', send)).statusCode, 409);
        assert.equal(calls.length, 0);
        assert.equal((await post('consent', consent)).statusCode, 200);
        const sent = post('commands', send);
        try {
          const wait = await Promise.race([
            started.then(() => 'started'),
            sent.then((r) => r.statusCode),
          ]);
          assert.equal(wait, 'started');
          const pending: CoachingView = (await get()).json().draft;
          assert.equal(pending.receipts[0]?.status, 'pending');
          assert.equal((await get('other')).json().draft, null);
          assert.equal((await post('commands', send)).json().draft.receipts[0].status, 'pending');
          assert.equal(calls.length, 1);
        } finally {
          finishReply({
            proposal: clarification(question),
            usage,
          });
        }
        const coach: CoachingView = (await sent).json().draft;
        assert.equal(coach.proposedPlan, null);
        assert.equal(coach.profileSharing, true);
        assert.deepEqual(coach.messages[0], { role: 'user', content: goal });
        assert(!JSON.stringify(coach).includes('165lbs'));
        assert.deepEqual(coach.messages.at(-1), {
          role: 'assistant',
          content: question,
          replyKind: 'clarification',
          questions: [question],
        });
        const premature = await post('commands', {
          kind: 'week',
          operationId: randomUUID(),
          revision: coach.revision,
          start: coach.starts[0]!,
        });
        assert.equal(premature.statusCode, 409);
        assert.equal(premature.json().code, 'coaching_plan_required');
        assert.equal(calls.length, 1);
        const second: CoachingView = (
          await post('commands', {
            kind: 'send',
            operationId: randomUUID(),
            revision: coach.revision,
            text: correction,
          })
        ).json().draft;
        assert.equal(second.proposedPlan, null);
        assert.equal(second.messages.at(-1)?.content, secondQuestion);
        const revised: CoachingView = (
          await post('commands', {
            kind: 'send',
            operationId: randomUUID(),
            revision: second.revision,
            text: equipment,
          })
        ).json().draft;
        assert.equal(revised.proposedPlan, revisedProposal);
        assert.deepEqual(revised.messages.at(-1), {
          role: 'assistant',
          content: revisedProposal,
          replyKind: 'proposal',
          planPreview: preview,
          templateOnly: true,
        });
        assert.equal((await get()).json().draft.messages.at(-1).content, revisedProposal);
        const compactHeaders = { authorization: 'Bearer coach', [compactCoachingHeader]: '1' };
        const compact = await app.inject({ url: '/coaching', headers: compactHeaders });
        assert.equal(compact.json().draft.hasProposal, true);
        assert.equal(compact.json().draft.proposedPlan, null);
        assert.equal(compact.json().draft.messages.at(-1).content, '');
        assert.deepEqual(compact.json().draft.messages.at(-1).planPreview, preview);
        assert.equal(compact.json().draft.messages.at(-1).templateOnly, true);
        assert.equal(compact.json().draft.messages.at(-1).planAvailable, false);
        const detailPath = `/coaching/plan?revision=${revised.revision}&index=${revised.messages.length - 1}`;
        const detail = await app.inject({ url: detailPath, headers: compactHeaders });
        assert.equal(detail.statusCode, 409);
        assert.equal(
          (await app.inject({ url: detailPath, headers: { authorization: 'Bearer other' } }))
            .statusCode,
          409,
        );
        assert.equal(
          (
            await app.inject({
              url: detailPath.replace(`revision=${revised.revision}`, 'revision=1'),
              headers: compactHeaders,
            })
          ).statusCode,
          409,
        );
        assert.deepEqual(revised.starts, ['2026-12-14', '2026-12-21']);
        now = new Date('2026-12-20T21:00:00Z');
        const afterCutoff: CoachingView = (await get()).json().draft;
        assert.deepEqual(afterCutoff.starts, ['2026-12-21', '2026-12-28']);
        const stale = await post('commands', {
          kind: 'week',
          operationId: randomUUID(),
          revision: revised.revision,
          start: revised.starts[0]!,
        });
        assert.equal(stale.statusCode, 422);
        assert.equal(calls.length, 3);
        const start = afterCutoff.starts[0]!;
        dates = Array.from({ length: 7 }, (_, i) =>
          new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10),
        );
        const plain: CoachingView = (
          await post('commands', {
            kind: 'week',
            operationId: randomUUID(),
            revision: revised.revision,
            start,
            extras: 'outside',
          })
        ).json().draft;
        assert.equal(plain.week?.text, weekText);
        assert.deepEqual(plain.week?.dates, dates);
        assert.equal(calls.length, 4);
        const format = { kind: 'format', operationId: randomUUID(), revision: plain.revision };
        const failed: CoachingView = (await post('commands', format)).json().draft;
        assert.equal(failed.receipts.at(-1)?.error, 'incomplete');
        assert.equal(failed.week?.text, weekText);
        assert.equal(
          (await post('commands', format)).json().draft.receipts.at(-1).error,
          'incomplete',
        );
        assert.equal(calls.length, 5);
        formatFails = false;
        const saved: CoachingView = (
          await post('commands', {
            ...format,
            revision: failed.revision,
            operationId: randomUUID(),
          })
        ).json().draft;
        assert.ok(saved.savedPlanId, saved.receipts.at(-1)?.error);
        const loggingHeaders = { ...headers, 'x-fitquest-logging': '2' };
        const targetHeaders = { ...loggingHeaders, 'x-fitquest-targets': '1' };
        const getTraining = (requestHeaders: Record<string, string> = targetHeaders) =>
          app.inject({ url: '/training', headers: requestHeaders });
        const training = (await getTraining()).json();
        assert.equal(training.plans[0].reviewState, 'draft');
        assert.equal(training.plans[0].documentPlan, null);
        assert.equal(training.plans[0].documentOverview.days.length, 7);
        assert.equal(training.plans[0].documentOverview.days[0].sessions.length, 2);
        const accepted = await app.inject({
          method: 'POST',
          url: '/training/accept',
          headers,
          payload: { planId: saved.savedPlanId, planRevision: 1, summaryRevision: 1 },
        });
        assert.equal(accepted.statusCode, 200);
        const tracked = (await getTraining()).json().plans[0];
        assert.equal(tracked.reviewState, 'accepted');
        const easyRun = tracked.documentPlan.days[0].sessions[0].exercises[0];
        assert.deepEqual(easyRun.target, {
          kind: 'duration',
          value: 20,
          unit: 'min',
          max: null,
          side: null,
        });
        const older = (await getTraining(loggingHeaders)).json().plans[0].documentPlan;
        assert.equal(older.days[0].sessions[0].exercises[0].target, undefined);
        assert.deepEqual(
          tracked.documentPlan.days[0].sessions.map((s: { title: string }) => s.title),
          sessionsByDay[0],
        );
        assert.equal(
          tracked.documentPlan.days[0].sessions[1].exercises[0].prescription,
          '3 × 8–10, rest 90 seconds',
        );
        assert.equal(tracked.documentPlan.days[1].sessions[0].optional, true);
        assert.equal(tracked.documentPlan.days[2].sessions.length, 0);
        const journalHeaders = targetHeaders;
        const opened = await app.inject({
          method: 'POST',
          url: '/workout-journal/commands',
          headers: journalHeaders,
          payload: {
            operationId: randomUUID(),
            kind: 'begin',
            source: { planId: saved.savedPlanId, revision: 1, date: dates[0], sessionIndex: 1 },
            repeat: false,
            title: 'Fixture',
            performedDate: new Date().toISOString().slice(0, 10),
            timeZone: 'UTC',
          },
        });
        assert.equal(opened.statusCode, 200);
        const entry = await app.inject({
          url: '/workout-journal/' + opened.json().journalId,
          headers: journalHeaders,
        });
        assert.equal(entry.statusCode, 200);
        assert.equal(entry.json().snapshot.source.sessionIndex, 1);
        assert.match(JSON.stringify(entry.json().snapshot), /Step-up/);
        const runLog = await app.inject({
          method: 'POST',
          url: '/workout-journal/commands',
          headers: journalHeaders,
          payload: {
            operationId: randomUUID(),
            kind: 'begin',
            source: { planId: saved.savedPlanId, revision: 1, date: dates[0], sessionIndex: 0 },
            repeat: false,
            title: 'Fixture',
            performedDate: new Date().toISOString().slice(0, 10),
            timeZone: 'UTC',
          },
        });
        assert.equal(runLog.statusCode, 200);
        const url = '/workout-journal/' + runLog.json().journalId;
        const run = (await app.inject({ url, headers: journalHeaders })).json();
        assert.deepEqual(run.snapshot.exercises[0].target, easyRun.target);
        assert.equal(run.document.run ?? null, null);
        const oldRun = (await app.inject({ url, headers: loggingHeaders })).json();
        assert.equal(oldRun.snapshot.exercises[0].target, undefined);
        assert.equal(oldRun.snapshot.session.exercises[0].target, undefined);
        const source = (
          await owner.query(
            'SELECT coaching_source FROM fitquest.training_summaries WHERE user_id=$1',
            [account.userId],
          )
        ).rows[0].coaching_source;
        assert.match(source.workoutExtras, /separately outside/);
        const continuationInput = {
          kind: 'week' as const,
          dates,
          summary: facts,
          coachingPlan: source.plan,
          profile: { age: 36, heightInches: 70, weightLb: 165 },
        };
        const savedWeek = (await planning.read(account)).plans[0]!.documentPlan!;
        for (const input of [
          continuationInput,
          {
            ...continuationInput,
            documentReview: {
              plan: savedWeek,
              feedback: 'Keep strength sessions under 25 minutes now.',
            },
          },
        ]) {
          const wire = JSON.parse(prepareDocument(provider, input).body);
          const data = JSON.parse(wire.input);
          assert.equal(data.coachingPlan, revisedProposal);
          assert.equal(data.answers, undefined);
          assert.match(
            data.facts.find((fact: { category: string }) => fact.category === 'availability').text,
            /30 minutes each/,
          );
          assert.equal(
            data.review?.feedback,
            'documentReview' in input ? input.documentReview.feedback : undefined,
          );
          assert.match(wire.instructions, /equipment setup and transitions/);
          assert.match(wire.instructions, /Keep requested activities/);
          assert.match(wire.instructions, /aim near 60 minutes/);
          assert.match(wire.instructions, /without padding the workout/);
        }
        assert.equal(
          (await post('consent', { ...consent, granted: false })).json().draft.sharing,
          false,
        );
        assert.equal(calls.length, 6);
        const totals = (
          await owner.query(
            "SELECT sum(actual_micro) AS cost, count(*) AS count FROM fitquest.onboarding_attempts WHERE user_id=$1 AND state='settled'",
            [account.userId],
          )
        ).rows[0];
        assert.deepEqual(totals, { cost: '600', count: '6' });
      } finally {
        await app.close();
      }
    },
  );
}
