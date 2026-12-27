import { useState } from 'react';
import { Text, View } from 'react-native';
import { Action, ui } from '../../components/Design';
import {
  amount,
  recipeUnits,
  validRecipeIngredients,
  type LibraryDocument,
  type RecipeIngredient,
} from '../../../../backend/src/shared/foodContract';
import { FoodField } from './NutritionScreen';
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

export function RecipeBuilder({
  doc,
  recipe,
  disabled,
  yieldText,
  onChange,
  onIngredients,
  onEstimate,
  children,
}: {
  doc: LibraryDocument;
  recipe: RecipeDraft;
  disabled: boolean;
  yieldText: string;
  onChange: (doc: LibraryDocument, yieldText: string) => void;
  onIngredients: (ingredients: RecipeDraft['ingredients']) => void;
  onEstimate: (ingredients: RecipeIngredient[]) => void;
  children: React.ReactNode;
}) {
  const [choosing, setChoosing] = useState<number | null>(null);
  const inputs = recipeInputs(recipe);
  const canEstimate =
    !!inputs &&
    !!doc.name.trim() &&
    doc.name.length <= 160 &&
    meals.includes(doc.meal) &&
    amount(doc.yield);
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
      <View style={{ ...ui.row, justifyContent: 'flex-start', gap: 8 }}>
        {meals.map((meal) => (
          <Action
            key={meal}
            label={meal}
            compact
            selected={doc.meal === meal}
            secondary={doc.meal !== meal}
            disabled={disabled}
            onPress={() => onChange({ ...doc, meal }, yieldText)}
          />
        ))}
      </View>
      {recipe.ingredients.map((ingredient, index) => (
        <View
          key={index}
          style={{ gap: 12, paddingTop: 14, borderTopWidth: 1, borderColor: '#DCDFE4' }}
        >
          <View style={ui.row}>
            <Text style={ui.section}>Ingredient {index + 1}</Text>
            <Action
              compact
              secondary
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
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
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
            <Action
              secondary
              disabled={disabled}
              label={ingredient.unit}
              accessibilityLabel={`Unit ${index + 1}: ${ingredient.unit}`}
              onPress={() => setChoosing(choosing === index ? null : index)}
            />
          </View>
          {choosing === index && (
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
          )}
        </View>
      ))}
      <Action
        label="Add ingredient"
        secondary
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
          {recipe.estimate ? (
            children
          ) : (
            <>
              <Text style={ui.copy}>
                Estimate sends the ingredients, brands and amounts to OpenAI in one metered request.
                Review the totals before saving.
              </Text>
              <Action
                label="Estimate nutrition with AI"
                disabled={disabled || !canEstimate}
                onPress={() => {
                  if (inputs) onEstimate(inputs);
                }}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
