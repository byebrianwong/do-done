import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import TaskItem from '@/components/TaskItem';
import TaskEditModalV2 from '@/components/TaskEditModalV2';
import { ListActionsMenu } from '@/components/ListActionsMenu';
import { invalidateTasks, useSearchTasks } from '@/lib/task-queries';
import { makeStyles, useColors } from '@/lib/use-theme';
import type { Task } from '@do-done/shared';

export default function SearchScreen() {
  const styles = useStyles();
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const inputRef = useRef<TextInput>(null);
  const [raw, setRaw] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Task | null>(null);

  // Debounce keystrokes so we don't fire a query on every character.
  useEffect(() => {
    const t = setTimeout(() => setQuery(raw), 220);
    return () => clearTimeout(t);
  }, [raw]);

  // Focus the field on mount.
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 120);
    return () => clearTimeout(t);
  }, []);

  const { data: results = [], isFetching } = useSearchTasks(query);
  const handlePress = useCallback((t: Task) => setEditing(t), []);
  const trimmed = query.trim();

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.bar, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={c.accent} />
        </Pressable>
        <View style={styles.inputWrap}>
          <Ionicons name="search" size={18} color={c.textFaint} />
          <TextInput
            ref={inputRef}
            style={styles.input}
            placeholder="Search tasks…"
            placeholderTextColor={c.textFaint}
            value={raw}
            onChangeText={setRaw}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
          />
          {isFetching ? <ActivityIndicator size="small" color={c.accent} /> : null}
        </View>
        {/* Selection is worth reaching here even though the bar is a field:
            a search is how you assemble an arbitrary set of tasks, which is
            exactly the set bulk actions exist for. */}
        <ListActionsMenu />
      </View>

      <FlatList
        data={results}
        keyExtractor={(t) => t.id}
        keyboardShouldPersistTaps="handled"
        // A completed task still matches the query, so the row stays put here
        // rather than leaving — no collapse.
        renderItem={({ item }) => (
          <TaskItem task={item} onPress={handlePress} keepsCompleted />
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {trimmed.length === 0
                ? 'Search across every task'
                : isFetching
                  ? 'Searching…'
                  : `No tasks match “${trimmed}”`}
            </Text>
          </View>
        }
        contentContainerStyle={styles.listContent}
      />

      <TaskEditModalV2
        task={editing}
        visible={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={invalidateTasks}
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  container: { flex: 1, backgroundColor: c.background },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 10,
    paddingHorizontal: 12,
    backgroundColor: c.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  backBtn: { padding: 2 },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: c.fill,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  input: { flex: 1, fontSize: 16, color: c.text, padding: 0 },
  listContent: { paddingBottom: 40, flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 100 },
  emptyText: { fontSize: 14, color: c.textFaint, textAlign: 'center', paddingHorizontal: 32 },
}));
