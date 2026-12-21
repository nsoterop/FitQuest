import type { CoachingExtras } from '../../shared/coachingContract.js';

export const workoutExtras = {
  within: 'Include a short warm-up and cooldown within the workout time limit.',
  outside: 'List a short warm-up and cooldown separately outside the main-workout time limit.',
} satisfies Record<CoachingExtras, string>;

export const mainWorkoutScope =
  'Default to the main workout only. Count work sets, realistic rests, equipment setup and transitions toward the stated cap. Omit warm-ups and cooldowns unless requested. When requested, follow the athlete’s preference for including them within the cap or listing them separately outside it. If no placement is specified, list requested warm-ups and cooldowns separately outside the main-workout cap. Respect whether a limit is per session or for the whole day.';

export const workoutDurationGuidance =
  'Treat a stated workout duration as the target. If only a maximum is given, aim close to it without exceeding it. For a one-hour maximum, aim near 60 minutes. If the athlete specifies a shorter target or a shorter session, honor it. Budget realistically for each session or the whole day as requested. Use goal-relevant work and realistic pacing to approach the target without padding the workout.';

export const sessionTimeGuidance =
  mainWorkoutScope +
  ' ' +
  workoutDurationGuidance +
  ' Keep sessions focused. If time is tight, reduce sets or accessories first. Skip default walks, unrelated mobility and finishers unless they serve the main workout or were explicitly requested. Keep requested activities and key training priorities. Give a realistic total session duration and concise exercise prescriptions. Omit individual exercise clock slots such as 10–20 min. Keep real activity durations and rests. For strength supersets, write each exercise separately with its own dose and indicate the grouping with labels like A1 and A2, using a different letter for each superset. Omit suggested weight unless the athlete supplied a baseline or a comparable logged load is available.';
