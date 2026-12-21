import type { CoachingExtras } from '../../shared/coachingContract.js';

export const workoutExtras = {
  within: 'Include a short warm-up and cooldown within the workout time limit.',
  outside: 'List a short warm-up and cooldown separately outside the main-workout time limit.',
} satisfies Record<CoachingExtras, string>;

export const mainWorkoutScope =
  'Default to the main workout only. Count work sets, realistic rests, equipment setup and transitions toward the stated cap. Omit warm-ups and cooldowns unless requested. When requested, follow the athlete’s preference for including them within the cap or listing them separately outside it. If no placement is specified, list requested warm-ups and cooldowns separately outside the main-workout cap. Respect whether a limit is per session or for the whole day.';

export const sessionTimeGuidance =
  mainWorkoutScope +
  ' Keep sessions focused and comfortably within the time budget. If time is tight, reduce sets or accessories first. Skip default walks, unrelated mobility and finishers unless they serve the main workout or were explicitly requested. Keep requested activities and key training priorities. Use a realistic duration and concise prescriptions.';
