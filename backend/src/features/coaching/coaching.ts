import { workoutExtras } from '../planning/sessionTimeGuidance.js';
import { lockAccountData } from '../account/accountResetStore.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { reserveAI } from '../../ai/allowance.js';
import type { OnboardingProvider, ProviderResult } from '../../ai/onboardingProvider.js';
import {
  coachingPlanExcerpt,
  coachingTemplateSessions,
  isCoachingProposal,
  type CoachingCommand,
  type CoachingReceipt,
  type CoachingView,
} from '../../shared/coachingContract.js';
import { documentPlanVersion } from '../../shared/documentPlanContract.js';
import type { Account } from '../account/auth.js';
import { OnboardingError } from '../onboarding/onboardingError.js';
import { catalog } from '../planning/activityCatalog.js';
import { checkTimeZone, planningDates } from '../planning/trainingSummary.js';
import {
  coachingGoalPrompt,
  coachingFormatName,
  coachingWeekName,
  coachingProfilePromptVersion,
  coachingReply,
  coachingReplyName,
  coachingQuestionLimit,
  formattedCoachingWeek,
  prepareCoaching,
} from './coachingProvider.js';

type Operation = CoachingReceipt & { attempt: string; hash: string; until: number };
type Draft = Pick<
  CoachingView,
  'revision' | 'sharing' | 'profileSharing' | 'messages' | 'week' | 'savedPlanId'
> & {
  id: string;
  latestIsPlan?: boolean;
  structuredReply?: boolean;
  weekExtras?: string;
  zone: string;
  consentRevision: number;
  operations: Operation[];
};
const timeoutMs = 120_000;
const tokenLimits = { send: 2000, week: 3500, format: 8000 } as const;
const dayMs = 86_400_000;

function planMessage(view: CoachingView, index: number) {
  const message = view.messages[index];
  if (
    message?.role === 'assistant' &&
    (message.replyKind === 'proposal' ||
      !!message.planPreview ||
      (index === view.messages.length - 1 && view.proposedPlan === message.content) ||
      (message.replyKind === undefined && isCoachingProposal(message.content)))
  )
    return message;
}

export function compactCoachingResult(result: { draft: CoachingView | null }, compact: boolean) {
  const { draft } = result;
  if (!compact || !draft) return result;
  return {
    draft: {
      ...draft,
      hasProposal: !!draft.proposedPlan,
      proposedPlan: null,
      messages: draft.messages.map((message, index) =>
        planMessage(draft, index)
          ? {
              role: 'assistant' as const,
              content: '',
              replyKind: 'proposal' as const,
              planAvailable: !message.templateOnly,
              ...(message.templateOnly ? { templateOnly: true } : {}),
              planPreview: message.planPreview ?? coachingPlanExcerpt(message.content),
            }
          : message,
      ),
    },
  };
}

export function coachingService(
  pool: Pool,
  provider?: OnboardingProvider,
  clock = () => new Date(),
) {
  async function tx<T>(
    account: Account,
    run: (client: PoolClient) => Promise<T>,
    options: {
      readOnly?: boolean;
      settlement?: boolean;
      versioned?: boolean;
    } = {},
  ) {
    const client = await pool.connect();
    try {
      await client.query(options.readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
      await client.query("SELECT set_config('fitquest.user_id',$1,true)", [account.userId]);
      if (
        !options.settlement &&
        !(
          await client.query('SELECT fitquest.session_active($1,$2) AS active', [
            account.sessionId,
            account.userId,
          ])
        ).rows[0]?.active
      )
        throw new OnboardingError(401, 'session_ended');
      if (!options.readOnly || account.dataVersion !== undefined)
        await lockAccountData(client, account, !options.settlement || options.versioned === true);
      const value = await run(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function current(client: PoolClient, account: Account): Promise<Draft | undefined> {
    return (
      await client.query('SELECT draft FROM fitquest.coaching_drafts WHERE user_id=$1', [
        account.userId,
      ])
    ).rows[0]?.draft;
  }

  async function save(client: PoolClient, account: Account, draft: Draft) {
    await client.query(
      `INSERT INTO fitquest.coaching_drafts(user_id,draft) VALUES($1,$2)
      ON CONFLICT(user_id) DO UPDATE SET draft=EXCLUDED.draft`,
      [account.userId, JSON.stringify(draft)],
    );
  }

  async function fresh(client: PoolClient, account: Account) {
    const { rows } = await client.query(
      `SELECT
      NOT EXISTS(SELECT 1 FROM fitquest.training_summaries WHERE user_id=$1)
      AND NOT EXISTS(SELECT 1 FROM fitquest.training_plans WHERE user_id=$1) AS fresh,
      EXISTS(SELECT 1 FROM fitquest.onboarding_conversations WHERE user_id=$1) AS legacy_draft,
      (SELECT fitquest.profile_age(age,birthday) FROM fitquest.profiles WHERE user_id=$1) AS age`,
      [account.userId],
    );
    if (!rows[0]?.fresh) throw new OnboardingError(409, 'coaching_existing_plan');
    if (rows[0].legacy_draft) throw new OnboardingError(409, 'coaching_existing_draft');
    if (rows[0].age == null || rows[0].age < 18) throw new OnboardingError(403, 'adults_only');
  }

  const overdue = (operation: Operation) =>
    operation.status === 'pending' && operation.until <= clock().getTime();
  const starts = (draft: Draft) => {
    const monday = planningDates(draft.zone, clock())[0]!;
    return [monday, new Date(Date.parse(monday) + 7 * dayMs).toISOString().slice(0, 10)];
  };
  const latest = (draft: Draft) =>
    draft.messages.findLast((message) => message.role === 'assistant')?.content ?? null;

  function proposedPlan(draft: Draft) {
    const reply = latest(draft);
    if (draft.week || draft.savedPlanId) return reply;
    if (!reply) return null;
    if (draft.latestIsPlan === false)
      return !draft.structuredReply && isCoachingProposal(reply) ? reply : null;
    if (draft.latestIsPlan === true) return reply;
    // Older transcripts had no reply classification. Require visible schedule cues.
    return !/[?？]/.test(reply) &&
      /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|day [1-7]|mon|tue|wed|thu|fri|sat|sun|days per week|days a week)\b/i.test(
        reply,
      )
      ? reply
      : null;
  }

  function view(draft: Draft): CoachingView {
    const { revision, sharing, messages, week, savedPlanId } = draft;
    return {
      revision,
      sharing,
      profileSharing: draft.profileSharing === true,
      messages,
      week,
      savedPlanId,
      proposedPlan: proposedPlan(draft),
      starts: starts(draft),
      receipts: draft.operations.map(({ id, kind, status, error, until }) =>
        status === 'pending' && until <= clock().getTime()
          ? { id, kind, status: 'failed', error: 'interrupted' }
          : { id, kind, status, error },
      ),
    };
  }

  async function materialize(
    client: PoolClient,
    account: Account,
    draft: Draft,
    value: unknown,
    source: NonNullable<Draft['week']>,
    extras?: string,
  ) {
    if (!latest(draft)) throw new OnboardingError(409, 'coaching_week_required');
    const { facts, week } = formattedCoachingWeek(
      value,
      source,
      coachingTemplateSessions(draft.messages.at(-1)),
    );
    await fresh(client, account);
    const id = randomUUID();
    await client.query(
      `INSERT INTO fitquest.training_summaries
      (user_id,revision,document,time_zone,source_conversation,coaching_source)
      VALUES($1,1,$2,$3,$4,$5)`,
      [
        account.userId,
        JSON.stringify(facts),
        draft.zone,
        draft.id,
        JSON.stringify({ plan: latest(draft), workoutExtras: extras }),
      ],
    );
    await client.query(
      `INSERT INTO fitquest.training_plans
      (user_id,id,summary_revision,summary,time_zone,dates,catalog_version,schema_version,document_plan,review_state,review_revision)
      VALUES($1,$2,1,$3,$4,$5,$6,$7,$8,'draft',1)`,
      [
        account.userId,
        id,
        JSON.stringify(facts),
        draft.zone,
        JSON.stringify(source.dates),
        catalog.version,
        documentPlanVersion,
        JSON.stringify(week),
      ],
    );
    draft.week = source;
    draft.weekExtras = extras;
    draft.savedPlanId = id;
  }

  return {
    read: (account: Account) =>
      tx(
        account,
        async (client) => {
          const draft = await current(client, account);
          return { draft: draft ? view(draft) : null };
        },
        { readOnly: true },
      ),

    readPlan: (account: Account, revision: number, index: number) =>
      tx(
        account,
        async (client) => {
          const draft = await current(client, account);
          if (!draft || draft.revision !== revision)
            throw new OnboardingError(409, 'revision_conflict');
          const message = planMessage(view(draft), index);
          if (!message || message.templateOnly)
            throw new OnboardingError(409, 'coaching_plan_required');
          return { text: message.content };
        },
        { readOnly: true },
      ),

    consent: (account: Account, sharing: boolean, timeZone: string, includeProfile = false) =>
      tx(account, async (client) => {
        let draft = await current(client, account);
        if (sharing && !draft?.savedPlanId) await fresh(client, account);
        if (!draft) {
          if (!sharing) return { draft: null };
          draft = {
            id: randomUUID(),
            zone: checkTimeZone(timeZone),
            sharing: false,
            revision: 0,
            consentRevision: 0,
            messages: [],
            week: null,
            savedPlanId: null,
            operations: [],
          };
        }
        const profileSharing = sharing && includeProfile;
        if (draft.sharing !== sharing || (draft.profileSharing === true) !== profileSharing) {
          draft.sharing = sharing;
          draft.profileSharing = profileSharing;
          draft.revision++;
          draft.consentRevision++;
          await save(client, account, draft);
          if (!sharing && draft.savedPlanId)
            await client.query(
              'UPDATE fitquest.weekly_schedules SET enabled=false,revision=revision+1 WHERE user_id=$1 AND enabled',
              [account.userId],
            );
        }
        return { draft: view(draft) };
      }),

    async command(account: Account, command: CoachingCommand, authorize: () => Promise<boolean>) {
      if (!provider || provider.purpose === 'evaluation')
        throw new OnboardingError(503, 'ai_disabled');
      const claim = await tx(account, async (client) => {
        const draft = await current(client, account);
        if (!draft) throw new OnboardingError(409, 'coaching_consent_required');
        const hash = createHash('sha256').update(JSON.stringify(command)).digest('hex');
        const replay = draft.operations.find((op) => op.id === command.operationId);
        if (replay && replay.hash !== hash) throw new OnboardingError(409, 'operation_conflict');
        if (replay) return { draft: view(draft) };
        if (draft.revision !== command.revision)
          throw new OnboardingError(409, 'revision_conflict');
        if (!draft.sharing) throw new OnboardingError(409, 'coaching_consent_required');
        await fresh(client, account);
        if (draft.operations.length >= 24) throw new OnboardingError(409, 'storage_limit');
        const pending = draft.operations.find((op) => op.status === 'pending');
        if (pending && !overdue(pending)) throw new OnboardingError(409, 'coaching_pending');
        if (pending) {
          pending.status = 'failed';
          pending.error = 'interrupted';
          await client.query('SELECT fitquest.settle_onboarding($1,$2)', [pending.attempt, null]);
        }

        const transcript = draft.messages.slice();
        const sessionsByDay = coachingTemplateSessions(draft.messages.at(-1));
        let dates: string[] | undefined;
        if (command.kind === 'send') transcript.push({ role: 'user', content: command.text });
        if (command.kind === 'week') {
          if (!proposedPlan(draft) || draft.week)
            throw new OnboardingError(409, 'coaching_plan_required');
          if (!starts(draft).includes(command.start))
            throw new OnboardingError(422, 'invalid_request');
          dates = Array.from({ length: 7 }, (_, index) =>
            new Date(Date.parse(command.start) + index * dayMs).toISOString().slice(0, 10),
          );
          if (!command.structured)
            transcript.push({
              role: 'user',
              content:
                `Turn this weekly template into detailed workouts for the first week, Monday ${dates[0]} through Sunday ${dates[6]}. Keep its training days, sessions, order and rest days. Use the constraints and preferences from our conversation.` +
                (sessionsByDay
                  ? `\nUse the following session list in Monday–Sunday order. Write one separate workout with its own heading and exercises for each name, even on the same day. Keep the exact names and order. Empty lists are rest days. Never combine sessions.\n${JSON.stringify(sessionsByDay)}`
                  : '') +
                (command.extras
                  ? ` ${workoutExtras[command.extras]} Keep any more specific requests from our conversation.`
                  : ''),
            });
        }
        if (command.kind === 'format' && !draft.week?.text)
          throw new OnboardingError(409, 'coaching_week_required');
        const structured = command.kind === 'week' && command.structured;
        const tokens = structured ? tokenLimits.format : tokenLimits[command.kind];
        const remainingQuestions = Math.max(
          0,
          coachingQuestionLimit -
            draft.messages.filter(
              (message) =>
                message.replyKind === 'clarification' && !isCoachingProposal(message.content),
            ).length,
        );
        let firstCoachingPrompt: string | undefined;
        let profile:
          { heightInches: number; age: number; weightLb: number; gender: string } | undefined;
        if (
          (command.kind === 'send' || structured) &&
          draft.profileSharing === true &&
          transcript[0]?.role === 'user'
        ) {
          const { rows } = await client.query<{
            heightInches: number;
            age: number;
            weightLb: number;
            gender: string;
          }>(
            `SELECT height_inches AS "heightInches", fitquest.profile_age(age,birthday) AS age,
                    weight_lb::float8 AS "weightLb", gender
             FROM fitquest.profiles WHERE user_id=$1`,
            [account.userId],
          );
          profile = rows[0];
          if (!profile) throw new OnboardingError(403, 'adults_only');
          if (command.kind === 'send')
            firstCoachingPrompt = coachingGoalPrompt(profile, transcript[0].content);
        }
        const reports = draft.messages
          .filter((message) => message.role === 'user')
          .map((message) => message.content);
        const weekSource = structured
          ? {
              dates: dates!,
              plan: latest(draft)!,
              profile,
              sessionsByDay,
              workoutExtras: command.extras ? workoutExtras[command.extras] : undefined,
              reports,
            }
          : command.kind === 'format' && draft.week?.text
            ? {
                dates: draft.week.dates,
                text: draft.week.text,
                sessionsByDay,
                workoutExtras: draft.weekExtras,
                reports,
              }
            : undefined;
        const request = prepareCoaching(
          provider,
          transcript,
          tokens,
          command.kind,
          weekSource,
          remainingQuestions,
          firstCoachingPrompt,
        );
        const attempt = randomUUID();
        const schemaVersion = structured
          ? coachingWeekName
          : command.kind === 'format'
            ? coachingFormatName
            : command.kind === 'send'
              ? coachingReplyName
              : 'coaching_plain_v1';
        await client.query(
          `INSERT INTO fitquest.onboarding_attempts
          (user_id,id,purpose,state,model,prompt_version,schema_version)
          VALUES($1,$2,'app','not_dispatched',$3,$4,$5)`,
          [
            account.userId,
            attempt,
            provider.model,
            firstCoachingPrompt ? coachingProfilePromptVersion : schemaVersion,
            schemaVersion,
          ],
        );
        const error = await reserveAI(client, attempt, request.maximum, provider.capMicro);
        const operation: Operation = {
          id: command.operationId,
          hash,
          attempt,
          kind: command.kind,
          status: error ? 'failed' : 'pending',
          error,
          until: clock().getTime() + timeoutMs + 10_000,
        };
        draft.operations.push(operation);
        draft.revision++;
        await save(client, account, draft);
        return {
          draft: view(draft),
          work: error
            ? undefined
            : {
                operation,
                request,
                transcript,
                dates,
                tokens,
                remainingQuestions,
                consentRevision: draft.consentRevision,
              },
        };
      });
      const work = claim.work;
      if (!work) return { draft: claim.draft };

      let dispatch: Promise<ProviderResult> | undefined;
      let dispatchError = 'coaching_consent_required';
      try {
        if (!(await authorize())) dispatchError = 'session_ended';
        else
          await tx(account, async (client) => {
            const draft = await current(client, account);
            if (
              !draft?.sharing ||
              draft.consentRevision !== work.consentRevision ||
              !draft.operations.some(
                (op) => op.id === command.operationId && op.status === 'pending' && !overdue(op),
              )
            )
              return;
            await fresh(client, account);
            dispatch = Promise.resolve(
              provider.call(work.request.body, AbortSignal.timeout(timeoutMs), work.tokens),
            );
            dispatch.catch(() => {});
          });
      } catch {
        dispatchError = 'unavailable';
      }
      const result = dispatch
        ? await dispatch.catch(() => ({ failure: 'provider_error' }) as ProviderResult)
        : undefined;
      await tx(
        account,
        (client) =>
          client.query('SELECT fitquest.settle_onboarding($1,$2)', [
            work.operation.attempt,
            !dispatch ? 0 : result?.usage ? provider.cost(result.usage) : null,
          ]),
        { settlement: true },
      );

      const live = await authorize().catch(() => false);
      // Even after a session change, mark this particular receipt failed without publishing any content.
      const state = await tx(
        account,
        async (client) => {
          const draft = await current(client, account);
          const operation = draft?.operations.find((op) => op.id === command.operationId);
          if (!draft || !operation || operation.status !== 'pending')
            return { draft: draft ? view(draft) : null };
          const active =
            live &&
            (
              await client.query('SELECT fitquest.session_active($1,$2) AS active', [
                account.sessionId,
                account.userId,
              ])
            ).rows[0]?.active;
          let failure = !active
            ? 'session_ended'
            : !draft.sharing || draft.consentRevision !== work.consentRevision
              ? 'coaching_consent_required'
              : !result
                ? dispatchError
                : result.failure;
          if (!failure && overdue(operation)) failure = 'interrupted';
          if (!failure && (!result?.usage || provider.cost(result.usage) > work.request.maximum))
            failure = 'provider_error';
          if (!failure) {
            await client.query('SAVEPOINT coaching_result');
            try {
              await fresh(client, account);
              if (command.kind === 'format')
                await materialize(
                  client,
                  account,
                  draft,
                  result?.proposal,
                  draft.week!,
                  draft.weekExtras,
                );
              else if (command.kind === 'send') {
                const reply = coachingReply(result?.proposal, work.remainingQuestions);
                draft.messages = [
                  ...work.transcript,
                  {
                    role: 'assistant',
                    content: reply.text,
                    replyKind: reply.kind,
                    ...(reply.questions ? { questions: reply.questions } : {}),
                    ...(reply.planPreview
                      ? { planPreview: reply.planPreview, templateOnly: true }
                      : {}),
                  },
                ];
                draft.latestIsPlan = reply.kind === 'proposal';
                draft.structuredReply = true;
                draft.week = null;
              } else if (command.structured) {
                await materialize(
                  client,
                  account,
                  draft,
                  result?.proposal,
                  { dates: work.dates! },
                  command.extras ? workoutExtras[command.extras] : undefined,
                );
              } else {
                const text = result?.rawText;
                if (!text?.trim() || Buffer.byteLength(text) > 24000)
                  throw new OnboardingError(422, 'incomplete');
                draft.week = { dates: work.dates!, text };
                draft.weekExtras = command.extras ? workoutExtras[command.extras] : undefined;
              }
            } catch (error) {
              await client.query('ROLLBACK TO SAVEPOINT coaching_result');
              failure = error instanceof OnboardingError ? error.code : 'invalid_coaching_week';
            }
            await client.query('RELEASE SAVEPOINT coaching_result');
          }
          operation.status = failure ? 'failed' : 'completed';
          operation.error = failure;
          draft.revision++;
          await save(client, account, draft);
          return { draft: view(draft) };
        },
        { settlement: true, versioned: true },
      );
      if (
        !live ||
        state.draft?.receipts.find((receipt) => receipt.id === command.operationId)?.error ===
          'session_ended'
      )
        throw new OnboardingError(401, 'session_ended');
      return state;
    },
  };
}

export type CoachingService = ReturnType<typeof coachingService>;
