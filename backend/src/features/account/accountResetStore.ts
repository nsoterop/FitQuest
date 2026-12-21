import type { Pool, PoolClient } from 'pg';
import type { Account } from './auth.js';
import { OnboardingError } from '../onboarding/onboardingError.js';

async function readVersion(client: PoolClient, account: Account) {
  const { rows } = await client.query<{ dataVersion: string; operationId: string }>(
    'SELECT data_version AS "dataVersion", operation_id AS "operationId" FROM fitquest.account_data_reset WHERE user_id=$1',
    [account.userId],
  );
  return rows[0] ?? { dataVersion: null, operationId: null };
}

export async function lockAccountData(client: PoolClient, account: Account, checkVersion = true) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [account.userId]);
  if (
    checkVersion &&
    account.dataVersion !== undefined &&
    (await readVersion(client, account)).dataVersion !== account.dataVersion
  )
    throw new OnboardingError(409, 'account_data_changed');
}

export function accountResetStore(pool: Pool) {
  async function transaction<T>(account: Account, run: (client: PoolClient) => Promise<T>) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('fitquest.user_id',$1,true)", [account.userId]);
      await lockAccountData(client, account, false);
      const active = await client.query<{ active: boolean }>(
        'SELECT fitquest.session_active($1,$2) AS active',
        [account.sessionId, account.userId],
      );
      if (!active.rows[0]?.active) throw new OnboardingError(401, 'session_ended');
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
  return {
    status: (account: Account) => transaction(account, (client) => readVersion(client, account)),
    cancel: (account: Account, operationId: string) =>
      transaction(account, async (client) => {
        const { rows } = await client.query<{ code: string }>(
          'SELECT fitquest.cancel_account_reset($1,$2,$3) AS code',
          [account.sessionId, account.dataVersion ?? null, operationId],
        );
        if (rows[0]?.code === 'session_ended') throw new OnboardingError(401, 'session_ended');
        if (rows[0]?.code !== 'reset_status') throw new OnboardingError(503, 'unavailable');
        return readVersion(client, account);
      }),
    reset: (account: Account, operationId: string) =>
      transaction(account, async (client) => {
        await client.query("SET LOCAL statement_timeout = '10s'");
        const { rows } = await client.query<{ code: string }>(
          'SELECT fitquest.reset_account_data($1,$2,$3) AS code',
          [account.sessionId, account.dataVersion ?? null, operationId],
        );
        const code = rows[0]?.code;
        if (code === 'session_ended') throw new OnboardingError(401, code);
        if (
          code === 'account_data_changed' ||
          code === 'account_reset_busy' ||
          code === 'account_reset_cancelled'
        )
          throw new OnboardingError(409, code);
        if (code !== 'reset_completed') throw new OnboardingError(503, 'unavailable');
        return readVersion(client, account);
      }),
  };
}
export type AccountResetStore = ReturnType<typeof accountResetStore>;
