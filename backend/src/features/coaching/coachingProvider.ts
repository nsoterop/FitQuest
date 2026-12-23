import type { OnboardingProvider } from '../../ai/onboardingProvider.js';
import {
  coachingPreviewLimits,
  compactCoachingPreview,
  type CoachingCommand,
  type CoachingMessage,
} from '../../shared/coachingContract.js';
import { OnboardingError } from '../onboarding/onboardingError.js';
import { checkDocument, documentSchema, loggingInstruction } from '../planning/documentPlanning.js';
import { checkedSummary, summaryCategories } from '../planning/trainingSummary.js';
import { athleteDataPolicy } from '../../ai/athleteDataPolicy.js';
import { sessionTimeGuidance } from '../planning/sessionTimeGuidance.js';

function object(properties: Record<string, unknown>) {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

export const coachingFormatName = 'coaching_week_v1';
const schema = object({
  week: object({ days: documentSchema.properties.days }),
  facts: {
    type: 'array',
    minItems: 5,
    maxItems: 12,
    items: object({
      category: { type: 'string', enum: summaryCategories },
      text: { type: 'string', minLength: 1, maxLength: 350 },
      origin: { type: 'string', enum: ['model_inference', 'unknown'] },
    }),
  },
});

type FormatSource = { dates: string[]; text: string; reports: string[]; workoutExtras?: string };
export const coachingReplyName = 'coaching_proposal_v4';
export const coachingQuestionLimit = 2;
const { summaryLines, summaryLength, scheduleLines, scheduleLength } = coachingPreviewLimits;
const lines = (count: number, length: number) => ({
  type: 'array',
  minItems: count,
  maxItems: count,
  items: { type: 'string', minLength: 1, maxLength: length },
});

function proposalSchema(remainingQuestions: number) {
  return object({
    kind: {
      type: 'string',
      enum: remainingQuestions
        ? ['clarification', 'proposal', 'unavailable']
        : ['proposal', 'unavailable'],
    },
    message: { type: ['string', 'null'] },
    plan: { type: ['string', 'null'] },
    preview: {
      anyOf: [
        { type: 'null' },
        object({
          summary: lines(summaryLines, summaryLength),
          schedule: lines(scheduleLines, scheduleLength),
        }),
      ],
    },
  });
}

export function coachingReply(value: unknown, remainingQuestions: number) {
  const validText = (text: unknown, bytes: number): text is string =>
    typeof text === 'string' && !!text.trim() && Buffer.byteLength(text) <= bytes;
  if (value && typeof value === 'object') {
    const { kind, message, plan, preview } = value as Record<string, unknown>;
    if (kind === 'proposal' && message === null && validText(plan, 12000)) {
      const planPreview = compactCoachingPreview(preview);
      if (
        planPreview &&
        ![...planPreview.summary, ...planPreview.schedule].some((line) => /[?？]/.test(line))
      )
        return { text: plan, kind, planPreview } as const;
    }
    if (
      (kind === 'unavailable' || (kind === 'clarification' && remainingQuestions > 0)) &&
      plan === null &&
      preview === null &&
      validText(message, 360) &&
      (kind !== 'unavailable' || !/[?？]/.test(message))
    )
      return { text: message, kind } as const;
  }
  throw new OnboardingError(422, 'invalid_coaching_reply');
}

export function prepareCoaching(
  provider: OnboardingProvider,
  input: CoachingMessage[],
  tokens: number,
  kind: CoachingCommand['kind'],
  format?: FormatSource,
  remainingQuestions = coachingQuestionLimit,
) {
  const transcript = input.map(({ role, content }) => ({ role, content }));
  const body = JSON.stringify({
    model: provider.model,
    store: false,
    truncation: 'disabled',
    service_tier: 'default',
    reasoning: { effort: 'low' },
    max_output_tokens: tokens,
    ...(format
      ? {
          instructions: [
            athleteDataPolicy,
            'You only format a saved week. Use the seven provided dates in order. Preserve every session, workout order, rest day, exercise and dose, including each named strength superset exercise as its own row. Never replan, add options, supply missing numbers, or add nutrition. Copy exercise names and dose wording faithfully. Combine related table cells, including rest and effort, into the prescription. Preserve both sessions of a split day and distinguish optional recovery from a rest day with no planned session.',
            'Preserve stated session timing and durations. In the availability facts, retain explicit duration targets and time limits from the user reports, including whether it applies per session or per day and whether requested warm-ups or cooldowns count toward it. If workoutExtras is provided, retain the chosen treatment where applicable. More specific user instructions take precedence.',
            loggingInstruction,
            'Separately summarize user-reported constraints in facts, covering goals, availability, equipment, experience and limitations. Mark facts model_inference when summarized from reports and unknown when missing. Do not assume or invent facts.',
          ].join('\n'),
          text: { format: { type: 'json_schema', name: coachingFormatName, schema, strict: true } },
          input: JSON.stringify(format),
        }
      : kind === 'send'
        ? {
            input: transcript,
            instructions: [
              'Coach naturally using the conversation. Ask one short, necessary clarification only if the missing answer would materially change a suitable plan. Combine directly related unknowns in that question. Never include a plan or preview with a clarification.',
              remainingQuestions
                ? `At most ${remainingQuestions} clarification ${remainingQuestions === 1 ? 'round remains' : 'rounds remain'}. If the information is sufficient, propose the plan now.`
                : 'The clarification limit is reached. Give a suitable plan with stated reasonable assumptions, or explain briefly if a suitable plan cannot be provided. Do not ask more questions.',
              'For proposal, put the full useful plan in plan. Separately write two short complete sentences about how it serves the athlete’s goals in preview.summary and a concise Monday-to-Sunday schedule in preview.schedule, one line per day starting with its day name, including rest and all split sessions. Keep the preview faithful to the plan. Keep exercises, prescriptions, and extra explanation out of the preview. Do not ask follow-up questions in a proposal. Set message to null.',
              'For clarification or unavailable, put only the short message in message and set plan and preview to null. An unavailable message must not ask follow-up questions.',
            ].join('\n'),
            text: {
              format: {
                type: 'json_schema',
                name: coachingReplyName,
                schema: proposalSchema(remainingQuestions),
                strict: true,
              },
            },
          }
        : { input: transcript, instructions: sessionTimeGuidance }),
  });
  const bytes = Buffer.byteLength(body);
  if (bytes > 48_000) throw new OnboardingError(422, 'context_limit');
  return {
    body,
    maximum: provider.cost({ input: bytes, output: tokens, cached: 0, cacheWrite: 0 }),
  };
}

export function formattedCoachingWeek(value: unknown, source: { text: string; dates: string[] }) {
  if (!value || typeof value !== 'object') throw new OnboardingError(422, 'invalid_coaching_week');
  const result = value as { week: { days?: unknown }; facts: unknown };
  const facts = checkedSummary(result.facts);
  if (
    facts.some(
      (fact) =>
        !['unknown', 'model_inference'].includes(fact.origin) || fact.intakeIndex !== undefined,
    )
  )
    throw new OnboardingError(422, 'invalid_coaching_week');
  const week = checkDocument(
    {
      days: result.week?.days,
      nutrition: {
        version: 1,
        status: 'unavailable',
        caloriesKcal: null,
        proteinGrams: null,
        carbohydrateGrams: null,
        fatGrams: null,
        rationale: 'This coaching week covers workouts only.',
      },
    },
    {
      kind: 'week',
      dates: source.dates,
      summary: facts,
      profile: { age: 0, heightInches: 0, weightLb: 0 },
    },
  );
  const normalized = (text: string) =>
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[*_]/g, '')
      .replace(/[–—−]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  const numbers = (text: string) => normalized(text).match(/\d+(?:\.\d+)?/g) ?? [];
  const original = normalized(source.text);
  const sourceNumbers = new Set(numbers(source.text));
  if (
    !week.days.some((day) => day.sessions.length) ||
    week.days.some((day) =>
      day.sessions.some((session) =>
        session.exercises.some(
          (exercise) =>
            (!original.includes(normalized(exercise.exercise)) &&
              !original.includes(
                normalized(exercise.exercise).replace(/^[a-z][1-4](?:[.):]|\s+·)?\s+(?=\S)/i, ''),
              )) ||
            numbers(exercise.prescription).some((value) => !sourceNumbers.has(value)),
        ),
      ),
    )
  ) {
    throw new OnboardingError(422, 'invalid_coaching_week');
  }
  return { facts, week };
}
