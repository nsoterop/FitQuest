import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Action, colors, Notice, Page, ui } from '../../components/Design';
import { Icon } from '../../components/Icon';
import {
  amount,
  validLibraryCommand,
  type LibraryBatch,
  type LibraryItem,
  type LibraryReceipt,
  type LibraryState,
} from '../../../../backend/src/shared/foodContract';
import { pendingMeals } from '../onboarding/onboardingDraftStorage';
import { operationId } from '../onboarding/onboardingApi';
import { FoodError, libraryRequest } from './foodApi';

type Props = {
  userId: string;
  accessToken: () => Promise<string>;
  date: string;
  timeZone: string;
  onBack: () => void;
  onAdded: (date: string) => void;
  onSessionEnded?: () => void;
};
export function SavedMealPicker({
  userId,
  accessToken,
  date,
  timeZone,
  onBack,
  onAdded,
  onSessionEnded,
}: Props) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<LibraryBatch | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const token = useRef(accessToken);
  const ended = useRef(onSessionEnded);
  token.current = accessToken;
  ended.current = onSessionEnded;
  async function run(work: (token: string, signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const c = new AbortController();
    controller.current = c;
    setBusy(true);
    setError('');
    const timer = setTimeout(() => c.abort(), 20000);
    try {
      const access = await token.current();
      if (!c.signal.aborted) await work(access, c.signal);
    } catch (e) {
      if (controller.current !== c) return;
      if (e instanceof FoodError && e.code === 'session_ended') ended.current?.();
      else
        setError(e instanceof FoodError ? e.message : 'Could not confirm your meals. Try again.');
    } finally {
      clearTimeout(timer);
      if (controller.current === c) {
        controller.current = null;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    void run(async (access, signal) => {
      const saved = await pendingMeals.read(userId);
      const result = await libraryRequest<LibraryState>('', undefined, access, signal);
      if (signal.aborted) return;
      setItems(result.items);
      setPending(saved);
      if (saved)
        setSelection(Object.fromEntries(saved.items.map((i) => [i.libraryId, String(i.servings)])));
    });
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [userId, reload]);
  const selected = (items ?? []).filter((i) => selection[i.id] !== undefined);
  const valid = selected.length > 0 && selected.every((i) => amount(Number(selection[i.id])));
  async function confirm() {
    if (!pending && !valid) return;
    const cmd: LibraryBatch = pending ?? {
      kind: 'logBatch',
      operationId: operationId(),
      date,
      timeZone,
      confirmConsumed: true,
      items: selected.map((i) => ({
        libraryId: i.id,
        expectedRevision: i.revision,
        servings: Number(selection[i.id]),
      })),
    };
    if (!validLibraryCommand(cmd)) return;
    await run(async (access, signal) => {
      if (!pending) {
        await pendingMeals.write(userId, cmd);
        if (signal.aborted) return;
        setPending(cmd);
      }
      let receipt: LibraryReceipt;
      try {
        receipt = await libraryRequest<LibraryReceipt>(
          pending && !missing ? '/operations/' + cmd.operationId : '/commands',
          pending && !missing ? undefined : cmd,
          access,
          signal,
        );
      } catch (e) {
        if (signal.aborted) return;
        if (
          e instanceof FoodError &&
          ['library_changed', 'future_food', 'invalid_request', 'food_operation_missing'].includes(
            e.code,
          )
        ) {
          if (e.code === 'food_operation_missing') {
            setMissing(true);
            setError('No saved result yet. You can retry the same selection.');
            return;
          }
          await pendingMeals.clear(userId);
          if (signal.aborted) return;
          setPending(null);
          setMissing(false);
          if (e.code === 'library_changed') {
            setItems(null);
            setSelection({});
            setReload((n) => n + 1);
          }
        }
        throw e;
      }
      if (signal.aborted) return;
      if (
        receipt.id !== cmd.operationId ||
        receipt.libraryId !== cmd.items[0]!.libraryId ||
        !receipt.entryId
      )
        throw new FoodError('unavailable');
      await pendingMeals.clear(userId);
      if (!signal.aborted) onAdded(cmd.date);
    });
  }
  const locked = busy || !!pending;
  return (
    <Page
      onBack={onBack}
      backLabel="Back to meal"
      footer={
        items?.length ? (
          <View style={ui.actions}>
            <Action
              label={
                missing ? 'Retry adding meals' : pending ? 'Check saved meals' : 'Add to diary'
              }
              busy={busy}
              disabled={!pending && !valid}
              onPress={() => void confirm()}
            />
          </View>
        ) : undefined
      }
    >
      <Text style={ui.title}>Saved meals & recipes.</Text>
      {!!error && <Notice error>{error}</Notice>}
      {pending && !missing && (
        <Text style={ui.copy}>
          Check the previous request for {pending.date} before adding more meals.
        </Text>
      )}
      {items === null ? (
        busy ? (
          <Text style={ui.copy}>Loading saved meals…</Text>
        ) : (
          <Action label="Retry loading" onPress={() => setReload((n) => n + 1)} />
        )
      ) : !items.length ? (
        <Text style={ui.copy}>No saved meals or recipes yet.</Text>
      ) : (
        <>
          {items.map(({ id, document }) => {
            const checked = selection[id] !== undefined;
            return (
              <View
                key={id}
                style={{
                  paddingBottom: 2,
                  gap: 8,
                }}
              >
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={document.name}
                  accessibilityState={{ checked, disabled: locked }}
                  disabled={locked}
                  onPress={() =>
                    setSelection((current) => {
                      const next = { ...current };
                      if (checked) delete next[id];
                      else next[id] = String(document.defaultServings);
                      return next;
                    })
                  }
                  style={[ui.row, ui.choice, checked && ui.selected, { flexWrap: 'nowrap' }]}
                >
                  <Text style={[ui.item, { flex: 1 }, checked && ui.secondaryText]}>
                    {document.name}
                  </Text>
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderWidth: 1,
                      borderRadius: 6,
                      borderColor: checked ? colors.action : colors.muted,
                      backgroundColor: checked ? colors.action : colors.surface,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {checked && <Icon name="square-check" color={colors.surface} size={20} />}
                  </View>
                </Pressable>
                {checked && (
                  <View style={ui.row}>
                    <Text style={ui.copy}>Servings</Text>
                    <TextInput
                      accessibilityLabel={`Servings for ${document.name}`}
                      keyboardType="decimal-pad"
                      editable={!locked}
                      style={[ui.input, { width: 104, textAlign: 'center' }]}
                      value={selection[id]}
                      onChangeText={(value) =>
                        setSelection((current) => ({ ...current, [id]: value }))
                      }
                    />
                    {!amount(Number(selection[id])) && (
                      <Text style={{ color: colors.error }}>
                        Enter a serving size from 0.001 to 100.
                      </Text>
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </>
      )}
    </Page>
  );
}
