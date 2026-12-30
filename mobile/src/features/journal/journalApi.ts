import { accountRequestHeaders } from '../account/accountRequestHeaders.ts';
import {
  validWorkoutProgress,
  type WorkoutProgress,
} from '../../../../backend/src/shared/workoutProgress';
import {
  validJournal,
  validJournalCompletions,
  validJournalSessionStates,
  validRunDistance,
  type JournalSessionStates,
  type Journal,
  type JournalCommand,
  type JournalReceipt,
  type JournalList,
  type JournalCompletions,
} from '../../../../backend/src/shared/journalContract';
import { foodId } from '../../../../backend/src/shared/foodContract';
export const journalMessage = (code: string) =>
  (
    ({
      journal_changed:
        'This log changed elsewhere. Your edits are kept. Review the saved version before applying your changes.',
      journal_source_unavailable:
        'This accepted prescription could not be found. Your other logs remain available in workout history.',
      journal_missing: 'This workout log could not be found.',
      future_journal: 'Choose today or an earlier performed date.',
      invalid_request:
        'Check your date, units and numeric entries. Blank means unlogged; zero is allowed.',
      operation_conflict:
        'This saved request conflicts with an earlier operation. Your draft is kept.',
      session_ended: 'Your session ended. Sign in again to resume this account’s journal.',
      journal_client_update_required:
        'This workout uses newer logging features. Open the latest app update; your saved data is kept.',
    }) as Record<string, string>
  )[code] ??
  'The save could not be confirmed. Your draft is kept. Retry the same request to check saved status.';
export class JournalError extends Error {
  code: string;
  constructor(code: string) {
    super(journalMessage(code));
    this.code = code;
  }
}
export async function journalRequest<
  T extends
    | Journal
    | JournalList
    | JournalReceipt
    | JournalCompletions
    | JournalSessionStates
    | WorkoutProgress,
>(path: string, token: string, signal: AbortSignal, command?: JournalCommand): Promise<T> {
  try {
    const u = new URL(process.env.EXPO_PUBLIC_API_URL ?? '');
    if (u.protocol !== 'https:' || u.username || u.password || !token || signal.aborted)
      throw Error();
    const suffix = new URL('/workout-journal' + path, u.origin);
    u.pathname = u.pathname.replace(/\/$/, '') + suffix.pathname;
    u.search = suffix.search;
    u.hash = '';
    const r = await fetch(u.toString(), {
      method: command ? 'POST' : 'GET',
      headers: {
        ...accountRequestHeaders(token),
        'X-FitQuest-Logging': '2',
        'X-FitQuest-Targets': '1',
        'X-FitQuest-Swap': '1',
        'X-FitQuest-Run': '1',
        'X-FitQuest-Effort': '1',
        'X-FitQuest-Workout-Date': '1',
        ...(command ? { 'Content-Type': 'application/json' } : {}),
      },
      body: command ? JSON.stringify(command) : undefined,
      signal,
    });
    if (signal.aborted) throw Error();
    if (r.status === 401) throw new JournalError('session_ended');
    const v = await r.json();
    if (r.status !== 200) throw new JournalError(v?.code ?? 'unavailable');
    if (!v || typeof v !== 'object') throw Error();
    if (path.startsWith('/operations/') || command) {
      if (
        !foodId(v.id) ||
        !foodId(v.journalId) ||
        !Number.isSafeInteger(v.revision) ||
        v.revision < 1 ||
        v.revision > 1000000 ||
        (command &&
          (v.id !== command.operationId ||
            (command.kind === 'save' &&
              (v.journalId !== command.journalId || v.revision !== command.expectedRevision + 1))))
      )
        throw Error();
    } else if (path === '/progress') {
      if (!validWorkoutProgress(v)) throw Error();
    } else if (path.startsWith('/session-states?')) {
      if (!validJournalSessionStates(v)) throw Error();
    } else if (path.startsWith('/completed-sessions?') || path.startsWith('/finished-sessions?')) {
      if (!validJournalCompletions(v)) throw Error();
    } else if (path.startsWith('?') || path === '') {
      if (
        !Array.isArray(v.items) ||
        v.items.length > 50 ||
        v.items.some(
          (item: JournalList['items'][number]) =>
            !item ||
            (item.run !== undefined &&
              (!item.run ||
                !validRunDistance(item.run.distance) ||
                !['mi', 'km'].includes(item.run.unit) ||
                !['finished', 'completed'].includes(item.outcome))),
        )
      )
        throw Error();
    } else if (!validJournal(v)) throw Error();
    return v as T;
  } catch (e) {
    if (e instanceof JournalError) throw e;
    throw new JournalError('unavailable');
  }
}
