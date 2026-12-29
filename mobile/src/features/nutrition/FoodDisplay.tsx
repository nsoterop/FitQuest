import { useRef, type ReactNode } from 'react';
import { Image, Pressable, Text, TextInput, View, useWindowDimensions } from 'react-native';
import breakfast from '../../../assets/branding/meal-breakfast.png';
import lunch from '../../../assets/branding/meal-lunch.png';
import snack from '../../../assets/branding/meal-snack.png';
import { Icon } from '../../components/Icon';
import type { DailyNutrition } from '../../../../backend/src/shared/documentPlanContract';
import { Notice, ui, colors } from '../../components/Design';
import { useConversationScroll } from '../../components/ConversationScrollView';
import {
  foodItemTotal,
  foodNutrients,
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
const macroColors = { protein: colors.action, carbs: '#ED9335', fat: '#8961E8' };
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
    <View style={[ui.row, { justifyContent: 'flex-start', gap: 12 }]}>
      {secondaryNutrients.map((n) => {
        const amount = total(n);
        const display = amount.known
          ? `${amount.estimated ? '≈ ' : ''}${foodNumber(amount.value)} g${amount.unknown ? ' · known subtotal' : ''}`
          : '—';
        return <Text style={ui.supporting} key={n}>{`${labels[n]}: ${display}`}</Text>;
      })}
    </View>
  );
}

// Short overlapping segments form an open arc without a native drawing dependency.
function CalorieArc({ fraction }: { fraction: number }) {
  const segments = 72;
  const filled = Math.round(Math.max(0, Math.min(fraction, 1)) * segments);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: 168, height: 168, position: 'absolute', top: 0 }}
    >
      {Array.from({ length: segments + 1 }, (_, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            top: 0,
            left: 78,
            width: 12,
            height: 168,
            transform: [{ rotate: 215 + (290 * i) / segments + 'deg' }],
          }}
        >
          <View
            style={{
              width: 12,
              height: 12,
              borderRadius: 6,
              backgroundColor: filled > 0 && i <= filled ? colors.action : '#E9ECF3',
            }}
          />
        </View>
      ))}
    </View>
  );
}

export function DiarySummary({
  documents,
  target,
}: {
  documents: FoodDocument[];
  target: DailyNutrition | null;
}) {
  const { width, fontScale } = useWindowDimensions();
  const calories = foodTotal(documents, 'calories');
  const calorieGoal = target?.caloriesKcal;
  const goals = {
    protein: target?.proteinGrams,
    carbs: target?.carbohydrateGrams,
    fat: target?.fatGrams,
  };
  const stacked = width < 360 || fontScale > 1.15;
  const showGauge = !!calorieGoal && fontScale <= 1.15 && calories.value < 100000;
  return (
    <>
      <View
        style={{ alignItems: 'center', justifyContent: 'center', minHeight: showGauge ? 156 : 96 }}
      >
        {showGauge && <CalorieArc fraction={calories.known ? calories.value / calorieGoal : 0} />}
        <Text style={ui.label}>Calories Logged</Text>
        <Text
          style={[
            ui.title,
            { fontSize: calories.estimated || calories.value >= 10000 ? 32 : 42, lineHeight: 48 },
          ]}
        >
          {calories.known ? (calories.estimated ? '≈ ' : '') + foodNumber(calories.value) : '—'}
        </Text>
        <Text style={ui.supporting} numberOfLines={1} adjustsFontSizeToFit>
          {calorieGoal ? '/ ' + calorieGoal + ' kcal' : 'kcal'}
        </Text>
      </View>
      {calories.known > 0 && calories.unknown > 0 && <Text style={ui.label}>Known subtotal</Text>}
      <View style={{ flexDirection: stacked ? 'column' : 'row', gap: 12 }}>
        {(['protein', 'carbs', 'fat'] as const).map((n) => {
          const amount = foodTotal(documents, n);
          const goal = goals[n];
          return (
            <View key={n} style={{ gap: 6, minWidth: 0, flex: stacked ? undefined : 1 }}>
              <View style={stacked ? ui.row : { gap: 5 }}>
                <Text style={ui.label}>{labels[n]}</Text>
                <View
                  style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3, flexWrap: 'wrap' }}
                >
                  <Text style={[ui.item, { fontSize: 18, letterSpacing: -0.6 }]}>
                    {amount.known
                      ? (amount.estimated ? '≈ ' : '') + foodNumber(amount.value) + ' g'
                      : '—'}
                  </Text>
                  {goal != null && (
                    <Text
                      style={[ui.supporting, { fontSize: 13 }]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                    >
                      {'/ ' + goal + ' g'}
                    </Text>
                  )}
                </View>
              </View>
              {goal != null && goal > 0 && (
                <View
                  style={{
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: '#E9ECF2',
                    overflow: 'hidden',
                  }}
                >
                  <View
                    style={{
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: macroColors[n],
                      width: (Math.min(100, (100 * amount.value) / goal) + '%') as `${number}%`,
                    }}
                  />
                </View>
              )}
              {amount.known > 0 && amount.unknown > 0 && (
                <Text style={ui.supporting}>Known subtotal</Text>
              )}
            </View>
          );
        })}
      </View>
      <SecondaryFoodAmounts total={(n) => foodTotal(documents, n)} />
    </>
  );
}

export function MealRow({ document, onPress }: { document: FoodDocument; onPress: () => void }) {
  const calories = foodTotal([document], 'calories');
  const meal = document.meal.toLowerCase();
  const image = meal === 'breakfast' ? breakfast : meal === 'snack' ? snack : lunch;
  const backgroundColor = image === breakfast ? '#FFF3DE' : image === snack ? '#F5EDFF' : '#E4F5E9';
  const amount = calories.known
    ? (calories.estimated ? '≈ ' : '') + foodNumber(calories.value) + ' kcal'
    : 'Unknown';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={'Open ' + document.name}
      accessibilityValue={{
        text:
          document.meal +
          ', ' +
          amount +
          (calories.unknown && calories.known ? ' known subtotal' : ''),
      }}
      onPress={onPress}
      style={[
        ui.row,
        {
          flexWrap: 'nowrap',
          minHeight: 59,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderColor: colors.line,
        },
      ]}
    >
      <View
        style={{
          width: 42,
          height: 42,
          backgroundColor,
          borderRadius: 14,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Image source={image} accessible={false} style={{ width: 33, height: 33 }} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={ui.item}>{document.name}</Text>
        <Text style={ui.supporting}>
          {document.meal}
          {document.time ? ' · ' + document.time : ''}
        </Text>
      </View>
      <View style={{ maxWidth: '32%', alignItems: 'flex-end' }}>
        <Text style={[ui.label, { textAlign: 'right' }]}>{amount}</Text>
        {!!calories.known && !!calories.unknown && <Text style={ui.supporting}>Subtotal</Text>}
      </View>
      <Icon name="chevron-right" color={colors.muted} />
    </Pressable>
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
      <View>
        {foodNutrients.map((n) => {
          const total = foodTotal([document], n);
          return (
            <View
              key={n}
              style={[
                ui.row,
                {
                  minHeight: 50,
                  borderBottomWidth: 1,
                  borderColor: colors.line,
                  paddingVertical: 8,
                },
              ]}
            >
              <Text style={ui.copy}>{labels[n]}</Text>
              <Text style={ui.item}>
                {total.known
                  ? (total.estimated ? '≈ ' : '') + foodNumber(total.value) + ' ' + foodUnit(n)
                  : 'Unknown'}
                {!!total.known && !!total.unknown && ' · known subtotal'}
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={ui.item}>Ingredients</Text>
      {document.items.map((item, i) => (
        <View
          key={i}
          style={{ gap: 5, borderTopWidth: 1, borderColor: colors.line, paddingTop: 12 }}
        >
          <Text style={ui.item}>
            {item.name} · {document.recipe ? `Base portion: ${item.portion}` : item.portion}
          </Text>
          {document.recipe && (
            <Text style={ui.copy}>
              {document.recipe.amounts[i]} × base portion in the batch · nutrients below for{' '}
              {document.servings} of {document.recipe.yield} servings.
            </Text>
          )}
          {nutrients.map((n) => (
            <Text key={n} style={ui.supporting}>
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
  const colorsBy = { calories: colors.action, ...macroColors };
  return (
    <View style={{ gap: 18 }}>
      <Text style={ui.supporting}>
        {state.dates[0]} – {state.dates[6]}
      </Text>
      <Text style={ui.supporting}>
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
            <Text style={ui.supporting}>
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
                  <View style={{ height: 75, justifyContent: 'flex-end', width: '80%' }}>
                    <View
                      style={{
                        height:
                          d.date <= state.today && d.known
                            ? Math.max(2, (75 * d.total.value) / max)
                            : 1,
                        borderTopLeftRadius: 5,
                        borderTopRightRadius: 5,
                        backgroundColor: d.ended ? colorsBy[n] : colors.line,
                        borderWidth:
                          d.date <= state.today && d.total.hasEntries && !d.ended ? 1 : 0,
                        borderColor: colorsBy[n],
                      }}
                    />
                  </View>
                  <Text style={ui.label}>
                    {new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-US', {
                      weekday: 'short',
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
