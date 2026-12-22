import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { colors, ui } from './Design';

export type ExerciseBlock<Row> = {
  title?: string;
  rows: { row: Row; label?: string }[];
};

function member(name: string) {
  const legacy = /^Superset ([A-Z]|\d+) · ([1-8]) · (.+)$/i.exec(name);
  if (legacy)
    return { group: legacy[1]!.toUpperCase(), position: Number(legacy[2]), name: legacy[3]! };
  const labeled = /^(?:Superset\s+)?([A-Z])([1-8])(?:\s*[.):·–—-]\s*|\s+)(.+)$/i.exec(name);
  return labeled
    ? { group: labeled[1]!.toUpperCase(), position: Number(labeled[2]), name: labeled[3]! }
    : undefined;
}

/** Only group consecutive members in an explicitly labeled sequence starting at 1. */
export function groupSupersetRows<Row>(
  rows: Row[],
  name: (row: Row) => string,
): ExerciseBlock<Row>[] {
  const blocks: ExerciseBlock<Row>[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const first = member(name(row));
    const entries: ExerciseBlock<Row>['rows'] = [{ row }];
    if (first?.position === 1) {
      const prefix = /^[A-Z]$/.test(first.group) ? first.group : '';
      for (let next = i + 1; next < rows.length; next++) {
        const candidate = rows[next]!;
        const part = member(name(candidate));
        if (part?.group !== first.group || part.position !== entries.length + 1) break;
        entries.push({
          row: candidate,
          label: `${prefix}${part.position} · ${part.name}`,
        });
      }
      if (entries.length > 1) {
        entries[0]!.label = `${prefix}1 · ${first.name}`;
        blocks.push({ title: `Superset ${first.group}`, rows: entries });
        i += entries.length - 1;
        continue;
      }
    }
    blocks.push({ rows: entries });
  }
  return blocks;
}

export function SupersetCard({
  title,
  heading = true,
  children,
}: {
  title: string;
  heading?: boolean;
  children: ReactNode;
}) {
  return (
    <View
      testID="Superset card"
      style={{
        marginVertical: 8,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: 12,
      }}
    >
      {heading && (
        <Text accessibilityRole="header" style={[ui.section, { paddingTop: 12 }]}>
          {title}
        </Text>
      )}
      {children}
    </View>
  );
}
