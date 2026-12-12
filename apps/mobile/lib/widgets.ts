/**
 * Foreground widget refresh. Home-screen task widgets otherwise only redraw on
 * their ~30-minute `updatePeriodMillis` tick, so a task you complete or add in
 * the app would sit stale on the launcher. Calling `refreshTaskWidgets()` from
 * the task-mutation chokepoint (`invalidateTasks`) re-renders them promptly.
 *
 * Android-only and a no-op in Expo Go — `react-native-android-widget` ships
 * native code that isn't in the Go runtime, so it's lazy-`require`d behind the
 * `IS_EXPO_GO` guard (the pattern from `lib/geofencing.ts`).
 */

import React from 'react';
import { Platform } from 'react-native';
import type { WidgetInfo } from 'react-native-android-widget';
import { IS_EXPO_GO } from '@/lib/runtime';
import { isWaitingForToken } from '@/lib/account';
import { accountStore } from '@/lib/account-store';
import {
  REFRESHED_WIDGET_NAMES,
  widgetRefreshPlan,
} from '@/lib/widget-refresh-plan';
import type {
  TaskWidgetComponent,
  TaskWidgetName,
} from '@/widgets/widget-render';

// The watch sync waits longer (`lib/wear.ts`), so the two task reads a write
// triggers do not land on the JS thread together.
const DEBOUNCE_MS = 800;
let pending: ReturnType<typeof setTimeout> | null = null;

/**
 * Re-render the task widgets from fresh data. Debounced so a burst of cache
 * invalidations (a drag reorder, a multi-field autosave) collapses into one
 * fetch + render. Fire-and-forget — never blocks the caller.
 */
export function refreshTaskWidgets(): void {
  if (Platform.OS !== 'android' || IS_EXPO_GO) return;
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => {
    pending = null;
    void doRefresh();
  }, DEBOUNCE_MS);
}

/**
 * Redraw the static Quick Add tile. Unlike the task widgets it has no update
 * tick (`updatePeriodMillis: 0`), so its render on add is the only one it ever
 * gets — and a headless task the OS killed mid-render, or one that ran before
 * the handler was registered, leaves a permanently invisible tile with nothing
 * scheduled to fix it. Called once per app launch as that fix.
 */
export async function repaintQuickAddWidget(): Promise<void> {
  if (Platform.OS !== 'android' || IS_EXPO_GO) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requestWidgetUpdate } =
      require('react-native-android-widget') as typeof import('react-native-android-widget');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { QuickAddWidget } =
      require('@/widgets/QuickAddWidget') as typeof import('@/widgets/QuickAddWidget');

    await requestWidgetUpdate({
      widgetName: 'QuickAdd',
      renderWidget: (info: WidgetInfo) =>
        React.createElement(QuickAddWidget, {
          width: info.width,
          height: info.height,
        }),
      widgetNotFound: () => {
        // The tile isn't on the home screen — nothing to repaint.
      },
    });
  } catch {
    // Native module unavailable (Expo Go) or the update failed — ignore.
  }
}

async function doRefresh(): Promise<void> {
  try {
    // With an expired token there is nothing new to draw, and the read below
    // would report signed out. Leave the widgets as they were last drawn.
    if (isWaitingForToken(await accountStore.ready())) return;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getWidgetInfo, requestWidgetUpdate } =
      require('react-native-android-widget') as typeof import('react-native-android-widget');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { loadWidgetTasks } =
      require('@/widgets/widget-data') as typeof import('@/widgets/widget-data');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { TodayWidget } =
      require('@/widgets/TodayWidget') as typeof import('@/widgets/TodayWidget');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { UpcomingWidget } =
      require('@/widgets/UpcomingWidget') as typeof import('@/widgets/UpcomingWidget');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NextUpWidget } =
      require('@/widgets/NextUpWidget') as typeof import('@/widgets/NextUpWidget');
    // The launcher picks between the light and dark trees, and it must get both
    // from here too — see widgets/widget-render.ts.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { TASK_WIDGET_NAMES, themedPair } =
      require('@/widgets/widget-render') as typeof import('@/widgets/widget-render');

    // Ask the launcher which widgets exist before reading anything. Most phones
    // have none of these on the home screen, and the task read below is the
    // expensive part: it used to run after every write for nobody.
    const placed = await placedWidgetNames(getWidgetInfo);
    const plan = widgetRefreshPlan(placed);
    if (!plan.tasks && !plan.lists) return;
    if (!plan.tasks) {
      await refreshListWidgets(requestWidgetUpdate).catch(() => {});
      return;
    }

    const data = await loadWidgetTasks();
    const byName: Record<TaskWidgetName, TaskWidgetComponent> = {
      Today: TodayWidget,
      Upcoming: UpcomingWidget,
      NextUp: NextUpWidget,
    };

    await Promise.all([
      ...TASK_WIDGET_NAMES.map((name) =>
        requestWidgetUpdate({
          widgetName: name,
          renderWidget: (info: WidgetInfo) =>
            themedPair(byName[name], data, info),
          widgetNotFound: () => {
            // No widgets of this name on the home screen — nothing to do.
          },
        })
      ),
      // Its own catch, not the outer one: a List widget failing must not
      // abandon the four that were already on their way.
      plan.lists
        ? refreshListWidgets(requestWidgetUpdate).catch(() => {})
        : Promise.resolve(),
    ]);
  } catch {
    // Native module unavailable (Expo Go) or the update failed — ignore.
  }
}

/**
 * Redraw the List widgets, each against whatever it is pinned to.
 *
 * Separate from the loop above because this widget's data is not the shared
 * `WidgetTasks` sweep: a shopping list's items are exactly the rows
 * `TasksApi.read()` filters out, and *which* list is a per-widget question the
 * other four never have to ask. `renderWidget` may return a promise, so each
 * widget resolves its own pin from `info.widgetId` rather than being handed a
 * list it might not be showing.
 *
 * One loader across the sweep, so the project list and the aisle memory are
 * read once however many of these are on the home screen.
 */
async function refreshListWidgets(
  requestWidgetUpdate: typeof import('react-native-android-widget').requestWidgetUpdate
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { LIST_WIDGET_NAME, createListWidgetLoader } =
    require('@/widgets/widget-list-data') as typeof import('@/widgets/widget-list-data');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ListWidget } =
    require('@/widgets/ListWidget') as typeof import('@/widgets/ListWidget');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { themedPairOf } =
    require('@/widgets/widget-render') as typeof import('@/widgets/widget-render');

  const loader = createListWidgetLoader();
  await requestWidgetUpdate({
    widgetName: LIST_WIDGET_NAME,
    renderWidget: async (info: WidgetInfo) =>
      themedPairOf(ListWidget, {
        data: await loader.load(info.widgetId),
        width: info.width,
        height: info.height,
      }),
    widgetNotFound: () => {
      // No List widgets on the home screen — nothing to do.
    },
  });
}

/**
 * The widget names with at least one instance on the home screen.
 *
 * One `getWidgetInfo` per name. Those are native reads of the launcher's
 * widget ids, with no network and no task data. A name whose lookup fails is
 * counted as placed, so a failed lookup costs a wasted refresh rather than a
 * stale widget.
 */
async function placedWidgetNames(
  getWidgetInfo: typeof import('react-native-android-widget').getWidgetInfo
): Promise<Set<string>> {
  const placed = new Set<string>();
  await Promise.all(
    REFRESHED_WIDGET_NAMES.map(async (name) => {
      try {
        if ((await getWidgetInfo(name)).length > 0) placed.add(name);
      } catch {
        placed.add(name);
      }
    })
  );
  return placed;
}
