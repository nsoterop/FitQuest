// Legacy plan readers use strict row keys. Project optional hints only at transport;
// never rewrite saved plans, accepted history, source snapshots or operation digests.
export function legacyLoggingPayload(value: unknown, hideLogging = true): unknown {
  if (Array.isArray(value)) return value.map((item) => legacyLoggingPayload(item, hideLogging));
  if (!value || typeof value !== 'object') return value;
  const object = value as Record<string, unknown>;
  const exercise =
    typeof object.prescription === 'string' &&
    (typeof object.exercise === 'string' ||
      (typeof object.name === 'string' &&
        typeof object.id === 'string' &&
        Number.isInteger(object.position)));
  return Object.fromEntries(
    Object.entries(object)
      .filter(([key]) => !exercise || (key !== 'target' && (!hideLogging || key !== 'logging')))
      .map(([key, v]) => [key, legacyLoggingPayload(v, hideLogging)]),
  );
}
