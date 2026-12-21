import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { journalToday } from '../../../../backend/src/shared/journalContract';

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function useJournalZone() {
  const [zone, setZone] = useState(deviceZone);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setZone(deviceZone());
    });
    return () => subscription.remove();
  }, []);
  return zone;
}

export function displayJournalDate(
  entry: { performedDate: string; performedAt?: string | null },
  zone: string,
) {
  const instant = entry.performedAt ? new Date(entry.performedAt) : null;
  return instant && Number.isFinite(instant.getTime())
    ? journalToday(zone, instant)
    : entry.performedDate;
}
