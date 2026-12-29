import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Page, Action, Notice, Tabs, colors, ui, type MainTab } from '../../components/Design';
import { Icon } from '../../components/Icon';
import { FoodField, foodLabels, SecondaryFoodAmounts } from './FoodDisplay';
import {
  foodToday,
  foodTotal,
  foodNutrients,
  nutrients,
  recipePortion,
  type RecipeIngredient,
  type FoodOperation,
  type FoodItem,
  type FoodEntry,
} from '../../../../backend/src/shared/foodContract';
import {
  libraryFood,
  validLibraryDocument,
  validLibraryCommand,
  type LibraryItem,
  type LibraryCommand,
  type LibraryReceipt,
  type LibraryState,
  type LibraryDocument,
} from '../../../../backend/src/shared/foodContract';
import { libraryRequest, foodRequest, FoodError } from './foodApi';
import { RecipeBuilder, recipeInputs, recipeEstimateInputs } from './RecipeBuilder';
import { privateLibraryDrafts } from '../onboarding/onboardingDraftStorage';
import { emptyLibraryDraft, type LibraryDraft } from './foodLibraryDraft';
import { operationId } from '../onboarding/onboardingApi';
const blank = (): FoodItem => ({
  name: '',
  portion: '',
  quantity: null,
  unit: null,
  nutrients: {
    calories: { value: null, source: 'unknown' },
    protein: { value: null, source: 'unknown' },
    carbs: { value: null, source: 'unknown' },
    fat: { value: null, source: 'unknown' },
  },
});
const sources = {
  supplied: 'Your label / supplied',
  estimated: 'AI estimate',
  user_estimated: 'Your estimate',
  unknown: 'Unknown',
};
const fmt = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 });
function RecipeTotals({ doc }: { doc: LibraryDocument }) {
  const batch = {
    ...doc,
    servings: 1,
    items: doc.ingredients.map((i) => i.item),
    date: '2026-01-01',
    time: null,
    timeZone: 'UTC',
  };
  const total = (n: (typeof foodNutrients)[number]) => foodTotal([batch], n);
  return (
    <>
      <Text style={ui.section}>Estimated recipe totals</Text>
      <Text style={ui.supporting}>
        {doc.name} · {doc.yield} servings per batch
      </Text>
      {nutrients.map((n) => {
        const value = total(n);
        const unit = n === 'calories' ? 'kcal' : 'g';
        return (
          <View key={n} style={ui.row}>
            <Text style={ui.copy}>{foodLabels[n]}</Text>
            <Text style={[ui.item, { flexShrink: 1 }]}>
              {value.known ? `≈ ${fmt(value.value)} ${unit}` : 'Unknown'}
              {value.known && value.unknown ? ' · known subtotal' : ''}
              {value.known && doc.yield > 1
                ? ` · ${fmt(value.value / doc.yield)} ${unit} per serving`
                : ''}
            </Text>
          </View>
        );
      })}
      <SecondaryFoodAmounts total={total} />
      {doc.assumptions.map((a, i) => (
        <Notice key={i}>{a}</Notice>
      ))}
    </>
  );
}

export function LibrarySummary({
  item,
  servings,
  ingredients = true,
}: {
  item: LibraryItem;
  servings: number;
  ingredients?: boolean;
}) {
  const doc = libraryFood(item, servings, '2026-01-01', null, 'UTC');
  return (
    <View style={{ gap: 10 }}>
      <Text style={ui.section}>{item.document.name}</Text>
      <Text style={ui.copy}>
        {item.document.meal} · Version {item.revision} · {item.document.yield} servings per batch
      </Text>
      <Text style={ui.label}>{servings} servings</Text>
      {nutrients.map((n) => {
        const t = foodTotal([doc], n);
        return (
          <Text key={n} style={ui.copy}>
            {foodLabels[n]}:{' '}
            {t.known ? fmt(t.value) + (n === 'calories' ? ' kcal' : ' g') : 'Unknown'}
            {t.known && t.unknown ? ` known subtotal · ${t.unknown} unknown` : ''}
            {t.estimated ? ' · includes estimates' : ''}
          </Text>
        );
      })}
      <SecondaryFoodAmounts total={(n) => foodTotal([doc], n)} />
      {item.document.assumptions.map((a, i) => (
        <Notice key={i}>{a}</Notice>
      ))}
      {ingredients &&
        item.document.ingredients.map((i, index) => (
          <View key={index} style={{ gap: 4 }}>
            <Text style={ui.label}>
              {i.item.name} · {i.amount === 1 ? '' : `${i.amount} × `}
              {i.item.portion}
            </Text>
            {nutrients.map((n) => (
              <Text style={ui.copy} key={n}>
                {n}:{' '}
                {i.item.nutrients[n].value === null
                  ? 'Unknown'
                  : `${fmt(i.item.nutrients[n].value!)} ${n === 'calories' ? 'kcal' : 'g'} per base portion`}{' '}
                · {sources[i.item.nutrients[n].source]}
              </Text>
            ))}
          </View>
        ))}
    </View>
  );
}
type Props = {
  userId: string;
  accessToken: () => Promise<string>;
  onSessionEnded?: () => void;
  onAccount?: () => void;
  onTab: (tab: MainTab) => void;
  onBack: () => void;
  date: string;
  sourceEntry: FoodEntry | null;
};
export function FoodLibraryScreen({
  userId,
  accessToken,
  onSessionEnded,
  onAccount,
  onTab,
  onBack,
  date,
  sourceEntry,
}: Props) {
  const [items, setItems] = useState<LibraryItem[] | null>(null),
    [draft, setDraft] = useState<LibraryDraft>(emptyLibraryDraft),
    [ready, setReady] = useState(false),
    [view, setView] = useState<'list' | 'detail' | 'edit' | 'log'>('list'),
    [selected, setSelected] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [blocked, setBlocked] = useState(false),
    [storageError, setStorageError] = useState(false);
  const live = useRef(true),
    running = useRef<AbortController | null>(null),
    ref = useRef(draft),
    token = useRef(accessToken);
  ref.current = draft;
  token.current = accessToken;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  function change(d: LibraryDraft) {
    const next = { ...d, savedAt: Date.now() };
    ref.current = next;
    setDraft(next);
  }
  async function persist(d: LibraryDraft) {
    try {
      await privateLibraryDrafts.write(userId, { ...d, savedAt: Date.now() });
      if (live.current) setStorageError(false);
    } catch {
      if (live.current) setStorageError(true);
      throw Error('storage');
    }
  }
  async function run(
    fn: (
      request: <T extends LibraryState | LibraryReceipt>(
        path: string,
        body?: unknown,
      ) => Promise<T>,
      token: string,
      signal: AbortSignal,
    ) => Promise<void>,
    timeout = 20000,
  ) {
    if (running.current) return;
    const c = new AbortController();
    running.current = c;
    setBusy(true);
    setError('');
    const timer = setTimeout(() => c.abort(), timeout);
    try {
      const t = await token.current();
      if (!live.current || c.signal.aborted) return;
      await fn(
        async <T extends LibraryState | LibraryReceipt>(path: string, body?: unknown) => {
          const v = await libraryRequest<T>(path, body, t, c.signal);
          if (!live.current || c.signal.aborted) throw Error();
          return v;
        },
        t,
        c.signal,
      );
    } catch (e) {
      if (live.current) {
        if (e instanceof FoodError && e.code === 'session_ended') onSessionEnded?.();
        else
          setError(
            e instanceof FoodError
              ? e.message
              : 'Couldn’t confirm the result. Check saved status before retrying.',
          );
      }
    } finally {
      clearTimeout(timer);
      if (running.current === c) {
        running.current = null;
        if (live.current) setBusy(false);
      }
    }
  }
  async function load() {
    await run(async (r) => setItems((await r<LibraryState>('')).items));
  }
  useEffect(() => {
    live.current = true;
    void privateLibraryDrafts
      .read(userId)
      .then((d) => {
        if (!live.current) return;
        if (d) {
          change(d);
          setBlocked(!!d.pending);
        }
        setReady(true);
      })
      .catch(() => {
        if (live.current) {
          setStorageError(true);
          setReady(true);
        }
      });
    return () => {
      live.current = false;
      running.current?.abort();
    };
  }, [userId]);
  useEffect(() => {
    if (ready) {
      void load();
    }
  }, [ready]);
  useEffect(() => {
    if (ready) void persist(draft).catch(() => {});
  }, [draft, ready]);
  async function received(
    result: LibraryReceipt,
    r: <T extends LibraryState | LibraryReceipt>(path: string, body?: unknown) => Promise<T>,
  ) {
    const kind = ref.current.pending?.kind;
    const next = emptyLibraryDraft();
    await persist(next);
    change(next);
    setBlocked(false);
    setSelected(result.libraryId);
    setView('list');
    setNotice(
      kind === 'log'
        ? 'Added to your food diary.'
        : kind === 'saveEntry'
          ? 'Saved to your library. No additional food was logged.'
          : 'Saved for future use. Earlier diary entries are unchanged.',
    );
    setItems((await r<LibraryState>('')).items);
  }
  async function submit(cmd: LibraryCommand) {
    if (busy || blocked || storageError) return;
    if (ref.current.pending && ref.current.pending.operationId !== cmd.operationId) {
      setError('Check or retry your saved request first.');
      return;
    }
    const next = { ...ref.current, pending: cmd };
    try {
      await persist(next);
    } catch {
      return;
    }
    change(next);
    setBlocked(true);
    await run(async (r) => {
      try {
        await received(await r<LibraryReceipt>('/commands', cmd), r);
      } catch (e) {
        if (e instanceof FoodError && e.code !== 'unavailable') {
          if (e.code === 'food_candidate_changed' && next.recipe && next.document) {
            change({
              ...next,
              pending: null,
              recipe: { ...next.recipe, estimate: null },
              document: { ...next.document, ingredients: [], assumptions: [] },
            });
          } else change({ ...next, pending: null });
          setBlocked(false);
          if (e.code === 'library_changed') setItems((await r<LibraryState>('')).items);
        }
        throw e;
      }
    });
  }
  async function check() {
    await run(async (r) => {
      const cmd = ref.current.pending;
      if (!cmd) return;
      try {
        await received(await r<LibraryReceipt>(`/operations/${cmd.operationId}`), r);
      } catch (e) {
        if (e instanceof FoodError && e.code === 'food_operation_missing') {
          setBlocked(false);
          setNotice('Not found. You can retry the same saved request.');
        } else throw e;
      }
    });
  }
  async function estimate(ingredients?: RecipeIngredient[]) {
    await run(async (_, access, signal) => {
      const current = ref.current;
      if (!current.recipe || !current.document || current.pending || storageError) return;
      const id = ingredients ? operationId() : current.recipe.pending;
      if (!id || (ingredients && current.recipe.pending)) return;
      const pending = { ...current, recipe: { ...current.recipe, pending: id } };
      if (ingredients) {
        await persist(pending);
        if (signal.aborted || !live.current) return;
        change(pending);
      }
      const next = { ...current, recipe: { ...current.recipe, pending: null, estimate: null } };
      const result = await foodRequest<FoodOperation>(
        ingredients ? '/commands' : `/operations/${id}`,
        ingredients ? { kind: 'estimateRecipe', operationId: id, ingredients } : undefined,
        access,
        signal,
      ).catch((error) => {
        if (
          live.current &&
          !signal.aborted &&
          error instanceof FoodError &&
          ['food_operation_missing', 'food_pending', 'invalid_request', 'adults_only'].includes(
            error.code,
          )
        ) {
          change(next);
          if (error.code === 'food_operation_missing')
            setNotice('No saved estimate was found. You can request a new estimate.');
        }
        throw error;
      });
      if (signal.aborted || !live.current || result.id !== id) throw new FoodError('unavailable');
      if (result.status === 'pending') throw new FoodError('food_pending');
      if (result.status === 'failed') {
        change(next);
        throw new FoodError(result.error ?? 'invalid_food');
      }
      const input = recipeInputs(current.recipe);
      const candidate = result.candidate;
      const doc = candidate?.document;
      if (
        !input ||
        candidate?.intent !== 'planned' ||
        !doc ||
        doc.items.length !== input.length ||
        doc.items.some((item, i) => {
          const expected = recipePortion(input[i]!);
          return (
            item.name !== expected.name ||
            item.portion !== expected.portion ||
            item.unit !== expected.unit ||
            item.quantity !== expected.quantity
          );
        })
      ) {
        change(next);
        throw new FoodError('food_candidate_changed');
      }
      change({
        ...next,
        recipe: { ...next.recipe, estimate: id },
        document: {
          ...current.document,
          ingredients: doc.items.map((item) => ({ item, amount: 1 })),
          assumptions: doc.assumptions,
        },
      });
    }, 75000);
  }
  const item = items?.find((i) => i.id === selected),
    doc = draft.document,
    hasDraft = !!doc || !!draft.pending || Object.keys(draft.fields).length > 0;
  const current = draft.editingId ? items?.find((i) => i.id === draft.editingId) : undefined,
    stale = !!current && current.revision !== draft.revision;
  const disabled = busy || blocked || storageError || !!draft.recipe?.pending;
  function createMeal() {
    change({
      ...emptyLibraryDraft(),
      document: {
        kind: 'meal',
        name: '',
        meal: '',
        yield: 1,
        defaultServings: 1,
        ingredients: [],
        assumptions: [],
      },
      recipe: { ingredients: [], pending: null, estimate: null },
    });
    setNotice('');
    setError('');
    setView('edit');
  }
  function edit(item?: LibraryItem) {
    if (hasDraft) {
      setError('Resume or discard the current draft first.');
      return;
    }
    change({
      ...emptyLibraryDraft(),
      document: item
        ? structuredClone(item.document)
        : {
            kind: 'recipe',
            name: '',
            meal: 'Meal',
            yield: 1,
            defaultServings: 1,
            ingredients: [{ item: blank(), amount: 1 }],
            assumptions: [],
          },
      editingId: item?.id ?? null,
      revision: item?.revision ?? null,
    });
    setView('edit');
  }
  function field(
    label: string,
    value: string,
    onChange: (v: string) => void,
    numeric = false,
    ingredient?: number,
  ) {
    return (
      <FoodField
        label={label}
        accessibilityLabel={
          ingredient === undefined ? label : `Ingredient ${ingredient + 1}, ${label}`
        }
        value={value}
        onChange={onChange}
        numeric={numeric}
        disabled={disabled}
      />
    );
  }
  function update(d: LibraryDocument) {
    change({ ...draft, document: d });
  }
  function numeric(key: string, value: string, apply: (d: LibraryDocument, n: number) => void) {
    const d = structuredClone(doc!);
    apply(d, Number(value));
    change({ ...draft, document: d, fields: { ...draft.fields, [key]: value } });
  }
  const count = Number(draft.fields.servings ?? item?.document.defaultServings ?? 1),
    logDate = draft.fields.date ?? date,
    logTime = draft.fields.time ?? '';
  const logCommand: LibraryCommand | null = item
    ? {
        operationId: operationId(),
        kind: 'log',
        libraryId: item.id,
        expectedRevision: draft.revision ?? item.revision,
        servings: count,
        date: logDate,
        time: logTime || null,
        timeZone: zone,
        confirmConsumed: true,
      }
    : null;
  function libraryFooter() {
    if (view === 'list') return <Tabs nutrition value="nutrition" onChange={onTab} />;
    if (!ready) return;
    if (view === 'log' && item)
      return (
        <View style={ui.actions}>
          <Action
            label="Confirm eaten — add to diary"
            disabled={
              disabled || stale || !validLibraryCommand(logCommand) || logDate > foodToday(zone)
            }
            onPress={() => void submit(logCommand!)}
          />
        </View>
      );
    if (view !== 'edit' || !doc) return;
    if (!draft.recipe)
      return (
        <View style={ui.actions}>
          <Action
            label={draft.editingId ? 'Save new recipe version' : 'Save recipe'}
            disabled={disabled || stale || !validLibraryDocument(doc)}
            onPress={() =>
              void submit({
                operationId: operationId(),
                kind: 'save',
                libraryId: draft.editingId,
                expectedRevision: draft.revision,
                document: doc,
              })
            }
          />
        </View>
      );
    if (!draft.recipe.ingredients.length) return;
    if (draft.recipe.estimate)
      return (
        <View style={ui.actions}>
          <Action
            label="Save meal"
            disabled={disabled || !validLibraryDocument(doc)}
            onPress={() =>
              void submit({
                operationId: operationId(),
                kind: 'save',
                libraryId: null,
                expectedRevision: null,
                document: doc,
                estimateOperation: draft.recipe!.estimate!,
              })
            }
          />
        </View>
      );
    const inputs = recipeEstimateInputs(doc, draft.recipe);
    return (
      <View style={ui.actions}>
        <Text style={ui.supporting}>
          Sends ingredients, brands and amounts to OpenAI in one metered request. Review totals
          before saving.
        </Text>
        <Action
          label="Estimate nutrition with AI"
          disabled={disabled || !inputs}
          onPress={() => {
            if (inputs) void estimate(inputs);
          }}
        />
      </View>
    );
  }
  return (
    <Page
      onAccount={view === 'list' ? onAccount : undefined}
      onBack={() => {
        if (view === 'list') onBack();
        else setView('list');
      }}
      backLabel={view === 'list' ? 'Food diary' : 'Library'}
      scrollKey={view}
      footer={libraryFooter()}
    >
      <Text style={ui.title}>
        {view === 'edit'
          ? draft.recipe
            ? 'Create meal.'
            : draft.editingId
              ? 'Edit recipe.'
              : 'Create meal.'
          : view === 'log'
            ? 'Log servings.'
            : 'Saved meals & recipes.'}
      </Text>
      {!!error && <Notice error>{error}</Notice>}
      {!!notice && <Notice>{notice}</Notice>}
      {draft.recipe?.pending && (
        <Action
          label="Check estimate status"
          busy={busy}
          disabled={storageError || busy}
          onPress={() => void estimate()}
        />
      )}
      {storageError && (
        <>
          <Notice error>Couldn’t preserve your draft. Keep this screen open and retry.</Notice>
          <Action
            label="Retry library draft save"
            onPress={() => void persist(ref.current).catch(() => {})}
          />
        </>
      )}
      {blocked && (
        <>
          <Notice>Check the saved result before submitting again.</Notice>
          <Action label="Check library status" busy={busy} onPress={() => void check()} />
        </>
      )}
      {!blocked && draft.pending && (
        <Action
          label="Retry saved library request"
          disabled={busy || storageError}
          onPress={() => void submit(draft.pending!)}
        />
      )}
      {!ready ? (
        <Text style={ui.copy}>Restoring your draft…</Text>
      ) : (
        <>
          {view === 'list' && (
            <>
              <Text style={ui.copy}>
                Reuse meals and recipes without AI. Saving to this library adds nothing to your
                consumed totals.
              </Text>
              {sourceEntry && !notice && (
                <>
                  <Text style={ui.section}>{sourceEntry.document.name}</Text>
                  <Text style={ui.copy}>
                    Save the recorded portions and nutrient sources for next time.
                  </Text>
                  <Action
                    label="Confirm save meal to library"
                    disabled={disabled || hasDraft}
                    onPress={() =>
                      void submit({
                        operationId: operationId(),
                        kind: 'saveEntry',
                        entryId: sourceEntry.id,
                        expectedRevision: sourceEntry.revision,
                      })
                    }
                  />
                </>
              )}
              {hasDraft && (
                <Action
                  label="Resume library draft"
                  secondary
                  disabled={busy || blocked}
                  onPress={() => {
                    if (doc) setView('edit');
                    else if (draft.editingId) {
                      setSelected(draft.editingId);
                      setView('log');
                    }
                  }}
                />
              )}
              {items === null ? (
                <Notice>{busy ? 'Loading your library…' : 'Couldn’t load your library.'}</Notice>
              ) : !items.length ? (
                <Notice>No saved meals or recipes yet.</Notice>
              ) : (
                items.map((i) => (
                  <Pressable
                    key={i.id}
                    accessibilityRole="button"
                    accessibilityLabel={i.document.name + ' · v' + i.revision}
                    style={[
                      ui.row,
                      {
                        minHeight: 58,
                        flexWrap: 'nowrap',
                        paddingVertical: 10,
                        borderBottomWidth: 1,
                        borderColor: colors.line,
                      },
                    ]}
                    onPress={() => {
                      setSelected(i.id);
                      setView('detail');
                    }}
                  >
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={ui.item}>{i.document.name}</Text>
                      <Text style={ui.supporting}>
                        {i.document.meal} · {i.document.defaultServings}{' '}
                        {i.document.defaultServings === 1 ? 'serving' : 'servings'} · v{i.revision}
                      </Text>
                    </View>
                    <Icon name="chevron-right" color={colors.action} />
                  </Pressable>
                ))
              )}
              <Text style={ui.section}>Add to your library</Text>
              <Action label="Create meal" disabled={disabled || hasDraft} onPress={createMeal} />
              <Action
                label="Enter recipe manually"
                link
                disabled={disabled || hasDraft}
                onPress={() => edit()}
              />
              <Action label="Reload library" link busy={busy} onPress={() => void load()} />
            </>
          )}
          {view === 'detail' && item && (
            <>
              <LibrarySummary item={item} servings={1} />
              <Text style={ui.copy}>
                Recipe edits affect future uses. Previously logged entries keep their recorded
                version.
              </Text>
              <Action
                label="Log this meal"
                disabled={disabled || hasDraft}
                onPress={() => {
                  change({
                    ...emptyLibraryDraft(),
                    editingId: item.id,
                    revision: item.revision,
                    fields: { servings: String(item.document.defaultServings), date, time: '' },
                  });
                  setView('log');
                }}
              />
              <Action
                label="Edit saved recipe"
                secondary
                disabled={disabled || hasDraft}
                onPress={() => edit(item)}
              />
            </>
          )}
          {view === 'log' && item && (
            <>
              {stale && (
                <>
                  <Notice error>
                    This recipe changed. Review its current version before logging.
                  </Notice>
                  <Action
                    label="Use this recipe version"
                    disabled={disabled}
                    onPress={() => change({ ...draft, revision: item.revision })}
                  />
                </>
              )}
              {Number.isFinite(count) && count > 0 && count <= 100 && (
                <LibrarySummary item={item} servings={count} ingredients={false} />
              )}
              <View style={ui.row}>
                {[0.5, 1, 1.5].map((n) => (
                  <Action
                    key={n}
                    label={`${n} servings`}
                    secondary
                    disabled={disabled}
                    onPress={() =>
                      change({ ...draft, fields: { ...draft.fields, servings: String(n) } })
                    }
                  />
                ))}
              </View>
              {field(
                'Servings consumed',
                draft.fields.servings ?? '',
                (v) => change({ ...draft, fields: { ...draft.fields, servings: v } }),
                true,
              )}
              {field('Consumed date (YYYY-MM-DD)', logDate, (v) =>
                change({ ...draft, fields: { ...draft.fields, date: v } }),
              )}
              {field('Time eaten (HH:MM, optional)', logTime, (v) =>
                change({ ...draft, fields: { ...draft.fields, time: v } }),
              )}
            </>
          )}
          {view === 'edit' && doc && draft.recipe && (
            <RecipeBuilder
              doc={doc}
              recipe={draft.recipe}
              disabled={disabled}
              yieldText={draft.fields.yield ?? String(doc.yield)}
              onChange={(document, value) =>
                change({ ...draft, document, fields: { yield: value } })
              }
              onIngredients={(ingredients) => {
                setError('');
                change({
                  ...draft,
                  recipe: { ingredients, pending: null, estimate: null },
                  document: { ...doc, ingredients: [], assumptions: [] },
                });
              }}
            >
              {validLibraryDocument(doc) && <RecipeTotals doc={doc} />}
            </RecipeBuilder>
          )}
          {view === 'edit' && doc && !draft.recipe && (
            <>
              <Text style={ui.copy}>
                Enter nutrition per listed base portion. Ingredient amounts multiply those values;
                batch yield divides the batch into servings. Blank nutrients stay unknown.
              </Text>
              {stale && (
                <>
                  <Notice error>
                    A newer version was saved. Your edits are preserved; review the latest recipe
                    before keeping them.
                  </Notice>
                  <LibrarySummary item={current!} servings={1} />
                  <Action
                    label="Keep my edits on latest version"
                    disabled={disabled}
                    onPress={() => change({ ...draft, revision: current!.revision })}
                  />
                </>
              )}
              {field('Recipe name', doc.name, (v) => update({ ...doc, name: v }))}
              {field('Meal category', doc.meal, (v) => update({ ...doc, meal: v }))}
              {field(
                'Batch yield (servings)',
                draft.fields.yield ?? String(doc.yield),
                (v) =>
                  numeric('yield', v, (d, n) => {
                    d.yield = n;
                  }),
                true,
              )}
              {field(
                'Default servings to log',
                draft.fields.defaultServings ?? String(doc.defaultServings),
                (v) =>
                  numeric('defaultServings', v, (d, n) => {
                    d.defaultServings = n;
                  }),
                true,
              )}
              {doc.ingredients.map((ingredient, index) => (
                <View
                  key={index}
                  style={{ gap: 12, borderTopWidth: 1, borderColor: '#ddd', paddingTop: 18 }}
                >
                  <Text style={ui.section}>Ingredient {index + 1}</Text>
                  {field(
                    'Ingredient name',
                    ingredient.item.name,
                    (v) => {
                      const d = structuredClone(doc);
                      d.ingredients[index]!.item.name = v;
                      d.ingredients[index]!.item.quantity = null;
                      d.ingredients[index]!.item.unit = null;
                      for (const n of foodNutrients)
                        if (d.ingredients[index]!.item.nutrients[n]?.source === 'estimated')
                          d.ingredients[index]!.item.nutrients[n] = {
                            value: null,
                            source: 'unknown',
                          };
                      update(d);
                    },
                    false,
                    index,
                  )}
                  {field(
                    'Base portion',
                    ingredient.item.portion,
                    (v) => {
                      const d = structuredClone(doc);
                      d.ingredients[index]!.item.portion = v;
                      d.ingredients[index]!.item.quantity = null;
                      d.ingredients[index]!.item.unit = null;
                      for (const n of foodNutrients)
                        if (d.ingredients[index]!.item.nutrients[n]?.source === 'estimated')
                          d.ingredients[index]!.item.nutrients[n] = {
                            value: null,
                            source: 'unknown',
                          };
                      update(d);
                    },
                    false,
                    index,
                  )}
                  {field(
                    'Amount (× base portion)',
                    draft.fields[`${index}.amount`] ?? String(ingredient.amount),
                    (v) =>
                      numeric(`${index}.amount`, v, (d, n) => {
                        d.ingredients[index]!.amount = n;
                      }),
                    true,
                    index,
                  )}
                  {foodNutrients.map((n) => (
                    <View key={n} style={{ gap: 4 }}>
                      {field(
                        `${foodLabels[n]} (${n === 'calories' ? 'kcal' : 'g'}, optional)`,
                        draft.fields[`${index}.${n}`] ??
                          (ingredient.item.nutrients[n]?.value == null
                            ? ''
                            : String(ingredient.item.nutrients[n]?.value)),
                        (v) => {
                          const d = structuredClone(doc);
                          d.ingredients[index]!.item.nutrients[n] = {
                            value: v.trim() ? Number(v) : null,
                            source: v.trim() ? 'supplied' : 'unknown',
                          };
                          change({
                            ...draft,
                            document: d,
                            fields: { ...draft.fields, [`${index}.${n}`]: v },
                          });
                        },
                        true,
                        index,
                      )}
                      <Text style={ui.copy}>
                        {sources[ingredient.item.nutrients[n]?.source ?? 'unknown']}
                      </Text>
                    </View>
                  ))}
                  <Action
                    label={`Mark ingredient ${index + 1} values as my estimates`}
                    secondary
                    disabled={disabled}
                    onPress={() => {
                      const d = structuredClone(doc);
                      for (const n of foodNutrients) {
                        const value = d.ingredients[index]!.item.nutrients[n];
                        if (value?.value != null) value.source = 'user_estimated';
                      }
                      update(d);
                    }}
                  />
                  <Action
                    label={`Remove ingredient ${index + 1}`}
                    secondary
                    disabled={disabled || doc.ingredients.length === 1}
                    onPress={() => {
                      const d = structuredClone(doc);
                      d.ingredients.splice(index, 1);
                      change({ ...draft, document: d, fields: {} });
                    }}
                  />
                </View>
              ))}
              <Action
                label="Add ingredient"
                secondary
                disabled={disabled || doc.ingredients.length >= 12}
                onPress={() =>
                  update({
                    ...doc,
                    ingredients: [...doc.ingredients, { item: blank(), amount: 1 }],
                  })
                }
              />
              {validLibraryDocument(doc) && (
                <LibrarySummary
                  item={{
                    id: draft.editingId ?? '11111111-1111-4111-8111-111111111111',
                    revision: draft.revision ?? 1,
                    document: doc,
                  }}
                  servings={1}
                  ingredients={false}
                />
              )}
            </>
          )}
          {hasDraft && !draft.pending && (
            <Action
              label="Discard library draft"
              link
              disabled={busy || blocked || !!draft.recipe?.pending}
              onPress={() => {
                change(emptyLibraryDraft());
                setView('list');
              }}
            />
          )}
        </>
      )}
    </Page>
  );
}
