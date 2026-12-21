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
import {
  mainWorkoutScope,
  sessionTimeGuidance,
  workoutDurationGuidance,
} from '../planning/sessionTimeGuidance.js';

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
export const coachingReplyName = 'coaching_reply_v3';
const { summaryLines, summaryLength, scheduleLines, scheduleLength } = coachingPreviewLimits;
const lines = (minItems: number, maxItems: number, maxLength: number) => ({
  type: 'array',
  minItems,
  maxItems,
  items: { type: 'string', minLength: 1, maxLength },
});
const replySchema = object({
  clarification: { type: ['string', 'null'] },
  plan: { type: ['string', 'null'] },
  preview: {
    anyOf: [
      { type: 'null' },
      object({
        summary: lines(summaryLines, summaryLines, summaryLength),
        schedule: lines(scheduleLines, scheduleLines, scheduleLength),
      }),
    ],
  },
});

const conversationInstructions = [
  'If a missing fact could materially change the plan and cannot reasonably be assumed, ask only the focused questions needed now. Put them in clarification and set plan and preview to null. Never combine questions and a plan. Do not introduce a questionnaire or confirmation when the information is sufficient.',
  'Once enough is known, set clarification to null. Put the full proposal in plan, with all details the athlete requested. Focus on the weekly schedule and workout types, and include exercise prescriptions only if requested. Do not end with questions or offers.',
  'For the compact preview, write two short sentences about how the plan supports the athlete’s goals, one sentence per summary line. Give a compact weekly schedule using short plain-text day and workout labels, including rest days and times when stated. Use seven lines in Monday-to-Sunday order, starting each with the day name or its three-letter abbreviation. On split days use one line naming both sessions. Do not list exercises, sets, reps, notes or advice in the preview. Keep preview faithful to the full plan.',
  mainWorkoutScope,
  workoutDurationGuidance,
].join('\n');

export function coachingReply(value: unknown) {
  if (!value || typeof value !== 'object') throw new OnboardingError(422, 'invalid_coaching_reply');
  const { clarification, plan, preview } = value as Record<string, unknown>;
  const hasClarification = typeof clarification === 'string' && !!clarification.trim();
  const isPlan = clarification === null && typeof plan === 'string' && !/[?？]/.test(plan);
  const text = hasClarification ? clarification : isPlan ? plan : null;
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 12000)
    throw new OnboardingError(422, 'invalid_coaching_reply');
  return { text, isPlan, planPreview: isPlan ? compactCoachingPreview(preview) : undefined };
}

export function prepareCoaching(
  provider: OnboardingProvider,
  input: CoachingMessage[],
  tokens: number,
  kind: CoachingCommand['kind'],
  format?: FormatSource,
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
            instructions: conversationInstructions,
            text: {
              format: {
                type: 'json_schema',
                name: coachingReplyName,
                schema: replySchema,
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
