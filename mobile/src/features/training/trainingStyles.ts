import { StyleSheet } from 'react-native';
import { ui } from '../../components/Design';

export const trainingStyles = StyleSheet.create({
  screen: { gap: 18 },
  title: { fontSize: 26, color: '#191B20', fontWeight: '600' },
  label: { fontSize: 16, color: '#191B20', fontWeight: '600' },
  copy: { fontSize: 16, lineHeight: 23, color: '#626670' },
  small: { fontSize: 13, lineHeight: 19, color: '#626670' },
  day: { gap: 12, paddingVertical: 12, borderTopWidth: 1, borderColor: '#DCDFE4' },
  session: { gap: 6, padding: 12, borderRadius: 12, backgroundColor: '#F2F3F5' },
  exercise: { gap: 6 },
  button: ui.button,
  buttonText: { fontSize: 16, color: '#fff', textAlign: 'center' },
  secondary: { backgroundColor: '#F2F3F5' },
  input: {
    borderWidth: 1,
    borderColor: '#9399A4',
    borderRadius: 8,
    padding: 10,
    color: '#191B20',
    fontSize: 16,
    minHeight: 65,
  },
  error: { color: '#9B302C', fontSize: 16 },
});
