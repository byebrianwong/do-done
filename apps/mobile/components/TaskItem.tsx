import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { BaseButton } from 'react-native-gesture-handler';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { Ionicons } from '@expo/vector-icons';
import {
  OVERDUE_COLOR,
  PRIORITY_CONFIG,
  TASK_COMPLETE_CHECK_MS,
  TASK_COMPLETE_EXIT_MS,
  TASK_COMPLETE_HOLD_MS,
  TASK_DELETE_EXIT_MS,
  TASK_MOVE_EXIT_MS,
  addDaysLocalISO,
  shouldSpark,
  rowEstimate,
  rowGutter,
  rowSubline,
  nextOccurrenceNotice,
  todayLocalISO,
} from '@do-done/shared';
import type { Task as SharedTask, UpdateTaskInput } from '@do-done/shared';
import { hapticLight, hapticMedium, hapticSuccess } from '@/lib/haptics';
import { claimStreakDay } from '@/lib/completion-streak';
import {
  ROW_DRAG_HOLD_MS,
  rowLongPressAction,
  rowTapAction,
} from '@/lib/row-gesture';
import {
  SWIPE_RETURN_MS,
  SWIPE_RETURN_SPRING,
  panelForSwipe,
} from '@/lib/swipe-actions';
import {
  deleteTask,
  restoreTasks,
  toggleComplete,
  updateTask,
  useParentTask,
  useProjects,
} from '@/lib/task-queries';
import { useTaskSelection } from '@/lib/task-selection';
import { readCount, type CountSource } from '@/lib/section-counts';
import { patchedTask, type LeavesSection } from '@/lib/row-leave';
import { claimArrival } from '@/lib/row-arrival';
import {
  prefersReducedMotion,
  useRowExit,
  useOptimisticCompleted,
} from '@/lib/use-row-exit';
import { CompletionSpark } from './CompletionSpark';
import { StruckText } from './StruckText';
import { useUndoToast } from './UndoToast';
import { ProjectIcon } from '@/components/ProjectIcon';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';

export type Task = SharedTask;

/**
 * The row has exactly two coloured slots, and each carries one variable.
 *
 * The **ring** is identity: the project's colour, and its emoji when it has
 * one. Hue is a nominal channel — it says which, not how much — so it fits a
 * project, a label with no ordering, natively.
 *
 * The **gutter** is urgency: a red dot when the task is late, then a bar whose
 * length falls with the rank. Priority is ordinal, so it is drawn with position
 * and length instead of hue. P4 renders nothing on purpose — it is the column
 * default, so it marks the tasks nobody triaged, and a mark that appears on
 * every row has stopped saying anything.
 *
 * Only the geometry is local here: the colours come from the shared
 * `PRIORITY_CONFIG`, so this column can never disagree with the picker that
 * sets it or with the same row drawn on web and on the home screen.
 *
 * Everything else that used to be a chip is one muted line of prose under the
 * title (`rowSubline`), where an unset field takes no space at all.
 */
const GUTTER_STYLE = {
  overdue: { color: OVERDUE_COLOR, size: 7, dot: true },
  p1: { color: PRIORITY_CONFIG.p1.color, size: 16, dot: false },
  p2: { color: PRIORITY_CONFIG.p2.color, size: 10, dot: false },
  p3: { color: PRIORITY_CONFIG.p3.color, size: 6, dot: false },
} as const;


interface TaskItemProps {
  task: Task;
  onPress?: (task: Task) => void;
  /**
   * When provided, the list can reorder and a long press on the row begins the
   * drag. There is no handle: see `lib/row-gesture.ts` for why the hold belongs
   * to this rather than to selection.
   */
  onDragStart?: () => void;
  /** Marks the row with a ⭐ — used by Today to flag focus-picked tasks. */
  focused?: boolean;
  /**
   * Set when this list keeps a task after it's completed (search results, or a
   * view with "show completed" on). Such a row must not play the
   * collapse-and-vanish exit — it would animate itself to nothing and then just
   * sit there invisible, since nothing ever unmounts it.
   *
   * Web expresses the same thing through a context (`lib/task-row-behavior`)
   * because its rows sit several components deep inside the sortable wrappers;
   * here every call site holds the row directly, so a prop is the whole story.
   */
  keepsCompleted?: boolean;
  /**
   * Set on the Completed screen, the one list a *reopened* task leaves. The row
   * plays the move exit before the cache drops it, instead of vanishing on the
   * tap.
   */
  dropsReopened?: boolean;
  /**
   * Whether a reschedule from the swipe panel takes this row out of the section
   * it is drawn in. The list decides, since only it knows how it places rows —
   * see `lib/row-leave.ts`. When it says yes the row plays the move exit before
   * the cache moves it. Omitted, a reschedule never animates the row out.
   */
  leavesSection?: LeavesSection;
  /**
   * Drop the project from the subline — for a list already grouped by project,
   * where the header has just said it.
   */
  hideProject?: boolean;
  /**
   * Drop the status from the subline: the section header above already says it.
   * Set by a status-grouped list, the same way `hideProject` is set by a
   * project screen.
   */
  hideStatus?: boolean;
  /**
   * The same for the scheduled day: set it where the surface has already named
   * the day this row is on — a section header reading "Tomorrow", or the Today
   * screen. Everywhere else a row prints its own day, "Today" included, since
   * that is the one a list most needs to point out.
   */
  hideScheduledDay?: boolean;
  /**
   * Open tasks in this row's section, **including this one**, as it stood
   * before the tap. One means completing this empties the section, which earns
   * the celebratory burst. Omitted on surfaces with no sections (the inbox,
   * search), where that rule simply can't fire.
   *
   * Lists pass a getter that is read at the tap (see `lib/section-counts.ts`).
   * A plain number changes on every completion in the section and would
   * re-render every row beside this one.
   */
  openInSection?: CountSource;
  /** The same for the row's project. One means this completion finishes it. */
  openInProject?: CountSource;
  /**
   * Open up on mount instead of appearing at full height. Read once, on mount.
   * For a list that knows the row is new to it (a section that just expanded,
   * a task that just moved into Focus). A row a *write* put here does not need
   * it: it finds out from `lib/row-arrival.ts` on its own.
   */
  arriving?: boolean;
  /**
   * Fold shut: the list is about to stop drawing this row without anything
   * having happened to the task (its section is closing, or it moved to
   * another section). The list keeps the row for `ROW_ARRIVE_MS` and then
   * drops it.
   */
  departing?: boolean;
}

function buildReschedule(
  task: Task,
  target: { kind: 'date'; date: string } | { kind: 'remove' }
): UpdateTaskInput {
  if (target.kind === 'remove') {
    return {
      scheduled_date: null,
      deadline_date: null,
      deadline_time: null,
    };
  }
  const input: UpdateTaskInput = { scheduled_date: target.date };
  if (task.deadline_date && task.deadline_date < target.date) {
    input.deadline_date = target.date;
  }
  return input;
}

function TaskItem({
  task,
  onPress,
  onDragStart,
  focused,
  keepsCompleted = false,
  dropsReopened = false,
  leavesSection,
  hideProject = false,
  hideStatus = false,
  hideScheduledDay = false,
  openInSection = null,
  openInProject = null,
  arriving = false,
  departing = false,
}: TaskItemProps) {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  // Optimistic, because the list deliberately holds the row for the length of
  // the completion animation — the cache still says "not done" while the row is
  // busy showing that it is.
  const [completed, setCompleted] = useOptimisticCompleted(
    task.status === 'done'
  );
  // Asked once, as the row mounts. A row drawn again after being scrolled
  // away was not marked, so it does not open up again.
  const [arrive] = useState(() => arriving || claimArrival(task.id));
  const exit = useRowExit(task.status === 'done', { arrive });
  const wasDeparting = useRef(false);
  useEffect(() => {
    if (departing) exit.depart();
    else if (wasDeparting.current) exit.undepart();
    wasDeparting.current = departing;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departing]);
  const toast = useUndoToast();
  const swipeRef = useRef<SwipeableMethods | null>(null);
  // A completion the swipe has asked for and the row's journey home hasn't
  // finished paying for yet — see `completeAfterReturn`.
  const returnTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (returnTimer.current) clearTimeout(returnTimer.current);
    },
    []
  );

  // The task as it stood when a move exit started. Once the held patch lands
  // the row gets a new task object. If the row is still mounted then, the task
  // moved to another section of this same list and the list reused this
  // instance there, so it has to come back to full height. A layout effect, so
  // the reset lands before the row is painted in its new place.
  const movingFrom = useRef<Task | null>(null);
  const resetExit = exit.reset;
  useLayoutEffect(() => {
    if (movingFrom.current && movingFrom.current !== task) {
      movingFrom.current = null;
      resetExit();
    }
  }, [task, resetExit]);

  // Multi-select is an explicit mode, armed from the list's ⋯ menu rather than
  // by holding a row. While it is armed a tap toggles the row (instead of
  // opening the editor) and the leading ring becomes a selection checkbox.
  const selection = useTaskSelection();
  const selected = selection.isSelected(task.id);
  const selectionActive = selection.isActive;

  // The hold reorders. Both decisions live in `lib/row-gesture.ts` so the rule
  // is written down once and can be tested — there is no renderer here.
  const longPress = rowLongPressAction({
    selecting: selectionActive,
    draggable: !!onDragStart,
  });

  function handleRowPress() {
    if (rowTapAction({ selecting: selectionActive }) === 'toggle-selection') {
      hapticLight();
      selection.toggle(task.id);
      return;
    }
    onPress?.(task);
  }

  function handleRowLongPress() {
    if (longPress !== 'drag') return;
    // The tick that tells the user the row is now theirs to move — the lift
    // itself is the only other feedback the gesture gives.
    hapticMedium();
    onDragStart?.();
  }

  function handleLeadingPress() {
    if (selectionActive) {
      hapticLight();
      selection.toggle(task.id);
      return;
    }
    handleToggle();
  }

  // Projects come from the shared query cache (deduped across rows). The ring
  // takes the project's colour and emoji; a task with no project keeps a
  // neutral ring rather than looking broken.
  const { data: projects } = useProjects();
  const project = task.project_id
    ? (projects ?? []).find((p) => p.id === task.project_id) ?? null
    : null;
  // On a dark surface the project's colour is lifted toward white, never
  // replaced, so Home is still the green the user picked.
  const ringColor = project?.color ? lift(project.color) : c.noProjectRing;

  // Subtask reference: resolve the parent so the row reads "↳ parent" and is
  // recognisable as a subtask wherever it appears in a list.
  const isSubtask = !!task.parent_task_id;
  const { data: parentTask } = useParentTask(task.parent_task_id);
  const parentTitle = parentTask?.title ?? null;

  // All mutations flow through the shared query cache (lib/task-queries): each
  // fires an optimistic patch (the row vanishes from the relevant list
  // instantly), rolls back on error, and reconciles on settle. No local
  // optimistic state or onChange reload needed.

  /**
   * Tick the task off once the row has sprung back to where it was.
   *
   * A swipe that passes the threshold has two things to say and they are
   * sequential: the row is let go of, and *then* the task is done. Firing both
   * on the release frame is what made the return read as a snap — by the time
   * the eye had followed the row home the check had already sprung, the halo
   * had rung out and the strike-through was drawn, so the travel looked like
   * the row catching up with something that had already happened rather than
   * the gesture completing.
   *
   * A timer rather than the library's `onSwipeableClose`: that fires when the
   * spring is *numerically* at rest, which is later than the frame the row
   * visibly lands on, and never at all if anything interrupts it — a swipe that
   * silently failed to complete the task is much worse than one that completes
   * it a frame early. {@link SWIPE_RETURN_MS} is derived from the spring
   * instead, in `swipe-actions.ts`.
   */
  function completeAfterReturn() {
    // Reduce motion has no travel to wait for: the row is already home.
    if (prefersReducedMotion()) {
      handleToggle();
      return;
    }
    if (returnTimer.current) clearTimeout(returnTimer.current);
    returnTimer.current = setTimeout(() => {
      returnTimer.current = null;
      handleToggle();
    }, SWIPE_RETURN_MS);
  }

  function handleToggle() {
    // Whatever asked for this is the one that gets it. Without this a ring tap
    // during the return would tick the task off and the pending swipe would
    // then untick it.
    if (returnTimer.current) {
      clearTimeout(returnTimer.current);
      returnTimer.current = null;
    }
    const nextCompleted = !completed;
    if (nextCompleted) hapticSuccess();
    else hapticLight();

    // Paint first, on this frame: the check springs in, the ring flinches and
    // rings out, and the strike-through starts drawing — all before anything
    // touches the network or the cache.
    setCompleted(nextCompleted);
    exit.setChecked(nextCompleted);
    // Only on the way in. Reopening is a correction, not an achievement.
    if (nextCompleted) {
      exit.punch();
      // Claimed unconditionally: *any* completion starts today, including one
      // that would have sparked for another reason. Asking only when the other
      // rules missed would let a second completion moments later claim the
      // same day again.
      //
      // Unconditional within the task universe, that is. Buying milk must not
      // hold a run of working days alive — and unlike the burst, which
      // `sparkReason` gates internally, claiming has a side effect, so the
      // list item has to be turned away before the call rather than after it.
      const streakDay = task.is_list_item ? false : claimStreakDay();
      // …and the burst on top, for the completions that earned one. Read now,
      // not at render time: by the time the write lands the row has already
      // told its list it is done.
      if (
        shouldSpark(task, {
          openInSection: readCount(openInSection),
          openInProject: readCount(openInProject),
          streakDay,
        })
      ) {
        exit.spark();
      }
    }

    // A completed row leaves unless this list keeps completed tasks. A reopened
    // row leaves only the Completed screen; everywhere else it stays, or moves
    // within the list.
    const reduced = prefersReducedMotion();
    const leaving = !reduced && (nextCompleted ? !keepsCompleted : dropsReopened);
    if (leaving) {
      if (nextCompleted) exit.start();
      else exit.startMove();
    }

    // The write goes out now regardless; only the cache patch waits.
    //
    // A row that stays still waits a little: long enough for the check (or
    // its removal) to be seen where the row is, before the patch can move it
    // into its Done section or back out of it.
    const holdMs = reduced
      ? 0
      : leaving
        ? nextCompleted
          ? TASK_COMPLETE_EXIT_MS
          : TASK_MOVE_EXIT_MS
        : nextCompleted
          ? TASK_COMPLETE_HOLD_MS
          : TASK_COMPLETE_CHECK_MS;
    void toggleComplete(task.id, nextCompleted, {
      holdMs,
      // Mark it done in place rather than filtering it out of lists that keep
      // done rows, or it vanishes and comes back under Done a round trip later.
      keepInLists: nextCompleted && keepsCompleted,
    })
      .then((result) => {
        // The toast is the row's receipt, so it waits for the write to land.
        // Announcing the completion up front meant an offline tap put
        // "Completed" on screen beside a row that had just snapped back — and
        // handed the user an Undo for something that never happened. Nothing is
        // lost by waiting: the hold keeps the row on screen until this resolves,
        // so the toast still arrives as the row leaves.
        if (nextCompleted) {
          // A repeating task comes back as a new row, usually on a day not on
          // screen, so the receipt says when.
          const repeat = nextOccurrenceNotice(result?.next);
          toast.show({
            message: repeat
              ? `Completed “${task.title}”. ${repeat}`
              : `Completed “${task.title}”`,
            undo: undoComplete,
          });
        }
      })
      .catch(() => {
        // Write failed and the row is staying — put it back where it was.
        setCompleted(!nextCompleted);
        exit.setChecked(!nextCompleted);
        exit.cancel();
      });
  }

  /**
   * Undo for the completion toast. The reopen is queued behind the completion
   * it undoes (see `toggleComplete`), so tapping this the instant the toast
   * appears can't have the two writes land out of order.
   *
   * `task.status` is the row as it stood before the tap — the cache drops the
   * completed row rather than restating it — so the task comes back at the
   * status it actually had, In progress included.
   */
  async function undoComplete() {
    try {
      await toggleComplete(task.id, false, { restoreStatus: task.status });
      setCompleted(false);
      exit.setChecked(false);
      exit.cancel();
    } catch {
      // Say so. A silent failure here reads as a dead button — the user taps
      // Undo, the task stays gone, and nothing tells them why.
      toast.show({
        message: `Couldn't undo — “${task.title}” is still completed.`,
      });
    }
  }

  /**
   * Reschedule from the swipe panel's Today / Tomorrow buttons.
   *
   * When the new date takes the row out of its section, the row fades and
   * closes first and the cache moves it afterwards (`holdMs`). Before, the
   * patch landed on the tap: the row vanished in one frame and the rows below
   * jumped up a row height. The list says whether it leaves (`leavesSection`).
   *
   * A failure has to say so. The row leaving is the whole feedback the
   * gesture gives, so a write that doesn't land looks exactly like one that
   * did until the list is next looked at from somewhere else.
   * `.catch(() => {})` was doing that silently, which is what let a reschedule
   * that never sent anything at all pass for working; `updateTask` puts the
   * row back, and this says why it came back.
   */
  function applyTarget(target: Parameters<typeof buildReschedule>[1]) {
    hapticLight();
    const input = buildReschedule(task, target);
    const leaving =
      !prefersReducedMotion() &&
      !!leavesSection?.(task, patchedTask(task, input));
    if (leaving) {
      movingFrom.current = task;
      exit.startMove();
    }
    void updateTask(task.id, input, {
      holdMs: leaving ? TASK_MOVE_EXIT_MS : 0,
    }).catch(() => {
      movingFrom.current = null;
      if (leaving) exit.cancel();
      toast.show({ message: `Couldn't reschedule “${task.title}”` });
    });
  }

  /**
   * Delete the task, with no confirmation and a real way back.
   *
   * The dialog that used to stand here existed for one stated reason: the
   * delete was a hard delete, so there was no row left to offer back and
   * nothing an Undo could have done. That is no longer true — the row survives
   * and `restoreTasks` gives back *this* task, its subtasks and its files — so
   * the dialog would now be a second question about something the toast can
   * simply take back. Asking first and offering an undo afterwards is asking
   * twice.
   */
  function handleDelete() {
    hapticMedium();
    // Paint first, the same way completing does: the row dims where it stands,
    // then closes leftward, and the cache patch that drops it waits out that
    // envelope. Before this the optimistic patch fired on the same tick as the
    // tap, so the row simply stopped existing.
    const animating = !prefersReducedMotion();
    if (animating) exit.startDelete();
    void deleteTask(task.id, { holdMs: animating ? TASK_DELETE_EXIT_MS : 0 })
      .then((ids) => {
        // The toast is the row's receipt, so it waits for the write — the same
        // rule completion follows. Announcing up front would hand the user an
        // Undo for something that never happened.
        toast.show({
          message: `Deleted “${task.title}”`,
          undo: async () => {
            try {
              await restoreTasks(ids);
            } catch {
              toast.show({
                message: `Couldn't bring “${task.title}” back`,
              });
            }
          },
        });
      })
      .catch(() => {
        // The row is staying — put it back where it was.
        exit.cancel();
        toast.show({ message: `Couldn't delete “${task.title}”` });
      });
  }

  // Swipe-right reveals a single complete/reopen action; a full swipe past the
  // threshold sends the row home and ticks the task off as it lands — see
  // `onSwipeableWillOpen` below. A plain View, not a button: nothing here is
  // tapped — the gesture itself fires it.
  const renderLeftActions = () => (
    <View style={[styles.swipeAction, styles.swipeLeftAction]}>
      <Ionicons
        name={completed ? 'arrow-undo' : 'checkmark-sharp'}
        size={22}
        color={c.onAccent}
      />
      <Text style={styles.swipeActionText}>{completed ? 'Reopen' : 'Done'}</Text>
    </View>
  );

  // Swipe-left reveals tappable Today + Tomorrow + Delete buttons.
  const renderRightActions = () => (
    <View style={styles.swipeRightActions}>
      {!completed ? (
        <>
          <SwipeActionButton
            style={styles.swipeTodayAction}
            icon="today-outline"
            label="Today"
            onPress={() => {
              swipeRef.current?.close();
              applyTarget({ kind: 'date', date: todayLocalISO() });
            }}
          />
          <SwipeActionButton
            style={styles.swipeTomorrowAction}
            icon="arrow-forward-outline"
            label="Tomorrow"
            onPress={() => {
              swipeRef.current?.close();
              applyTarget({ kind: 'date', date: addDaysLocalISO(1) });
            }}
          />
        </>
      ) : null}
      <SwipeActionButton
        style={styles.swipeDeleteAction}
        icon="trash-outline"
        label="Delete"
        onPress={() => {
          swipeRef.current?.close();
          handleDelete();
        }}
      />
    </View>
  );

  // What the row actually says, decided in @do-done/shared so the strings can
  // be tested — apps/mobile has no renderer to test a component with.
  const gutter = completed ? null : rowGutter(task);
  const subline = rowSubline(task, {
    projectName: hideProject ? null : project?.name ?? null,
    hideStatus,
    hideScheduledDay,
  }).join(' · ');
  const estimate = completed ? '' : rowEstimate(task);

  return (
    // Collapse shell for the row's exit. The row shrinks its own height to
    // zero, so the rows below travel up on their own — DraggableFlatList never
    // has to know anything happened. `overflow: hidden` is what makes the
    // clamped height actually crop rather than just overlap.
    <Animated.View
      style={[exit.collapsing && styles.exitShell, exit.style]}
      // A row on its way out of view is not a target any more, and a screen
      // reader should not announce a row the list no longer holds.
      pointerEvents={departing ? 'none' : 'auto'}
      accessibilityElementsHidden={departing}
      importantForAccessibility={departing ? 'no-hide-descendants' : 'auto'}
    >
    {/* Measured from in here, not from the shell: an arriving shell is clamped
        to zero when it first lays out. See `RowExit.onLayout`. */}
    <View onLayout={exit.onLayout} collapsable={false}>
    <ReanimatedSwipeable
      ref={swipeRef}
      friction={2}
      leftThreshold={72}
      rightThreshold={40}
      overshootLeft={false}
      overshootRight={false}
      // The row travels on a spring you can see, rather than the library's
      // default — which Reanimated integrates as critically damped and which
      // therefore has no deceleration to read at all. See `swipe-actions.ts`.
      animationOptions={SWIPE_RETURN_SPRING}
      // Swiping a row while multi-selecting is ambiguous — disable it so the
      // whole row is a selection target in selection mode.
      enabled={!selectionActive}
      renderLeftActions={renderLeftActions}
      renderRightActions={renderRightActions}
      onSwipeableWillOpen={(direction) => {
        // `direction` is the direction of the *gesture*, not the panel that
        // opened — see lib/swipe-actions. Swiping right reveals the single
        // Done/Reopen action, which the row plays on its own and then closes;
        // swiping left opens the Today / Tomorrow / Delete buttons and waits to
        // be tapped.
        if (panelForSwipe(direction) === 'complete') {
          // Turn the row around on the frame the finger leaves it: the open
          // this event announces has barely started, so the row springs back
          // from where it was let go rather than from the panel's full width.
          swipeRef.current?.close();
          completeAfterReturn();
        }
      }}
    >
    <Pressable
      style={({ pressed }) => [
        styles.container,
        selected && styles.selectedRow,
        pressed && styles.pressed,
        // Outranks selection and the press both — a row that is going has
        // nothing useful left to say about being picked or held, and this is
        // the only moment red means "leaving" rather than "overdue".
        exit.deleting && styles.deletingRow,
      ]}
      onPress={handleRowPress}
      // Undefined rather than a no-op when there is nothing to hold for: a
      // Pressable with an `onLongPress` swallows the press that would otherwise
      // have fired `onPress`, so a list that can't reorder would eat a slow tap.
      onLongPress={longPress === 'drag' ? handleRowLongPress : undefined}
      delayLongPress={ROW_DRAG_HOLD_MS}
    >
      {/* The urgency column. Always the same width, so nothing shifts when a
          task stops being late — and empty on the great majority of rows. */}
      <View style={styles.gutter}>
        {gutter ? (
          <View
            style={{
              backgroundColor: lift(GUTTER_STYLE[gutter].color),
              height: GUTTER_STYLE[gutter].size,
              width: GUTTER_STYLE[gutter].dot ? 7 : 3,
              borderRadius: GUTTER_STYLE[gutter].dot ? 4 : 2,
            }}
          />
        ) : null}
      </View>
      {/* The press target keeps the spacing; the ring inside it does the
          moving, so squashing it can't shift the title beside it. */}
      <Pressable
        // The emulator tests swipe from here. A swipe from the title starts at
        // its middle, which leaves too little room to pass the threshold.
        testID={`ring ${task.title}`}
        onPress={handleLeadingPress}
        hitSlop={8}
        style={styles.ringSlot}
      >
        {/* A hairline copy of the ring, expanding out of it and dissolving.
            Behind the ring and outside its bounds, so it reads as something the
            completion sent outwards rather than a border that grew. */}
        {!selectionActive ? (
          <Animated.View
            style={[styles.halo, { borderColor: ringColor }, exit.haloStyle]}
            pointerEvents="none"
          />
        ) : null}
        {/* Mounted only for the frames it is in the air — see `exit.spark`. */}
        {exit.sparking ? (
          <CompletionSpark progress={exit.sparkProgress} color={ringColor} />
        ) : null}
        <Animated.View
          style={[
            styles.ring,
            selectionActive
              ? {
                  borderRadius: 6,
                  borderColor: selected ? c.accentFill : c.borderStrong,
                  backgroundColor: selected ? c.accentFill : 'transparent',
                }
              : {
                  borderColor: ringColor,
                  // Completion fills with the project's colour, the same way for
                  // every priority: done is a state, not a rank.
                  backgroundColor: completed ? ringColor : 'transparent',
                },
            // Selection is a state, not an event — only the completion punch
            // animates the ring.
            selectionActive ? null : exit.ringStyle,
          ]}
        >
          {/* The project's emoji holds the ring until the task is done, when the
              check takes the space. The check is always mounted and scaled to
              nothing while the task is open, so ticking it off animates a
              transform instead of a mount — a view that appears has no "before"
              to spring from. Selection mode drives it directly; it's a state,
              not an event worth animating. */}
          {selectionActive ? (
            selected ? <Text style={styles.check}>✓</Text> : null
          ) : (
            <>
              {project?.icon && !completed ? (
                <ProjectIcon icon={project.icon} size={11} color={ringColor} />
              ) : null}
              <Animated.Text
                style={[styles.check, styles.ringCheck, exit.checkStyle]}
              >
                ✓
              </Animated.Text>
            </>
          )}
        </Animated.View>
      </Pressable>
      <View style={styles.content}>
        {isSubtask ? (
          <View style={styles.subtaskRef}>
            <Ionicons name="return-down-forward" size={12} color={c.textFaint} />
            <Text style={styles.subtaskRefText} numberOfLines={1}>
              {parentTitle ?? 'Subtask'}
            </Text>
          </View>
        ) : null}
        <View style={styles.titleRow}>
          {focused && !completed ? (
            <Ionicons name="star" size={13} color={c.star} />
          ) : null}
          {/* The strike-through is drawn rather than switched on — see
              `StruckText` for why mobile has to draw the rule itself. */}
          <StruckText
            text={task.title}
            struck={completed}
            strikeColor={c.textFaint}
            style={[
              styles.title,
              // Being late is said in weight as well as in the gutter, so it
              // reads from further away than a coloured chip ever did.
              gutter === 'overdue' && styles.titleOverdue,
              completed && styles.titleDone,
            ]}
            numberOfLines={2}
          />
        </View>
        {subline ? (
          <Text style={styles.subline} numberOfLines={1}>
            {subline}
          </Text>
        ) : null}
      </View>

      {/* One right-aligned figure, in tabular digits, so a day's estimates
          form a column you can add up by eye. */}
      {estimate ? <Text style={styles.estimate}>{estimate}</Text> : null}
    </Pressable>
    </ReanimatedSwipeable>
    </View>
    </Animated.View>
  );
}

export default React.memo(TaskItem);

/**
 * One tile in the swipe-left panel — Today, Tomorrow, Delete.
 *
 * **Deliberately not a `Pressable`.** The panel is rendered *inside*
 * `ReanimatedSwipeable`, whose pan gesture wraps the entire row, tiles
 * included, and activates after ten points of horizontal travel. React
 * Native's press responder is cancelled the moment an ancestor gesture handler
 * activates — the same mechanism that stops a button firing when you scroll a
 * list by starting the drag on it. So a tap whose thumb was still gliding out
 * of the swipe that opened the panel simply evaporated: `onPress` never ran,
 * nothing was written, and the swipeable's own release handler re-settled the
 * panel exactly where it already was. The row sits there unchanged, with no
 * error and nothing on screen to say a tap was ever seen, and pressing again
 * usually works — which is exactly what "sometimes Today just doesn't move the
 * task" looks like, and why it is worst right after the swipe that opened the
 * panel.
 *
 * `BaseButton` is gesture-handler's own button, so the press is decided in the
 * arena the pan competes in rather than by the responder underneath it, and
 * `disallowInterruption` makes it cancel the pan on touch-down instead of
 * losing to it. `pointerInside` is still what fires the action, so sliding off
 * a tile before lifting cancels, exactly as a `Pressable` did.
 *
 * The cost: the row can no longer be dragged from a point that starts on a
 * tile. That is the right trade for a panel whose entire job is to be tapped —
 * the row body is still there to drag, and it is what closes the panel.
 */
function SwipeActionButton({
  style,
  icon,
  label,
  onPress,
}: {
  style: ViewStyle;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  const styles = useStyles();
  const c = useColors();
  return (
    <BaseButton
      style={[styles.swipeAction, style]}
      onPress={onPress}
      // Android only, and the half that matters there: it claims the touch on
      // the down event rather than waiting for the native view to decide.
      shouldActivateOnStart
      disallowInterruption
      rippleColor="rgba(255,255,255,0.28)"
    >
      <Ionicons name={icon} size={20} color={c.onAccent} />
      <Text style={styles.swipeActionText}>{label}</Text>
    </BaseButton>
  );
}

const useStyles = makeStyles((c) => ({
  // Crops the row as the completion collapse clamps its height; without this
  // the content just overlaps the row below instead of appearing to leave.
  // Applied only while collapsing — see `CompletionExit.collapsing`.
  exitShell: { overflow: 'hidden' as const },
  container: {
    flexDirection: 'row',
    // Top-align so the checkbox + priority bars sit on the title's first
    // line when the row grows to two lines.
    alignItems: 'flex-start',
    paddingVertical: 11,
    paddingLeft: 8,
    paddingRight: 16,
    backgroundColor: c.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  pressed: { backgroundColor: c.surfaceMuted },
  selectedRow: { backgroundColor: c.accentSoft },
  // Held to a tint: the row still has to be readable while it is condemned,
  // because reading it is what the hold is for. red-50 in light.
  deletingRow: { backgroundColor: c.dangerSoft },
  swipeAction: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 16,
  },
  swipeActionText: {
    color: c.onAccent,
    fontSize: 12,
    fontWeight: '700',
  },
  swipeLeftAction: {
    width: 96,
    backgroundColor: c.successFill,
  },
  swipeRightActions: {
    flexDirection: 'row',
  },
  swipeTodayAction: {
    width: 80,
    backgroundColor: c.accentFill,
  },
  swipeTomorrowAction: {
    width: 92,
    // amber-500 in both schemes: the tile is a saturated fill, not text.
    backgroundColor: '#f59e0b',
  },
  swipeDeleteAction: {
    width: 80,
    backgroundColor: c.dangerFill,
  },
  gutter: {
    width: 10,
    // A fixed 22px band so the mark lines up with the ring on the title's
    // first line, and nothing shifts when a task stops being late.
    height: 22,
    marginRight: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Spacing lives out here so the ring's squash can't nudge the title.
  ringSlot: {
    marginRight: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  halo: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    opacity: 0,
  },
  ringEmoji: { fontSize: 10, lineHeight: 12 },
  // Both are centred in the same 22px circle and only one is ever visible, so
  // the check is taken out of flow rather than laid out beside the emoji.
  ringCheck: { position: 'absolute' },
  check: { color: c.onAccent, fontSize: 13, fontWeight: '700' },
  content: {
    flex: 1,
    flexDirection: 'column',
    gap: 2,
  },
  subtaskRef: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginBottom: 1,
  },
  subtaskRefText: {
    fontSize: 12,
    color: c.textFaint,
    fontWeight: '500',
    flexShrink: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  // No `flex: 1` here. This style is handed to `StruckText`, which wraps the
  // text in a View of its own — a *column* container — so `flex: 1` stops
  // meaning "fill the row" and starts meaning `flexBasis: 0` on the vertical
  // axis, collapsing the title to height 0. Filling the row is `StruckText`'s
  // root's job, and it does it. (This was left behind when the title stopped
  // being a bare Text directly inside `titleRow`; every row without a second
  // element in that row — i.e. every row without a ★ — rendered no title at
  // all, on every screen.)
  title: { fontSize: 15, lineHeight: 20, color: c.text },
  titleOverdue: { fontWeight: '600' },
  // No `textDecorationLine` — the rule is drawn by `StruckText` so it can be
  // animated, which the platform's own decoration cannot be.
  // The struck-out title and the rule drawn through it share one colour.
  titleDone: { color: c.textFaint },
  // textMuted, not the textFaint it was. This line is the only place the
  // project, the estimate and the schedule are stated on a phone row, and
  // gray-400 on white is about 2.5:1 — fine for decoration, not for the
  // information the row is carrying. Same lift as web's quiet row.
  subline: { fontSize: 12, lineHeight: 16, color: c.textMuted },
  estimate: {
    fontSize: 12,
    lineHeight: 20,
    color: c.textFaint,
    marginLeft: 10,
    minWidth: 32,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  // Sentence case, matching web and every other label on the row. The status
  // was the one chip shouting, and upper-casing made the longest one
  // ("In progress") half again as wide for no added meaning.
}));
