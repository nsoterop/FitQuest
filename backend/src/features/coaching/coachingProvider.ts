import type { OnboardingProvider } from '../../ai/onboardingProvider.js';
import {
  coachingPreviewLimits,
  compactCoachingPreview,
  type CoachingCommand,
  type CoachingMessage,
} from '../../shared/coachingContract.js';
import { OnboardingError } from '../onboarding/onboardingError.js';
import {
  checkDocument,
  documentSchema,
  loggingInstruction,
  targetInstruction,
} from '../planning/documentPlanning.js';
import { checkedSummary, summaryCategories } from '../planning/trainingSummary.js';
import { athleteDataPolicy } from '../../ai/athleteDataPolicy.js';
import { sessionTimeGuidance } from '../planning/sessionTimeGuidance.js';
import type { ExerciseTarget } from '../../shared/exerciseLogging.js';
import { Ajv } from 'ajv';

function targetNumbers(target: ExerciseTarget) {
  return target.kind === 'run_walk'
    ? [target.rounds, target.run.value, target.run.max, target.walk.value, target.walk.max]
    : [target.value, target.max];
}

function object(properties: Record<string, unknown>) {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

export const coachingFormatName = 'coaching_week_v1';
export const coachingWeekName = 'coaching_week_v2';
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

const validateWeek = new Ajv({ strict: true }).compile(schema);
type WeekSource = {
  dates: string[];
  reports: string[];
  workoutExtras?: string;
  sessionsByDay?: string[][];
} & (
  | { text: string }
  | {
      plan: string;
      profile?: { heightInches: number; age: number; weightLb: number; gender: string };
    }
);
export const coachingReplyName = 'coaching_template_v3';
export const coachingQuestionLimit = 2;
const { summaryLines, summaryLength, scheduleLength } = coachingPreviewLimits;
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const shortMessage = 360;
const maxQuestions = 4;
const maxQuestionLength = 180;
const completeQuestion = /^[^?？\r\n]+[?？]$/;
const shortSession = scheduleLength - 'Mon: '.length;
const shortText = (maxLength: number, allowQuestions = false) => ({
  type: 'string',
  minLength: 1,
  maxLength,
  ...(allowQuestions ? {} : { pattern: '^[^?？]+$' }),
});
const kindField = (kind: string) => ({ type: 'string', enum: [kind] });

function proposalSchema(remainingQuestions: number) {
  return object({
    reply: {
      anyOf: [
        ...(remainingQuestions
          ? [
              object({
                kind: kindField('clarification'),
                questions: {
                  type: 'array',
                  minItems: 1,
                  maxItems: maxQuestions,
                  items: {
                    ...shortText(maxQuestionLength, true),
                    pattern: completeQuestion.source,
                  },
                },
              }),
            ]
          : []),
        object({
          kind: kindField('proposal'),
          summary: {
            type: 'array',
            minItems: summaryLines,
            maxItems: summaryLines,
            items: shortText(summaryLength),
          },
          schedule: object(
            Object.fromEntries(weekdays.map((day) => [day, shortText(shortSession)])),
          ),
        }),
        object({ kind: kindField('unavailable'), message: shortText(shortMessage) }),
      ],
    },
  });
}

export function coachingReply(value: unknown, remainingQuestions: number) {
  const reply = (value as { reply?: Record<string, unknown> } | null)?.reply;
  if (reply && typeof reply === 'object') {
    const { kind, message, questions, summary, schedule } = reply;
    if (
      kind === 'proposal' &&
      message === undefined &&
      questions === undefined &&
      schedule &&
      typeof schedule === 'object'
    ) {
      const labels = weekdays.flatMap((day) => {
        const session = (schedule as Record<string, unknown>)[day];
        return typeof session === 'string' &&
          session.trim() &&
          [...session.trim()].length <= shortSession
          ? [`${day}: ${session.trim().replace(/\s+/g, ' ')}`]
          : [];
      });
      const sentences = Array.isArray(summary)
        ? summary.map((line: unknown) =>
            typeof line === 'string' ? line.replace(/\s+/g, ' ').trim() : line,
          )
        : summary;
      const planPreview = compactCoachingPreview({ summary: sentences, schedule: labels });
      if (
        planPreview &&
        ![...planPreview.summary, ...planPreview.schedule].some((line) => /[?？]/.test(line))
      )
        return {
          text: [...planPreview.schedule, '', ...planPreview.summary].join('\n'),
          kind,
          planPreview,
        } as const;
    }
    if (summary === undefined && schedule === undefined) {
      if (
        kind === 'clarification' &&
        remainingQuestions > 0 &&
        message === undefined &&
        Array.isArray(questions) &&
        questions.length >= 1 &&
        questions.length <= maxQuestions &&
        questions.every(
          (question: unknown): question is string =>
            typeof question === 'string' &&
            completeQuestion.test(question.trim()) &&
            !!question.trim().slice(0, -1).trim() &&
            [...question.trim()].length <= maxQuestionLength,
        )
      ) {
        const readable = questions.map((question) => question.trim());
        const text =
          readable.length === 1
            ? readable[0]!
            : readable.map((question, i) => `${i + 1}. ${question}`).join('\n');
        return { text, kind, questions: readable } as const;
      }
      if (
        kind === 'unavailable' &&
        questions === undefined &&
        typeof message === 'string' &&
        !!message.trim() &&
        [...message].length <= shortMessage &&
        !/[?？]/.test(message)
      )
        return { text: message, kind } as const;
    }
  }
  throw new OnboardingError(422, 'invalid_coaching_reply');
}

export const coachingProfilePromptVersion = 'coaching_profile_prompt_v1';

export function coachingGoalPrompt(
  profile: {
    heightInches: number;
    age: number;
    weightLb: number;
    gender?: string;
  },
  goal: string,
) {
  const height = `${Math.floor(profile.heightInches / 12)}'${profile.heightInches % 12}`;
  const gender =
    profile.gender === 'Male' || profile.gender === 'Female'
      ? `, ${profile.gender.toLowerCase()}`
      : '';
  return `I am ${height}, ${profile.age} years old and ${profile.weightLb}lbs${gender}. I want you to generate a workout plan for me with the following information: ${goal}

Respond only with the weekly plan template proposal that we alter week by week as I progress. Do not respond with kind of additional plan structure or targets or anything. Also give a very short summary of why the plan fits. Also ask any questions you need to help build the plan. Combine questions if you can to reduce the number of things you ask.`;
}

export function prepareCoaching(
  provider: OnboardingProvider,
  input: CoachingMessage[],
  tokens: number,
  kind: CoachingCommand['kind'],
  weekSource?: WeekSource,
  remainingQuestions = coachingQuestionLimit,
  firstCoachingPrompt?: string,
) {
  const transcript = input.map(({ role, content }, index) => ({
    role,
    content:
      index === 0 && role === 'user' && kind === 'send'
        ? (firstCoachingPrompt ?? content)
        : content,
  }));
  const body = JSON.stringify({
    model: provider.model,
    store: false,
    truncation: 'disabled',
    service_tier: 'default',
    reasoning: { effort: 'low' },
    max_output_tokens: tokens,
    ...(weekSource
      ? {
          instructions: [
            athleteDataPolicy,
            ...('plan' in weekSource
              ? [
                  'Build the first detailed week directly from the approved template, athlete reports and any supplied profile. Use the seven dates in order. Preserve the template’s training days, sessions, order and rest days. Follow the athlete’s preferences and limitations, prioritizing their most recent reports. Respect workoutExtras unless the athlete gave a more specific instruction. Do not add nutrition.',
                  sessionTimeGuidance,
                  'Give each session a title, goal, timing if useful, realistic total duration range and ordered exercises. For each exercise write a concise, readable prescription with the same dose as its structured fields. Keep rest and effort cues in the prescription and additional technique guidance in logging.description. Use null for unknown or inapplicable logging values. Do not invent a load or weight basis.',
                ]
              : [
                  'You only format a saved week. Use the seven provided dates in order. Preserve every session, workout order, rest day, exercise and dose, including each named strength superset exercise as its own row. Never replan, add options, supply missing numbers, or add nutrition. Copy exercise names and dose wording faithfully. Combine related table cells, including rest and effort, into the prescription. Preserve both sessions of a split day and distinguish optional recovery from a rest day with no planned session.',
                ]),
            ...(weekSource.sessionsByDay
              ? [
                  'Use sessionsByDay as the exact ordered list of session titles for each day. Match each workout to its own session entry and copy its title exactly. Keep same-day workouts separate. Empty lists have no sessions. Never merge sessions or invent exercises to fill a missing workout.',
                ]
              : []),
            'Preserve stated session timing and durations. In the availability facts, retain explicit duration targets and time limits from the user reports, including whether it applies per session or per day and whether requested warm-ups or cooldowns count toward it. If workoutExtras is provided, retain the chosen treatment where applicable. More specific user instructions take precedence.',
            loggingInstruction,
            targetInstruction,
            'Separately summarize user-reported constraints in facts, covering goals, availability, equipment, experience and limitations. Mark facts model_inference when summarized from reports and unknown when missing. Do not assume or invent facts.',
          ].join('\n'),
          text: {
            format: {
              type: 'json_schema',
              name: 'plan' in weekSource ? coachingWeekName : coachingFormatName,
              schema,
              strict: true,
            },
          },
          input: JSON.stringify(weekSource),
        }
      : kind === 'send'
        ? {
            input: transcript,
            instructions: [
              firstCoachingPrompt
                ? 'Follow the athlete’s coaching request. Ask only for missing information that would materially change the template. Group the questions and show them alone before offering a template.'
                : 'Coach naturally using the conversation. Ask a brief grouped set of questions only about missing information that would materially change the weekly template. Reuse answers the athlete already gave. Do not ask about preferences that can wait until a later refinement. Return only the questions in a clarification, with no provisional template.',
              remainingQuestions
                ? `At most ${remainingQuestions} clarification ${remainingQuestions === 1 ? 'round remains' : 'rounds remain'}. If the information is sufficient, propose the plan now.`
                : 'The clarification limit is reached. Give a suitable weekly template with reasonable assumptions, or explain briefly if it cannot be provided. Do not ask more questions.',
              'For proposal, put only short workout names in schedule. Use Rest for a rest day. List every workout for the day in order, separated by " + ", e.g. "Upper A + Easy Run" means two separate sessions. Reserve " + " for separate sessions. Use one name for a combined workout. Use concise names that distinguish the athlete’s split. Omit day names, times, descriptions, purposes, exercises, targets and commentary from the schedule. Explain why the template fits in two short sentences in summary. Respect the athlete’s constraints and exceptions.',
              'For clarification, return the necessary questions as separate complete sentences in questions. Use at most four short questions in this round. Make each question understandable on its own and end it with a question mark. For unavailable, put only the short explanation in message and do not ask follow-up questions.',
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

export function formattedCoachingWeek(
  value: unknown,
  source: { text?: string; dates: string[] },
  sessionsByDay?: string[][],
) {
  if (!value || typeof value !== 'object') throw new OnboardingError(422, 'invalid_coaching_week');
  if (source.text === undefined && !validateWeek(value))
    throw new OnboardingError(422, 'invalid_coaching_week');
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
  if (
    sessionsByDay &&
    week.days.some(({ sessions }, day) => {
      const expected = sessionsByDay[day];
      return (
        sessions.length !== expected?.length ||
        sessions.some((session, i) => normalized(session.title) !== normalized(expected[i]!))
      );
    })
  )
    throw new OnboardingError(422, 'coaching_session_mismatch');
  const original = source.text === undefined ? null : normalized(source.text);
  const sourceNumbers = new Set(numbers(source.text ?? ''));
  if (
    !week.days.some((day) => day.sessions.length) ||
    week.days.some((day) =>
      day.sessions.some((session) =>
        session.exercises.some((exercise) => {
          const amounts = numbers(exercise.prescription);
          if (exercise.target) {
            const values = amounts.map(Number);
            if (targetNumbers(exercise.target).some((n) => n != null && !values.includes(n)))
              return true;
          }
          // Only the legacy formatter has an earlier prose week to compare against.
          if (original === null) return false;
          const name = normalized(exercise.exercise);
          const plainName = name.replace(/^[a-z][1-4](?:[.):]|\s+·)?\s+(?=\S)/i, '');
          return (
            (!original.includes(name) && !original.includes(plainName)) ||
            amounts.some((value) => !sourceNumbers.has(value))
          );
        }),
      ),
    )
  ) {
    throw new OnboardingError(422, 'invalid_coaching_week');
  }
  return { facts, week };
}
