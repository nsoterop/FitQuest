import { DistanceUnitSetting, useDistanceUnits } from './DistanceUnitPreference';
import { WeightUnitSetting, useWeightUnits } from './WeightUnitPreference';
import { weightNumber, weightLabel } from './weightUnits';
import { Icon, type IconName } from '../../components/Icon';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Action, Notice, Page, colors, ui } from '../../components/Design';
import { loadProfile, type SavedProfile } from './profileIntake';
import { PlanningSettings } from './PlanningSettings';
import { ProfileIntakeForm } from './ProfileIntakeForm';
export function AccountView({
  active = true,
  email,
  userId,
  accessToken,
  onBack,
  onSignOut,
  onReset,
  checkingReset = false,
  onSessionEnded,
  onJournal,
}: {
  active?: boolean;
  email: string;
  userId: string;
  accessToken: () => Promise<string>;
  onBack: () => void;
  onSignOut: () => void;
  onReset: () => void;
  checkingReset?: boolean;
  onSessionEnded: () => void;
  onJournal?: () => void;
}) {
  const { unit } = useWeightUnits();
  const { unit: distance } = useDistanceUnits();
  const [view, setView] = useState<
      'account' | 'profile' | 'signout' | 'reset' | 'sharing' | 'units' | 'distance'
    >('account'),
    [profile, setProfile] = useState<SavedProfile | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [retry, setRetry] = useState(0);
  const token = useRef(accessToken);
  const [editing, setEditing] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  token.current = accessToken;
  const ended = useRef(onSessionEnded);
  ended.current = onSessionEnded;
  useEffect(() => {
    if (!active || view !== 'profile') return;
    const c = new AbortController();
    setLoading(true);
    setError('');
    const timer = setTimeout(() => c.abort(), 75000);
    let live = true;
    void (async () => {
      try {
        const result = await loadProfile(
          process.env.EXPO_PUBLIC_API_URL,
          c.signal,
          await token.current(),
        );
        if (!live) return;
        if ('error' in result) {
          if (result.sessionEnded) ended.current();
          else setError(result.error);
        } else setProfile(result.profile);
      } catch {
        if (live) setError('Unable to load your profile. Please retry.');
      } finally {
        clearTimeout(timer);
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
      c.abort();
      clearTimeout(timer);
    };
  }, [active, view, retry]);
  if (!active) return null;
  if (editing && profile)
    return (
      <ProfileIntakeForm
        userId={userId}
        accessToken={accessToken}
        onSessionEnded={onSessionEnded}
        editingProfile={profile}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          setProfile(null);
          setLoading(true);
          setRetry((n) => n + 1);
        }}
      />
    );
  if (view === 'sharing')
    return (
      <PlanningSettings
        userId={userId}
        accessToken={accessToken}
        onBack={() => setView('account')}
        onSessionEnded={onSessionEnded}
      />
    );
  return (
    <Page
      onBack={view === 'account' ? onBack : () => setView('account')}
      backLabel={view === 'account' ? 'Back' : 'Account'}
      scrollKey={view}
    >
      {view === 'account' ? (
        <>
          <Text accessibilityRole="header" style={ui.title}>
            Account.
          </Text>
          <Text style={ui.copy}>{email}</Text>
          <>
            {onJournal && (
              <>
                <AccountLink label="Workout history" icon="chart-column" onPress={onJournal} />
              </>
            )}
          </>
          <AccountLink label="Saved profile" icon="user-round" onPress={() => setView('profile')} />
          <AccountLink label="Weight units" value={unit} onPress={() => setView('units')} />
          <AccountLink
            label="Distance units"
            value={distance}
            onPress={() => setView('distance')}
          />
          <AccountLink
            label="Sharing permission & coaching"
            icon="notes"
            onPress={() => setView('sharing')}
          />
          <AccountLink label="Sign out" onPress={() => setView('signout')} />
          <View style={ui.divider} />
          <AccountLink
            label="Reset my data"
            onPress={() => {
              setAcknowledged(false);
              setView('reset');
            }}
          />
        </>
      ) : view === 'units' ? (
        <WeightUnitSetting />
      ) : view === 'distance' ? (
        <DistanceUnitSetting />
      ) : view === 'reset' ? (
        <>
          <Text accessibilityRole="header" style={ui.title}>
            Reset my data?
          </Text>
          <Text style={ui.copy}>{email}</Text>
          <Notice error>This permanently erases your FitQuest data. It cannot be undone.</Notice>
          <Text style={ui.copy}>
            Your profile, planning and coaching conversations, saved plans and schedules, workouts
            and runs, food diary and saved foods, weight history, drafts, preferences, and sharing
            permissions will be erased.
          </Text>
          <Text style={ui.copy}>
            Your sign-in stays active. Past AI charges and usage limits stay in place.
          </Text>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel="I understand this is permanent"
            accessibilityState={{ checked: acknowledged }}
            style={[ui.row, ui.choice, acknowledged && ui.selected]}
            onPress={() => setAcknowledged((value) => !value)}
          >
            <Icon
              name={acknowledged ? 'square-check' : 'square'}
              color={acknowledged ? colors.action : colors.muted}
            />
            <Text style={[ui.item, { flex: 1 }, acknowledged && ui.secondaryText]}>
              I understand this is permanent
            </Text>
          </Pressable>
          <Action
            label="Permanently reset my data"
            danger
            disabled={!acknowledged || checkingReset}
            onPress={onReset}
          />
          <Action label="Cancel" secondary onPress={() => setView('account')} />
        </>
      ) : view === 'signout' ? (
        <>
          <Text accessibilityRole="header" style={ui.title}>
            Sign out?
          </Text>
          <Text style={ui.copy}>
            Unsubmitted intake text on this device will be removed. Your saved profile and submitted
            answers stay with this account.
          </Text>
          <Action label="Confirm sign out" onPress={onSignOut} />
          <Action label="Stay signed in" onPress={() => setView('account')} secondary />
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={ui.title}>
            Saved profile.
          </Text>
          {!!error && (
            <>
              <Notice error>{error}</Notice>
              <Action label="Retry saved profile" onPress={() => setRetry((n) => n + 1)} />
            </>
          )}
          {profile ? (
            <>
              {[
                ['Name', `${profile.firstName} ${profile.lastName}`],
                [
                  'Height',
                  `${Math.floor(profile.height.value / 12)} ft ${profile.height.value % 12} in`,
                ],
                ...(profile.birthday
                  ? [
                      ['Birthday', profile.birthday],
                      ['Age', `${profile.age} years`],
                    ]
                  : [
                      ['Age as recorded', `${profile.age} years`],
                      ['Birthday', 'Not recorded'],
                    ]),
                [
                  'Weight as recorded',
                  `${weightNumber(profile.weight.value, 'lb', unit)} ${weightLabel(unit)}`,
                ],
                ['Gender', profile.gender],
                ['Last saved', new Date(profile.updatedAt).toLocaleDateString()],
              ].map(([label, value]) => (
                <View
                  key={label}
                  style={[
                    ui.row,
                    {
                      minHeight: 52,
                      paddingVertical: 10,
                      borderBottomWidth: 1,
                      borderColor: colors.line,
                    },
                  ]}
                >
                  <Text style={ui.copy}>{label}</Text>
                  <Text style={[ui.item, { flexShrink: 1 }]}>{value}</Text>
                </View>
              ))}
              <Action
                label="Edit profile"
                disabled={loading || !!error}
                onPress={() => setEditing(true)}
              />
            </>
          ) : (
            !error &&
            (loading ? (
              <Text style={ui.copy}>Loading your profile…</Text>
            ) : (
              <Notice>Complete your profile to save these details.</Notice>
            ))
          )}
        </>
      )}
    </Page>
  );
}

function AccountLink({
  label,
  onPress,
  icon,
  value,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  value?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[
        ui.row,
        {
          minHeight: 56,
          paddingVertical: 8,
          flexWrap: 'nowrap',
          borderBottomWidth: 1,
          borderColor: colors.line,
        },
      ]}
    >
      {icon && (
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: 12,
            backgroundColor: colors.actionWash,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={icon} color={colors.action} />
        </View>
      )}
      <Text style={[ui.item, { flex: 1 }]}>{label}</Text>
      {!!value && <Text style={ui.supporting}>{value}</Text>}
      <Icon name="chevron-right" color={colors.action} />
    </Pressable>
  );
}
