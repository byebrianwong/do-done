/**
 * The Agenda tab drawn on a time axis: a day view (Today) or a 3-day view
 * (Upcoming). Timed tasks and Google Calendar events are blocks at their
 * time; tasks with a day and no time sit in the "Anytime" strip above.
 *
 * - Tap a task to open the editor; hold and drag it to change its time or,
 *   in the 3-day view, its day. A drop writes through `updateTask`.
 * - Tap an event to open it in Google Calendar.
 * - Swipe sideways, or use the arrows, to move by the number of days shown.
 * - It opens scrolled to now, with a line marking the time.
 *
 * The maths is in `lib/timeline-layout.ts`, which the node suite covers. See
 * the "Agenda timeline (mobile)" section of CLAUDE.md for the decisions.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Gesture,
  GestureDetector,
  ScrollView,
} from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import type { CalendarEvent, Task } from '@do-done/shared';

import { AgendaTitle } from '@/components/SwapTitle';
import { AgendaLayoutToggle } from '@/components/AgendaLayoutToggle';
import CalendarEventsNotice from '@/components/CalendarEventsNotice';
import { ListActionsMenu } from '@/components/ListActionsMenu';
import { ListError, UpdatingBar } from '@/components/ListPlaceholder';
import QuickAddButton from '@/components/QuickAddButton';
import TaskEditModalV2 from '@/components/TaskEditModalV2';
import { useUndoToast } from '@/components/UndoToast';
import {
  GUTTER_WIDTH,
  TimelineAllDayStrip,
} from '@/components/timeline/TimelineAllDayStrip';
import { TimelineDayColumn } from '@/components/timeline/TimelineDayColumn';
import { useCalendarEvents, useLocalDay } from '@/lib/calendar-queries';
import { listLoadState } from '@/lib/list-load-state';
import { useAccount } from '@/lib/account-store';
import { useRefreshOnFocus } from '@/lib/query-client';
import { useReduceMotion } from '@/lib/reduce-motion';
import { useScreenActive } from '@/lib/screen-activity';
import { useTabBarScrollSync } from '@/lib/tab-bar-minimize';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';
import {
  invalidateTasks,
  prefetchDayTasks,
  updateTask,
  useDayTasks,
  useProjects,
} from '@/lib/task-queries';
import {
  DAY_MINUTES,
  clockMinutes,
  dayContent,
  formatClock,
  hourLabel,
  initialScrollY,
  mergeTaskLists,
  minutesToY,
  shiftDay,
  swipePage,
  visibleDays,
} from '@/lib/timeline-layout';

const NO_EVENTS: CalendarEvent[] = [];
const GRID_HEIGHT = minutesToY(DAY_MINUTES);
const HOURS = Array.from({ length: 24 }, (_, h) => h);
/** How far the new days start from rest when a swipe turns the page. */
const PAGE_NUDGE = 48;

interface Props {
  /** 1 for the day view, 3 for the 3-day view. */
  dayCount: 1 | 3;
}

export function TimelineView({ dayCount }: Props) {
  const active = useScreenActive();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const toast = useUndoToast();
  const tabBar = useTabBarScrollSync();
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();

  const localDay = useLocalDay();
  const [start, setStart] = useState(localDay);
  // A new day while the app was away moves the view to it, the same way the
  // lists roll over. A day the user swiped to is otherwise left alone.
  const seenDay = useRef(localDay);
  useEffect(() => {
    if (seenDay.current === localDay) return;
    seenDay.current = localDay;
    setStart(localDay);
  }, [localDay]);

  const days = useMemo(() => visibleDays(start, dayCount), [start, dayCount]);
  const showsToday = days.includes(localDay);

  const dayQueries = useDayTasks(days, { subscribed: active });
  // Warm the pages either side, so a swipe draws at once.
  useEffect(() => {
    if (!active) return;
    prefetchDayTasks([
      ...visibleDays(shiftDay(start, -dayCount), dayCount),
      ...visibleDays(shiftDay(start, dayCount), dayCount),
    ]);
  }, [active, start, dayCount]);

  // The day before is in the window for an event that runs past midnight into
  // the first visible day.
  const eventsQuery = useCalendarEvents(shiftDay(start, -1), shiftDay(start, dayCount));
  const events = eventsQuery.data ?? NO_EVENTS;

  const { data: projects } = useProjects();
  const projectColors = useMemo(
    () => new Map((projects ?? []).map((p) => [p.id, p.color])),
    [projects]
  );
  // A project's colour is data: lifted in dark, never replaced.
  const colorFor = useCallback(
    (task: Task) => {
      const color = task.project_id ? projectColors.get(task.project_id) : null;
      return color ? lift(color) : c.noProjectRing;
    },
    [projectColors, lift, c.noProjectRing]
  );

  // One array per day, in the order of `days`. Their identities are stable
  // between renders unless a cache changed, so they are the memo's inputs.
  const dayData = dayQueries.map((q) => q.data);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tasks = useMemo(() => mergeTaskLists(dayData), dayData);
  const contents = useMemo(
    () => days.map((day) => dayContent(day, tasks, events)),
    [days, tasks, events]
  );

  const withoutToken = useAccount().status === 'offline';
  const loadState = listLoadState({
    hasData: dayQueries.every((q) => q.data !== undefined),
    isFetching: dayQueries.some((q) => q.isFetching),
    isError: dayQueries.some((q) => q.isError),
    isStuck: withoutToken && dayQueries.some((q) => q.isPaused),
  });
  // The queries are rebuilt each render; read them at call time.
  const dayQueriesRef = useRef(dayQueries);
  dayQueriesRef.current = dayQueries;
  const refetchAll = useCallback((options?: { cancelRefetch?: boolean }) => {
    for (const q of dayQueriesRef.current) void q.refetch(options);
  }, []);
  // Refetch on focus by the oldest of the visible days.
  useRefreshOnFocus({
    refetch: refetchAll,
    dataUpdatedAt: Math.min(...dayQueries.map((q) => q.dataUpdatedAt)),
  });

  const [editing, setEditing] = useState<Task | null>(null);
  const openTask = useCallback((t: Task) => setEditing(t), []);

  const daysRef = useRef(days);
  daysRef.current = days;
  const onDrop = useCallback(
    (task: Task, minutes: number, dayIndex: number) => {
      const day = daysRef.current[dayIndex] ?? task.scheduled_date;
      void updateTask(task.id, {
        scheduled_date: day,
        scheduled_time: formatClock(minutes),
      }).catch(() => {
        toast.show({ message: `Couldn't move “${task.title}”` });
      });
    },
    [toast]
  );

  // ── Scrolling ────────────────────────────────────────────
  const scrollRef = useRef<ScrollView>(null);
  const viewport = useRef(0);
  const scrolledOnce = useRef(false);
  const scrollToNow = useCallback((animated: boolean) => {
    const y = initialScrollY({
      nowMinutes: clockMinutes(new Date()),
      firstStart: null,
      viewportHeight: viewport.current,
    });
    scrollRef.current?.scrollTo({ y, animated });
  }, []);
  const onScrollLayout = useCallback(
    (e: LayoutChangeEvent) => {
      viewport.current = e.nativeEvent.layout.height;
      tabBar.onListLayout?.(e);
      if (!scrolledOnce.current) {
        scrolledOnce.current = true;
        scrollToNow(false);
      }
    },
    [scrollToNow, tabBar.onListLayout]
  );
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      tabBar.onScrollOffsetChange?.(e.nativeEvent.contentOffset.y);
    },
    [tabBar.onScrollOffsetChange]
  );

  const [dragging, setDragging] = useState(false);
  const onDragChange = useCallback(
    (d: boolean) => {
      setDragging(d);
      tabBar.setDragging(d);
    },
    [tabBar.setDragging]
  );

  // ── Paging ───────────────────────────────────────────────
  const [width, setWidth] = useState(0);
  const pageX = useSharedValue(0);
  const pageOpacity = useSharedValue(1);

  const turn = useCallback(
    (page: -1 | 1) => {
      setStart((s) => shiftDay(s, page * dayCount));
      if (reduceMotion) return;
      // The new days come in from the side the finger was pushing towards.
      pageX.value = page * PAGE_NUDGE;
      pageOpacity.value = 0.25;
      pageX.value = withTiming(0, { duration: 180 });
      pageOpacity.value = withTiming(1, { duration: 180 });
    },
    [dayCount, reduceMotion, pageX, pageOpacity]
  );
  const goToday = useCallback(() => {
    setStart(localDay);
    scrollToNow(!reduceMotion);
  }, [localDay, scrollToNow, reduceMotion]);

  const swipe = Gesture.Pan()
    .enabled(!dragging)
    .activeOffsetX([-20, 20])
    .failOffsetY([-14, 14])
    .onUpdate((e) => {
      if (!reduceMotion) pageX.value = e.translationX * 0.6;
    })
    .onEnd((e) => {
      const page = swipePage({ dx: e.translationX, vx: e.velocityX, width });
      if (page === 0) {
        pageX.value = reduceMotion ? 0 : withSpring(0, { damping: 22, stiffness: 240 });
        return;
      }
      runOnJS(turn)(page);
    });

  const pageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pageX.value }],
    opacity: pageOpacity.value,
  }));

  const columnWidth = width > 0 ? (width - GUTTER_WIDTH) / dayCount : 0;

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <AgendaTitle />
        <View style={styles.topActions}>
          {!showsToday ? (
            <Pressable
              onPress={goToday}
              hitSlop={6}
              style={({ pressed }) => [styles.todayPill, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Go to today"
            >
              <Text style={styles.todayPillText}>Today</Text>
            </Pressable>
          ) : null}
          <AgendaLayoutToggle />
          <Pressable
            onPress={() => router.push('/search' as never)}
            hitSlop={8}
            style={styles.iconBtn}
            accessibilityLabel="Search"
          >
            <Ionicons name="search" size={22} color={c.accent} />
          </Pressable>
          <ListActionsMenu
            actions={[
              {
                key: 'completed',
                label: 'Completed',
                icon: 'checkmark-done-circle-outline',
                onPress: () => router.push('/completed' as never),
              },
              {
                key: 'settings',
                label: 'Settings',
                icon: 'settings-outline',
                onPress: () => router.push('/settings' as never),
              },
            ]}
          />
        </View>
      </View>
      <UpdatingBar visible={loadState.showUpdating} />
      <CalendarEventsNotice visible={eventsQuery.isError} />

      {loadState.showError ? (
        <ListError onRetry={() => refetchAll()} />
      ) : (
        <GestureDetector gesture={swipe}>
          <Animated.View
            style={[styles.body, pageStyle]}
            onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          >
            <DayHeader
              days={days}
              localDay={localDay}
              onPrev={() => turn(-1)}
              onNext={() => turn(1)}
            />
            <TimelineAllDayStrip
              contents={contents}
              colorFor={colorFor}
              onPress={openTask}
              canShowEmpty={loadState.canShowEmpty}
            />
            <ScrollView
              ref={scrollRef}
              style={styles.scroll}
              contentContainerStyle={{ paddingBottom: 96 + tabBar.contentInset }}
              onLayout={onScrollLayout}
              onScroll={onScroll}
              onContentSizeChange={tabBar.onContentSizeChange}
              scrollEventThrottle={16}
              scrollEnabled={!dragging}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.grid}>
                <HourGutter />
                <View style={styles.columns}>
                  <HourLines />
                  {/* No blocks until the days have loaded: an empty grid with
                      the updating bar above it says "loading", where a grid
                      drawn from nothing would say "free all day". */}
                  {loadState.showSkeleton
                    ? null
                    : contents.map((c, i) => (
                        <TimelineDayColumn
                          key={c.day}
                          timed={c.timed}
                          isToday={c.day === localDay}
                          columnWidth={columnWidth}
                          dayIndex={i}
                          dayCount={dayCount}
                          colorFor={colorFor}
                          onPress={openTask}
                          onDrop={onDrop}
                          onDragChange={onDragChange}
                        />
                      ))}
                </View>
              </View>
            </ScrollView>
          </Animated.View>
        </GestureDetector>
      )}

      {/* A task added here is scheduled on the first day on screen, the same
          way Today's plus seeds today. */}
      <QuickAddButton scheduledDate={start} />
      <TaskEditModalV2
        task={editing}
        visible={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={invalidateTasks}
      />
    </View>
  );
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(day: string): { weekday: string; month: string; date: number } {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return { weekday: WEEKDAY[dt.getDay()], month: MONTH[m - 1], date: d };
}

/**
 * The row naming the days on screen, with the arrows that page through them.
 * The arrows are there for screen readers and for anyone who has not found
 * the swipe.
 */
const DayHeader = React.memo(function DayHeader({
  days,
  localDay,
  onPrev,
  onNext,
}: {
  days: string[];
  localDay: string;
  onPrev: () => void;
  onNext: () => void;
}) {
  const styles = useStyles();
  const c = useColors();
  const single = days.length === 1;
  return (
    <View style={styles.dayHeader}>
      <View style={styles.arrows}>
        <Pressable
          onPress={onPrev}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={single ? 'Previous day' : 'Previous days'}
        >
          <Ionicons name="chevron-back" size={18} color={c.accent} />
        </Pressable>
        <Pressable
          onPress={onNext}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={single ? 'Next day' : 'Next days'}
        >
          <Ionicons name="chevron-forward" size={18} color={c.accent} />
        </Pressable>
      </View>
      {days.map((day) => {
        const p = parts(day);
        const isToday = day === localDay;
        if (single) {
          return (
            <View key={day} style={styles.singleDay}>
              <Text style={[styles.singleDayText, isToday && styles.todayText]}>
                {`${p.weekday}, ${p.month} ${p.date}`}
              </Text>
              {isToday ? <Text style={styles.todayTag}>Today</Text> : null}
            </View>
          );
        }
        return (
          <View key={day} style={styles.dayCell} accessible accessibilityLabel={`${p.weekday} ${p.month} ${p.date}${isToday ? ', today' : ''}`}>
            <Text style={[styles.weekday, isToday && styles.todayText]}>{p.weekday}</Text>
            <View style={[styles.dateBubble, isToday && styles.dateBubbleToday]}>
              <Text style={[styles.dateNum, isToday && styles.dateNumToday]}>{p.date}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
});

/** The hour labels down the left. Static, so drawn once and never again. */
const HourGutter = React.memo(function HourGutter() {
  const styles = useStyles();
  return (
    <View style={styles.gutter}>
      {HOURS.map((h) =>
        h === 0 ? null : (
          <Text key={h} style={[styles.hourLabel, { top: minutesToY(h * 60) - 7 }]}>
            {hourLabel(h)}
          </Text>
        )
      )}
    </View>
  );
});

/** One line per hour behind every column. */
const HourLines = React.memo(function HourLines() {
  const styles = useStyles();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {HOURS.map((h) => (
        <View key={h} style={[styles.hourLine, { top: minutesToY(h * 60) }]} />
      ))}
    </View>
  );
});

const useStyles = makeStyles((c) => ({
  container: { flex: 1, backgroundColor: c.surface },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 4,
    backgroundColor: c.background,
  },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconBtn: { padding: 4 },
  pressed: { opacity: 0.6 },
  todayPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: c.accentSoftStrong,
    marginRight: 2,
  },
  todayPillText: { fontSize: 13, fontWeight: '600', color: c.accentText },
  body: { flex: 1 },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    backgroundColor: c.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.borderStrong,
  },
  arrows: {
    width: GUTTER_WIDTH,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 4,
  },
  singleDay: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 6 },
  singleDayText: { fontSize: 15, fontWeight: '600', color: c.text },
  todayTag: {
    fontSize: 11,
    fontWeight: '700',
    color: c.accentText,
    backgroundColor: c.accentSoftStrong,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  dayCell: { flex: 1, alignItems: 'center', gap: 2 },
  // On the background, so the fill-strength muted text.
  weekday: { fontSize: 11, fontWeight: '600', color: c.textTertiary, textTransform: 'uppercase' },
  dateBubble: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateBubbleToday: { backgroundColor: c.accentFill },
  dateNum: { fontSize: 16, fontWeight: '600', color: c.text },
  dateNumToday: { color: c.onAccent },
  todayText: { color: c.accent },
  scroll: { flex: 1 },
  grid: { flexDirection: 'row', height: GRID_HEIGHT, marginTop: 8 },
  gutter: { width: GUTTER_WIDTH },
  hourLabel: {
    position: 'absolute',
    right: 6,
    fontSize: 10,
    // textMuted on a surface: the labels are read, not skimmed past.
    color: c.textMuted,
    fontVariant: ['tabular-nums'],
  },
  columns: { flex: 1, flexDirection: 'row' },
  hourLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.border,
  },
}));

