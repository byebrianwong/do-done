/**
 * The Agenda tab — Today, and Upcoming behind the swap in its header.
 *
 * Two views, one tab: they answer the same question at two ranges, and giving
 * each its own tab spent a fifth of the bar on the distinction. See
 * `lib/view-mode.tsx` for where the mode lives, and `components/SwapTitle.tsx`
 * for the control, and `components/SwapView.tsx` for how the swap moves.
 *
 * Both views can also be drawn on a time axis (`TimelineView`): Today as a day
 * view, Upcoming as a 3-day view. `AgendaLayoutToggle` in each header switches.
 */
import React from 'react';

import { TodayView } from '@/components/views/TodayView';
import { UpcomingView } from '@/components/views/UpcomingView';
import { TimelineView } from '@/components/views/TimelineView';
import { SwapView } from '@/components/SwapView';
import { useViewMode, type AgendaMode } from '@/lib/view-mode';

/**
 * What the swap container keys on: the mode, plus `:timeline` when the tab is
 * drawn as a timeline. Keying on both is what makes the list ⟷ timeline toggle
 * crossfade the same way Today ⟷ Upcoming does, and it leaves the swap itself
 * (header button, tab re-tap, deep links) changing only the mode.
 */
type AgendaShown = AgendaMode | `${AgendaMode}:timeline`;

const renderAgenda = (shown: AgendaShown) => {
  switch (shown) {
    case 'today:timeline':
      return <TimelineView dayCount={1} />;
    case 'upcoming:timeline':
      return <TimelineView dayCount={3} />;
    case 'upcoming':
      return <UpcomingView />;
    default:
      return <TodayView />;
  }
};

export default function AgendaTab() {
  const { agenda, agendaLayout } = useViewMode();
  const shown: AgendaShown = agendaLayout === 'timeline' ? `${agenda}:timeline` : agenda;
  return <SwapView tab="agenda" mode={shown} render={renderAgenda} />;
}
