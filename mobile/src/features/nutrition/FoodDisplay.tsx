import { useRef, type ReactNode } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Notice, ui, colors } from '../../components/Design';
import { useConversationScroll } from '../../components/ConversationScrollView';
import {
  foodItemTotal,
  foodTotal,
  foodAverage,
  nutrients,
  secondaryNutrients,
  type FoodDocument,
  type FoodState,
  type FoodNutrient,
} from '../../../../backend/src/shared/foodContract';

export const foodLabels = {
  calories: 'Calories',
  protein: 'Protein',
  carbs: 'Carbs',
  fat: 'Fat',
  fiber: 'Fiber',
  sugar: 'Total sugar',
};
const labels = foodLabels;
export const foodUnit = (n: FoodNutrient) => (n === 'calories' ? 'kcal' : 'g');
export const foodNumber = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
export const foodSource = {
  supplied: 'Your label / supplied',
  estimated: 'AI estimate',
  user_estimated: 'Your estimate',
  unknown: 'Unknown',
};
export function FoodField({
  label,
  accessibilityLabel = label,
  value,
  onChange,
  multiline = false,
  numeric = false,
  disabled = false,
  children,
}: {
  children?: ReactNode;
  label: string;
  accessibilityLabel?: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  numeric?: boolean;
  disabled?: boolean;
}) {
  const view = useRef<View | null>(null),
    scroll = useConversationScroll(),
    focused = useRef(false);
  return (
    <View
      ref={view}
      collapsable={false}
      style={{ gap: 6 }}
      onLayout={() => {
        if (focused.current) scroll.reveal({ composer: view, question: view });
      }}
    >
      <Text style={ui.label}>{label}</Text>
      <TextInput
        accessibilityLabel={accessibilityLabel}
        style={[ui.input, multiline && { minHeight: 105, textAlignVertical: 'top' }]}
        value={value}
        multiline={multiline}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        editable={!disabled}
        onChangeText={onChange}
        onFocus={() => {
          focused.current = true;
          scroll.reveal({ composer: view, question: view }, true);
        }}
        onBlur={() => {
          focused.current = false;
        }}
        onContentSizeChange={() => {
          if (focused.current) scroll.reveal({ composer: view, question: view });
        }}
      />
      {children}
    </View>
  );
}
export function SecondaryFoodAmounts({
  total,
}: {
  total: (nutrient: (typeof secondaryNutrients)[number]) => ReturnType<typeof foodTotal>;
}) {
  return (
    <View style={{ gap: 3 }}>
      {secondaryNutrients.map((n) => {
        const amount = total(n);
        const display = amount.known
          ? `${amount.estimated ? '≈ ' : ''}${foodNumber(amount.value)} g${amount.unknown ? ' · known subtotal' : ''}`
          : '—';
        return <Text style={ui.copy} key={n}>{`${labels[n]}: ${display}`}</Text>;
      })}
    </View>
  );
}
export function FoodSummary({ document }: { document: FoodDocument }) {
  return (
    <View style={{ gap: 14 }}>
      <Text style={ui.section}>{document.name}</Text>
      <Text style={ui.copy}>
        {document.date}
        {document.time ? ' · ' + document.time : ''} · {document.meal} · {document.servings}{' '}
        {document.recipe ? 'servings' : '× recorded portion'}
      </Text>
      {document.recipe && (
        <Text style={ui.copy}>
          Saved recipe version {document.recipe.revision} · batch yield {document.recipe.yield}.
          Each ingredient uses its recorded amount; library edits do not change this entry.
        </Text>
      )}
      {document.assumptions.map((a, i) => (
        <Notice key={i} title="Assumption">
          {a}
        </Notice>
      ))}
      {document.items.map((item, i) => (
        <View
          key={i}
          style={{ gap: 5, borderTopWidth: 1, borderColor: colors.line, paddingTop: 12 }}
        >
          <Text style={ui.label}>
            {item.name} · {document.recipe ? `Base portion: ${item.portion}` : item.portion}
          </Text>
          {document.recipe && (
            <Text style={ui.copy}>
              {document.recipe.amounts[i]} × base portion in the batch · nutrients below for{' '}
              {document.servings} of {document.recipe.yield} servings.
            </Text>
          )}
          {nutrients.map((n) => (
            <Text key={n} style={ui.copy}>
              {labels[n]}:{' '}
              {item.nutrients[n].value === null
                ? 'Unknown'
                : `${foodNumber(foodItemTotal(document, i, n).value)} ${foodUnit(n)}`}{' '}
              · {foodSource[item.nutrients[n].source]}
            </Text>
          ))}
          <SecondaryFoodAmounts total={(n) => foodItemTotal(document, i, n)} />
        </View>
      ))}
    </View>
  );
}
export function FoodTrends({ state }: { state: FoodState }) {
  const colorsBy = {
    calories: colors.ink,
    protein: colors.action,
    carbs: '#A95816',
    fat: '#7850C4',
  };
  return (
    <View style={{ gap: 24 }}>
      <Text style={ui.copy}>
        {state.dates[0]} – {state.dates[6]}
      </Text>
      <Text style={ui.copy}>
        Averages use logged past days with every value known for that nutrient. Today is partial;
        empty and future days are excluded. Logged intake may not represent everything you ate.
      </Text>
      {nutrients.map((n) => {
        const average = foodAverage(state, n);
        const days = state.dates.map((date) => ({
          date,
          known: state.entries.some(
            (e) =>
              !e.deletedAt &&
              e.document.date === date &&
              e.document.items.some((i) => i.nutrients[n].value !== null),
          ),
          total: foodTotal(
            state.entries
              .filter((e) => !e.deletedAt && e.document.date === date)
              .map((e) => e.document),
            n,
          ),
          ended: date < state.today,
        }));
        const max = Math.max(
          1,
          ...days.filter((d) => d.date <= state.today).map((d) => d.total.value),
        );
        return (
          <View key={n} style={{ gap: 12 }}>
            <View style={ui.row}>
              <Text style={ui.section}>{labels[n]}</Text>
              <Text style={ui.label}>
                {average.value === null
                  ? 'No known logged past-day data'
                  : `${foodNumber(average.value)} ${foodUnit(n)} / day`}
              </Text>
            </View>
            <Text style={ui.copy}>
              {average.days} qualifying logged past {average.days === 1 ? 'day' : 'days'}
              {average.estimated ? ' · includes estimates' : ''}
            </Text>
            <View style={{ flexDirection: 'row', gap: 5, alignItems: 'flex-end' }}>
              {days.map((d) => (
                <View
                  key={d.date}
                  accessible
                  accessibilityLabel={`${labels[n]}, ${d.date}: ${d.date > state.today ? 'Future, excluded' : !d.total.hasEntries ? 'Not logged, excluded' : !d.known ? 'Unknown, excluded from average' : `${foodNumber(d.total.value)} ${foodUnit(n)}${d.total.unknown ? ' known subtotal, unknown values, excluded from average' : ''}${d.total.estimated ? ', includes estimates' : ''}, ${d.ended ? 'past logged intake' : 'today partial, excluded from average'}`}`}
                  style={{ flex: 1, minWidth: 0, gap: 6, alignItems: 'center' }}
                >
                  <Text style={[ui.label, { fontSize: 11, textAlign: 'center', maxWidth: '100%' }]}>
                    {d.date > state.today || !d.known ? '—' : foodNumber(d.total.value)}
                  </Text>
                  <View style={{ height: 90, justifyContent: 'flex-end', width: '75%' }}>
                    <View
                      style={{
                        height:
                          d.date <= state.today && d.known
                            ? Math.max(2, (90 * d.total.value) / max)
                            : 1,
                        backgroundColor: d.ended ? colorsBy[n] : colors.line,
                        borderWidth:
                          d.date <= state.today && d.total.hasEntries && !d.ended ? 1 : 0,
                        borderColor: colorsBy[n],
                      }}
                    />
                  </View>
                  <Text style={ui.label}>
                    {new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-US', {
                      weekday: 'narrow',
                      timeZone: 'UTC',
                    })}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}
