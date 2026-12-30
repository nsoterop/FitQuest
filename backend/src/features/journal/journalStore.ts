import { progressWorkout } from './progressProjection.js';
import type { WorkoutProgress } from '../../shared/workoutProgress.js';
import { strengthSuperset, supersetComponentName } from '../../shared/strengthSuperset.js';
import { accountTransaction } from '../account/accountTransaction.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Account } from '../account/auth.js';
import { OnboardingError } from '../onboarding/onboardingError.js';
import { foodId } from '../../shared/foodContract.js';
import {
  validSavedDocument,
  legacyDocumentPlanVersion,
  type ExerciseRow,
} from '../../shared/documentPlanContract.js';
import {
  validJournalCommand,
  validRunDistance,
  journalHasWork,
  journalToday,
  type Journal,
  type JournalCommand,
  type JournalSnapshot,
  type JournalReceipt,
  type JournalList,
  type JournalCompletions,
  type SetGroup,
  type JournalSessionStates,
} from '../../shared/journalContract.js';
type JournalRow = {
  id: string;
  revision: number;
  created_at: Date;
  updated_at: Date;
  document: Journal['document'];
  snapshot: Journal['snapshot'];
};
type JournalReceiptRow = { id: string; journal_id: string; revision: number };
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
const hash = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');
const record = (r: JournalRow): Journal => ({
  id: r.id,
  revision: r.revision,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  snapshot: r.snapshot,
  document: r.document,
});
const receipt = (r: JournalReceiptRow): JournalReceipt => ({
  id: r.id,
  journalId: r.journal_id,
  revision: r.revision,
});
const group = (): SetGroup => ({
  id: randomUUID(),
  weight: null,
  sets: null,
  reps: null,
  unit: 'lb',
  removed: false,
});
export function journalStore(pool: Pool) {
  const tx = accountTransaction(pool);
  return {
    progress: (a: Account): Promise<WorkoutProgress> =>
      tx(a, async (c) => {
        const { rows } = await c.query<Pick<JournalRow, 'document' | 'snapshot'>>(
          `SELECT document,snapshot FROM fitquest.workout_journals
        WHERE user_id=$1 AND document->>'outcome' IN ('finished','completed','partial')
        ORDER BY document->>'performedDate' DESC,created_at DESC,id LIMIT 401`,
          [a.userId],
        );
        return {
          truncated: rows.length > 400,
          workouts: rows.slice(0, 400).map((row) => progressWorkout(row.document, row.snapshot)),
        };
      }),
    sessionStates: (
      a: Account,
      planId: string,
      revision: number,
    ): Promise<JournalSessionStates> => {
      if (!foodId(planId) || !Number.isSafeInteger(revision) || revision < 1 || revision > 1000000)
        fail('invalid_request', 400);
      return tx(a, async (c) => {
        const plan = (
          await c.query('SELECT dates FROM fitquest.training_plans WHERE user_id=$1 AND id=$2', [
            a.userId,
            planId,
          ])
        ).rows[0];
        if (!plan) fail('journal_source_unavailable', 404);
        const sources = (plan.dates as string[]).flatMap((date) =>
          Array.from({ length: 12 }, (_, sessionIndex) =>
            hash({ planId, revision, date, sessionIndex }),
          ),
        );
        const rows = (
          await c.query(
            `SELECT DISTINCT ON(source_key) id,snapshot->'source' AS source,document FROM fitquest.workout_journals WHERE user_id=$1 AND source_key=ANY($2::text[]) ORDER BY source_key,created_at DESC,id DESC LIMIT 84`,
            [a.userId, sources],
          )
        ).rows;
        return {
          planId,
          revision,
          sessions: rows.map((r) => ({
            date: r.source.date,
            sessionIndex: r.source.sessionIndex,
            journalId: r.id,
            hasWork: journalHasWork(r.document),
            finished: r.document.outcome !== 'in_progress',
          })),
        };
      });
    },
    completedSessions: (
      a: Account,
      planId: string,
      revision: number,
      includeFinished = false,
    ): Promise<JournalCompletions> => {
      if (!foodId(planId) || !Number.isSafeInteger(revision) || revision < 1 || revision > 1000000)
        fail('invalid_request', 400);
      return tx(a, async (c) => {
        const plan = (
          await c.query('SELECT dates FROM fitquest.training_plans WHERE user_id=$1 AND id=$2', [
            a.userId,
            planId,
          ])
        ).rows[0];
        if (!plan) fail('journal_source_unavailable', 404);
        // Use the existing account/source index; return no actuals, notes or snapshots.
        const sources = (plan.dates as string[]).flatMap((date) =>
          Array.from({ length: 12 }, (_, sessionIndex) =>
            hash({ planId, revision, date, sessionIndex }),
          ),
        );
        const sessions = (
          await c.query(
            `SELECT DISTINCT snapshot->'source'->>'date' AS date,
              (snapshot->'source'->>'sessionIndex')::integer AS "sessionIndex"
             FROM fitquest.workout_journals
             WHERE user_id=$1 AND source_key=ANY($2::text[])
               AND document->>'outcome'=ANY($3::text[])
             ORDER BY date,"sessionIndex" LIMIT 84`,
            [a.userId, sources, includeFinished ? ['completed', 'finished'] : ['completed']],
          )
        ).rows;
        return { planId, revision, sessions };
      });
    },
    list: (a: Account, offset = 0): Promise<JournalList> => {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000)
        fail('invalid_request', 400);
      return tx(a, async (c) => {
        const rows = (
          await c.query<JournalList['items'][number]>(
            `SELECT id, revision, document->>'title' AS title,
                    document->>'performedDate' AS "performedDate",
                    document->>'performedAt' AS "performedAt",
                    document->>'outcome' AS outcome, updated_at AS "updatedAt",
                    CASE WHEN document->>'outcome' IN ('finished', 'completed')
                          AND document->'run'->'recorded' = 'true'::jsonb
                         THEN jsonb_build_object('distance', document->'run'->'distance',
                                                 'unit', document->'run'->'unit')
                    END AS run
             FROM fitquest.workout_journals
             WHERE user_id=$1 ORDER BY updated_at DESC,id LIMIT 51 OFFSET $2`,
            [a.userId, offset],
          )
        ).rows;
        const items = rows
          .slice(0, 50)
          .map(({ run, ...item }) =>
            run && validRunDistance(run.distance) && (run.unit === 'mi' || run.unit === 'km')
              ? { ...item, run }
              : item,
          );
        return { items, nextOffset: rows.length > 50 ? offset + 50 : null };
      });
    },
    read: (a: Account, id: string) => {
      if (!foodId(id)) fail('invalid_request', 400);
      return tx(a, async (c) => {
        const r = (
          await c.query('SELECT * FROM fitquest.workout_journals WHERE user_id=$1 AND id=$2', [
            a.userId,
            id,
          ])
        ).rows[0];
        if (!r) fail('journal_missing', 404);
        return record(r);
      });
    },
    readOperation: (a: Account, id: string) => {
      if (!foodId(id)) fail('invalid_request', 400);
      return tx(a, async (c) => {
        const r = (
          await c.query(
            'SELECT * FROM fitquest.workout_journal_operations WHERE user_id=$1 AND id=$2',
            [a.userId, id],
          )
        ).rows[0];
        if (!r) fail('journal_operation_missing', 404);
        return receipt(r);
      });
    },
    command: (a: Account, cmd: JournalCommand) => {
      if (!validJournalCommand(cmd) || Buffer.byteLength(JSON.stringify(cmd)) > 128000)
        fail('invalid_request', 400);
      return tx(a, async (c) => {
        const digest = hash(cmd),
          old = (
            await c.query(
              'SELECT * FROM fitquest.workout_journal_operations WHERE user_id=$1 AND id=$2',
              [a.userId, cmd.operationId],
            )
          ).rows[0];
        if (old) {
          if (old.digest !== digest) fail('operation_conflict');
          return receipt(old);
        }
        let journalId: string, revision: number;
        if (cmd.kind === 'begin') {
          const sourceKey = cmd.source ? hash(cmd.source) : null;
          const existing =
            sourceKey && !cmd.repeat
              ? (
                  await c.query(
                    'SELECT id,revision FROM fitquest.workout_journals WHERE user_id=$1 AND source_key=$2 ORDER BY created_at DESC,id LIMIT 1',
                    [a.userId, sourceKey],
                  )
                ).rows[0]
              : null;
          if (existing) {
            journalId = existing.id;
            revision = existing.revision;
          } else {
            let snapshot: JournalSnapshot = {
              source: cmd.source,
              schemaVersion: null,
              acceptedAt: null,
              timeZone: null,
              session: null,
              fingerprint: hash(null),
              exercises: [],
              workoutMarkdown: null,
            };
            let title = cmd.title.trim() || 'Unplanned workout';
            if (cmd.source) {
              const ref = cmd.source,
                p = (
                  await c.query(
                    'SELECT * FROM fitquest.training_plans WHERE user_id=$1 AND id=$2',
                    [a.userId, ref.planId],
                  )
                ).rows[0];
              const accepted = p?.document_history?.find(
                (h: {
                  revision: number;
                  schemaVersion?: import('../../shared/documentPlanContract.js').DocumentVersion;
                  plan: import('../../shared/documentPlanContract.js').RowDocumentPlan;
                }) => h.revision === ref.revision,
              );
              const version = accepted?.schemaVersion ?? legacyDocumentPlanVersion;
              if (!accepted || !validSavedDocument(accepted.plan, p.dates, version))
                fail('journal_source_unavailable');
              const session = accepted.plan.days.find(
                (
                  d: import('../../shared/documentPlanContract.js').RowDocumentPlan['days'][number],
                ) => d.date === ref.date,
              )?.sessions[ref.sessionIndex];
              if (!session) fail('journal_source_unavailable');
              title = session.title;
              const sourceRows: ExerciseRow[] = session.exercises ?? [];
              let remainingRows = 96 - sourceRows.length;
              const rows = sourceRows.flatMap((row, position) => {
                if ((row.loggingMode ?? 'completion') !== 'completion') return [row];
                const components = strengthSuperset(row.exercise, row.prescription);
                if (!components.length || components.length - 1 > remainingRows) return [row];
                remainingRows -= components.length - 1;
                return components.map((component, i) => ({
                  ...component,
                  exercise: supersetComponentName(component.exercise, position, i),
                  logging: { ...component.logging!, description: row.logging?.description ?? null },
                }));
              });
              snapshot = {
                source: ref,
                schemaVersion: version,
                acceptedAt: accepted.acceptedAt,
                timeZone: p.time_zone,
                session,
                fingerprint: hash({ source: ref, version, session }),
                workoutMarkdown: session.workoutMarkdown ?? null,
                exercises: rows.map((e, i) => ({
                  id: randomUUID(),
                  position: i,
                  name: e.exercise,
                  prescription: e.prescription,
                  ...(e.target === undefined ? {} : { target: e.target }),
                  mode: e.loggingMode ?? 'completion',
                  ...(e.logging ? { logging: e.logging } : {}),
                })),
              };
            }
            if (
              cmd.performedDate > journalToday(cmd.timeZone) ||
              (cmd.performedAt && Date.parse(cmd.performedAt) > Date.now() + 5 * 60_000)
            )
              fail('future_journal', 422);
            const document = {
              version: 1,
              title,
              performedDate: cmd.performedDate,
              ...(cmd.performedAt ? { performedAt: cmd.performedAt } : {}),
              timeZone: cmd.timeZone,
              outcome: 'in_progress',
              notes: '',
              results: snapshot.exercises.map((e) => ({
                id: e.id,
                name: e.name,
                mode: e.mode,
                groups: [group()],
                completed: null,
                removed: false,
              })),
            };
            journalId = randomUUID();
            revision = 1;
            await c.query(
              'INSERT INTO fitquest.workout_journals(user_id,id,revision,source_key,snapshot,document) VALUES($1,$2,1,$3,$4,$5)',
              [a.userId, journalId, sourceKey, snapshot, document],
            );
          }
        } else {
          const r = (
            await c.query<JournalRow>(
              'SELECT * FROM fitquest.workout_journals WHERE user_id=$1 AND id=$2 FOR UPDATE',
              [a.userId, cmd.journalId],
            )
          ).rows[0];
          if (!r) fail('journal_missing', 404);
          if (r.revision !== cmd.expectedRevision) fail('journal_changed');
          if (r.document.version === 2 && cmd.document.version !== 2)
            fail('journal_client_update_required');
          // Older clients save whole documents without optional measurements.
          const document = { ...cmd.document };
          if (!Object.hasOwn(document, 'effort') && Object.hasOwn(r.document, 'effort'))
            document.effort = r.document.effort;
          if (!Object.hasOwn(document, 'run') && Object.hasOwn(r.document, 'run'))
            document.run = r.document.run;
          // Older clients omit the instant. Keep it only while the original calendar date/zone remains.
          if (document.performedAt && document.performedAt !== r.document.performedAt)
            fail('journal_identity_changed', 422);
          if (
            !Object.hasOwn(document, 'performedAt') &&
            r.document.performedAt &&
            document.performedDate === r.document.performedDate &&
            document.timeZone === r.document.timeZone
          )
            document.performedAt = r.document.performedAt;
          if (document.performedAt === null) delete document.performedAt;
          if (
            document.run?.recorded &&
            document.outcome !== 'finished' &&
            canonical(document.run) !== canonical(r.document.run)
          )
            fail('invalid_request', 422);
          if (cmd.document.performedDate > journalToday(cmd.document.timeZone))
            fail('future_journal', 422);
          // Every original/result identity remains present; removals are recoverable flags.
          if (
            r.document.results.some(
              (e: { id: string; name: string }) => !cmd.document.results.some((n) => n.id === e.id),
            ) ||
            r.snapshot.exercises.some(
              (e: { id: string; name: string }) =>
                !cmd.document.results.some((n) => n.id === e.id && n.name === e.name),
            )
          )
            fail('journal_identity_changed', 422);
          if (
            document.results.some(
              (row) => row.swap?.from && r.snapshot.exercises.some((e) => e.id === row.id),
            )
          )
            fail('journal_identity_changed', 422);
          for (const prior of r.document.results) {
            const next = cmd.document.results.find((n) => n.id === prior.id)!;
            if (prior.swap && (!next.swap || prior.swap.from !== next.swap.from))
              fail('journal_client_update_required');
            if (prior.groups.some((g: { id: string }) => !next.groups.some((n) => n.id === g.id)))
              fail('journal_identity_changed', 422);
          }
          journalId = r.id;
          revision = r.revision + 1;
          await c.query(
            'UPDATE fitquest.workout_journals SET revision=$3,document=$4,updated_at=now() WHERE user_id=$1 AND id=$2',
            [a.userId, journalId, revision, document],
          );
        }
        return receipt(
          (
            await c.query(
              'INSERT INTO fitquest.workout_journal_operations(user_id,id,digest,journal_id,revision) VALUES($1,$2,$3,$4,$5) RETURNING *',
              [a.userId, cmd.operationId, digest, journalId, revision],
            )
          ).rows[0],
        );
      });
    },
  };
}
export type JournalStore = ReturnType<typeof journalStore>;
