import { accountRequestHeaders } from './accountRequestHeaders.ts';
import { foodId } from '../../../../backend/src/shared/foodContract';

export type ResetStatus = { dataVersion: string | null; operationId: string | null };
export type PendingReset = { operationId: string; dataVersion: string | null };
export class ResetError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
export async function accountResetRequest(
  token: string,
  pending?: PendingReset,
  cancel = false,
): Promise<ResetStatus> {
  const url = new URL(process.env.EXPO_PUBLIC_API_URL ?? '');
  if (!token || url.protocol !== 'https:' || url.username || url.password)
    throw Error('Unavailable');
  url.pathname =
    url.pathname.replace(/\/$/, '') + (cancel ? '/account/reset/cancel' : '/account/reset');
  url.search = '';
  url.hash = '';
  const credential = pending?.dataVersion ? `${token}|${pending.dataVersion}` : token;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url.toString(), {
      method: pending ? 'POST' : 'GET',
      headers: {
        ...accountRequestHeaders(credential),
        ...(pending && { 'Content-Type': 'application/json' }),
      },
      body: pending
        ? JSON.stringify({
            operationId: pending.operationId,
            ...(!cancel && { acknowledged: true }),
          })
        : undefined,
      signal: controller.signal,
    });
    if (response.status === 401) throw new ResetError('session_ended');
    const body = await response.json();
    if (!response.ok) throw new ResetError(body?.code ?? 'unavailable');
    if (
      !body ||
      !(
        (body.dataVersion === null && body.operationId === null) ||
        (foodId(body.dataVersion) && foodId(body.operationId))
      )
    )
      throw Error('Unavailable');
    return body;
  } finally {
    clearTimeout(timeout);
  }
}
