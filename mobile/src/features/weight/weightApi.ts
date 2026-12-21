import { accountRequestHeaders } from '../account/accountRequestHeaders.ts';
import {
  validWeightEntry,
  validWeightList,
  validWeightReceipt,
  type WeightEntry,
  type WeightList,
  type WeightReceipt,
  type WeightCommand,
} from '../../../../backend/src/shared/weightContract';
export class WeightError extends Error {
  code: string;
  constructor(code: string) {
    super(
      (
        {
          weight_changed: 'This measurement changed elsewhere. Your edits are kept.',
          weight_missing: 'This measurement could not be found.',
          future_weight: 'Choose today or an earlier measurement date.',
          invalid_request:
            'Enter a valid date and a weight greater than zero, up to 10,000 in the selected unit.',
          session_ended: 'Your session ended. Sign in again to continue.',
          operation_conflict: 'This request conflicts with a previous save. Your draft is kept.',
        } as Record<string, string>
      )[code] ?? 'Could not confirm the result. Your draft is kept; retry the saved request.',
    );
    this.code = code;
  }
}
export async function weightRequest<T extends WeightEntry | WeightList | WeightReceipt>(
  path: string,
  token: string,
  signal: AbortSignal,
  command?: WeightCommand,
): Promise<T> {
  try {
    const u = new URL(process.env.EXPO_PUBLIC_API_URL ?? '');
    if (u.protocol !== 'https:' || u.username || u.password || !token || signal.aborted)
      throw Error();
    const suffix = new URL('/body-weight' + path, u.origin);
    u.pathname = u.pathname.replace(/\/$/, '') + suffix.pathname;
    u.search = suffix.search;
    u.hash = '';
    const r = await fetch(u.toString(), {
      method: command ? 'POST' : 'GET',
      headers: {
        ...accountRequestHeaders(token),
        ...(command ? { 'Content-Type': 'application/json' } : {}),
      },
      body: command ? JSON.stringify(command) : undefined,
      signal,
    });
    if (signal.aborted) throw Error();
    if (r.status === 401) throw new WeightError('session_ended');
    const v = await r.json();
    if (r.status !== 200) throw new WeightError(v?.code ?? 'unavailable');
    if (
      !(command || path.startsWith('/operations/')
        ? validWeightReceipt(v)
        : path === '' || path.startsWith('?')
          ? validWeightList(v)
          : validWeightEntry(v))
    )
      throw Error();
    return v;
  } catch (e) {
    if (e instanceof WeightError) throw e;
    throw new WeightError('unavailable');
  }
}
