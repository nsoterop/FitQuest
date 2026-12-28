import type { RunDistanceUnit } from '../../../backend/src/shared/journalContract';
import { distanceTarget } from '../features/account/distanceUnits';
// Accept only an explicit dose at the beginning of the prescription or its work block.
const amount = String.raw`\d+(?:\.\d+)?(?:\s*(?:[–—-]|to)\s*\d+(?:\.\d+)?)?`;
const repCount = String.raw`\d{1,3}(?:\s*(?:[–—-]|to)\s*\d{1,3})?`;
const measure = String.raw`seconds?|secs?|s|minutes?|mins?|hours?|hrs?|sec|min|hr|miles?|mi|kilometers?|kilometres?|km|meters?|metres?|m|yards?|yds?|feet|ft|reps?`;
const dose = new RegExp(
  String.raw`^(${amount})\s*(?:(?:easy|steady)\s+)?(${measure})\b(?!\s*(?:\/\s*(?!(?:side|arm|leg|hand)\b)|per\s+(?:${measure})\b|(?:or|to)\s*\d|(?:of\s+)?(?:rest|recovery)\b))`,
  'i',
);
const count = /^(\d{1,2})\s*(?:[×x]\s*|(?:sets?|rounds?|intervals?)\s*(?:of\b|[×x:])\s*)/i;
const action =
  /^(?:(?:run|jog|walk|swim|bike|cycle|ride|row|hike|hold|carry|sprint|skip|cover)\s+(?:(?:easy|steady)\s+)?(?:for\s+)?|(?:work|distance|duration)\s*:\s*)/i;
const clockLabel =
  /^(?:\[|\()?\s*(?:\d{1,3}:\d{2}\s*[–—-]\s*\d{1,3}:\d{2}|(?:minutes?|mins?)\s+\d{1,3}\s*[–—-]\s*\d{1,3}|\d{1,3}\s*[–—-]\s*\d{1,3}\s*(?:minutes?|mins?))\s*(?:\]|\))?\s*[:·–—-]\s*/i;

function displayUnit(unit: string) {
  if (/^s/i.test(unit)) return 'sec';
  if (/^min/i.test(unit)) return 'min';
  if (/^h/i.test(unit)) return 'hr';
  return unit.toLowerCase();
}

function sideLabel(remainder: string) {
  const side = remainder.match(
    /^\s*(?:(?:per|each)\s+(side|arm|leg|hand)|(side|arm|leg|hand)\s+each|\/\s*(side|arm|leg|hand))\b/i,
  );
  return side ? ` per ${(side[1] ?? side[2] ?? side[3])!.toLowerCase()}` : '';
}

export function prescriptionDose(prescription: string, distanceUnit: RunDistanceUnit = 'mi') {
  const work = prescription.trim().replace(clockLabel, '');
  const repeats = work.match(count);
  const lead = work.slice(repeats?.[0].length ?? 0).replace(action, '');
  if (repeats && Number(repeats[1]) === 0)
    return { text: '', repSide: '', measured: false, explicitCount: false };
  const explicit = lead.match(dose);
  if (explicit && Number.parseFloat(explicit[1]!) > 0) {
    const [, value, unit] = explicit;
    const remainder = lead.slice(explicit[0].length);
    const side = sideLabel(remainder);
    const formattedUnit = displayUnit(unit!);
    const minutes =
      formattedUnit === 'hr'
        ? remainder.match(/^\s+([1-5]?\d)\s*(?:minutes?|mins?)\b/i)?.[1]
        : null;
    const formattedValue = value!.replace(/\s*(?:[-–—]|to)\s*/gi, '–');
    return {
      text: `${repeats ? `${repeats[1]} × ` : ''}${distanceTarget(formattedValue, formattedUnit, distanceUnit)}${minutes ? ` ${minutes} min` : ''}${side}`,
      repSide: /^rep/i.test(unit!) ? side : '',
      measured: !/^rep/i.test(unit!),
      explicitCount: !!repeats,
    };
  }
  // In explicit set notation, a bare integer or range can be reps. A trailing unit,
  // pace, or unrelated noun makes it ambiguous.
  const reps =
    repeats && !/rounds?|intervals?/i.test(repeats[0])
      ? lead.match(
          new RegExp(
            String.raw`^${repCount}(?=\s*(?:$|[;,]|\.(?!\d)|@|at\b|per\s+(?:side|arm|leg|hand)\b|each\s+(?:side|arm|leg|hand)\b|/side\b))`,
            'i',
          ),
        )
      : null;
  const repSide = reps ? sideLabel(lead.slice(reps[0].length)) : '';
  const roundSide =
    repeats && !reps
      ? lead.match(
          new RegExp(
            String.raw`^${repCount}(?=\s*(?:(?:per|each)\s+(?:side|arm|leg|hand)\b|/side\b))`,
            'i',
          ),
        )
      : null;
  const side = repSide || (roundSide ? sideLabel(lead.slice(roundSide[0].length)) : '');
  const countText = reps?.[0] ?? roundSide?.[0];
  return {
    text: countText
      ? `${repeats![1]} × ${countText.replace(/\s*(?:[-–—]|to)\s*/gi, '–')}${side}`
      : '',
    repSide: side,
    measured: false,
    explicitCount: !!repeats,
  };
}

export function runWalkIntervalDose(prescription: string, distanceUnit: RunDistanceUnit) {
  const work = prescription.trim().replace(clockLabel, '');
  const repeats = work.match(count);
  if (!repeats || Number(repeats[1]) === 0) return '';
  const pair = work
    .slice(repeats[0].length)
    .match(/^(run|jog) (.+?)(?:[,;]\s*(?:then\s+)?|\s+(?:then|and)\s+)walk (.+)$/i);
  if (!pair) return '';
  const run = prescriptionDose(`${pair[1]} ${pair[2]}`, distanceUnit);
  const walk = prescriptionDose(`walk ${pair[3]}`, distanceUnit);
  if (!run.measured || !walk.measured) return '';
  return `${repeats[1]} × (${run.text} ${pair[1]!.toLowerCase()} + ${walk.text} walk)`;
}
