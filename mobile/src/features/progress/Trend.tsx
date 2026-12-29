import { Text, View, useWindowDimensions } from 'react-native';
import { colors, ui } from '../../components/Design';
import { dateLabel } from '../training/DocumentTrainingView';
import type { Point } from './progressTracks';

export function Trend({
  points,
  large = false,
  bars = false,
  highlightDate,
}: {
  points: Point[];
  large?: boolean;
  bars?: boolean;
  highlightDate?: string;
}) {
  const { width, fontScale } = useWindowDimensions();
  const showDates = width >= 365 && fontScale <= 1.15;
  const recent = points.slice(-6);
  const values = recent.flatMap((p) => (p.value === null ? [] : [p.value]));
  if (!values.length || (!bars && values.length < 2)) return null;
  const min = bars ? 0 : Math.min(...values);
  const range = Math.max(...values) - min;
  const height = large ? 55 : 30;
  if (!bars) {
    const y = (v: number) =>
      range ? 3 + ((Math.max(...values) - v) / range) * (height - 6) : height / 2;
    const step = 70 / (recent.length - 1);
    return (
      <View
        style={{ width: 76, height }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {recent.map((point, i) => {
          if (point.value === null) return null;
          const from = recent[i - 1]?.value;
          const end = y(point.value);
          const delta = from == null ? 0 : end - y(from);
          const width = Math.hypot(step, delta);
          return (
            <View key={i} style={{ position: 'absolute', left: 3 + i * step, top: end }}>
              {from != null && (
                <View
                  style={{
                    position: 'absolute',
                    width,
                    height: 2,
                    backgroundColor: colors.action,
                    left: -(width + step) / 2,
                    top: -delta / 2 - 1,
                    transform: [{ rotate: `${Math.atan2(delta, step)}rad` }],
                  }}
                />
              )}
              <View
                style={{
                  position: 'absolute',
                  left: -3,
                  top: -3,
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: colors.action,
                }}
              />
            </View>
          );
        })}
      </View>
    );
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        gap: large ? 9 : 4,
        width: large ? '100%' : 76,
      }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {recent.map((p, i) => (
        <View key={i} style={{ flex: 1, gap: 6, alignItems: 'center' }}>
          <View style={{ height, width: '100%', justifyContent: 'flex-end' }}>
            <View
              style={{
                width: '100%',
                borderRadius: 4,
                backgroundColor: large
                  ? p.date === highlightDate
                    ? colors.highlight
                    : '#75849E'
                  : colors.action,
                height:
                  p.value === null || p.value === 0
                    ? 0
                    : Math.max(
                        3,
                        range ? ((p.value - min) / range) * (height - 5) + 5 : height / 2,
                      ),
              }}
            />
          </View>
          {large && showDates && (
            <Text style={{ fontSize: 12, color: '#D7DFED', textAlign: 'center' }}>
              {dateLabel(p.date).split(', ').at(-1)}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

export function ProgressHistory({ points }: { points: Point[] }) {
  return (
    <View style={{ gap: 10, paddingBottom: 14 }}>
      <Text style={ui.label}>Logged history</Text>
      {points
        .slice(-6)
        .reverse()
        .map((p, i) => (
          <View
            key={i}
            style={[
              ui.row,
              {
                alignItems: 'flex-start',
                paddingVertical: 8,
                borderBottomWidth: 1,
                borderColor: colors.line,
              },
            ]}
          >
            <Text style={ui.label}>{dateLabel(p.date)}</Text>
            <Text style={[ui.copy, { flexShrink: 1, textAlign: 'right' }]}>{p.detail}</Text>
          </View>
        ))}
    </View>
  );
}
