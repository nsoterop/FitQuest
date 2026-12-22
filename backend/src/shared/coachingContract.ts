export const coachingConsentVersion = 'openai-coaching-v1';
export const coachingDisclosure =
  'Allow FitQuest to send your coaching messages and replies to OpenAI to discuss a plan and create a week? Avoid names, contact details and other identifying information. Saved workout and weight history require separate permission. Your reviewed plan and constraints can guide future weeks when you permit planning. You can stop future sharing here. Requests already sent may finish. OpenAI may retain API content for abuse monitoring. Each reply and week request uses the existing AI allowance.';

export type CoachingPlanPreview = { summary: string[]; schedule: string[] };
export const coachingPreviewLimits = {
  summaryLines: 2,
  summaryLength: 120,
  scheduleLines: 7,
  scheduleLength: 76,
};

export type CoachingMessage = {
  role: 'user' | 'assistant';
  content: string;
  replyKind?: 'clarification' | 'proposal';
  planPreview?: CoachingPlanPreview;
};

export function compactCoachingPreview(value: unknown): CoachingPlanPreview | null {
  if (!value || typeof value !== 'object') return null;
  const { summary, schedule } = value as Record<string, unknown>;
  const { summaryLines, summaryLength, scheduleLines, scheduleLength } = coachingPreviewLimits;
  const shortLines = (lines: unknown, min: number, max: number, length: number) => {
    if (!Array.isArray(lines) || lines.length < min || lines.length > max) return null;
    if (
      lines.some(
        (line) =>
          typeof line !== 'string' ||
          !line.trim() ||
          line.length > length ||
          /[\r\n\u2028\u2029]/.test(line),
      )
    )
      return null;
    return lines.map((line: string) => line.trim());
  };
  const shortSummary = shortLines(summary, summaryLines, summaryLines, summaryLength);
  const shortSchedule = shortLines(schedule, scheduleLines, scheduleLines, scheduleLength);
  const days = [
    /^mon(?:day)?\b/i,
    /^tue(?:sday)?\b/i,
    /^wed(?:nesday)?\b/i,
    /^thu(?:rsday)?\b/i,
    /^fri(?:day)?\b/i,
    /^sat(?:urday)?\b/i,
    /^sun(?:day)?\b/i,
  ];
  return shortSummary && shortSchedule?.every((row, i) => days[i]!.test(row))
    ? { summary: shortSummary, schedule: shortSchedule }
    : null;
}
// Compact display for free-form replies. The full reply remains the source for generation.
export function coachingPlanExcerpt(text: string): CoachingPlanPreview {
  const { summaryLength, scheduleLength, scheduleLines } = coachingPreviewLimits;
  const day =
    /^(mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|day [1-7])\b/i;
  const short = (line: string, limit: number) =>
    line.length > limit
      ? `${line
          .slice(0, limit - 1)
          .replace(/\s+\S*$/, '')
          .trimEnd()}…`
      : line;
  const lines = text
    .split(/\r?\n/)
    .map((raw) =>
      raw
        .replace(/^[\s#>*|–•-]+/, '')
        .replace(/^\d+[.)]\s+/, '')
        .replace(/[*_`]/g, '')
        .trim(),
    )
    .filter(Boolean);
  const rows = new Map<string, string>();
  const introduction: string[] = [];
  let inSchedule = false;
  let splitColumns = false;
  for (const line of lines) {
    if (/^day\s*\|/i.test(line)) {
      inSchedule = true;
      splitColumns = /\|\s*(?:am|morning)\s*\|\s*(?:pm|evening)\b/i.test(line);
      continue;
    }
    const label = line.match(day)?.[0];
    if (!label) {
      if (!inSchedule && /[.!]$/.test(line)) introduction.push(line);
      continue;
    }
    const rest = line.slice(label.length);
    if (!/^\s*[:|.·–—-]/.test(rest)) continue;
    inSchedule = true;
    const sessions = rest
      .replace(/^[\s:|.·–—-]+/, '')
      .split('|')
      .slice(0, splitColumns ? 2 : 1)
      .map((cell) => cell.trim())
      .filter((cell) => cell && !/^[-–—]+$/.test(cell));
    const key = /^day /i.test(label) ? label.toLowerCase() : label.toLowerCase().slice(0, 3);
    if (sessions.length && !rows.has(key))
      rows.set(key, short(`${label} · ${sessions.join(' + ')}`, scheduleLength));
  }
  return {
    summary: introduction
      .slice(0, coachingPreviewLimits.summaryLines)
      .map((line) => short(line, summaryLength)),
    schedule: [...rows.values()].slice(0, scheduleLines),
  };
}

export const coachingExtras = ['within', 'outside'] as const;
export type CoachingExtras = (typeof coachingExtras)[number];

export type CoachingCommand = { operationId: string; revision: number } & (
  | { kind: 'send'; text: string }
  | { kind: 'week'; start: string; extras?: CoachingExtras }
  | { kind: 'format' }
);
export type CoachingReceipt = {
  id: string;
  kind: CoachingCommand['kind'];
  status: 'pending' | 'completed' | 'failed';
  error?: string;
};
export type CoachingView = {
  revision: number;
  sharing: boolean;
  messages: CoachingMessage[];
  proposedPlan: string | null;
  week: { dates: string[]; text: string } | null;
  starts: string[];
  savedPlanId: string | null;
  receipts: CoachingReceipt[];
};
