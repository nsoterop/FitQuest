import type { Pool, PoolClient } from 'pg';
import type { Account } from './auth.js';
import { lockAccountData } from './accountResetStore.js';
import { OnboardingError } from '../onboarding/onboardingError.js';

export function accountTransaction(pool: Pool) {
  return async function tx<T>(a: Account, fn: (c: PoolClient) => Promise<T>) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('fitquest.user_id',$1,true)", [a.userId]);
      if (
        !(
          await c.query('SELECT fitquest.onboarding_session_guard($1,$2) AS active', [
            a.sessionId,
            a.userId,
          ])
        ).rows[0]?.active
      )
        throw new OnboardingError(401, 'session_ended');
      await lockAccountData(c, a);
      const value = await fn(c);
      await c.query('COMMIT');
      return value;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  };
}
