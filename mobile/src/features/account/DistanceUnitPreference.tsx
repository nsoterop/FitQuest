import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { RunDistanceUnit } from '../../../../backend/src/shared/journalContract';
import { Action, Notice, ui } from '../../components/Design';
import { WeightUnitsProvider } from './WeightUnitPreference';
import { distancePreferenceCache } from './productDraftStorage';

const DistancePreference = createContext({
  unit: 'mi' as RunDistanceUnit,
  ready: true,
  busy: false,
  error: '',
  setUnit: async (_unit: RunDistanceUnit) => {},
});
export const useDistanceUnits = () => useContext(DistancePreference);

export function DistanceUnitsProvider({
  userId,
  children,
}: {
  userId: string;
  children: ReactNode;
}) {
  const [unit, changeUnit] = useState<RunDistanceUnit>('mi');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(false);
  const saving = useRef(false);
  useEffect(() => {
    live.current = true;
    void distancePreferenceCache
      .read(userId)
      .then((saved) => {
        if (live.current) changeUnit(saved === 'km' ? 'km' : 'mi');
      })
      .catch(() => {
        if (live.current) setError('Couldn’t load distance units.');
      })
      .finally(() => {
        if (live.current) setReady(true);
      });
    return () => {
      live.current = false;
    };
  }, [userId]);
  async function setUnit(next: RunDistanceUnit) {
    if (!ready || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await distancePreferenceCache.write(userId, next);
      if (live.current) changeUnit(next);
    } catch {
      if (live.current) setError('Couldn’t save distance units. Try again.');
    } finally {
      saving.current = false;
      if (live.current) setBusy(false);
    }
  }
  return (
    <DistancePreference.Provider value={{ unit, ready, busy, error, setUnit }}>
      {children}
    </DistancePreference.Provider>
  );
}

export function DistanceUnitSetting() {
  const { unit, ready, busy, error, setUnit } = useDistanceUnits();
  return (
    <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={ui.title}>
        Distance units.
      </Text>
      <Text style={ui.copy}>
        Used throughout FitQuest on this device. Saved workouts keep their original units.
      </Text>
      <View style={{ gap: 8 }}>
        {(['mi', 'km'] as const).map((choice) => (
          <Action
            key={choice}
            label={choice === 'mi' ? 'Miles (mi)' : 'Kilometers (km)'}
            secondary={choice !== unit}
            selected={choice === unit}
            disabled={!ready || busy}
            onPress={() => void setUnit(choice)}
          />
        ))}
      </View>
      {!!error && <Notice error>{error}</Notice>}
    </View>
  );
}

export function AccountUnitPreferences(props: Parameters<typeof WeightUnitsProvider>[0]) {
  return (
    <DistanceUnitsProvider key={props.userId} userId={props.userId}>
      <WeightUnitsProvider {...props} />
    </DistanceUnitsProvider>
  );
}
