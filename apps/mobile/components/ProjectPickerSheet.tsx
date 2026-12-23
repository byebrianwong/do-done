/**
 * Bottom-sheet project picker — shared by the task row's project chip and the
 * task edit modal's Project field. Lists existing projects, offers a "No
 * project" clear option, and an inline create flow (name + color) that
 * provisions a project and selects it in one step.
 *
 * Presentation is the shared BottomSheet, like PickerSheet in
 * TaskEditModalV2.tsx; the stateful create flow is why this is a separate
 * component.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { COMPACT_PROJECT_COLORS } from '@do-done/shared';
import type { Project } from '@do-done/shared';
import { ProjectIcon } from '@/components/ProjectIcon';
import { BottomSheet } from '@/components/BottomSheet';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';

interface Props {
  visible: boolean;
  projects: Project[];
  /** The ticked row: a project, null for "No project", undefined for neither. */
  selectedId: string | null | undefined;
  onSelect: (projectId: string | null) => void;
  onClose: () => void;
  /** Provision a project; returns it on success, null on failure. */
  onCreate: (name: string, color: string) => Promise<Project | null>;
}

export function ProjectPickerSheet({ visible, onClose, ...rest }: Props) {
  const styles = useStyles();
  return (
    <BottomSheet visible={visible} onClose={onClose} style={styles.sheet}>
      <ProjectPickerBody {...rest} onClose={onClose} />
    </BottomSheet>
  );
}

/**
 * The sheet's content. It mounts when the sheet opens and unmounts once the
 * sheet has slid away, which is also what resets the create sub-form.
 */
function ProjectPickerBody({
  projects,
  selectedId,
  onSelect,
  onClose,
  onCreate,
}: Omit<Props, 'visible'>) {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(COMPACT_PROJECT_COLORS[0]);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<TextInput | null>(null);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    const created = await onCreate(trimmed, color);
    setSaving(false);
    if (created) {
      onSelect(created.id);
      onClose();
    }
  };

  return (
    <>
      <Text style={styles.title}>Project</Text>
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        <Pressable
          onPress={() => {
            onSelect(null);
            onClose();
          }}
          style={[styles.row, selectedId === null && styles.rowSelected]}
        >
          <View style={[styles.dot, styles.dotNone]} />
          <Text style={[styles.label, styles.labelMuted]}>No project</Text>
          {selectedId === null && <Text style={styles.check}>✓</Text>}
        </Pressable>
        {projects.map((p) => {
          const selected = p.id === selectedId;
          return (
            <Pressable
              key={p.id}
              onPress={() => {
                onSelect(p.id);
                onClose();
              }}
              style={[styles.row, selected && styles.rowSelected]}
            >
              {p.icon ? (
                <ProjectIcon icon={p.icon} size={15} color={lift(p.color)} />
              ) : (
                <View
                  style={[styles.dot, { backgroundColor: lift(p.color) }]}
                />
              )}
              <Text style={styles.label} numberOfLines={1}>
                {p.name}
              </Text>
              {selected && <Text style={styles.check}>✓</Text>}
            </Pressable>
          );
        })}
      </ScrollView>

      {creating ? (
        <View style={styles.createWrap}>
          <TextInput
            ref={inputRef}
            value={name}
            onChangeText={setName}
            onSubmitEditing={submit}
            placeholder="Project name…"
            placeholderTextColor={c.textFaint}
            maxLength={100}
            style={styles.input}
          />
          {/* The raw palette, not lifted: a swatch is the value being picked. */}
          <View style={styles.swatchRow}>
            {COMPACT_PROJECT_COLORS.map((hex, i) => (
              <Pressable
                key={hex}
                onPress={() => setColor(hex)}
                accessibilityRole="radio"
                accessibilityState={{ checked: color === hex }}
                accessibilityLabel={`Color ${i + 1}`}
                style={[
                  styles.swatch,
                  { backgroundColor: hex },
                  color === hex && styles.swatchActive,
                ]}
              />
            ))}
          </View>
          <View style={styles.createActions}>
            <Pressable
              onPress={() => {
                setCreating(false);
                setName('');
              }}
              style={styles.createCancel}
            >
              <Text style={styles.createCancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={submit}
              disabled={!name.trim() || saving}
              style={[
                styles.createBtn,
                (!name.trim() || saving) && styles.createBtnDisabled,
              ]}
            >
              <Text style={styles.createBtnText}>
                {saving ? 'Creating…' : 'Create'}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable onPress={() => setCreating(true)} style={styles.newRow}>
          <View style={styles.newPlus}>
            <Text style={styles.newPlusText}>+</Text>
          </View>
          <Text style={styles.newLabel}>New project</Text>
        </Pressable>
      )}
    </>
  );
}

const useStyles = makeStyles((c) => ({
  // BottomSheet draws the grabber, the background and the bottom padding.
  sheet: { paddingHorizontal: 16 },
  title: {
    fontSize: 11,
    fontWeight: '700',
    color: c.textFaint,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  list: { maxHeight: 320 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  rowSelected: { backgroundColor: c.accentSoft },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotNone: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: c.textFaint,
    borderStyle: 'dashed',
  },
  label: { flex: 1, fontSize: 14, fontWeight: '500', color: c.text },
  labelMuted: { color: c.textMuted },
  check: { fontSize: 14, fontWeight: '700', color: c.accentText },

  newRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginTop: 4,
    borderTopWidth: 1,
    // A faint divider: `fill` keeps the gray-100 line it was in light.
    borderTopColor: c.fill,
  },
  newPlus: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: c.borderStrong,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  newPlusText: { fontSize: 12, color: c.textMuted, lineHeight: 14 },
  newLabel: { fontSize: 14, fontWeight: '600', color: c.textMuted },

  createWrap: {
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: c.fill,
  },
  input: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: c.text,
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 12,
  },
  swatch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchActive: { borderColor: c.text },
  createActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
  },
  createCancel: { paddingVertical: 8, paddingHorizontal: 12 },
  createCancelText: { fontSize: 13, fontWeight: '600', color: c.textMuted },
  createBtn: {
    backgroundColor: c.accentFill,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 16,
  },
  createBtnDisabled: { opacity: 0.5 },
  createBtnText: { fontSize: 13, fontWeight: '700', color: c.onAccent },
}));
