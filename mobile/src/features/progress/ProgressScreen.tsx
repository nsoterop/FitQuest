import { useEffect, useState, useRef } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { Action, colors, Notice, Page, Tabs, ui, type MainTab } from '../../components/Design';
import { Icon } from '../../components/Icon';
import { BodyWeight } from '../weight/BodyWeight';
import type { SavedDocumentPlan } from '../../../../backend/src/shared/documentPlanContract';
import { journalToday } from '../../../../backend/src/shared/journalContract';
import type { WorkoutProgress } from '../../../../backend/src/shared/workoutProgress';
import type { WeightList } from '../../../../backend/src/shared/weightContract';
import { useDistanceUnits } from '../account/DistanceUnitPreference';
import { useWeightUnits } from '../account/WeightUnitPreference';
import { progressPreferenceCache } from '../account/productDraftStorage';
import { useJournalZone } from '../journal/journalDate';
import { JournalError, journalRequest } from '../journal/journalApi';
import { bodyKey, progressTracks, weeklyKey, type Track } from './progressTracks';
import { ProgressHistory, Trend } from './Trend';
import { shiftFoodDate } from '../../../../backend/src/shared/foodContract';
import { dateLabel, weekRange } from '../training/DocumentTrainingView';

type Props = {
  userId: string;
  accessToken: () => Promise<string>;
  onSessionEnded?: () => void;
  onAccount?: () => void;
  onTab: (tab: MainTab) => void;
  plan?: SavedDocumentPlan | null;
  history: WorkoutProgress | null;
  journalRefresh?: number;
  onHistory: (history: WorkoutProgress) => void;
  prefs: ProgressPreferences | null;
  onPreferences: (preferences: ProgressPreferences) => void;
  weightList: WeightList | null;
  onWeightList: (list: WeightList | null) => void;
};
export type ProgressPreferences = {
  pinned: string[];
  hidden: string[];
  titles: Record<string, string>;
};
function readPreferences(raw: string | null): ProgressPreferences {
  if (!raw) return { pinned: [weeklyKey], hidden: [], titles: {} };
  const value = JSON.parse(raw);
  if (
    ![value?.pinned, value?.hidden].every(
      (a) => Array.isArray(a) && a.every((k) => typeof k === 'string'),
    )
  )
    throw Error();
  if (
    !value.titles ||
    typeof value.titles !== 'object' ||
    Object.values(value.titles).some((t) => typeof t !== 'string')
  )
    throw Error();
  return value;
}

function ProgressRow({ track, featured = false }: { track: Track; featured?: boolean }) {
  const [open, setOpen] = useState(false);
  const recent = track.points.at(-1);
  const previous = track.weekly && recent?.value == null ? track.points.at(-2) : undefined;
  const priorWeek = previous?.value != null ? previous : undefined;
  const highlight = priorWeek ?? recent;
  const current =
    track.weekly && highlight
      ? (priorWeek ? 'Last week' : 'This week') +
        ' · ' +
        weekRange([highlight.date, shiftFoodDate(highlight.date, 6)])
      : null;
  const detail = recent ? dateLabel(recent.date).split(', ').at(-1) : null;
  return (
    <View
      style={
        featured
          ? {
              backgroundColor: colors.hero,
              borderRadius: 22,
              paddingVertical: 15,
              paddingHorizontal: 18,
            }
          : { borderBottomWidth: 1, borderColor: colors.line }
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={track.title}
        accessibilityValue={{
          text: priorWeek
            ? priorWeek.detail + ' · Last week. This week · ' + track.latest
            : track.latest,
        }}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ gap: 10, paddingVertical: featured ? 0 : 14, minHeight: 66 }}
      >
        <View style={[ui.row, { flexWrap: 'nowrap' }]}>
          <View style={{ gap: 5, flex: 1 }}>
            <Text style={[ui.item, { fontSize: 17 }, featured && { color: colors.surface }]}>
              {track.title}
            </Text>
            {featured ? (
              <>
                <Text style={[ui.title, { color: colors.surface, fontSize: 30, lineHeight: 34 }]}>
                  {priorWeek?.detail ?? track.latest}
                </Text>
                <Text style={[ui.label, { color: colors.highlight }]}>{current}</Text>
              </>
            ) : (
              <Text style={ui.supporting}>
                {track.latest}
                {detail ? ' · ' + detail : ''}
              </Text>
            )}
          </View>
          {!featured && <Trend points={track.points} />}
          <Icon
            name={open ? 'chevron-down' : 'chevron-right'}
            color={featured ? colors.highlight : colors.action}
          />
        </View>
        {featured && <Trend points={track.points} bars large highlightDate={highlight?.date} />}
        {featured && priorWeek && (
          <Text style={[ui.supporting, { color: '#D7DFED' }]}>This week · {track.latest}</Text>
        )}
      </Pressable>
      {open && (
        <View
          style={{
            padding: featured ? 12 : 0,
            backgroundColor: colors.surface,
            borderRadius: 10,
            marginTop: 8,
          }}
        >
          {track.points.length ? (
            <ProgressHistory points={track.points} />
          ) : (
            <Text style={ui.copy}>Log this activity to start tracking it.</Text>
          )}
        </View>
      )}
    </View>
  );
}

export function ProgressScreen(props: Props) {
  return <AccountProgress key={props.userId} {...props} />;
}
function AccountProgress({
  userId,
  accessToken,
  onSessionEnded,
  onAccount,
  onTab,
  plan,
  history,
  journalRefresh,
  onHistory,
  prefs,
  onPreferences,
  weightList,
  onWeightList,
}: Props) {
  const { unit: distance } = useDistanceUnits(),
    { unit: weight } = useWeightUnits(),
    zone = useJournalZone();
  const [managing, setManaging] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const token = useRef(accessToken),
    ended = useRef(onSessionEnded);
  token.current = accessToken;
  ended.current = onSessionEnded;
  useEffect(() => {
    if (prefs) return;
    let current = true;
    void progressPreferenceCache
      .read(userId)
      .then(readPreferences)
      .then((value) => {
        if (current) onPreferences(value);
      })
      .catch(() => {
        if (current)
          setSettingsError('Could not read your tracking preferences. Reopen Progress to retry.');
      });
    return () => {
      current = false;
    };
  }, [userId, prefs, onPreferences]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    let live = true;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setRefresh((v) => v + 1);
    });
    void token
      .current()
      .then((t) => journalRequest<WorkoutProgress>('/progress', t, controller.signal))
      .then((result) => {
        if (live) {
          onHistory(result);
          setError('');
        }
      })
      .catch((e) => {
        if (!live) return;
        if (e instanceof JournalError && e.code === 'session_ended') ended.current?.();
        else setError('Could not refresh workout progress.');
      })
      .finally(() => clearTimeout(timer));
    return () => {
      live = false;
      controller.abort();
      clearTimeout(timer);
      sub.remove();
    };
  }, [userId, refresh, onHistory, journalRefresh]);
  async function save(change: Pick<ProgressPreferences, 'pinned' | 'hidden'>) {
    const keys = [...change.pinned, ...change.hidden];
    const titles = { ...prefs?.titles };
    for (const track of tracks) titles[track.key] = track.title;
    const next = {
      ...change,
      titles: Object.fromEntries(
        keys.filter((key) => titles[key]).map((key) => [key, titles[key]!]),
      ),
    };
    if (saving) return;
    setSaving(true);
    setSettingsError('');
    try {
      await progressPreferenceCache.write(userId, JSON.stringify(next));
      onPreferences(next);
    } catch {
      setSettingsError('Could not save tracking preferences. Try again.');
    } finally {
      setSaving(false);
    }
  }
  const tracks = history
    ? progressTracks(plan, history, journalToday(zone), zone, distance, weight)
    : [];
  const selected = prefs ?? { pinned: [], hidden: [], titles: {} };
  const visible = tracks.filter((t) => !selected.hidden.includes(t.key));
  const pinned = visible.filter((t) => selected.pinned.includes(t.key));
  const suggested = visible.filter((t) => !selected.pinned.includes(t.key) && t.suggested);
  const other = visible.filter((t) => !selected.pinned.includes(t.key) && !t.suggested);
  const showAll = more || (!suggested.length && !pinned.length);
  const body = (
    <BodyWeight
      userId={userId}
      accessToken={accessToken}
      onSessionEnded={onSessionEnded}
      initialList={weightList}
      onLoaded={onWeightList}
    />
  );
  const showBody = !selected.hidden.includes(bodyKey);
  const pinnedBody = selected.pinned.includes(bodyKey);
  return (
    <Page
      onAccount={onAccount}
      scrollKey={managing ? 'manage' : 'progress'}
      footer={<Tabs nutrition value="progress" onChange={onTab} />}
    >
      <View style={ui.row}>
        <Text accessibilityRole="header" style={ui.title}>
          Progress.
        </Text>
        <Action
          compact
          secondary
          label={managing ? 'Done' : 'Manage'}
          disabled={!history || !prefs || saving}
          onPress={() => setManaging(!managing)}
        />
      </View>
      {!!settingsError && <Notice error>{settingsError}</Notice>}
      {!!error && (
        <>
          <Notice error>{error}</Notice>
          <Action label="Retry progress" secondary onPress={() => setRefresh((v) => v + 1)} />
        </>
      )}
      {!history && !error && <Text style={ui.copy}>Loading workout progress…</Text>}
      {history?.truncated && (
        <Text style={ui.copy}>Showing your latest 400 recorded workouts.</Text>
      )}
      {managing ? (
        <>
          <Text style={ui.section}>What to track</Text>
          <Text style={ui.copy}>
            Pin favorites to keep them at the top. Hiding an item keeps its history. Changes apply
            on this device.
          </Text>
          {[...tracks, { key: bodyKey, title: 'Body weight', suggested: false }].map(
            ({ key, title, suggested }) => {
              const hidden = selected.hidden.includes(key);
              const pin = selected.pinned.includes(key);
              return (
                <View
                  key={key}
                  style={{
                    gap: 6,
                    paddingBottom: 14,
                    borderBottomWidth: 1,
                    borderColor: colors.line,
                  }}
                >
                  <Text style={ui.item}>{title}</Text>
                  <View style={ui.row}>
                    <Text style={ui.copy}>
                      {hidden ? 'Hidden' : pin ? 'Pinned' : suggested ? 'Suggested' : 'History'}
                    </Text>
                    <View style={ui.row}>
                      {!hidden && (
                        <Action
                          link
                          disabled={saving}
                          label={pin ? 'Unpin' : 'Pin'}
                          accessibilityLabel={`${pin ? 'Unpin' : 'Pin'} ${title}`}
                          onPress={() =>
                            void save({
                              ...selected,
                              pinned: pin
                                ? selected.pinned.filter((k) => k !== key)
                                : [...selected.pinned, key],
                            })
                          }
                        />
                      )}
                      <Action
                        link
                        disabled={saving}
                        label={hidden ? 'Show' : 'Hide'}
                        accessibilityLabel={`${hidden ? 'Show' : 'Hide'} ${title}`}
                        onPress={() =>
                          void save({
                            pinned: selected.pinned.filter((k) => k !== key),
                            hidden: hidden
                              ? selected.hidden.filter((k) => k !== key)
                              : [...selected.hidden, key],
                          })
                        }
                      />
                    </View>
                  </View>
                </View>
              );
            },
          )}
        </>
      ) : (
        <>
          {!!pinned.length && <Text style={ui.eyebrow}>Pinned</Text>}
          {pinned.map((t) => (
            <ProgressRow key={t.key} track={t} featured={!!t.weekly} />
          ))}
          {showBody && pinnedBody && body}
          {!!suggested.length && (
            <View style={{ gap: 4, marginTop: 6 }}>
              <Text style={ui.section}>Suggested from your plan</Text>
              <Text style={ui.supporting}>
                {suggested.every(
                  (t) =>
                    !t.weekly && t.key !== 'long-run' && t.points.at(-1)?.detail !== 'Completed',
                )
                  ? 'Latest logged sets'
                  : 'Logged history'}
              </Text>
            </View>
          )}
          {(more ? suggested : suggested.slice(0, 6)).map((t) => (
            <ProgressRow key={t.key} track={t} />
          ))}
          {(suggested.length > 6 ||
            (!!other.length && (!!suggested.length || !!pinned.length))) && (
            <Action
              link
              label={more ? 'Show fewer activities' : 'See all activities'}
              onPress={() => setMore(!more)}
            />
          )}
          {showAll && !!other.length && <Text style={ui.section}>Other activities</Text>}
          {showAll && other.map((t) => <ProgressRow key={t.key} track={t} />)}
          {!visible.length && history && (
            <Text style={ui.copy}>
              {tracks.length
                ? 'Use Manage to show hidden activities.'
                : 'Finish a workout to see your training history here.'}
            </Text>
          )}
          {showBody && !pinnedBody && body}
        </>
      )}
    </Page>
  );
}
