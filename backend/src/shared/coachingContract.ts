export const compactCoachingHeader = 'x-fitquest-coaching-preview';
export const legacyCoachingConsentVersion = 'openai-coaching-v1';
export const coachingConsentVersion = 'openai-coaching-v2';
export const coachingDisclosure =
  'Allow FitQuest to send your coaching messages, replies, and saved height, age, weight, and gender to OpenAI to discuss a plan and create a week? Avoid names, contact details and other identifying information. Saved workout and weight history require separate permission. Your reviewed plan and constraints can guide future weeks when you permit planning. You can stop future sharing here. Requests already sent may finish. OpenAI may retain API content for abuse monitoring. Each reply and week request uses the existing AI allowance.';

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
  replyKind?: 'clarification' | 'proposal' | 'unavailable';
  planAvailable?: boolean;
  templateOnly?: boolean;
  questions?: string[];
  planPreview?: CoachingPlanPreview;
};

// Use the same workout boundaries on the phone and when creating a trackable week.
export function coachingWorkoutNames(training: string) {
  const names = training
    .split(/\s+\+\s+|\s*[;|]\s*|\s+\/\s+/)
    .map((name) =>
      name
        .replace(/^(?:AM|PM|morning|evening)\s*[:–—-]?\s+/i, '')
        .replace(/\s+[—–-]\s+.*$/, '')
        .replace(/\s+\([^()]*\)$/, '')
        .trim(),
    )
    .filter(Boolean);
  return names.length ? names : [training];
}

export function coachingTemplateSessions(message: CoachingMessage | undefined) {
  if (!message?.templateOnly || !message.planPreview) return;
  const preview = compactCoachingPreview(message.planPreview);
  if (!preview) return;
  return preview.schedule.map((row) => {
    const training = row.replace(/^\S+?\s*[:·–—-]\s*/, '');
    const names = coachingWorkoutNames(training);
    return names.length === 1 && /^rest$/i.test(names[0]!) ? [] : names;
  });
}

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
          [...line].length > length ||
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
    /^(mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|(?:day|workout|session) [1-7])\b/i;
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
        .replace(/^(?:\d+[.)]|\(\d+\))\s+/, '')
        .replace(/[*_`]/g, '')
        .trim(),
    )
    .filter(Boolean);
  const rows = new Map<string, string>();
  const introduction: string[] = [];
  let heading: { key: string; label: string; sessions: string[] } | undefined;
  let inSchedule = false;
  let splitColumns = false;
  function saveRow(key: string, label: string, sessions: string[]) {
    const usable = sessions
      .map((cell) => cell.trim())
      .filter(
        (cell) =>
          cell &&
          !/^[-–—]+$|^(?:confirm|tell me|let me know|can you|are you|do you)\b|[?？]/i.test(cell),
      );
    if (usable.length && !rows.has(key))
      rows.set(key, short(`${label} · ${usable.join(' + ')}`, scheduleLength));
  }
  for (const line of lines) {
    if (/^day\s*\|/i.test(line)) {
      inSchedule = true;
      splitColumns = /\|\s*(?:am|morning)\s*\|\s*(?:pm|evening)\b/i.test(line);
      continue;
    }
    const label = line.match(day)?.[0];
    if (!label) {
      if (heading) {
        if (
          /^(?:am|pm|morning|evening)\b/i.test(line) ||
          (!heading.sessions.length &&
            /^(?:upper|lower|strength|lift|run|walk|rest|mobility|recovery|interval|full.body|off)\b/i.test(
              line,
            ))
        ) {
          heading.sessions.push(line);
        } else {
          saveRow(heading.key, heading.label, heading.sessions);
          heading = undefined;
        }
      }
      if (!inSchedule && !line.includes('|') && /[.!]$/.test(line)) {
        introduction.push(
          ...(line.match(/[^.!?]+[.!]+(?:\s|$)/g) ?? [line]).map((part) => part.trim()),
        );
      }
      continue;
    }
    inSchedule = true;
    const key = /\d$/.test(label) ? label.toLowerCase() : label.toLowerCase().slice(0, 3);
    const rest = line.slice(label.length).trim();
    if (heading) saveRow(heading.key, heading.label, heading.sessions);
    heading = undefined;
    if (!rest || /^[:.·–—-]$/.test(rest)) {
      heading = { key, label, sessions: [] };
      continue;
    }
    saveRow(
      key,
      label,
      rest
        .replace(/^[\s:|.·–—-]+/, '')
        .split('|')
        .slice(0, splitColumns ? 2 : 1),
    );
  }
  if (heading) saveRow(heading.key, heading.label, heading.sessions);
  return {
    summary: introduction
      .slice(0, coachingPreviewLimits.summaryLines)
      .map((line) => short(line, summaryLength)),
    schedule: [...rows.values()].slice(0, scheduleLines),
  };
}

export function isCoachingProposal(text: string) {
  // A finished plan can include a friendly offer in an ordinary chat reply.
  // Keep actual questions about missing inputs visible and require a concrete schedule.
  const withoutOffer = text
    .trimEnd()
    .replace(
      /(?:^|[.!]\s+|\n)\s*(?:[>*_-]+\s*)?(?:if you (?:want|like)[^.!?？]*,\s*)?(?:would you like (?:me to|a|the)|do you want (?:me to|a|the)|want (?:me to|a|the)|shall I|can I) [^\n?？]*[?？][*_]*$/i,
      '',
    );
  return !/[?？]/.test(withoutOffer) && coachingPlanExcerpt(text).schedule.length >= 2;
}

export const coachingExtras = ['within', 'outside'] as const;
export type CoachingExtras = (typeof coachingExtras)[number];

export type CoachingCommand = { operationId: string; revision: number } & (
  | { kind: 'send'; text: string }
  | { kind: 'week'; start: string; extras?: CoachingExtras; structured?: true }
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
  profileSharing?: boolean;
  messages: CoachingMessage[];
  proposedPlan: string | null;
  hasProposal?: boolean;
  // Only interrupted or legacy two-step weeks need the original prose.
  week: { dates: string[]; text?: string } | null;
  starts: string[];
  savedPlanId: string | null;
  receipts: CoachingReceipt[];
};

export function hasCoachingProposal(view: CoachingView | null | undefined) {
  return view?.hasProposal ?? !!view?.proposedPlan;
}
