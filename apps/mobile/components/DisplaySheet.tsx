import React from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {
  GROUP_OPTIONS,
  OVERDUE_COLOR,
  PRIORITY_CONFIG,
  SORT_OPTIONS,
  filterableProjects,
  hasFlagFilter,
  isManualSort,
  selectedFilterValues,
  toggleFilterValue,
  toggleFlagFilter,
  toggleGroupDir,
  toggleSortDir,
  withGroup,
  withSort,
  type DisplayConfig,
  type TaskPriority,
} from '@do-done/shared';
import type { DisplayProject } from '@/lib/display-projects';
import { makeStyles, useLift } from '@/lib/use-theme';
import { AppSwitch } from './AppSwitch';
import { BottomSheet } from './BottomSheet';

const PRIORITIES: TaskPriority[] = ['p1', 'p2', 'p3', 'p4'];

interface Props {
  visible: boolean;
  onClose: () => void;
  config: DisplayConfig;
  onChange: (next: DisplayConfig) => void;
  onReset: () => void;
  isDefault: boolean;
  projects?: DisplayProject[];
  availableTags?: string[];
}

export default function DisplaySheet({ visible, onClose, ...rest }: Props) {
  const styles = useStyles();
  // The body is its own component so that it does not render at all while the
  // sheet is closed. Every list screen keeps one of these mounted.
  return (
    <BottomSheet visible={visible} onClose={onClose} style={styles.sheet}>
      <DisplayBody {...rest} />
    </BottomSheet>
  );
}

function DisplayBody({
  config,
  onChange,
  onReset,
  isDefault,
  projects = [],
  availableTags = [],
}: Omit<Props, 'visible' | 'onClose'>) {
  const styles = useStyles();
  const sortField = config.sort[0]?.field ?? 'manual';
  const sortDir = config.sort[0]?.dir ?? 'asc';
  const selectedPriorities = selectedFilterValues(config, 'priority');
  const selectedProjects = selectedFilterValues(config, 'project');
  const selectedTags = selectedFilterValues(config, 'tag');
  const filterProjects = filterableProjects(projects, selectedProjects);

  return (
    <>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Display</Text>
        {!isDefault ? (
          <Pressable onPress={onReset} hitSlop={8}>
            <Text style={styles.reset}>Reset</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView showsVerticalScrollIndicator={false}>
        <Section label="Group by">
          <View style={styles.pillWrap}>
            {GROUP_OPTIONS.map((g) => (
              <Pill
                key={g.key}
                label={g.label}
                active={config.group === g.key}
                onPress={() => onChange(withGroup(config, g.key))}
              />
            ))}
            {config.group !== 'none' ? (
              <Pill
                label="⇅ Reverse"
                active={config.groupDir === 'desc'}
                onPress={() => onChange(toggleGroupDir(config))}
              />
            ) : null}
          </View>
        </Section>

        <Section label="Sort by">
          <View style={styles.pillWrap}>
            {SORT_OPTIONS.map((s) => (
              <Pill
                key={s.field}
                label={s.label}
                active={sortField === s.field}
                onPress={() => onChange(withSort(config, s.field))}
              />
            ))}
            {sortField !== 'manual' ? (
              <Pill
                label={sortDir === 'asc' ? '↑ Asc' : '↓ Desc'}
                active
                onPress={() => onChange(toggleSortDir(config))}
              />
            ) : null}
          </View>
          {!isManualSort(config) ? (
            <Text style={styles.hint}>
              Drag a task to switch to manual order.
            </Text>
          ) : null}
        </Section>

        <Section label="Filter">
          <View style={styles.pillWrap}>
            {PRIORITIES.map((p) => (
              <Pill
                key={p}
                label={p.toUpperCase()}
                active={selectedPriorities.includes(p)}
                accent={PRIORITY_CONFIG[p].color}
                onPress={() => onChange(toggleFilterValue(config, 'priority', p))}
              />
            ))}
            <Pill
              label="Overdue"
              active={hasFlagFilter(config, 'overdue')}
              accent={OVERDUE_COLOR}
              onPress={() => onChange(toggleFlagFilter(config, 'overdue'))}
            />
          </View>
          {filterProjects.length ? (
            <View style={styles.pillWrap}>
              {filterProjects.map((p) => (
                <Pill
                  key={p.id}
                  label={p.name}
                  active={selectedProjects.includes(p.id)}
                  accent={p.color}
                  onPress={() => onChange(toggleFilterValue(config, 'project', p.id))}
                />
              ))}
            </View>
          ) : null}
          {availableTags.length ? (
            <View style={styles.pillWrap}>
              {availableTags.map((t) => (
                <Pill
                  key={t}
                  label={`#${t}`}
                  active={selectedTags.includes(t)}
                  onPress={() => onChange(toggleFilterValue(config, 'tag', t))}
                />
              ))}
            </View>
          ) : null}
        </Section>

        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Show completed</Text>
          <AppSwitch
            accessibilityLabel="Show completed"
            value={config.showCompleted}
            onValueChange={(v) => onChange({ ...config, showCompleted: v })}
          />
        </View>

        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Show subtasks</Text>
          <AppSwitch
            accessibilityLabel="Show subtasks"
            value={config.showSubtasks}
            onValueChange={(v) => onChange({ ...config, showSubtasks: v })}
          />
        </View>
      </ScrollView>
    </>
  );
}

function Section({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Text style={styles.sectionLabel}>{label}</Text>
      {children}
    </View>
  );
}

function Pill({
  label,
  active,
  accent,
  onPress,
}: {
  label: string;
  active: boolean;
  accent?: string;
  onPress: () => void;
}) {
  const styles = useStyles();
  const lift = useLift();
  // A priority or project colour is data, so dark mode lifts it.
  const tint = accent ? lift(accent) : undefined;
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.pill,
        active && styles.pillActive,
        active && tint ? { borderColor: tint } : null,
      ]}
    >
      <Text
        style={[
          styles.pillText,
          active && styles.pillTextActive,
          active && tint ? { color: tint } : null,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  // BottomSheet draws the grabber, the background and the bottom padding.
  sheet: {
    paddingHorizontal: 18,
    maxHeight: '82%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  title: { fontSize: 18, fontWeight: '700', color: c.text },
  reset: { fontSize: 13, fontWeight: '600', color: c.accent },
  section: { marginTop: 14 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    color: c.textFaint,
    marginBottom: 8,
  },
  pillWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  pill: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pillActive: { borderColor: c.accentBorder, backgroundColor: c.accentSoft },
  pillText: { fontSize: 13, fontWeight: '500', color: c.textTertiary },
  pillTextActive: { color: c.accentText },
  hint: { fontSize: 11, color: c.textFaint, marginTop: 4 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 18,
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: 14,
  },
  switchLabel: { fontSize: 14, fontWeight: '500', color: c.textSecondary },
}));
