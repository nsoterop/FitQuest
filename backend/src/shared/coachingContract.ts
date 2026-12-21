export const coachingConsentVersion = 'openai-coaching-v1';
export const coachingDisclosure =
  'Allow FitQuest to send your coaching messages and replies to OpenAI to discuss a plan and create a week? Avoid names, contact details and other identifying information. Saved workout and weight history require separate permission. Your reviewed plan and constraints can guide future weeks when you permit planning. You can stop future sharing here. Requests already sent may finish. OpenAI may retain API content for abuse monitoring. Each reply and week request uses the existing AI allowance.';

export type CoachingMessage = { role: 'user' | 'assistant'; content: string };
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
