import { StyleSheet } from 'react-native';
import { colors, ui } from '../../components/Design';

export const trainingStyles = StyleSheet.create({
  screen: { gap: 12 },
  title: ui.section,
  label: ui.item,
  copy: ui.copy,
  small: ui.supporting,
  day: { gap: 12, paddingVertical: 12, borderTopWidth: 1, borderColor: colors.line },
  session: { gap: 6, padding: 12, borderRadius: 16, backgroundColor: colors.canvas },
  exercise: { gap: 6 },
  button: ui.button,
  buttonText: ui.buttonText,
  secondary: ui.secondary,
  input: { ...ui.input, minHeight: 92, textAlignVertical: 'top' },
  error: ui.error,
});
