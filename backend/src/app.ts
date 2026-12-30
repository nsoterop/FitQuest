import type { AccountResetStore } from './features/account/accountResetStore.js';
import { foodId } from './shared/foodContract.js';
import { birthdayAge, profileGenders } from './shared/profileBirthday.js';
import type { AccountRequestGuard } from './features/account/requestLimits.js';
import { legacyFoodPayload } from './features/nutrition/foodCompatibility.js';
import type { FoodService } from './features/nutrition/food.js';
import type { FoodCommand } from './shared/foodContract.js';
import type { PlanningService } from './features/planning/planning.js';
import { storedSummarySchema as summarySchema } from './features/planning/trainingSummary.js';
import type { TrainingSummary } from './features/planning/trainingSummary.js';
import { legacyLoggingPayload } from './features/journal/journalCompatibility.js';
import type { GenerationRequest } from './features/planning/planningStore.js';
import Fastify, { type FastifyServerOptions } from 'fastify';
import type { Account, VerifyAccount } from './features/account/auth.js';
import type { ProfileInput, ProfileStore } from './features/account/profileStore.js';
import {
  commandSchema,
  idSchema,
  type OnboardingService,
} from './features/onboarding/onboarding.js';
import { OnboardingError, type Command } from './features/onboarding/onboardingDomain.js';
import { compactCoachingResult, type CoachingService } from './features/coaching/coaching.js';
import {
  coachingConsentVersion,
  legacyCoachingConsentVersion,
  coachingExtras,
  compactCoachingHeader,
  type CoachingCommand,
} from './shared/coachingContract.js';

export function buildApp(
  logger: FastifyServerOptions['logger'] = false,
  options: {
    store?: ProfileStore;
    accountRequestGuard?: AccountRequestGuard;
    accountReset?: AccountResetStore;
    verifyAccount?: VerifyAccount;
    onboarding?: OnboardingService;
    planning?: PlanningService;
    preferences?: import('./features/account/preferencesStore.js').PreferencesStore;
    weight?: import('./features/weight/weightStore.js').WeightStore;
    journal?: import('./features/journal/journalStore.js').JournalStore;
    library?: import('./features/nutrition/foodLibraryStore.js').FoodLibraryStore;
    food?: FoodService;
    coaching?: CoachingService;
  } = {},
) {
  const app = Fastify({
    logger,
    trustProxy: false, // Forwarded headers are untrusted until actual proxy boundaries are verified.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  const accounts = new WeakMap<object, Account>();

  // Bound malformed/unauthenticated traffic too; bounded memory, no stored IP history.
  const onboardingRates = new Map<string, { until: number; count: number }>();
  const preAuthGuard: import('fastify').onRequestAsyncHookHandler = async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const now = Date.now();
    for (const [key, value] of onboardingRates) if (value.until <= now) onboardingRates.delete(key);
    let rate = onboardingRates.get(request.ip);
    if (!rate && onboardingRates.size < 1000) {
      rate = { until: now + 60000, count: 0 };
      onboardingRates.set(request.ip, rate);
    }
    if (!rate || ++rate.count > 120)
      return reply
        .header(
          'Retry-After',
          String(Math.max(1, Math.ceil(((rate?.until ?? now + 60000) - now) / 1000))),
        )
        .code(429)
        .send({ code: 'rate_limit', message: 'Please try again later.' });
  };
  const requireAccount: import('fastify').onRequestAsyncHookHandler = async (request, reply) => {
    await preAuthGuard.call(app, request, reply);
    if (reply.sent) return;
    const match = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization ?? '');
    let account: Account | null = null;
    try {
      if (match && options.verifyAccount) account = await options.verifyAccount(match[1]!);
      if (account && options.store && !(await options.store.sessionActive(account))) account = null;
    } catch {
      return reply.code(503).send({ message: 'Unable to verify your session. Please try again.' });
    }
    if (!account) {
      return reply.code(401).send({ message: 'Sign in to access your profile.' });
    }
    if (options.accountRequestGuard) {
      try {
        const retry = await options.accountRequestGuard(account);
        if (retry > 0)
          return reply
            .header('Retry-After', String(retry))
            .code(429)
            .send({ code: 'rate_limit', message: 'Please try again later.' });
      } catch (error) {
        if (error instanceof OnboardingError && error.code === 'session_ended')
          return reply.code(401).send({ code: 'session_ended', message: 'Sign in again.' });
        return reply
          .code(503)
          .send({ code: 'unavailable', message: 'Unable to verify request allowance.' });
      }
    }
    if (options.accountReset) {
      const dataVersion = request.headers['x-fitquest-data-version'];
      if (dataVersion !== undefined && !foodId(dataVersion))
        return reply.code(400).send({ code: 'invalid_request' });
      account = { ...account, dataVersion: dataVersion ?? null };
    }
    accounts.set(request, account);
  };

  app.get('/health', async () => ({ service: 'fitquest-api', status: 'ok' }));
  app.addHook('onSend', async (request, reply, payload) => {
    if (reply.statusCode !== 200 || typeof payload !== 'string') return payload;
    if (/^\/food(?:-library)?(?:[/?]|$)/.test(request.url)) {
      reply.header('vary', 'X-FitQuest-Food');
      return request.headers['x-fitquest-food'] === '1' ? payload : legacyFoodPayload(payload);
    }
    const journalRequest = request.url.startsWith('/workout-journal');
    const legacyLogging = request.headers['x-fitquest-logging'] !== '2';
    const hideTargets =
      (journalRequest || request.url.startsWith('/training')) &&
      (legacyLogging || request.headers['x-fitquest-targets'] !== '1');
    const hideSwaps = journalRequest && request.headers['x-fitquest-swap'] !== '1';
    const hideRun = journalRequest && request.headers['x-fitquest-run'] !== '1';
    const hideEffort = journalRequest && request.headers['x-fitquest-effort'] !== '1';
    const hidePerformedAt = journalRequest && request.headers['x-fitquest-workout-date'] !== '1';
    if (!hideSwaps && !hideRun && !hideEffort && !hidePerformedAt && !hideTargets) return payload;
    const value = JSON.parse(payload);
    if (
      (legacyLogging && journalRequest && value?.document?.version === 2) ||
      (hideSwaps &&
        Array.isArray(value?.document?.results) &&
        value.document.results.some((r: { swap?: unknown }) => r.swap))
    ) {
      reply.code(409);
      return JSON.stringify({ code: 'journal_client_update_required' });
    }
    if (hideRun && value?.document) delete value.document.run;
    if (hideEffort && value?.document) delete value.document.effort;
    if (hidePerformedAt && value?.document) delete value.document.performedAt;
    if (Array.isArray(value?.items))
      for (const item of value.items) {
        if (hideRun) delete item.run;
        if (hidePerformedAt) delete item.performedAt;
      }
    return JSON.stringify(hideTargets ? legacyLoggingPayload(value, legacyLogging) : value);
  });

  const textField = { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' };
  app.post<{ Body: ProfileInput }>(
    '/profile-intake',
    {
      logLevel: 'silent',
      bodyLimit: 4096,
      onRequest: requireAccount,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['firstName', 'lastName', 'height', 'weight', 'gender'],
          oneOf: [
            { required: ['age'], not: { required: ['birthday'] } },
            {
              required: ['birthday'],
              not: { required: ['age'] },
              properties: { gender: { enum: profileGenders } },
            },
          ],
          properties: {
            firstName: textField,
            lastName: textField,
            gender: textField,
            birthday: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            age: { type: 'integer', minimum: 1, maximum: 130 },
            height: {
              type: 'object',
              additionalProperties: false,
              required: ['value', 'unit'],
              properties: {
                value: { type: 'integer', minimum: 1, maximum: 120 },
                unit: { type: 'string', const: 'in' },
              },
            },
            weight: {
              type: 'object',
              additionalProperties: false,
              required: ['value', 'unit'],
              properties: {
                value: { type: 'number', exclusiveMinimum: 0, maximum: 1500 },
                unit: { type: 'string', const: 'lb' },
              },
            },
          },
        },
      },
      // Never echo parser errors or submitted values into responses or logs.
      errorHandler(error, _request, reply) {
        const status =
          error.statusCode && error.statusCode >= 400 && error.statusCode < 500
            ? error.statusCode
            : 500;
        return reply.code(status).send({
          message:
            status < 500
              ? 'Check all six fields and use inches and pounds.'
              : 'Unable to submit right now. Please try again.',
        });
      },
    },
    async (request, reply) => {
      try {
        if (!options.store) throw new Error('Profile storage unavailable.');
        const age =
          request.body.birthday !== undefined
            ? birthdayAge(request.body.birthday)
            : request.body.age;
        if (age === null)
          return reply.code(400).send({ message: 'Enter a valid, nonfuture birthday.' });
        await options.store.save(accounts.get(request)!, { ...request.body, age });
        return { message: 'User Data Saved' };
      } catch (error) {
        if (error instanceof OnboardingError)
          return reply.code(error.status).send({ code: error.code });
        return reply.code(503).send({ message: 'Unable to save your profile. Please try again.' });
      }
    },
  );

  app.get(
    '/profile',
    {
      logLevel: 'silent',
      onRequest: requireAccount,
      errorHandler(_error, _request, reply) {
        return reply.code(503).send({ message: 'Unable to load your profile. Please try again.' });
      },
    },
    async (request, reply) => {
      try {
        if (!options.store) throw new Error('Profile storage unavailable.');
        return { profile: await options.store.read(accounts.get(request)!) };
      } catch (error) {
        if (error instanceof OnboardingError)
          return reply.code(error.status).send({ code: error.code });
        return reply.code(503).send({ message: 'Unable to load your profile. Please try again.' });
      }
    },
  );

  const privateRoute = {
    logLevel: 'silent' as const,
    onRequest: requireAccount,
    bodyLimit: 8192,
    errorHandler(
      error: import('fastify').FastifyError,
      _request: import('fastify').FastifyRequest,
      reply: import('fastify').FastifyReply,
    ) {
      const status =
        error instanceof OnboardingError
          ? error.status
          : error.statusCode && error.statusCode >= 400 && error.statusCode < 500
            ? error.statusCode
            : 503;
      return reply.code(status).send({
        code:
          error instanceof OnboardingError
            ? error.code
            : status < 500
              ? 'invalid_request'
              : 'unavailable',
        message: 'Unable to complete onboarding. Please retry.',
      });
    },
  };
  if (options.accountReset) {
    const reset = options.accountReset;
    app.get('/account/reset', privateRoute, (request) => reset.status(accounts.get(request)!));
    app.post<{ Body: { operationId: string } }>(
      '/account/reset/cancel',
      {
        ...privateRoute,
        bodyLimit: 512,
        schema: {
          body: {
            type: 'object',
            additionalProperties: false,
            required: ['operationId'],
            properties: { operationId: { type: 'string', format: 'uuid' } },
          },
        },
      },
      (request) => reset.cancel(accounts.get(request)!, request.body.operationId),
    );
    app.post<{ Body: { operationId: string; acknowledged: true } }>(
      '/account/reset',
      {
        ...privateRoute,
        bodyLimit: 512,
        schema: {
          body: {
            type: 'object',
            additionalProperties: false,
            required: ['operationId', 'acknowledged'],
            properties: {
              operationId: { type: 'string', format: 'uuid' },
              acknowledged: { const: true },
            },
          },
        },
      },
      (request) => reset.reset(accounts.get(request)!, request.body.operationId),
    );
  }
  if (options.coaching) {
    const coaching = options.coaching;
    const commandFields: [CoachingCommand['kind'], Record<string, unknown>][] = [
      ['send', { text: { type: 'string', minLength: 1, maxLength: 4000, pattern: '\\S' } }],
      ['week', { start: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } }],
      ['format', {}],
    ];
    app.get('/coaching', privateRoute, async (r) =>
      compactCoachingResult(
        await coaching.read(accounts.get(r)!),
        r.headers[compactCoachingHeader] === '1',
      ),
    );
    app.get<{ Querystring: { revision: string; index: string } }>(
      '/coaching/plan',
      {
        ...privateRoute,
        schema: {
          querystring: {
            type: 'object',
            additionalProperties: false,
            required: ['revision', 'index'],
            properties: {
              revision: { type: 'string', pattern: '^[1-9][0-9]{0,8}$' },
              index: { type: 'string', pattern: '^(0|[1-9][0-9]{0,2})$' },
            },
          },
        },
      },
      (r) => coaching.readPlan(accounts.get(r)!, Number(r.query.revision), Number(r.query.index)),
    );
    app.post<{ Body: { version: string; granted: boolean; timeZone: string } }>(
      '/coaching/consent',
      {
        ...privateRoute,
        schema: {
          body: {
            type: 'object',
            additionalProperties: false,
            required: ['version', 'granted', 'timeZone'],
            properties: {
              version: { enum: [legacyCoachingConsentVersion, coachingConsentVersion] },
              granted: { type: 'boolean' },
              timeZone: { type: 'string', minLength: 1, maxLength: 80 },
            },
          },
        },
      },
      async (r) =>
        compactCoachingResult(
          await coaching.consent(
            accounts.get(r)!,
            r.body.granted,
            r.body.timeZone,
            r.body.version === coachingConsentVersion,
          ),
          r.headers[compactCoachingHeader] === '1',
        ),
    );
    app.post<{ Body: CoachingCommand }>(
      '/coaching/commands',
      {
        ...privateRoute,
        bodyLimit: 17000,
        schema: {
          body: {
            oneOf: commandFields.map(([kind, fields]) => ({
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'revision', 'operationId', ...Object.keys(fields)],
              properties: {
                kind: { const: kind },
                revision: { type: 'integer', minimum: 1 },
                operationId: { type: 'string', format: 'uuid' },
                ...fields,
                ...(kind === 'week'
                  ? {
                      extras: { type: 'string', enum: coachingExtras },
                      structured: { const: true },
                    }
                  : {}),
              },
            })),
          },
        },
      },
      async (r) => {
        const account = accounts.get(r)!;
        const result = await coaching.command(account, r.body, async () => {
          try {
            const active = await options.verifyAccount!(r.headers.authorization!.slice(7));
            return active?.userId === account.userId && active.sessionId === account.sessionId;
          } catch {
            return false;
          }
        });
        return compactCoachingResult(result, r.headers[compactCoachingHeader] === '1');
      },
    );
  }
  const preferences = () => {
    if (!options.preferences) throw new OnboardingError(503, 'unavailable');
    return options.preferences;
  };
  app.get('/account-preferences', privateRoute, async (r) => preferences().read(accounts.get(r)!));
  app.put<{ Body: import('./shared/accountPreferences.js').PreferencesChange }>(
    '/account-preferences',
    { ...privateRoute, bodyLimit: 512 },
    async (r) => preferences().save(accounts.get(r)!, r.body),
  );
  const onboarding = () => {
    if (!options.onboarding) throw new OnboardingError(503, 'unavailable');
    return options.onboarding;
  };
  app.post<{ Body: { disclosureVersion: string; timeZone?: string; intakeVersion?: 1 } }>(
    '/onboarding',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['disclosureVersion'],
          properties: {
            disclosureVersion: { enum: ['onboarding-planning-v2', 'fixed-intake-v1'] },
            intakeVersion: { const: 1 },
            timeZone: { type: 'string', minLength: 1, maxLength: 80 },
          },
        },
      },
    },
    async (request) => {
      if (
        (request.body.intakeVersion === 1) !==
        (request.body.disclosureVersion === 'fixed-intake-v1')
      )
        throw new OnboardingError(400, 'invalid_request');
      return onboarding().create(
        accounts.get(request)!,
        request.body.timeZone,
        request.body.intakeVersion,
      );
    },
  );
  app.get<{ Params: { id: string } }>(
    '/onboarding/:id',
    { ...privateRoute, schema: { params: idSchema } },
    async (request) => onboarding().read(accounts.get(request)!, request.params.id),
  );
  app.post<{ Params: { id: string }; Body: Command }>(
    '/onboarding/:id/commands',
    { ...privateRoute, bodyLimit: 24000, schema: { params: idSchema, body: commandSchema } },
    async (request) => {
      const account = accounts.get(request)!;
      return onboarding().command(account, request.params.id, request.body, async () => {
        try {
          const next = await options.verifyAccount!(request.headers.authorization!.slice(7));
          return next?.userId === account.userId && next.sessionId === account.sessionId;
        } catch {
          return false;
        }
      });
    },
  );
  app.delete<{ Params: { id: string } }>(
    '/onboarding/:id',
    { ...privateRoute, schema: { params: idSchema } },
    async (request, reply) => {
      await onboarding().remove(accounts.get(request)!, request.params.id);
      return reply.code(204).send();
    },
  );
  const planning = () => {
    if (!options.planning) throw new OnboardingError(503, 'unavailable');
    return options.planning;
  };
  const revision = { type: 'integer', minimum: 1, maximum: 1000000 };
  const planId = {
    type: 'string',
    pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
  };
  app.post<{ Body: import('./features/onboarding/onboardingDomain.js').RecoveryRequest }>(
    '/training/clarification',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['summaryRevision', 'planId', 'target'],
          properties: {
            summaryRevision: revision,
            planId,
            target: { type: 'string', pattern: '^(outline|[0-9]{4}-[0-9]{2}-[0-9]{2})$' },
          },
        },
      },
    },
    async (request) => {
      const account = accounts.get(request)!;
      return onboarding().clarify(account, request.body, async () => {
        try {
          const next = await options.verifyAccount!(request.headers.authorization!.slice(7));
          return next?.userId === account.userId && next.sessionId === account.sessionId;
        } catch {
          return false;
        }
      });
    },
  );
  app.get<{ Querystring: { offset?: string } }>('/training', privateRoute, async (request) => {
    const training = await planning().read(
      accounts.get(request)!,
      request.query.offset === undefined ? 0 : Number(request.query.offset),
    );
    return options.coaching ? { ...training, coachingAvailable: true } : training;
  });
  app.put<{
    Body: {
      version: string;
      scope: string;
      granted: boolean;
      expectedRevision: number;
      expectedHistoryRevision?: number;
    };
  }>(
    '/training/consent',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['version', 'scope', 'granted', 'expectedRevision'],
          properties: {
            version: { type: 'string', maxLength: 80 },
            scope: { type: 'string', maxLength: 80 },
            granted: { type: 'boolean' },
            expectedRevision: { type: 'integer', minimum: 0, maximum: 1000000 },
            expectedHistoryRevision: { type: 'integer', minimum: 0, maximum: 1000000 },
          },
        },
      },
    },
    async (request) => planning().consent(accounts.get(request)!, request.body),
  );
  app.put<{ Body: { version: string; scope: string; granted: boolean; expectedRevision: number } }>(
    '/training/history-consent',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['version', 'scope', 'granted', 'expectedRevision'],
          properties: {
            version: { type: 'string', maxLength: 80 },
            scope: { type: 'string', maxLength: 80 },
            granted: { type: 'boolean' },
            expectedRevision: { type: 'integer', minimum: 0, maximum: 1000000 },
          },
        },
      },
    },
    async (request) => planning().historyConsent(accounts.get(request)!, request.body),
  );
  app.put<{ Body: { version: string; enabled: boolean; expectedRevision: number } }>(
    '/training/schedule',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['version', 'enabled', 'expectedRevision'],
          properties: {
            version: { type: 'string', maxLength: 80 },
            enabled: { type: 'boolean' },
            expectedRevision: { type: 'integer', minimum: 0, maximum: 1000000 },
          },
        },
      },
    },
    async (r) => planning().schedule(accounts.get(r)!, r.body),
  );
  app.post<{ Body: { operationId: string; changes: string } }>(
    '/training/next-week',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['operationId', 'changes'],
          properties: {
            operationId: { type: 'string', format: 'uuid' },
            changes: { type: 'string', maxLength: 2000 },
          },
        },
      },
    },
    async (r) => planning().ensureNextWeek(accounts.get(r)!, r.body),
  );
  app.get<{ Querystring: { date: string } }>(
    '/training/nutrition',
    {
      ...privateRoute,
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          required: ['date'],
          properties: { date: { type: 'string', maxLength: 10 } },
        },
      },
    },
    async (request) => planning().nutrition(accounts.get(request)!, request.query.date),
  );
  app.put<{ Body: { revision: number; document: TrainingSummary; timeZone: string } }>(
    '/training/summary',
    {
      ...privateRoute,
      bodyLimit: 96000,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['revision', 'document', 'timeZone'],
          properties: {
            revision,
            document: summarySchema,
            timeZone: { type: 'string', minLength: 1, maxLength: 80 },
          },
        },
      },
    },
    async (request) =>
      planning().edit(
        accounts.get(request)!,
        request.body.revision,
        request.body.document,
        request.body.timeZone,
      ),
  );
  app.post<{ Body: { revision: number } }>(
    '/training/plans',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['revision'],
          properties: { revision },
        },
      },
    },
    async (request) => planning().ensurePlan(accounts.get(request)!, request.body.revision),
  );
  const planVersion = { summaryRevision: revision, planRevision: revision, planId };
  app.post<{ Body: import('./features/planning/planReview.js').PlanVersion }>(
    '/training/accept',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: Object.keys(planVersion),
          properties: planVersion,
        },
      },
    },
    async (request) => planning().accept(accounts.get(request)!, request.body),
  );
  app.post<{ Body: import('./features/planning/planReview.js').ReviewRequest }>(
    '/training/review',
    {
      ...privateRoute,
      bodyLimit: 12000,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: [...Object.keys(planVersion), 'feedback', 'retryAttempt'],
          properties: {
            ...planVersion,
            feedback: { type: 'string', minLength: 1, maxLength: 2000, pattern: '\\S' },
            retryAttempt: { anyOf: [{ type: 'null' }, planId] },
          },
        },
      },
    },
    async (request) => {
      const account = accounts.get(request)!;
      return planning().review(account, request.body, async () => {
        try {
          const next = await options.verifyAccount!(request.headers.authorization!.slice(7));
          return next?.userId === account.userId && next.sessionId === account.sessionId;
        } catch {
          return false;
        }
      });
    },
  );
  app.post<{ Body: GenerationRequest }>(
    '/training/generate',
    {
      ...privateRoute,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['summaryRevision', 'planId', 'target', 'retryAttempt'],
          properties: {
            summaryRevision: revision,
            planId,
            planRevision: revision,
            confirmOutline: { type: 'boolean' },
            target: { type: 'string', pattern: '^(week|outline|[0-9]{4}-[0-9]{2}-[0-9]{2})$' },
            retryAttempt: { anyOf: [{ type: 'null' }, planId] },
          },
        },
      },
    },
    async (request) => {
      const account = accounts.get(request)!;
      return planning().generate(account, request.body, async () => {
        try {
          const next = await options.verifyAccount!(request.headers.authorization!.slice(7));
          return next?.userId === account.userId && next.sessionId === account.sessionId;
        } catch {
          return false;
        }
      });
    },
  );
  const weight = () => {
    if (!options.weight) throw new OnboardingError(503, 'unavailable');
    return options.weight;
  };
  app.get<{ Querystring: { offset?: string } }>('/body-weight', privateRoute, async (r) =>
    weight().list(accounts.get(r)!, r.query.offset === undefined ? 0 : Number(r.query.offset)),
  );
  app.get<{ Params: { id: string } }>('/body-weight/operations/:id', privateRoute, async (r) =>
    weight().readOperation(accounts.get(r)!, r.params.id),
  );
  app.get<{ Params: { id: string } }>('/body-weight/:id', privateRoute, async (r) =>
    weight().read(accounts.get(r)!, r.params.id),
  );
  app.post<{ Body: import('./shared/weightContract.js').WeightCommand }>(
    '/body-weight/commands',
    { ...privateRoute, bodyLimit: 4000 },
    async (r) => weight().command(accounts.get(r)!, r.body),
  );
  const journal = () => {
    if (!options.journal) throw new OnboardingError(503, 'unavailable');
    return options.journal;
  };
  app.get('/workout-journal/progress', privateRoute, async (r) =>
    journal().progress(accounts.get(r)!),
  );
  app.get<{ Querystring: { offset?: string } }>('/workout-journal', privateRoute, async (r) =>
    journal().list(accounts.get(r)!, r.query.offset === undefined ? 0 : Number(r.query.offset)),
  );
  app.get<{ Querystring: { planId: string; revision: string } }>(
    '/workout-journal/session-states',
    privateRoute,
    async (r) =>
      journal().sessionStates(accounts.get(r)!, r.query.planId, Number(r.query.revision)),
  );
  app.get<{ Querystring: { planId: string; revision: string } }>(
    '/workout-journal/finished-sessions',
    privateRoute,
    async (r) =>
      journal().completedSessions(accounts.get(r)!, r.query.planId, Number(r.query.revision), true),
  );
  app.get<{ Querystring: { planId: string; revision: string } }>(
    '/workout-journal/completed-sessions',
    privateRoute,
    async (r) =>
      journal().completedSessions(accounts.get(r)!, r.query.planId, Number(r.query.revision)),
  );
  app.get<{ Params: { id: string } }>('/workout-journal/operations/:id', privateRoute, async (r) =>
    journal().readOperation(accounts.get(r)!, r.params.id),
  );
  app.get<{ Params: { id: string } }>('/workout-journal/:id', privateRoute, async (r) =>
    journal().read(accounts.get(r)!, r.params.id),
  );
  app.post<{ Body: import('./shared/journalContract.js').JournalCommand }>(
    '/workout-journal/commands',
    { ...privateRoute, bodyLimit: 128000 },
    async (r) => {
      if (
        r.body?.kind === 'save' &&
        r.body.document &&
        ((r.body.document.version === 2 && r.headers['x-fitquest-logging'] !== '2') ||
          (r.headers['x-fitquest-swap'] !== '1' &&
            Array.isArray(r.body.document.results) &&
            r.body.document.results.some((row) => row?.swap)) ||
          (Object.hasOwn(r.body.document, 'run') && r.headers['x-fitquest-run'] !== '1') ||
          (Object.hasOwn(r.body.document, 'effort') && r.headers['x-fitquest-effort'] !== '1'))
      )
        throw new OnboardingError(409, 'journal_client_update_required');
      return journal().command(accounts.get(r)!, r.body);
    },
  );
  const library = () => {
    if (!options.library) throw new OnboardingError(503, 'unavailable');
    return options.library;
  };
  app.get('/food-library', privateRoute, async (request) => library().read(accounts.get(request)!));
  app.get<{ Params: { id: string } }>(
    '/food-library/operations/:id',
    privateRoute,
    async (request) => library().readOperation(accounts.get(request)!, request.params.id),
  );
  app.post<{ Body: import('./shared/foodContract.js').LibraryCommand }>(
    '/food-library/commands',
    { ...privateRoute, bodyLimit: 28000 },
    async (request) => library().command(accounts.get(request)!, request.body),
  );
  const food = () => {
    if (!options.food) throw new OnboardingError(503, 'unavailable');
    return options.food;
  };
  app.get<{ Querystring: { date: string; timeZone: string; window?: 'rolling' } }>(
    '/food',
    {
      ...privateRoute,
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          required: ['date', 'timeZone'],
          properties: {
            date: { type: 'string', maxLength: 10 },
            timeZone: { type: 'string', maxLength: 80 },
            window: { type: 'string', const: 'rolling' },
          },
        },
      },
    },
    async (request) =>
      food().read(
        accounts.get(request)!,
        request.query.date,
        request.query.timeZone,
        request.query.window,
      ),
  );
  app.get<{ Params: { id: string } }>(
    '/food/operations/:id',
    { ...privateRoute, schema: { params: idSchema } },
    async (request) => food().readOperation(accounts.get(request)!, request.params.id),
  );
  app.post<{ Body: FoodCommand }>(
    '/food/commands',
    { ...privateRoute, bodyLimit: 28000 },
    async (request) => {
      const account = accounts.get(request)!;
      return food().command(account, request.body, async () => {
        try {
          const next = await options.verifyAccount!(request.headers.authorization!.slice(7));
          return next?.userId === account.userId && next.sessionId === account.sessionId;
        } catch {
          throw new OnboardingError(503, 'auth_unavailable');
        }
      });
    },
  );
  return app;
}
