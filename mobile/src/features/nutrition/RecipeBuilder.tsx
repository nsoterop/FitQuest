import { useState, useRef } from 'react';
import { Keyboard, Text, View, Pressable, useWindowDimensions } from 'react-native';
import { Icon } from '../../components/Icon';
import { Sheet } from '../../components/Sheet';
import { Action, colors, ui } from '../../components/Design';
import {
  amount,
  recipeUnits,
  validRecipeIngredients,
  type LibraryDocument,
} from '../../../../backend/src/shared/foodContract';
import { FoodField } from './FoodDisplay';
import type { RecipeDraft } from './foodLibraryDraft';

const meals = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
export function recipeInputs(recipe: RecipeDraft) {
  const inputs = recipe.ingredients.map((i) => ({
    ...i,
    name: i.name.trim(),
    brand: i.brand.trim(),
    quantity: /^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/.test(i.quantity.trim()) ? Number(i.quantity) : 0,
  }));
  return validRecipeIngredients(inputs) ? inputs : null;
}

export function recipeEstimateInputs(doc: LibraryDocument, recipe: RecipeDraft) {
  if (!doc.name.trim() || doc.name.length > 160 || !meals.includes(doc.meal) || !amount(doc.yield))
    return null;
  return recipeInputs(recipe);
}

export function RecipeBuilder({
  doc,
  recipe,
  disabled,
  yieldText,
  onChange,
  onIngredients,
  children,
}: {
  doc: LibraryDocument;
  recipe: RecipeDraft;
  disabled: boolean;
  yieldText: string;
  onChange: (doc: LibraryDocument, yieldText: string) => void;
  onIngredients: (ingredients: RecipeDraft['ingredients']) => void;
  children: React.ReactNode;
}) {
  const [choosing, setChoosing] = useState<number | null>(null);
  const unitTrigger = useRef<View>(null);
  const units = useRef(new Map<number, View>());
  const { width, fontScale } = useWindowDimensions();
  const compact = width >= 375 && fontScale <= 1.1;
  const stack = width < 350 || fontScale > 1.2;
  const canEstimate = recipeEstimateInputs(doc, recipe) !== null;
  function changeIngredient(index: number, patch: Partial<RecipeDraft['ingredients'][number]>) {
    onIngredients(
      recipe.ingredients.map((ingredient, i) =>
        index === i ? { ...ingredient, ...patch } : ingredient,
      ),
    );
  }
  return (
    <>
      <FoodField
        label="Name"
        value={doc.name}
        disabled={disabled}
        onChange={(name) => onChange({ ...doc, name: name.slice(0, 160) }, yieldText)}
      />
      <Text style={ui.label}>Meal type</Text>
      <View
        style={{
          ...ui.row,
          justifyContent: 'flex-start',
          gap: 6,
          flexWrap: compact ? 'nowrap' : 'wrap',
        }}
      >
        {meals.map((meal) => (
          <Pressable
            key={meal}
            accessibilityRole="button"
            accessibilityLabel={meal}
            accessibilityState={{ selected: doc.meal === meal, disabled }}
            disabled={disabled}
            onPress={() => onChange({ ...doc, meal }, yieldText)}
            style={[
              ui.button,
              {
                minHeight: 44,
                minWidth: compact ? 0 : '46%',
                paddingHorizontal: 4,
                flex: 1,
                borderRadius: 12,
              },
              doc.meal !== meal && ui.secondary,
              disabled && ui.disabled,
            ]}
          >
            <Text
              style={[
                ui.label,
                { color: doc.meal === meal ? colors.surface : colors.ink, textAlign: 'center' },
              ]}
            >
              {meal}
            </Text>
          </Pressable>
        ))}
      </View>
      {recipe.ingredients.map((ingredient, index) => (
        <View
          key={index}
          style={{ gap: 10, paddingTop: 10, borderTopWidth: 1, borderColor: colors.line }}
        >
          <View style={ui.row}>
            <Text style={ui.item}>Ingredient {index + 1}</Text>
            <Action
              link
              disabled={disabled}
              label="Remove"
              accessibilityLabel={`Remove ingredient ${index + 1}`}
              onPress={() => {
                setChoosing(null);
                onIngredients(recipe.ingredients.filter((_, i) => i !== index));
              }}
            />
          </View>
          <FoodField
            label="Ingredient name"
            accessibilityLabel={`Ingredient ${index + 1}, name`}
            value={ingredient.name}
            disabled={disabled}
            onChange={(name) => changeIngredient(index, { name: name.slice(0, 80) })}
          />
          <FoodField
            label="Brand name (optional)"
            accessibilityLabel={`Ingredient ${index + 1}, brand name (optional)`}
            value={ingredient.brand}
            disabled={disabled}
            onChange={(brand) => changeIngredient(index, { brand: brand.slice(0, 60) })}
          />
          <View style={{ flexDirection: stack ? 'column' : 'row', alignItems: 'stretch', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <FoodField
                label="Serving size"
                accessibilityLabel={`Ingredient ${index + 1}, serving size`}
                numeric
                value={ingredient.quantity}
                disabled={disabled}
                onChange={(quantity) =>
                  changeIngredient(index, { quantity: quantity.slice(0, 10) })
                }
              />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={ui.label}>Unit</Text>
              <Pressable
                ref={(node) => {
                  if (node) units.current.set(index, node);
                  else units.current.delete(index);
                }}
                accessibilityRole="button"
                disabled={disabled}
                accessibilityState={{ expanded: choosing === index, disabled }}
                accessibilityLabel={'Unit ' + (index + 1) + ': ' + ingredient.unit}
                style={[ui.input, ui.row]}
                onPress={() => {
                  Keyboard.dismiss();
                  unitTrigger.current = units.current.get(index) ?? null;
                  setChoosing(index);
                }}
              >
                <Text style={ui.item}>{ingredient.unit}</Text>
                <Icon name="chevron-down" color={colors.ink} />
              </Pressable>
            </View>
          </View>
          {choosing === index && (
            <Sheet
              title="Serving size"
              visible
              onClose={() => setChoosing(null)}
              trigger={unitTrigger}
            >
              <View style={{ ...ui.row, justifyContent: 'flex-start', gap: 8 }}>
                {recipeUnits.map((unit) => (
                  <Action
                    key={unit}
                    compact
                    label={unit}
                    selected={unit === ingredient.unit}
                    secondary={unit !== ingredient.unit}
                    disabled={disabled}
                    onPress={() => {
                      setChoosing(null);
                      changeIngredient(index, { unit });
                    }}
                  />
                ))}
              </View>
            </Sheet>
          )}
        </View>
      ))}
      <Action
        label="Add ingredient"
        link
        icon="plus"
        disabled={disabled || recipe.ingredients.length >= 12}
        onPress={() => {
          setChoosing(null);
          onIngredients([...recipe.ingredients, { name: '', brand: '', quantity: '', unit: 'g' }]);
        }}
      />
      {recipe.ingredients.length > 0 && (
        <>
          <FoodField
            label="Servings in this recipe"
            numeric
            disabled={disabled}
            value={yieldText}
            onChange={(value) => onChange({ ...doc, yield: Number(value) }, value)}
          />
          {!canEstimate && (
            <Text style={ui.copy}>
              Enter a name, meal type and positive serving sizes for all ingredients.
            </Text>
          )}
          {recipe.estimate && children}
        </>
      )}
    </>
  );
}
