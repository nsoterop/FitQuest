import { accountTransaction } from './accountTransaction.js';
import type { Pool, PoolClient } from 'pg';
import type { Account } from './auth.js';
import { OnboardingError } from '../onboarding/onboardingError.js';
import {
  validPreferencesChange,
  type AccountPreferences,
  type PreferencesChange,
} from '../../shared/accountPreferences.js';
export function preferencesStore(pool: Pool) {
  const tx = accountTransaction(pool);
  async function read(c: PoolClient, a: Account): Promise<AccountPreferences> {
    const r = (
      await c.query(
        'SELECT weight_unit,revision FROM fitquest.account_preferences WHERE user_id=$1',
        [a.userId],
      )
    ).rows[0];
    return r
      ? { weightUnit: r.weight_unit, revision: r.revision }
      : { weightUnit: 'lb', revision: 0 };
  }
  return {
    read: (a: Account) => tx(a, (c) => read(c, a)),
    save(a: Account, change: PreferencesChange) {
      if (!validPreferencesChange(change)) throw new OnboardingError(400, 'invalid_request');
      return tx(a, async (c) => {
        const current = await read(c, a);
        if (current.revision !== change.expectedRevision)
          throw new OnboardingError(409, 'preferences_changed');
        if (current.weightUnit === change.weightUnit) return current;
        const next = { weightUnit: change.weightUnit, revision: current.revision + 1 };
        await c.query(
          'INSERT INTO fitquest.account_preferences(user_id,weight_unit,revision) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET weight_unit=EXCLUDED.weight_unit,revision=EXCLUDED.revision,updated_at=now()',
          [a.userId, next.weightUnit, next.revision],
        );
        return next;
      });
    },
  };
}
export type PreferencesStore = ReturnType<typeof preferencesStore>;
