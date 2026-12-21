import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { TestContext } from 'node:test';
import type { Pool } from 'pg';
import { buildApp } from '../../app.js';
import { accountResetStore } from '../../features/account/accountResetStore.js';
import type { ProfileStore } from '../../features/account/profileStore.js';
import { intakeSummary } from '../../features/onboarding/fixedIntake.js';
import { postgresOnboardingStore } from '../../features/onboarding/onboardingStore.js';
import { planningStore } from '../../features/planning/planningStore.js';
import { journalStore } from '../../features/journal/journalStore.js';
import { weightStore } from '../../features/weight/weightStore.js';

export async function verifyAccountResetDatabase(
  t: TestContext,
  owner: Pool,
  pool: Pool,
  profiles: ProfileStore,
) {
  await owner.query('BEGIN');
  await owner.query(
    await readFile(
      new URL(
        '../../../../database/migrations/20261221000805_account_self_service_reset.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  await owner.query('COMMIT');
  await t.test(
    'account reset erases only owned product data, preserves accounting and refuses stale writes',
    async () => {
      const account = { userId: randomUUID(), sessionId: randomUUID() };
      const other = { userId: randomUUID(), sessionId: randomUUID() };
      const profile = {
        firstName: 'Synthetic',
        lastName: 'Tester',
        height: { value: 68, unit: 'in' as const },
        age: 30,
        weight: { value: 160, unit: 'lb' as const },
        gender: 'Male',
      };
      const date = '2026-10-05';
      const journals = journalStore(pool);
      const weights = weightStore(pool);
      async function seed(a: typeof account) {
        await owner.query('INSERT INTO auth.users VALUES ($1)', [a.userId]);
        await owner.query('INSERT INTO auth.sessions(id,user_id) VALUES ($1,$2)', [
          a.sessionId,
          a.userId,
        ]);
        await profiles.save(a, profile);
        await owner.query(
          "INSERT INTO fitquest.onboarding_conversations(user_id,id,disclosure_version) VALUES($1,$2,'fixed-intake-v1')",
          [a.userId, randomUUID()],
        );
        await owner.query("INSERT INTO fitquest.coaching_drafts(user_id,draft) VALUES($1,'{}')", [
          a.userId,
        ]);
        await owner.query(
          "INSERT INTO fitquest.training_summaries(user_id,revision,document,time_zone) VALUES($1,1,$2,'UTC')",
          [
            a.userId,
            JSON.stringify(
              intakeSummary({
                version: 1,
                answers: ['Strength', 'Run', 'Gym', 'Evenings', 'None'],
              }),
            ),
          ],
        );
        await planningStore(pool).ensurePlan(a, 1);
        await owner.query(
          "INSERT INTO fitquest.weekly_schedules(user_id,enabled,revision,time_zone,enabled_at) VALUES ($1,true,1,'UTC',now())",
          [a.userId],
        );
        await journals.command(a, {
          kind: 'begin',
          operationId: randomUUID(),
          source: null,
          repeat: false,
          title: 'Synthetic run',
          performedDate: date,
          timeZone: 'UTC',
        });
        await weights.command(a, {
          kind: 'save',
          operationId: randomUUID(),
          entryId: null,
          expectedRevision: null,
          measurement: { value: 70, unit: 'kg', date, timeZone: 'UTC' },
        });
        const food = randomUUID(),
          library = randomUUID();
        await owner.query(
          "INSERT INTO fitquest.food_entries(user_id,id,revision,consumed_date,document) VALUES($1,$2,1,$3,'{}')",
          [a.userId, food, date],
        );
        await owner.query('INSERT INTO fitquest.food_days(user_id,date) VALUES($1,$2)', [
          a.userId,
          date,
        ]);
        await owner.query(
          "INSERT INTO fitquest.food_operations(user_id,id,digest,kind,status,entry_id) VALUES($1,$2,repeat('a',64),'save','completed',$3)",
          [a.userId, randomUUID(), food],
        );
        await owner.query(
          "INSERT INTO fitquest.food_library(user_id,id,revision,document) VALUES($1,$2,1,'{}')",
          [a.userId, library],
        );
        await owner.query(
          "INSERT INTO fitquest.food_library_operations(user_id,id,digest,library_id,entry_id) VALUES($1,$2,repeat('a',64),$3,$4)",
          [a.userId, randomUUID(), library, food],
        );
        await owner.query(
          "INSERT INTO fitquest.account_preferences(user_id,weight_unit,revision) VALUES($1,'kg',1)",
          [a.userId],
        );
        await owner.query(
          'INSERT INTO fitquest.onboarding_request_limits(user_id,hour,requests,day,generations) VALUES($1,now(),1,current_date,2)',
          [a.userId],
        );
      }
      await seed(account);
      await seed(other);
      const productTables = [
        'profiles',
        'coaching_drafts',
        'onboarding_conversations',
        'onboarding_operations',
        'onboarding_turns',
        'onboarding_context_revisions',
        'training_summaries',
        'training_plans',
        'training_days',
        'training_generations',
        'plan_validation_diagnostics',
        'weekly_schedules',
        'workout_journals',
        'workout_journal_operations',
        'body_weights',
        'body_weight_operations',
        'food_entries',
        'food_days',
        'food_operations',
        'food_library',
        'food_library_operations',
        'account_preferences',
      ];
      const productCounts = (userId: string) =>
        Promise.all(
          productTables.map(
            async (table) =>
              (
                await owner.query<{ n: number }>(
                  `SELECT count(*)::int AS n FROM fitquest.${table} WHERE user_id=$1`,
                  [userId],
                )
              ).rows[0]!.n,
          ),
        );
      await owner.query(
        'INSERT INTO fitquest.account_request_limits VALUES($1,now(),3,now(),5,now())',
        [account.userId],
      );
      const otherBefore = await productCounts(other.userId);
      const preserved = async () =>
        (
          await owner.query(
            'SELECT (SELECT to_jsonb(b) FROM fitquest.ai_budget b) AS budget, (SELECT jsonb_agg(a ORDER BY id) FROM fitquest.onboarding_attempts a WHERE user_id=$1) AS attempts, (SELECT to_jsonb(l) FROM fitquest.onboarding_request_limits l WHERE user_id=$1) AS limits, (SELECT to_jsonb(l) FROM fitquest.account_request_limits l WHERE user_id=$1) AS counters, (SELECT jsonb_agg(s) FROM auth.sessions s WHERE user_id=$1) AS sessions',
            [account.userId],
          )
        ).rows[0];
      const attempt = randomUUID();
      await owner.query(
        "INSERT INTO fitquest.onboarding_attempts(user_id,id,reserved_micro,state,model,prompt_version,schema_version) VALUES($1,$2,100,'reserved','synthetic','fixture','fixture')",
        [account.userId, attempt],
      );
      const reset = accountResetStore(pool);
      const app = buildApp(false, {
        store: profiles,
        accountReset: reset,
        verifyAccount: async (token) =>
          token === 'first' ? account : token === 'other' ? other : null,
      });
      t.after(() => app.close());
      const id = randomUUID();
      const request = (token = 'first', version?: string, acknowledged = true, operationId = id) =>
        app.inject({
          method: 'POST',
          url: '/account/reset',
          headers: {
            authorization: 'Bearer ' + token,
            ...(version && { 'x-fitquest-data-version': version }),
          },
          payload: { operationId, acknowledged },
        });
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/account/reset',
            payload: { acknowledged: true, operationId: id },
          })
        ).statusCode,
        401,
      );
      assert.equal((await request('first', undefined, false)).statusCode, 400);
      const busy = await request();
      assert.equal(busy.statusCode, 409);
      assert.equal(busy.json().code, 'account_reset_busy');
      assert(await profiles.read(account));
      await owner.query(
        "UPDATE fitquest.onboarding_attempts SET created_at=now()-interval '11 minutes' WHERE user_id=$1 AND id=$2",
        [account.userId, attempt],
      );
      const cancelled = randomUUID();
      const beforeCancel = await productCounts(account.userId);
      const cancellation = await app.inject({
        method: 'POST',
        url: '/account/reset/cancel',
        headers: { authorization: 'Bearer first' },
        payload: { operationId: cancelled },
      });
      assert.equal(cancellation.statusCode, 200);
      assert.deepEqual(cancellation.json(), { dataVersion: null, operationId: null });
      // An original request arriving after confirmed cancellation cannot erase anything.
      assert.equal(
        (await request('first', undefined, true, cancelled)).json().code,
        'account_reset_cancelled',
      );
      assert.deepEqual(await productCounts(account.userId), beforeCancel);
      const snapshot = await preserved();
      const [done, duplicate] = await Promise.all([request(), request()]);
      assert.deepEqual(duplicate.json(), done.json());
      assert.equal(done.statusCode, 200, done.body);
      assert.equal(done.headers['cache-control'], 'no-store');
      const version = done.json().dataVersion;
      assert.equal(done.json().operationId, id);
      assert((await productCounts(account.userId)).every((count) => count === 0));
      assert.deepEqual(await productCounts(other.userId), otherBefore);
      assert.deepEqual(await preserved(), snapshot);
      assert.deepEqual(
        (
          await app.inject({ url: '/account/reset', headers: { authorization: 'Bearer other' } })
        ).json(),
        { dataVersion: null, operationId: null },
      );
      assert.deepEqual(
        (
          await app.inject({ url: '/account/reset', headers: { authorization: 'Bearer first' } })
        ).json(),
        done.json(),
      );
      await assert.rejects(profiles.save({ ...account, dataVersion: null }, profile), {
        code: 'account_data_changed',
      });
      await profiles.save({ ...account, dataVersion: version }, profile);
      assert(await profiles.read({ ...account, dataVersion: version }));
      assert(
        (await postgresOnboardingStore(pool).create({ ...account, dataVersion: version }, 'UTC'))
          .id,
      );
      assert.equal((await request()).statusCode, 200);
      assert(await profiles.read({ ...account, dataVersion: version }));
      assert.equal(
        (await request('first', undefined, true, randomUUID())).json().code,
        'account_data_changed',
      );
      for (const role of ['anon', 'authenticated', 'service_role']) {
        const grants = await owner.query(
          "SELECT has_function_privilege($1,'fitquest.reset_account_data(uuid,uuid,uuid)','EXECUTE') AS execute, has_table_privilege($1,'fitquest.account_data_reset','SELECT') AS read",
          [role],
        );
        assert.deepEqual(grants.rows[0], { execute: false, read: false });
      }
      await assert.rejects(
        pool.query('DELETE FROM fitquest.profiles WHERE user_id=$1', [other.userId]),
        { code: '42501' },
      );
    },
  );
}
