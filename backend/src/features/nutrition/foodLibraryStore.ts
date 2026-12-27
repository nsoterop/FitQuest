import { preserveSecondaryNutrients, sameFoodPortion } from './foodCompatibility.js';
import { lockAccountData } from '../account/accountResetStore.js';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import type { Account } from '../account/auth.js';
import { OnboardingError } from '../onboarding/onboardingError.js';
import { foodId, foodToday, foodNutrients } from '../../shared/foodContract.js';
import {
  validLibraryCommand,
  libraryFromEntry,
  libraryFood,
  type LibraryCommand,
  type LibraryState,
  type LibraryItem,
  type LibraryReceipt,
} from '../../shared/foodContract.js';
type LibraryReceiptRow = { id: string; library_id: string; entry_id: string | null };
const fail = (code: string, status = 409): never => {
  throw new OnboardingError(status, code);
};
const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? '[' + v.map(canonical).join(',') + ']'
    : v && typeof v === 'object'
      ? '{' +
        Object.keys(v)
          .sort()
          .map((k) => JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k]))
          .join(',') +
        '}'
      : JSON.stringify(v);
const receipt = (r: LibraryReceiptRow): LibraryReceipt => ({
  id: r.id,
  libraryId: r.library_id,
  entryId: r.entry_id,
});
export function foodLibraryStore(pool: Pool) {
  async function tx<T>(a: Account, fn: (c: PoolClient) => Promise<T>) {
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
        fail('session_ended', 401);
      await lockAccountData(c, a);
      const result = await fn(c);
      await c.query('COMMIT');
      return result;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  return {
    read: (a: Account): Promise<LibraryState> =>
      tx(a, async (c) => ({
        items: (
          await c.query(
            'SELECT id,revision,document FROM fitquest.food_library WHERE user_id=$1 ORDER BY updated_at DESC,id',
            [a.userId],
          )
        ).rows,
      })),
    readOperation: (a: Account, id: string) => {
      if (!foodId(id)) fail('invalid_request', 400);
      return tx(a, async (c) => {
        const r = (
          await c.query(
            'SELECT * FROM fitquest.food_library_operations WHERE user_id=$1 AND id=$2',
            [a.userId, id],
          )
        ).rows[0];
        if (!r) fail('food_operation_missing', 404);
        return receipt(r);
      });
    },
    command: (a: Account, command: LibraryCommand) => {
      if (!validLibraryCommand(command)) fail('invalid_request', 400);
      const cmd = command,
        digest = createHash('sha256').update(canonical(cmd)).digest('hex');
      return tx(a, async (c) => {
        const old = (
          await c.query(
            'SELECT * FROM fitquest.food_library_operations WHERE user_id=$1 AND id=$2',
            [a.userId, cmd.operationId],
          )
        ).rows[0];
        if (old) {
          if (old.digest !== digest) fail('operation_conflict');
          return receipt(old);
        }
        let libraryId: string,
          entryId: string | null = null;
        async function loadItems(selections: { libraryId: string; expectedRevision: number }[]) {
          const { rows } = await c.query<LibraryItem>(
            'SELECT id,revision,document FROM fitquest.food_library WHERE user_id=$1 AND id=ANY($2::uuid[])',
            [a.userId, selections.map((i) => i.libraryId)],
          );
          return selections.map((selection) => {
            const item = rows.find((row) => row.id === selection.libraryId.toLowerCase());
            if (!item || item.revision !== selection.expectedRevision)
              return fail('library_changed');
            return item;
          });
        }
        if (cmd.kind === 'log' || cmd.kind === 'logBatch') {
          if (cmd.date > foodToday(cmd.timeZone)) fail('future_food', 422);
          const selections = cmd.kind === 'log' ? [cmd] : cmd.items;
          const items = await loadItems(selections);
          // The existing operation receipt references the first entry. All entries and the receipt commit together.
          libraryId = items[0]!.id;
          entryId = randomUUID();
          const documents = items.map((item, index) =>
            libraryFood(
              item,
              selections[index]!.servings,
              cmd.date,
              cmd.kind === 'log' ? cmd.time : null,
              cmd.timeZone,
            ),
          );
          await c.query(
            `INSERT INTO fitquest.food_entries(user_id,id,revision,consumed_date,document)
             SELECT $1,entry_id,1,$2,document FROM unnest($3::uuid[],$4::jsonb[]) AS entries(entry_id,document)`,
            [
              a.userId,
              cmd.date,
              items.map((_, i) => (i === 0 ? entryId : randomUUID())),
              documents,
            ],
          );
          await c.query(
            'INSERT INTO fitquest.food_days(user_id,date,revision,complete) VALUES($1,$2,1,false) ON CONFLICT(user_id,date) DO UPDATE SET revision=food_days.revision+1,complete=false',
            [a.userId, cmd.date],
          );
        } else {
          const item =
            cmd.kind === 'save' && cmd.libraryId
              ? (
                  await loadItems([
                    { libraryId: cmd.libraryId, expectedRevision: cmd.expectedRevision! },
                  ])
                )[0]
              : undefined;
          let document;
          if (cmd.kind === 'saveEntry') {
            const entry = (
              await c.query(
                'SELECT document,revision,deleted_at FROM fitquest.food_entries WHERE user_id=$1 AND id=$2',
                [a.userId, cmd.entryId],
              )
            ).rows[0];
            if (!entry || entry.deleted_at || entry.revision !== cmd.expectedRevision)
              fail('food_changed');
            document = libraryFromEntry(entry.document);
          } else {
            document = cmd.document;
            if (cmd.estimateOperation) {
              const estimate = (
                await c.query(
                  `SELECT o.candidate FROM fitquest.food_operations o
                 JOIN fitquest.onboarding_attempts a ON a.user_id=o.user_id AND a.id=o.attempt_id
                 WHERE o.user_id=$1 AND o.id=$2 AND o.status='completed'
                   AND a.prompt_version='recipe-estimate-v1' AND o.created_at>now()-interval '24 hours'`,
                  [a.userId, cmd.estimateOperation],
                )
              ).rows[0]?.candidate?.document;
              if (
                !estimate ||
                !isDeepStrictEqual(
                  estimate.items,
                  document.ingredients.map((i) => i.item),
                ) ||
                !isDeepStrictEqual(estimate.assumptions, document.assumptions) ||
                document.ingredients.some((i) => i.amount !== 1)
              )
                fail('food_candidate_changed');
            }
            for (const ingredient of document.ingredients)
              for (const n of foodNutrients)
                if (
                  ingredient.item.nutrients[n]?.source === 'estimated' &&
                  !cmd.estimateOperation &&
                  !item?.document.ingredients.some(
                    (i) =>
                      sameFoodPortion(i.item, ingredient.item) &&
                      isDeepStrictEqual(i.item.nutrients[n], ingredient.item.nutrients[n]),
                  )
                )
                  fail('food_source_changed', 422);
            const basis = item?.document.ingredients.map((ingredient) => ingredient.item) ?? [];
            document = {
              ...document,
              ingredients: document.ingredients.map((ingredient) => ({
                ...ingredient,
                item: preserveSecondaryNutrients(ingredient.item, basis),
              })),
            };
          }
          if (
            !item &&
            (
              await c.query(
                'SELECT count(*)::int AS count FROM fitquest.food_library WHERE user_id=$1',
                [a.userId],
              )
            ).rows[0].count >= 200
          )
            fail('library_full', 422);
          libraryId = item?.id ?? randomUUID();
          await c.query(
            'INSERT INTO fitquest.food_library(user_id,id,revision,document) VALUES($1,$2,1,$3) ON CONFLICT(user_id,id) DO UPDATE SET revision=food_library.revision+1,document=$3,updated_at=now()',
            [a.userId, libraryId, document],
          );
        }
        const r = (
          await c.query(
            'INSERT INTO fitquest.food_library_operations(user_id,id,digest,library_id,entry_id) VALUES($1,$2,$3,$4,$5) RETURNING *',
            [a.userId, cmd.operationId, digest, libraryId, entryId],
          )
        ).rows[0];
        return receipt(r);
      });
    },
  };
}
export type FoodLibraryStore = ReturnType<typeof foodLibraryStore>;
