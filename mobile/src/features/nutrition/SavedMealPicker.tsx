import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Action, colors, Notice, Page, ui } from '../../components/Design';
import { Icon } from '../../components/Icon';
import {
  amount,
  validLibraryCommand,
  type LibraryBatch,
  type LibraryReceipt,
} from '../../../../backend/src/shared/foodContract';
import { pendingMeals } from '../onboarding/onboardingDraftStorage';
import { operationId } from '../onboarding/onboardingApi';
import { FoodError, libraryRequest } from './foodApi';
import type { MealLibrary } from './useMealLibrary';

type Props = {
  userId: string;
  accessToken: () => Promise<string>;
  date: string;
  timeZone: string;
  onBack: () => void;
  onAdded: (date: string) => void;
  library: MealLibrary;
  onDiaryChanged: () => void;
  onSessionEnded?: () => void;
};
export function SavedMealPicker({
  userId,
  accessToken,
  date,
  timeZone,
  onBack,
  onAdded,
  library,
  onDiaryChanged,
  onSessionEnded,
}: Props) {
  const { items } = library;
  const [selection, setSelection] = useState<
    Record<string, { servings: string; revision: number }>
  >({});
  const [pending, setPending] = useState<LibraryBatch | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [restored, setRestored] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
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
    let active = true;
    setBusy(true);
    setError('');
    void pendingMeals
      .read(userId)
      .then((saved) => {
        if (!active) return;
        setPending(saved);
        if (saved)
          setSelection(
            Object.fromEntries(
              saved.items.map((i) => [
                i.libraryId,
                { servings: String(i.servings), revision: i.expectedRevision },
              ]),
            ),
          );
        setRestored(true);
      })
      .catch(() => {
        if (active) setError('Could not restore your saved meal request.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
      controller.current?.abort();
      controller.current = null;
    };
  }, [userId, restoreAttempt]);
  const selected = (items ?? []).filter((i) => selection[i.id] !== undefined);
  const changed =
    selected.length !== Object.keys(selection).length ||
    selected.some((i) => selection[i.id]!.revision !== i.revision);
  const valid =
    restored &&
    !changed &&
    selected.length > 0 &&
    selected.every((i) => amount(Number(selection[i.id]!.servings)));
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
        servings: Number(selection[i.id]!.servings),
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
        onDiaryChanged();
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
            setSelection({});
            library.invalidate();
            void library.refresh();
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
  const locked = !restored || busy || !!pending;
  return (
    <Page
      onBack={onBack}
      backLabel="Back to meal"
      footer={
        pending || items?.length ? (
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
      {!restored && !busy && (
        <Action label="Retry restoring request" onPress={() => setRestoreAttempt((n) => n + 1)} />
      )}
      {library.error && (
        <Notice error>
          {library.error} {items && 'Showing the last saved list.'}
        </Notice>
      )}
      {library.error && <Action label="Retry loading" onPress={() => void library.refresh(true)} />}
      {changed && !pending && (
        <>
          <Notice error>A selected meal changed. Review your selection before adding it.</Notice>
          <Action label="Clear selection" onPress={() => setSelection({})} />
        </>
      )}
      {pending && !missing && (
        <Text style={ui.copy}>
          Check the previous request for {pending.date} before adding more meals.
        </Text>
      )}
      {items === null ? (
        !library.error && <Text style={ui.copy}>Loading saved meals…</Text>
      ) : !items.length ? (
        <Text style={ui.copy}>No saved meals or recipes yet.</Text>
      ) : (
        <>
          {items.map(({ id, document, revision }) => {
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
                      else next[id] = { servings: String(document.defaultServings), revision };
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
                      value={selection[id]!.servings}
                      onChangeText={(value) =>
                        setSelection((current) => ({
                          ...current,
                          [id]: { ...current[id]!, servings: value },
                        }))
                      }
                    />
                    {!amount(Number(selection[id]!.servings)) && (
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
