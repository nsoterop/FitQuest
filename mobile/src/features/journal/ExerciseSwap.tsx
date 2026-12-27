import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  performedExercise,
  type JournalResult,
} from '../../../../backend/src/shared/journalContract';
import { progressName, type WorkoutProgress } from '../../../../backend/src/shared/workoutProgress';
import { Action, ui } from '../../components/Design';
import { JournalField } from './JournalField';
import { journalRequest, JournalError } from './journalApi';

export function ExerciseSwap({
  row,
  hasEntries,
  canSplit,
  accessToken,
  onSessionEnded,
  onSwap,
  onCancel,
}: {
  row: JournalResult;
  hasEntries: boolean;
  canSplit: boolean;
  accessToken: () => Promise<string>;
  onSessionEnded?: () => void;
  onSwap: (name: string, split: boolean) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const original = progressName(performedExercise(row));
  const token = useRef(accessToken);
  const ended = useRef(onSessionEnded);
  token.current = accessToken;
  ended.current = onSessionEnded;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    void token
      .current()
      .then((t) => journalRequest<WorkoutProgress>('/progress', t, controller.signal))
      .then(({ workouts }) => {
        if (controller.signal.aborted) return;
        const names = workouts.flatMap((w) => w.results.map((r) => progressName(r.name)));
        setRecent(
          [...new Set(names)]
            .filter((n) => n && n.toLowerCase() !== original.toLowerCase())
            .slice(0, 4),
        );
      })
      .catch((e) => {
        if (!controller.signal.aborted && e instanceof JournalError && e.code === 'session_ended')
          ended.current?.();
      })
      .finally(() => clearTimeout(timer));
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [original]);
  const replacement = name.trim();
  const disabled = !replacement || replacement.toLowerCase() === original.toLowerCase();
  return (
    <View style={{ gap: 10 }}>
      <JournalField label="Replacement exercise" value={name} onChange={setName} />
      {!!recent.length && !replacement && (
        <>
          <Text style={ui.label}>Recent exercises</Text>
          <View style={ui.row}>
            {recent.map((item) => (
              <Action key={item} compact secondary label={item} onPress={() => setName(item)} />
            ))}
          </View>
        </>
      )}
      {hasEntries && (
        <Text style={ui.copy}>
          Move the existing entries to the replacement, or keep them under {original} and start a
          separate log.
        </Text>
      )}
      <Action
        label={hasEntries ? 'Move existing entries' : 'Use replacement'}
        disabled={disabled}
        onPress={() => onSwap(replacement, false)}
      />
      {hasEntries && canSplit && (
        <Action
          secondary
          label="Keep entries and start new"
          disabled={disabled}
          onPress={() => onSwap(replacement, true)}
        />
      )}
      {hasEntries && !canSplit && (
        <Text style={ui.copy}>This workout has reached its exercise limit.</Text>
      )}
      <Action secondary label="Cancel swap" onPress={onCancel} />
    </View>
  );
}
