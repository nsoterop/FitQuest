import type { RunDistanceUnit } from '../../../../backend/src/shared/journalContract';

export function convertDistance(distance: number, from: RunDistanceUnit, to: RunDistanceUnit) {
  if (from === to) return distance;
  return from === 'mi' ? distance * 1.609344 : distance / 1.609344;
}

export function distanceNumber(distance: number) {
  return new Intl.NumberFormat('en-US', {
    useGrouping: false,
    maximumFractionDigits: distance < 0.001 ? 6 : 3,
  }).format(distance);
}

export function distanceTarget(value: string, source: string, preferred: RunDistanceUnit) {
  const from = /^(mi|miles?)$/i.test(source)
    ? 'mi'
    : /^(km|kilomet(?:er|re)s?)$/i.test(source)
      ? 'km'
      : null;
  if (!from || from === preferred) return `${value} ${source.toLowerCase()}`;
  return `${value
    .split('–')
    .map((n) => distanceNumber(convertDistance(Number(n), from, preferred)))
    .join('–')} ${preferred}`;
}
