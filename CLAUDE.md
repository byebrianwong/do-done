# do-done

AI-native task management app. Turborepo monorepo: Next.js web, React Native/Expo
mobile, and a custom MCP server.

## Writing style

Write plainly. This applies to code comments, commit messages, docs, and UI copy.

- State the rule or conclusion first, then the reason.
- One idea per sentence. Short sentences, active voice.
- Use concrete words. No metaphor in place of an explanation.
- Keep the reasoning and the caveats. Say when something is untested or a
  trade-off. Plain does not mean leaving things out.

Commit subjects say what changed, not what it means. Bodies should stay as
detailed as they are — they carry the reasoning, which is worth keeping.

**The hard part is ignoring the surrounding text.** The comments next to your
edit pull harder than any rule stated up here, and matching the local style is
usually good practice. It is wrong here. That pull is how the elaborate register
spread the first time, and it is why the repo needed a full pass in August 2026.

### Before and after

Real pairs from that pass. Each one is a different way of saying less than it
looks like.

**Metaphor carrying the explanation** — `packages/shared/src/spark.ts`:

- ✗ Celebrating *every* completion is how a delight becomes a tax: by the
  fortieth task of the week the burst is something the user is waiting out
  rather than enjoying.
- ✓ Only some completions burst. If every one did, it would fire around forty
  times a week, and users would start waiting it out.

**A commit subject that names a theme** instead of a change:

- ✗ `the row springs home before it is ticked off`
- ✓ `fix(mobile): finish the swipe-return animation before completing the task`

**A heading that names a theme** instead of stating the rule — this file:

- ✗ `Store hints sort; they never filter`
- ✓ `Store hints change the order, never what is shown`

**Personification** — `apps/web/src/components/task-item.tsx`:

- ✗ a signal that fires everywhere has stopped being one
- ✓ a mark that appears everywhere carries no information

**Metaphor in passing** — `packages/api-client/src/attachments.ts`:

- ✗ the bytes would be left paying rent forever
- ✓ the bytes would be left in the bucket forever

Note what survives in every pair: the reason, the number, the consequence. None
of these are shorter because something was dropped.

## Naming

The user-facing brand name is **DoDone** — one word, capital D twice. Use it in
all UI copy, titles, marketing, and user-facing docs. Never `do-done`,
`Do Done`, or `dodone`.

The lowercase `do-done` is for internal identifiers only: the repo, the npm
scope (`@do-done/*`), the Expo `slug`. The deep-link scheme (`dodone`), bundle
IDs, event names, and storage keys stay as they are.

## Dates: "Scheduled" and "Deadline", never "due"

A task has two independent date pairs, named the same way from the Postgres
column up to the MCP tool parameters:

| Column | Label | Meaning |
| --- | --- | --- |
| `scheduled_date` / `scheduled_time` | **Scheduled** | The day the user plans to *do* the task. This is what the app schedules by. Nearly every dated task has one. |
| `deadline_date` / `deadline_time` | **Deadline** | A hard external cutoff. Rarely set. Its absence does not mean a task is undated. |

**Never use the bare word "due"** — not in UI copy, tool descriptions, tool
output, labels, comments, or identifiers.

Why: "due" is the word an English speaker reaches for when they mean the
*scheduled* day. Every consumer that saw `due_date` — MCP clients most of all —
read the rarely-set deadline as the schedule, and reported a fully planned week
as empty. ("overdue" is a different word and is fine.)

**The quick-add parser is the one place that word is read rather than written.**
`parseTaskInput` sends every date it finds to `scheduled_date` ("buy milk
tomorrow", "ship it friday 9am"). It only produces a `deadline_date` when "due"
or "deadline" introduces the date ("submit report due friday"). The same
reasoning applies to input: reading "tomorrow" as a deadline left the task
unscheduled and out of every day-based view.

This is deliberately narrow. "by friday" is a schedule, because that is also how
people say the day they will get to something. The rule is
`DEADLINE_MARKER_PATTERN` in `packages/task-engine/src/parser.ts`.

There is one allowed exception to the ban: copy that teaches the keyword, like
the landing page's "'due friday' — a hard deadline instead". That quotes an
input token rather than naming a field.

**History.** These columns were `when_date` / `when_time` / `due_date` /
`due_time` until `supabase/migrations/20260804000001_rename_task_date_fields.sql`.
That migration also recreates both calendar functions, because a plpgsql body is
stored as text and does not follow a column rename. Display configs saved under
the old field names are remapped on read by `parseDisplayConfig` in
`packages/shared/src/display.ts` — they live in localStorage and AsyncStorage as
well as the database, so a SQL migration could not reach them.

## New tasks start in the inbox

`inbox` is the default status: in the Zod schema, in the `tasks.status` column
default, and at every capture surface.

**Only pass a status from a surface whose context implies triage.** That means
the Inbox screens (`inbox` — redundant but self-documenting), the project
screens (`not_started`, because filing into a project is triage), and the
group/date composers, which seed whatever axis their section is grouped by
(`seedFromDrop`, `seedFromUpcomingDate`). Everything else omits the status and
inherits the default.

Why: capture is not triage. The Android quick-add widget, `dodone://quick-add`,
the launcher shortcut, and the plus button on Today / Upcoming / All have no view
context to infer a status from. Seeding `not_started` there marked the task
triaged, so it never appeared in the Inbox anyone actually reviews.

On mobile the default lives in `defaultStatus` in `QuickAddComposer.tsx`, and in
what `QuickAddButton.tsx` puts in the URL: only the project screen sends
`status=not_started`, and `app/quick-add.tsx` reads anything else as `inbox`. On
web, omitting `status` from the `QuickAddSeed` is what reaches it.

## Task order: every task has its own position

**A user's tasks are in one order, and every list shows them in it unless the
list sorts by another field.** Drag B above A and B is above A in every view
that shows both, in manual order or inside any group, until one of them is
dragged past the other. A sort by another field (priority, title, a date)
decides first, and the task order breaks its ties.

Why: `sort_order` used to be an integer that defaulted to 0. A task only got a
distinct value when it was dragged, and a drag re-stamped its whole section as
1000, 2000, 3000. So most tasks tied at 0, and two sections dragged separately
reused the same numbers. Postgres returns tied rows in no fixed order, so two
tasks could swap places between views, or between two reads of one view, and
LIMIT/OFFSET paging could skip rows. `organize_tasks` paging through `list()`
is what made this matter.

| Piece | Where |
| --- | --- |
| Keys, new-row placement, `place_task`, `adopt_task_order`, renumbering | `supabase/migrations/20261120000001_task_order.sql` |
| `compareTaskOrder`, `rankBetween`, `planPlacement`, `adoptedRanks` | `packages/shared/src/task-order.ts` |
| `TasksApi.place`, `TasksApi.adoptOrder` | `packages/api-client/src/tasks.ts` |
| Web drop helpers | `apps/web/src/lib/task-order.ts` |
| Mobile drop writes | `reorderTasks`, `adoptTaskOrder`, `moveTask` in `apps/mobile/lib/task-queries.ts` |

- **The order is `(sort_order, id)`.** `sort_order` is a float8, one value per
  task in practice. `id` only decides a tie, which happens when two devices
  place a task into the same gap at once. Every read orders by both, and every
  client sort uses `compareTaskOrder`. Comparing the id strings matches
  Postgres's uuid order because Supabase returns lowercase uuids.
- **A drag writes one row.** The moved task gets a key next to the row it was
  dropped beside (`place_task`), and no other task's key changes. That is what
  keeps everything else in its relative order. The client sends the neighbours'
  ids, not a key, and the server reads their keys itself, so a stale cache
  cannot misplace the task.
- **The server places the task directly after the row above it in the whole
  order**, or directly before the row below it when it was dropped at the top.
  The client only sees the rows its view shows, and a key computed from those
  two alone could land among hidden rows on either side of them.
- **Making a sorted view manual re-deals keys among the shown tasks**
  (`adopt_task_order`). The order the view showed becomes the order of those
  tasks, using only the keys they already hold, so tasks the view hides keep
  their places. This is the one write that changes many rows, and it only runs
  on a drag in a sorted view.
- **A new row gets its key from a trigger** (`task_place_new`). A top-level task
  goes first, which is where the demo sandbox already put it. A subtask or a
  list item goes last, next to the "Add subtask" field and the list composer.
- **Only the database writes `sort_order`.** It is in neither `CreateTaskInput`
  nor `UpdateTaskInput`, and the editor's autosave strips it (`toUpdateInput`):
  the editor holds the row as it was when it opened, and writing that key back
  could undo a drag made in the meantime.
- **Midpoints run out after about 40 inserts into one gap.** A float8 has a
  52-bit fraction. `place_task` then renumbers the user's keys 1024 apart, in
  the same order, and tries once more. A key change alone does not enqueue a
  calendar push.
- **The client shows a provisional key until the server answers.**
  `planPlacement` takes the midpoint of the visible neighbours' keys. That is
  right for the list on screen even when the server's key differs, so the
  refetch replaces it without moving the row.
- **Focus shows its picks in the task order.** Urgency decides which tasks are
  picked. It used to order untouched tasks too, because they all tied at 0. Now
  every task has a position, so a drag inside Focus sticks, and Focus no longer
  reads most-urgent-first for tasks nobody has dragged.
- **The migration kept the order users saw.** Dragged rows kept their relative
  order. Rows that tied at 0 were put in the order new rows arrive in from now
  on: top-level tasks newest first, subtasks and list items oldest first.

The SQL has run against a local Postgres 16 with a stand-in schema: new-row
placement, `place_task`, an exhausted gap, tied neighbours, `adopt_task_order`
and RLS. It has not run against the Supabase project.

## Quick-add pre-fills the fields it can guess

**When the surface knows what a field should be, the chip shows that value
before the user types anything.** Adding a task on the Finance project page fills
the Project chip with Finance. Adding on Today fills the Date chip with today.

The app already *created* tasks this way — the seed was merged in at submit —
but it did so invisibly, so the row you got back was not the row the composer
described. On Today the seed did not exist at all, so a task typed into the Today
bar had no date and dropped out of the list it was typed into.

Precedence, on web (`buildCreateInput` + `contextFacets`, `lib/quick-add.ts`) and
mobile (`buildInput`, `QuickAddFields.tsx`) alike:

| Source | Beats |
| --- | --- |
| An explicit chip pick, including *clearing* one | everything |
| What was typed (`#home`, `p1`, "friday") | the surface's guess |
| The surface's guess (project page, Today, a section) | nothing |

- **A chip shows the value the task would be created with**, so it tracks the
  text as you type. Typing `#home` on the Groceries page moves the chip to Home;
  deleting the token moves it back. `ParsedPreview` echoes only what the chips
  cannot show (deadline, tags, recurrence). Before this it was the only place a
  parsed date or priority appeared, while the chips beside it sat empty.
- **A typed date beats a seeded one**, including an Upcoming column's. This
  reversed an earlier rule ("the column IS the date"), which was only safe while
  the seed was invisible. Now that the chip shows "Fri" as you type, an override
  the user can see beats one that silently discards what they wrote.
- **Clearing a chip is a real answer.** It is the only way to say "not in this
  project" on a page that is one. `applyOverride` deletes a field passed `null`,
  which is why chip picks are a `QuickAddOverride` (nullable) rather than a
  `Partial<CreateTaskInput>` (absent-only).
- **Store what the user touched, derive the values.** `useQuickAddComposer`
  stores only the user's picks, so nothing needs re-syncing when the seed
  changes. `anyChipSet` — which keeps a surface expanded — means *the user set
  something*, not *a chip has a value*; otherwise a project page's bar would
  never collapse. A successful create clears the picks so the next task inherits
  the same context.
- **Only seed from a route that is genuinely one facet.** `seedFromPathname`
  gives the universal quick-add (sidebar, palette, `q`) the same context the
  page's own bar has — project pages, Today, Inbox — and nothing else.

### Capture is a button on mobile

Every list screen used to pin a full-width text field above the tab bar. It could
be typed into where it stood, but a tap raised the keyboard and grew the card
into the composer, so it behaved like a button already. Until then the field spent the
width of the screen saying "Add a task…" on top of the tasks it was covering. It
is now a plus button in the bottom-right corner (`QuickAddButton.tsx`), and the
typing happens where it already happened for the widget, the launcher shortcut
and the deep link: `dodone://quick-add`, a transparent modal over the list.

- **The screen's context rides along as URL params** — `projectId`,
  `scheduledDate`, `status` — so the chips open pre-filled as the table above
  says, and `useQuickAddFields` takes them through `QuickAddComposer`'s `seed`
  prop. A deep link arrives with none of them and seeds nothing, which is what it
  always did.
- **One composer, not two.** `QuickAddBar` was a second card with its own
  keyboard tracking, mic, expand button and copy of the create flow, and it was
  the only place two capture surfaces could drift apart. `ParsePreview` moved
  across with it, so the deadline / recurrence echo the deep-linked composer
  never had is now on every surface instead of none.
- **Adding closes the surface**, where the bar stayed open for the next task.
  `app/quick-add.tsx` invalidates before it dismisses, so the new row is in the
  list as the backdrop clears rather than arriving a beat later with the focus
  refetch. Burst capture is still a real need, and it is still served where it
  belongs — a shopping list, whose composer commits without dismissing on
  purpose.
- **A long press dictates.** The mic went with the field it sat in. A gesture
  nobody is told about is not a replacement for a button; it is one of four ways
  into the same recorder (see *Voice notes → Ways in*), and the composer's own
  mic is one tap further on.
- **Lists and projects are created from the same corner.** The Lists and
  Projects tabs had their `+` in the title bar, while tasks and list items were
  added from the bottom-right corner. Both tabs use `QuickAddButton` now, with
  `onPress` opening `ProjectFormSheet` instead of the task composer, the same
  way a list's own screen opens its item composer. The list padding on those
  two tabs is 96 plus the tab bar, as on the task screens, so the button never
  covers the last row.

### Quick-add moves instead of jumping

The composer is the most-used capture path, so it should never jump while you type.
None of this has been seen on a device yet. Typecheck, the node tests and a full
Metro bundle pass.

- **The in-app modal focuses while it mounts.** The route fades in and the keyboard
  rises with the card in one step. It used to wait 150ms after mount and then jump
  the card up. The widget's activity keeps the 150ms delay, for the reason given
  under *Quick-add widget*, and recording waits on both hosts so a permission
  dialog does not race the transition. `quickAddOpenAction` in
  `lib/quick-add-motion.ts` holds the rule. The card's own arrival is a short rise on
  an inner view; the keyboard lift stays a transform on the outer view, so the two
  never write the same property.
- **Rows that come and go fade, and the card resizes over 160ms.** The parse preview,
  the recorder, the dictated note and the suggestion row each fade in and out, and the
  card and the rows inside it carry `layout={LinearTransition}`. The card is pinned
  to the keyboard, so a row appearing inside it moves the card's top edge. Without the
  transition that edge jumped about 36px mid-word. The stack around the card carries
  the same transition, because it is bottom-anchored too: when it grows, its top
  moves. With both animating, the card's bottom stays still and its top glides. The
  chip popovers fade as well, and stay inline in the same window.
- **A create does not clear the composer when the host is about to close.** Clearing
  first left an emptied card on screen while the route faded out. The input also
  stays editable during the request. `editable={false}` on a focused field can drop
  the keyboard on Android, and the card fell with it. A ref guards against a double
  submit instead. It stays latched after a successful create, since the text is
  still in the field while the host closes.
- **Opening the full editor takes the card away.** The composer keeps its state but
  draws nothing while the editor is open over it, and the route's dim fades out so
  the editor's backdrop is the only one.
- **The voice recorder's meter and clock re-render only the recorder.** The level is a
  shared value tweened over the 150ms between readings, so the bars move on the UI
  thread instead of stepping at about 7fps. The clock ticks inside `VoiceRecorder`
  from `startedAt`. Both used to be React state in `useVoiceCapture`, which
  re-rendered the whole composer about 12 times a second. The suggestion row also
  memoises its scoring on the title. The one microphone session and the `end` +
  `audioend` gate are unchanged.
- **Reduce Motion lands on the end state.** Reanimated's builders skip their animation
  under the system setting, the route's dim clears at once, and the meter jumps to
  each reading.

### Writes made offline are queued (mobile)

**Adding a task from quick-add and ticking a task off both work with no
network.** The write is saved on the phone and sent once the phone is back
online. Every other write still fails offline, as it always did.

| Piece | Where |
| --- | --- |
| The rules: what is retried, what a refetch shows, the stand-in row | `apps/mobile/lib/outbox.ts` (pure) |
| The stored queue | `apps/mobile/lib/outbox-store.ts` (safe in the widget root) |
| Sending it | `apps/mobile/lib/outbox-sync.ts` |
| Keeping direct writes behind it | `apps/mobile/lib/guard-tasks-api.ts` |

- **The queue replays through `TasksApi`**, so status-sync, the pantry and a
  repeating task's next occurrence still happen. They happen when the write is
  sent. Until then the row on screen is the phone's guess.
- **Only a code from the database counts as a refusal** (`replayVerdict`). A
  failed fetch has an empty code, and a gateway error page has none. Both are
  retried for as long as it takes. A retry limit would drop the user's write
  after a few minutes on a Wi-Fi network with no internet. A refused write is
  dropped with a toast that names the task.
- **Signing out does not clear the queue.** Each entry names its account, and only
  that account sends it or sees it. So unsent writes stay on the phone after a
  sign-out, until that account signs in again.
- **Nothing is sent without a good token.** A pass asks `getSession()` first and
  leaves the queue alone when there is none. If the token expires partway through,
  `guardedFetch` answers PGRST301, which counts as temporary, not as a refusal.
- **A direct write never overtakes a queued one.** `toggleComplete` joins the
  queue when the task has something in it. `getTasksApi()` and the editor return
  a guarded API whose `update`, `delete` and `bulkUpdate` send the task's queued
  writes first. A new `new TasksApi(...)` on mobile needs `guardTasksApi` too.
- **Quick-add makes the task's id on the phone** (`CreateTaskInput.id`). Sending
  the same create twice hits the primary key, and `TasksApi.create` hands back the
  row that exists.
- **A late completion keeps the time of the tap** (`TasksApi.complete(id,
  completedAt)`). The streak, the garden and the Completed list go by that day.
- **A list query must pass its rows through `withOutbox`**, or a refetch that
  lands before the replay puts back a task ticked off offline.
- **Not queued:** a quick-add carrying a recording or a place, and "open in the
  full editor". They need a row the server already has, so they show the offline
  error.
- **A queued row looks like any other.** Nothing marks it as unsent.
- **It works after an offline start with an expired token too** (see *Starting
  offline with an expired token*). The account comes from the stored session, so a
  write can be queued. The root layout restarts the sync when `live` turns true,
  so the queue goes out as soon as the token is refreshed.
- **A queued create is drawn with its later writes applied** (`createsAsTheyStand`).
  Every entry that joins the queue redraws the queued creates. Drawn from the
  create alone, a task added and then ticked off offline came back as open.

Seen on the iOS simulator against a local Supabase with the real schema: adding,
ticking, undoing and relaunching with no network; a connected network that
drops every request; an offline start with an expired token; and a create that landed
but lost its reply, which did not add the task twice. The queue went out in order,
with the times of the taps. NetInfo's state was simulated there. Not seen on
Android, and the widget's quick-add has not been tried.

### A quick-add that cannot reach the server says so (mobile)

This covers a create that could not be queued (see above).

**A create either finishes or shows a red line under the title.** It used to
be able to spin forever. Two pieces, and they cover different failures:

| Failure | What catches it | How fast |
| --- | --- | --- |
| No network at all (airplane mode, no signal) | NetInfo, before the request is sent | At once |
| A dead connection the phone still thinks is fine | The request timeout | 20s, up to about a minute if a token refresh is stuck too |

- **Every Supabase request has a time limit** (`lib/fetch-timeout.ts`, passed
  to `createClient` as `global.fetch`): 20s, or 120s for Storage. React Native
  fetch has none, and on Android a socket that died while the phone slept never
  reports it. One stuck token refresh holds auth-js's session lock, and every
  later request waits behind it, so the timeout is what frees the client.
- **Only `isConnected === false` skips a send** (`lib/connectivity.ts`).
  `isInternetReachable === false` changes only the wording of a failure,
  because Android's internet check can fail on a network that still reaches
  Supabase. Blocking on it could refuse a create that would have worked.
- **NetInfo is required lazily** (`lib/connectivity-watch.ts`). Its JS throws
  on import when the native module is missing, and this bundle reaches older
  builds over OTA. On those the state stays null, which reads as connected, and
  the timeout still works. That is why the app version did not change.
- **The state is read at the tap, not awaited.** The composer starts the
  listener on mount and reads the last value. The failure message reads it
  again when the request fails, since the connection can drop during a 20s
  wait.
- **NetInfo needs a fresh `eas build`.** Until one is installed, only the
  timeout half works. Neither half has been seen on a device.

### Every composer's plus does something

A `+` is a button everywhere else in DoDone: the mobile add button (which is
also how the Lists and Projects tabs create a list or a project), the sidebar's
New task. So a `+` drawn beside a text field and wired to nothing is a promise
the app does not keep, and three composers drew one that way.

`ComposerActionGlyph` is the fix — one per platform, `components/composer-action-glyph.tsx`
on web and `components/ComposerActionGlyph.tsx` on mobile. It is a single
control with two ends:

| Where it sits | What it is | What a click does |
| --- | --- | --- |
| Leading edge, field idle | a plus | focuses the field |
| Trailing edge, field live | a return key | commits, once there is something to commit |

- **The field is live when it is focused *or* already holds text.** A half-typed
  item the keyboard has been dismissed over still has something to commit, so
  the glyph stays where the commit control belongs.
- **Grey until armed.** A return key that is always lit moves the broken promise
  to the other end of the field rather than removing it. `armed` is the same
  test the composer's own submit guard uses, so the key is live exactly when
  pressing it would write something.
- **The field reserves a gutter at both ends at all times.** The glyph parks in
  whichever one is free, and the reserved one is what keeps the list composer's
  "N added" receipt from ending where the return key begins. Animating the
  padding instead would re-measure the field on every frame of the slide.
- **Web animates `left`; mobile animates a transform.** The travel depends on
  the field's width, and CSS resolves that on its own by interpolating
  `0.75rem` against `calc(100% - 2rem)`. Reanimated cannot, so mobile measures
  with `onLayout`. Either way it runs once per focus change, not per frame.
- **Reduce motion lands on the end state** rather than switching the move off,
  which is the opposite of the tab bar's minimize. Something did happen here:
  the field took focus and the symbol changed meaning.

**Two web composers deliberately get only half of this.** The quick-add bar and
the quick-add modal already grow their own "Add task" button when they expand,
so a return key in the field would be a second commit control beside the real
one. The bar's plus keeps the other half — it focuses the field — and is out of
the tab order, since a keyboard reaches the input directly and a second control
announcing "Add a task" beside an input of the same name is noise. The modal's
plus is gone: that field autofocuses, so a plus that focused it could never do
anything, and the footer already says `↵ add`.

Mobile's `QuickAddComposer` never had a leading plus. It has always had a
trailing send button, which is the shape this change moves the rest toward.

## The bottom bar (mobile)

Four tabs: **Agenda, Tasks, Lists, Projects**. It was five — Today, Inbox,
Upcoming, All, Projects — and Lists was not among them.

The change is about how fast you can reach things. Getting to the grocery list
took three taps (Projects, the cart button, the list), and it took three taps
again the next day because nothing was remembered. Meanwhile Inbox held a
handful of untriaged rows on most days and had a whole tab to itself.

| Tab | Opens on | Tapped again |
| --- | --- | --- |
| Agenda | Today | swaps to Upcoming, and back |
| Tasks | All | swaps to Inbox, and back |
| Lists | the list you were last in | goes up to all lists |
| Projects | the project you were last in | goes up to all projects |

**Re-tapping a tab is the second half of every rule.** On the two swap tabs it
swaps; on Lists and Projects it pops back to the index. One gesture, and it
always means "the other thing here". It is also what makes remembering safe:
getting out of a resumed screen is never more than one tap.

That pop is written out in `popToIndex`, not left to the navigator. React
Navigation's JS bottom tabs only pop a nested stack through `popToTopOnBlur`,
which belongs to the *unstable native* navigator and is about blur rather than
a press — so the one gesture this design leans on would otherwise have been an
undocumented default we happened to be getting.

**A tab switch crossfades.** `animation: 'fade'` in the tab layout's
`screenOptions`, 150ms on the native driver. It used to be a hard cut. Fade
rather than `shift`, because tabs are peers rather than a sequence, and every
screen's add button sits in the same corner, so a slide would move a control
that should look like it stays put. The bar floats outside the scenes, so it
does not fade. Reduce Motion turns the fade off.

**There is no `freezeOnBlur`.** Bottom tabs 7.15 never freezes a tab that has an
animation: it passes `shouldFreeze={activityState === STATE_INACTIVE}`, and with
an animation `activityState` is an Animated node, so the test is always false.
Setting the option would do nothing now and would start freezing tabs silently
on some later upgrade. Hidden tabs re-rendering on cache writes is for the query
layer to stop.

### Two views, one tab

Today and Upcoming answer the same question at two ranges, and so do All and
Inbox. Giving each its own tab spent a fifth of the bar on the distinction.

**Only the view you are on is named.** The header shows one word plus a small
tinted circle with two swap arrows (`components/SwapTitle.tsx`), and the glyph
turns over when you use it, so the swap has a direction. Printing both words
would spend the header's width on a word you are not looking at.

**The swap crossfades** (`components/SwapView.tsx`, 180ms), with no slide: each
view draws its own add button in the same corner, and a slide would move it
sideways. The glyph is what gives the swap a direction: it turns 180° over
260ms. The title remounts with the view it sits in, so the angle it turns from
is kept at module level in `lib/swap-motion.ts`.

- **A title reads its own view's mode, not the store** (`useShownMode`). The
  store changes on the render that prepares the outgoing view, so a title
  subscribed to it relabelled the leaving header and spent the glyph's turn
  inside a view that was about to be removed.
- **The leaving layer takes no touches and is hidden from screen readers**
  during its fade, since it may sit above the arriving one.

- **Only a swap the user made animates.** `lib/view-mode.tsx` records why each
  mode last changed: `swap` for the header button and the tab re-tap, `set` for
  a deep link, a notification or the launch-time restore. A widget tap that
  lands on Upcoming should show Upcoming, not Today sliding away first.
- **Only the view on screen is mounted.** Keeping both would keep the scroll
  position of the half you left, at the cost of both views' queries staying live
  and both re-rendering on every cache write. The position is usually near the
  top, and the rows under it have often moved by the time you swap back. So the
  old view leaves React when the swap commits, and Reanimated keeps its last
  frame on screen only for the fade.
- **The swap takes two renders before one paint.** The outgoing view's `exiting`
  animation is a prop, so it is set to this swap's direction on one render and
  the key changes in a layout effect after it. The view element is memoised per
  mode, so that first render does not re-render the outgoing tree.
- **The list does not regroup after a swap.** `useDisplayConfig` starts a mount
  from the config that view last used this launch (`lib/display-config-cache.ts`).
  It used to start every mount on the defaults and then regroup once each async
  read landed. A read that agrees with what is showing sets no state.
  - `hydrateDisplayConfigs()` fills the cache from AsyncStorage at launch, which
    covers views mounted after it lands. The first view on screen usually mounts
    before it and can still regroup once on a cold start.
  - While a local change's debounced database write is outstanding, the
    database copy is not applied, or a swap inside that 500ms could read the old
    config back and undo the change on screen.
  - The cache is cleared on sign-out, so the next account starts from its own
    configs.
- **Reduce Motion lands on the end state**: the new view and the glyph's new
  angle, with no fade or turn.

Two arrows rather than the other view's icon: a calendar beside "Today" reads
as "pick a date" and a star beside "Upcoming" reads as "favourite", and both of
those are real actions in this app. Arrows can only mean switch.

- **The mode is a module store** (`lib/view-mode.tsx`), not a context, for the
  same reason `lib/auto-sync-notice.ts` is one: the deep links `today` and
  `upcoming` — which the home-screen widgets, the launcher shortcuts and the
  digest notifications open — arrive outside the tab layout and still have to
  say which half they mean. Widget and shortcut links set it in
  `app/+native-intent.tsx`; notification taps reach `app/today.tsx` and
  `app/upcoming.tsx`, `Redirect`s that set the mode first.
- **It is not in the query cache.** This is navigation, not data, and
  `invalidateTasks()` sweeps everything under `taskKeys.all`.
- **It is persisted**, so the app reopens on whichever half you were last using.
  `hydrateViewModes()` runs once from the root layout. A mode set by a deep link
  wins over a restore that lands later — the link is the newer instruction.
- **Widget and shortcut links skip the redirect screens.** `app/+native-intent.tsx`
  sets the mode and sends `dodone://today` and `dodone://upcoming` straight to
  the tab (`agendaModeForSystemPath` in `lib/agenda-link.ts`). With the app
  open, the redirect screens slid a blank page in before replacing it. They
  remain for a notification tap, which is an in-app push, and are pushed with
  `animation: 'none'`.
- **The four view bodies are unchanged**, just moved: `components/views/`
  holds what used to be `app/(tabs)/{index,upcoming,all,inbox}.tsx`. Each lost
  its title `<Text>` and gained `<AgendaTitle />` or `<TasksTitle />`.

### The labels never change; the icon does

The tab bar answers "where can I go". The screen's own title answers "where am
I". A map whose labels move under your thumb is a worse map, and now that the
header names exactly one view it is already doing the second job. So the first
two tabs keep one name each and swap only their glyph — star ⟷ calendar, list
⟷ tray.

That needed a cover word for Today and Upcoming: **"Agenda"**. It is the only
new vocabulary in the change.

**The Tasks tab carries the inbox count as a badge**, and only while you are on
All. On the Inbox itself the badge would be telling you what you are already
reading. The badge is what keeps triage visible now that the Inbox has no tab.

### Title bars (mobile)

**Every title bar is built from `components/ScreenHeader.tsx`.** The seven screens on
the tabs draw `ScreenHeader`. Screens with the native bar put the same buttons in
`headerRight`, inside `HeaderActions`.

- **A button is 48dp square on Android and 44pt on iOS, with no `hitSlop`.** They were
  30dp boxes, 4dp apart, with 8dp of `hitSlop`. React Native gives an overlap to the
  later sibling, so a tap on the right edge of one button opened the next one. Make the
  box bigger instead; `lib/screen-header.test.ts` fails on a `hitSlop` there.
- **`HeaderButton` requires a `label`**, because it has no text of its own.
- **The whole title swaps the view**, not only the arrows beside it.
- **Every ⋯ menu ends with Completed and Settings.** `ListActionsMenu` adds them, so a
  screen passes only its own rows. Each screen used to list its own, and Upcoming, All
  and Inbox had no way to Settings.
- **`canSelect={false}` leaves out "Select tasks"** where there are no task rows: the
  Lists and Projects tabs, and the timeline.
- **Search is in the bar on every tab.**
- **Every button that shows only an icon needs an `accessibilityLabel`.**
  `lib/labels.test.ts` reads the JSX and fails on one without. A task row says its
  urgency in words and offers its swipes as actions (`lib/row-label.ts`), because a
  screen reader cannot see the colours or swipe the row.
- **Use `AppSwitch`, not React Native's `Switch`.** Android's default knob is teal.

### Lists and Projects remember where you were

Both tabs are **stacks**, not screens (`app/(tabs)/lists/`,
`app/(tabs)/projects/`). That is what lets a list open *inside* the tab, keeping
the tab bar — which is what the pop-to-index gesture needs. Because `(tabs)` is
a route group, the URLs are unchanged: `/lists/<id>`, `/projects/<id>`.

`lib/tab-resume.ts` holds the rule, with `resumeDecision` as a pure function so
the node suite covers it. This is exactly the kind of rule that fails silently
on a device — a tab that opens on the wrong screen, or one that navigates in a
loop — and `apps/mobile` has no renderer.

- **The memory is the last screen you saw in that section**, which may be the
  index. Backing out to the index is itself a visit, so it clears the memory and
  the next tap lands on the index. The index screen writes `null` on focus.
- **It never expires.** A week later the Lists tab still opens Groceries,
  because a week later that is still the list you keep. A time limit would only
  make the tab unpredictable.
- **It survives a relaunch** — one AsyncStorage key each. A cold start is when
  the shortcut is worth most.
- **A deleted or missing target falls back to the index**, silently. The stored
  id is checked against the loaded list before the tab restores it, so a list
  deleted on the laptop cannot strand the phone on an empty screen. That is also
  why the decision returns `wait` while the ids are still loading: deciding
  early would forget a good memory just because the list had not arrived.
- **The restore runs once per launch**, tracked in module state. Without that,
  popping back to the index would bounce straight into the list you just left.
- **A restore opens on the screen, not on the index first.** The index draws
  nothing while the decision is pending (`holdIndexBlank`), and the restore is
  pushed with no animation: it carries `?resume=1`, which the `[id]` screens'
  options read through `resumeScreenAnimation`. Before, the first tap on the
  tab each launch showed the index and then played a full push.
- **The blank index can never be stranded.** `resumeDecision` waits forever if
  the ids never load, so a failed read, or `RESUME_HOLD_MAX_MS` (600ms) passing,
  draws the index regardless. A restore that lands after that is pushed with
  the normal animation, since the user has seen the index by then.
- **The back animation comes back.** A native stack screen's `animation` also
  drives its pop, so `useResumeArrival` resets it to the default once the
  screen has appeared. Otherwise the back button would cut straight to the
  index.

Two doors closed with this: the cart button on the Projects tab and the
"Shopping lists" row in Settings. Both existed to reach a feature with no tab
of its own, and the Settings row specifically existed because the cart button
only appeared once a list existed — so there was no way to make a first one.
The Lists tab is permanent and has its own plus button.

## Repeating tasks

A task repeats when `tasks.recurrence_rule` holds an RRULE string such as
`FREQ=WEEKLY`. Null means it does not repeat.

**Both editors pick from `RECURRENCE_PRESETS`** (`packages/shared/src/task-row.ts`):
Daily, Weekdays, Weekly, Monthly.

- **The control is a Repeat button beside the date and time**, on web
  (`RepeatField` in `task-edit-modal-v2.tsx`) and on mobile (a chip in
  `ScheduleCalendar`). On mobile it used to be the last line of the sheet, under
  the attachments, in 12px grey. Both take their rows from `repeatChoices` in
  `packages/shared/src/repeat-options.ts`.
- **The null preset reads "Does not repeat"**, not "None". In a list of
  frequencies "None" looks like a missing value rather than a choice.
- **A row names the days of a rule that is not a preset**: "Repeats Mon, Wed,
  Fri" (`repeatPhrase` in `packages/shared/src/recurrence.ts`). It used to say
  "Repeats custom", which left the editor as the only place to find out.
- **A rule that is not a preset gets its own selected row**, named by
  `formatRrule`. Quick-add writes these ("every monday and friday" →
  `FREQ=WEEKLY;BYDAY=MO,FR`), and without the row the picker would show nothing
  selected.
- **Escape in any editor list closes only that list.** `PickerPopover` listens in
  the capture phase. It used to listen in the bubble phase on `window`, beside the
  editor's own Esc-to-close handler, so Esc closed the whole editor.

### Completing a repeating task creates the next one

**The completed task stays done, and its next occurrence is a new row.**
`TasksApi.update` does it on the transition into done, so web, mobile, MCP and
the bulk bar all get it. The new row's `repeated_from` points back at the task
it came from. `apps/web/src/lib/demo/api.ts` mirrors it by hand.

| Piece | Where |
| --- | --- |
| Reading the rule, the next date | `nextOccurrenceDates` in `packages/shared/src/recurrence.ts` |
| Creating and withdrawing occurrences | `createNextOccurrence`, `withdrawOccurrences` in `packages/api-client/src/tasks.ts` |
| The link column | `supabase/migrations/20261207000001_task_repeated_from.sql` |
| The toast's "Next: Mon, Dec 14" | `nextOccurrenceNotice` in `packages/shared/src/task-row.ts` |

**Why a new row rather than moving the same row forward.** Moving one row would
keep one id, so `/task/<id>` links, attachments and place reminders would stay
put. It would also erase the completion. The Completed list, the weekly
summary, the streak and the garden's days worked all read `completed_at` on a
done row. A new row leaves all of them working unchanged,
and keeps a history of each finished occurrence. The rest follows from that:

- **Subtasks are copied fresh.** Each one comes back unticked, with any date
  moved by the same number of days as the parent. Cancelled subtasks are left
  out. The done occurrence keeps its own subtasks as they were.
- **Place reminders are copied.** The new row links to the same places. The
  done row keeps its links; geofencing only registers places with open tasks.
- **Attachments are not copied.** They stay on the occurrence they were added
  to. Copying the row would point two tasks at one Storage object, and the purge
  would delete the bytes under the other. This is the main cost of the choice.
- **A link to the old id opens the done occurrence.** That is accurate, but a
  link handed out last week does not follow the series.
- **Google Calendar needs nothing.** The push trigger already removes the event
  of a task that becomes done and adds one for a new open task with a date.
- **The garden counts the day once.** Its trigger fires when `completed_at` is
  set, and the new row starts without one.
- **The new row is placed directly after the completed one** in the task order
  (`place`), not at the top where a new top-level row goes.
- **It starts in the status the task had**, except In progress, which becomes
  Not started. The status ↔ schedule rule then applies as it does to a create.

**The next date counts from the task's date, not from when it was completed.**
A bill scheduled for the 1st and paid on the 5th comes back on the 1st.
Counting from the completion would push the series later with every late
payment.

- **Dates that have passed are skipped.** The next occurrence is the first one
  after both the task's date and today, so a daily task finished a week late
  comes back tomorrow, once. Today is skipped too, since the task was just done.
  Completed early, it still counts from its date: a weekly Friday task done on
  Monday comes back the Friday after.
- **"Today" is the user's day**, from `user_preferences.timezone`, not the
  process clock. The hosted MCP endpoint and the web server run in UTC.
- **The scheduled date is what repeats.** A deadline beside it moves by the
  same number of days. A task with only a deadline repeats the deadline. A task
  with neither is scheduled from today. Times are kept.
- **Monthly on the 31st lands on the last day of a short month**, and the next
  month goes back to the 31st within one completion. Across completions the
  anchor is the clamped date, so a series started on Jan 31 drifts to the 28th
  after February. Not fixed: it needs the series' first date stored.
- **Only the RRULE parts DoDone writes are read**: FREQ (daily to yearly),
  INTERVAL, plain BYDAY, one BYMONTHDAY, UNTIL. Anything else (COUNT, "1MO",
  HOURLY) gives no next occurrence, and the task completes like a one-off. A
  guessed date would file the task on a day nobody chose. A rule past its UNTIL
  also stops.
- **Shopping-list items never repeat**, whatever their rule says.

### Undo takes the occurrence back

**Reopening a completed task soft-deletes the open occurrence its completion
created**, subtasks included. Both doors out of done do it, `update()` and
`reopen()`, so the undo toast, the editor's checkbox and the Completed list all
behave the same. A finished occurrence is left alone: it is history too.

- **Mobile serialises completion writes per task id** (`completionChains`), so
  an undo always reaches the server after the completion that created the
  occurrence. The reopen also drops rows with `repeated_from` set to the task
  from every cached list on the tap.
- **A reopen that lands mid-completion cannot leave a copy behind.** After the
  insert, `createNextOccurrence` reads the source again and deletes the new row
  if the task is no longer done. A reopen that lands after that check finds the
  row itself.
- **Completing again reuses an open occurrence** instead of adding a second, in
  case a withdrawal failed.
- **The trade:** reopening a completed task takes back its occurrence even if
  someone has since edited it, since "I did not do this" means the next one
  should not exist yet. The row is soft-deleted, so it is gone after the purge
  an hour later. Reopening an occurrence two steps back, after the next one was
  finished, leaves two open copies of the task.

### What each surface shows

- **The completion toast says when the task comes back**: "Completed “Water the
  plants”. Next: Mon, Dec 14", on web and mobile. A task completed on Today
  leaves the list like any other, and the new row usually lands on a day not on
  screen, so without this nothing says it will return.
- **The new row opens up when the refresh brings it in** (`markArrival` on web,
  `markArriving` on mobile). Neither app inserts it into a list itself: which
  lists should hold it depends on each list's filter, and the refetch after
  every completion already brings it.
- **MCP's `complete_task` and `update_task` name the new task's id** and its
  date (`describeNextOccurrence` in `packages/mcp-server/src/dates.ts`). A
  client that goes on to edit "the task" would otherwise edit the finished one.

## Agenda timeline (mobile)

**The Agenda tab can draw its two views on a time axis.** Today becomes a day
view and Upcoming a 3-day view. Timed tasks and Google Calendar events are
blocks at their time, and everything with a day but no time sits in an
"Anytime" strip above the grid. "Show as timeline" and "Show as list" in the ⋯
menu switch between the two.

| Piece | Where |
| --- | --- |
| Layout maths: what goes on a day, block positions, overlap columns, drops, swipes | `lib/timeline-layout.ts` (node-tested) |
| The screen | `components/views/TimelineView.tsx` |
| Blocks, the strip, the now line | `components/timeline/` |
| List ⟷ timeline setting | `agendaLayout` in `lib/view-mode.tsx` |
| Per-day task reads | `useDayTasks` / `prefetchDayTasks` in `lib/task-queries.ts` |

### Where it lives

**It is a layout setting, not a third view.** The swap still means Today ⟷
Upcoming, so the header button, the tab re-tap and the `dodone://today` and
`dodone://upcoming` links all keep working on either layout. On the timeline
the two halves are named for their range, "Day" and "3 days", because "Today"
would be wrong as soon as the day view is swiped to another day. The date row
under the title says which days are on screen.

- **The layout is persisted on its own key** (`nav:layout:agenda`), and a deep
  link does not change it. A link says which half, not how to draw it, so the
  layout restore runs even when a link set the mode first.
- **A layout change crossfades like a swap.** `AgendaTab` keys `SwapView` on
  the mode plus `:timeline`, and `setAgendaLayout` records its change as a
  swap.
- **A Display option was the other candidate.** It was rejected because the
  Display sheet changes what a list shows and how it groups, and none of its
  axes apply to a time grid.
- **It was a header button until the buttons grew to full size** (*Title bars
  (mobile)*). Four of them left no room for the title. The app remembers the
  choice, so it is made rarely. The row waits for the menu's sheet to close
  before it switches, because the sheet belongs to the screen being replaced.
- **No 7-day grid.** Seven columns at phone width leave about 45pt each, too
  narrow for a title. Upcoming's list already covers a week.

### What goes on a day

`dayContent` decides, so the rules are in one tested function:

- A task scheduled on the day with a `scheduled_time` is a block. Its length
  is `duration_minutes`, or 30 minutes without one. A block that would run
  past midnight is cut there.
- A task scheduled on the day with no time goes in the Anytime strip. Most
  dated tasks look like this, so on most days the strip holds more than the
  grid. Each column shows three rows and a "+N" that opens the strip.
- A task with no scheduled day and a deadline on the day goes in the strip
  with a flag. A deadline time is not a plan, so it does not become a block.
- Timed events are blocks from their own RFC3339 clock, the same basis
  `calendarEventsOnDay` uses. An event that runs past midnight continues on
  the next day from 00:00. All-day events go in the strip, end date exclusive.
- Done and cancelled tasks leave, as they leave the lists. Overdue tasks from
  earlier days are not shown: they belong to Today's list, which says how
  late they are.

### Reads

**One query per visible day** (`taskKeys.day(day)`, through
`TasksApi.getDatedBetween(day, day)`). Not `useAllTasks`: that is the first
500 rows in task order, done ones included, so a dated task past the cutoff
would be missing from its own day.

- The keys sit under `taskKeys.lists()`, so every optimistic sweep patches
  them and `invalidateTasks()` refetches them. They hold `Task[]`, so they
  are persisted with the rest of the cache.
- The view merges the visible days' caches before bucketing
  (`mergeTaskLists`). After an edit re-dates a task, the old day's cache
  already holds it with the new day, so it shows on the new day's column
  before that day's refetch lands.
- The pages either side are prefetched, so a swipe usually draws at once.
- Off view the queries go inactive (`useScreenActive`), and skeleton / error
  come from `listLoadState`. The skeleton is the empty grid with no blocks and
  the updating bar. "Nothing scheduled" is only said once every visible day
  has loaded.
- Events use `useCalendarEvents` for the visible days plus the day before
  (for events that run past midnight). A failed fetch shows
  `CalendarEventsNotice`, as on the lists.

### Overlaps

`layoutOverlaps` groups blocks that overlap, directly or through a chain, and
splits the group's width into columns. Each block takes the leftmost column
free at its start, then stretches right across columns nobody in the group uses
while it is on screen. Events and tasks share the layout.

- **Overlap is judged on the drawn length**, at least `MIN_BLOCK_MINUTES` (25).
  A 5-minute event is drawn tall enough to read and tap, and a block starting
  ten minutes later would otherwise be drawn on top of it.
- **Blocks touching end to start do not overlap.** A 9–10 and a 10–11 each get
  the full width.

### Interaction

- **Tap a task block** to open `TaskEditModalV2`, the same editor the lists use.
- **Tap an event** to open its `html_link` in Google Calendar. Events cannot be
  dragged; they are edited in Google.
- **Hold a task block and drag** to move it, in 15-minute steps. The block
  follows the finger in those steps, with a haptic tick and the new time on
  the block, so the drop lands where it shows. Sideways in the 3-day view
  changes the day. The drop writes `scheduled_date` and `scheduled_time`
  through `updateTask`, so the optimistic patch, the auto-sync notice and the
  rollback on failure are the ones every other write gets. A failed write
  shows a toast.
- **A dropped block is keyed by its start** (`id@start`), so the moved task
  mounts fresh at its new time. Resetting the drag offset on the old instance
  would land a frame after the new position and draw the block twice as far
  for that frame.
- **Swipe sideways, or use the arrows in the date row, to page** by the number
  of days on screen. The arrows are there for screen readers and for anyone who
  has not found the swipe. The swipe is a short nudge and fade, not a peek at
  the next page: rendering the neighbouring pages to peek at would triple the
  blocks drawn on every write.
- **It opens scrolled so now is a third of the way down.** A red line marks
  the time on today's column and ticks once a minute inside `NowLine`, so the
  grid does not re-render to move it. "Today" in the header returns to today
  when you have paged away.
- **The hour column widens with the phone's text size** (`gutterWidth`, up to 2×). It
  was a fixed 48, and "Anytime" broke across two lines from about 1.15×.
- **The hours get taller with the text too** (`hourHeightFor`, up to 2×), and the
  text in a block stops growing at the same 2×. The hour was a fixed 56pt, so a
  30-minute block cut its title off at larger text. The whole axis grows, not
  only the short blocks. A block drawn longer than its time would run into the next
  one, and the two would be drawn side by side at half the width. The trade is
  fewer hours on screen. `hourHeight` has no default in `lib/timeline-layout.ts`, so
  a caller that forgets it fails the typecheck.
- **A block shows whole lines only.** Under 43 minutes (`TALL_BLOCK_MINUTES`) it has
  one centred line and no padding. A longer one has up to two lines of title, and its
  time only when that fits too: `flexWrap` moves a time that does not fit out of the
  block. While a short block is held, the new time goes in front of its title.
- **The plus button seeds the first visible day**, the way Today's seeds today.
- **Reduce Motion lands on the end state**: no page nudge, no lift or spring on
  a drag.

### Rendering cost

Blocks are `memo`ed on plain props (the task object, its frame numbers, a
colour, stable callbacks). Colours come from the theme tokens; a project's and
a calendar's colour go through `useLift()`, and a block's fill is its colour
mixed over `surface` (`blockTint`), so it reads as a tint in both schemes. TanStack's structural sharing keeps an unchanged
task at the same reference, so a write re-renders the blocks it changed and the
column around them, not every block. The hour lines and labels are drawn once,
behind all columns.

### Not covered

- **Not yet seen on a real phone.** The blocks were seen on the iOS simulator and
  the Android emulator, from the default text size to the largest. Dragging was
  tried on iOS only.
- Creating a task by tapping an empty slot, and dragging a block's bottom edge
  to change its length, are not built.
- Dragging does not auto-scroll at the edge of the screen; a block can only be
  moved within the hours on screen in one drag.

## Subtasks follow their parent's project

A subtask is the same work as its parent, one level down, so it lives in the
parent's project unless someone says otherwise.

All three rules live in `TasksApi` (`packages/api-client/src/tasks.ts`), not in
any UI. That is the one door web, mobile, and MCP all write through; otherwise
the rule would have to be reimplemented at every surface that can create a
subtask.

| When | What happens |
| --- | --- |
| Created under a parent | `create` copies the parent's `project_id`, unless the caller named one |
| Moved under a parent | `update` does the same, on the same terms |
| The parent changes project | `update` cascades to the whole subtree |

- **The cascade compares the *result* against the previous row, not the input.**
  So a project arrived at by re-parenting propagates the same way a typed one
  does, and a write that re-states the project a task already had does nothing.
- **A hand-filed subtask is overwritten when its parent moves.** The parent's
  move is the more recent instruction, and the alternative — remembering which
  subtasks were filed by hand — is state nothing on the row or in the editor
  could show the user. You can still file a subtask elsewhere; it just does not
  survive the parent being moved.
- **`subtreeIds` stops at the depth-2 ceiling** the database trigger enforces.
  The cascade is two queries, not an open recursion — and one query for a
  childless task, which is the common case. It is awaited, so a caller's cache
  invalidation lands after the children have moved.
- **The cascade is best-effort.** The parent's own write has already landed and
  there is nothing to roll back to, so a failure leaves the subtree behind rather
  than failing the write the user asked for.
- `apps/web/src/lib/demo/api.ts` mirrors all three by hand.

### Hiding subtasks in lists

Every list is a flat query, so a subtask appears as an ordinary row with a
"↳ parent" breadcrumb. That is right for a checklist someone is working through,
and noise for a parent whose six steps bury the rest of the page. `showSubtasks`
on `DisplayConfig` is the switch, next to "Show completed" in both Display menus.

- **It is a top-level field, not a `filters` clause.** It describes what a list
  *is* by default, not a narrowing the user applied, so it must be able to
  default to *on* without lighting the "Filter · N" badge on every view.
- **It defaults to on**, and `parseDisplayConfig` backfills that for every config
  saved before the field existed. Defaulting it off would silently change what
  every saved view means.
- **One branch in `filterTasks`**, so grouped lists (`applyDisplay`) and the
  curated Today/Upcoming layouts (`filterByConfig`) both get it.

### Every mobile list is a Display view

Inbox, Project, Tag, and Completed used to hand-roll their own list — a
`DraggableFlatList`, or a `SectionList` over an Open/Done split. That is why they
had no Display menu, and so no way to hide subtasks. They now use
`useDisplayConfig` + `GroupedTaskList` like All/Today/Upcoming, reusing web's
`viewKey`s (`inbox`, `project`, `tag`, `completed`) so a preference set on the
laptop is the one the phone opens with.

- **The Display sheet does not offer shopping lists as project filters**
  (`filterableProjects` in `packages/shared/src/display.ts`), and neither does web's
  Display menu. No task view shows a list's items, so filtering by one always gave an
  empty screen. One that is already selected stays, so it can be switched off.
- **`project` and `tag` each have one config, not one per project or tag** — same
  as web. A per-id key would reset itself every time a tag was coined.
- **Their defaults are web's defaults.** This changed two screens visibly: a
  project page opens grouped by status rather than Open/Done, and neither it nor
  a tag page shows completed tasks until "Show completed" is on. Both were
  previously implicit in the hand-rolled Open/Done split.
- **`GroupedTaskList` gained four props** so those screens did not each keep
  their own list just to keep their own behaviour:
  - `hideProject` and `openInProject` — the project screen, where every row
    belongs to the title bar's project, and the project's open count answers both
    celebration rules.
  - `sectionCounts={false}` — the tag screen. A tag cuts across projects and
    statuses, so its sections are not sections of *work*; a count taken from one
    would fire the celebration on a guess.
  - `ListEmptyComponent` — a list that renders nothing when empty is fine for All
    and wrong for Inbox, which has something to say there.
- **`hideEmptyGroups` on the project and tag screens.** `applyDisplay` emits
  every non-terminal status column even when empty, on purpose: they are drop
  targets, so a task can be dragged into a status nothing currently has. That is
  worth it on All and costly on a project page, where a few tasks sat under
  "INBOX (0)" and "LATER (0)". Both screens listed only non-empty sections before
  adopting the engine, so the flag restores that. The trade, on those two screens
  only: you can no longer drag into a status that is empty there. The engine and
  web are unchanged.
- **Completed keeps its day buckets**, using the same curated/override shape as
  Upcoming. The engine has no group key for "the day it was finished"
  (`completed_at` is a sort field), so the view's own grouping renders the
  buckets, and choosing any other grouping hands the list to `GroupedTaskList`.
  Either way `filterByConfig` runs first, which is what gives that screen the
  subtask switch — a parent whose six steps were ticked off together otherwise
  buries the rest of the day.

## Suggestions from your own task history

Below the three precedence tiers above sits a fourth — the history — and it is
the only one that is **offered rather than applied**. As a title is typed, its
words are scored against the user's own task list, and the project, scheduled
day, priority and estimate that kind of task has had before appear under the
composer. Tab takes them all.

**The training set is the history.** The one exception is a handful of urgency
words for priority, covered below. A keyword table mapping
"gym" to "Health" is a guess about a project list we cannot see, and it is wrong
for everyone whose projects are named differently — which is everyone.
(`suggestCategories` in `packages/task-engine` is exactly that table and has been
dead since it was written.) What the history says is checkable — "the last four
tasks containing `standup` went to Work" — which is also what makes a suggestion
explainable: `because` carries those words into the pill's tooltip.

**Nothing here reaches `buildCreateInput`.** Accepting a suggestion calls the
same setter the chip's own picker does, so from that instant it *is* an explicit
pick. The failure modes are not symmetrical: an ignored suggestion costs a
glance, while a silently applied one files the task into a project the user never
chose and will not think to look in. Auto-applying above some confidence would be
a fourth tier in `contextFacets` instead — a real option, and a different
decision.

Every threshold in `packages/shared/src/suggest.ts` follows from that asymmetry:
a word must have been seen twice (one coincidence would otherwise score a perfect
1.0), the winner must score a whole vote *and* hold 60% of the evidence, and a
title whose words point two ways produces no suggestion at all. That is exactly
the case where the user would have stopped to think, and a confident wrong chip
would stop them doing so.

- **Each qualifying word splits *one* vote** across the values it has been seen
  with, so a word that always means the same thing carries a whole vote and a
  word meaning four things carries a quarter each. Without that normalisation the
  winner is whichever project simply has the most tasks, which ignores the title.
- **Words match by stem and by pair.** `stemWord` puts "emails", "emailed" and
  "emailing" on one key, so the evidence is not split three ways under the
  two-row minimum. Adjacent word pairs ("pay rent") are terms too, and usually
  decide the answer when they have a history, because a pair is far more
  specific than either word. The tooltip still shows the words as typed.
- **Recent tasks count more.** Each row is weighted by age, halving every 120
  days, with a floor of 0.1. A project layout from last year loses to this
  month's without being forgotten. The weight changes the share each value gets
  inside a word's vote, not the size of the vote.
- **Priority: P4 votes but never wins.** `tasks.priority` is `not null default
  'p4'`, so the history cannot tell "chose Low" from "never triaged". So P4 is
  never suggested, but it still counts in the vote: if most tasks with a word
  were left at P4, that word suggests nothing. A guess appears only when P1–P3
  hold 60% of the evidence.
- **Priority: a few urgency words work with no history.** "urgent", "asap",
  "emergency", "critical", "immediately" suggest P1, and "important" suggests P2.
  These are facts about English, like the aisle lexicon, not guesses about a
  filing scheme. An urgency word beats the history of the *other* words in the
  title, but once the user has two or more tasks with that word, it votes like
  any other word. The tooltip says "“asap” in the title", not "in past tasks"
  (`source: "wording"`, `explainSuggestion`).
- **Date: two habits, and undated rows vote against both.** *Lead time*: tasks
  with these words are scheduled N days after they are written (from
  `created_at`). *Weekday*: they land on one day of the week ("trash" is a
  Tuesday). Lead time is tried first because it is right whatever day it is
  now. A row with no `scheduled_date` counts as "undated", which can win the
  vote and then suggests nothing. Dates need 70% of the evidence, not 60%: a
  wrong project leaves a task visible, while a wrong day moves it out of Today.
  Leads over 30 days count against a lead guess, since they are usually triage
  delay or a recurring task's date moving on.
- **Date: only when nothing else set one.** The Today page seeds today, and a
  typed "friday" is a date, so neither gets a suggestion. On mobile, where the
  Date chip does not track typed dates, `suggestionsFor` parses the title to
  check.
- **Estimate is ordered.** If no single estimate holds 60%, the weighted median
  is suggested when 75% of the evidence is within one step of it (half to double,
  one notch on the picker). A word split between 1h and 2h used to suggest
  nothing.
- **It renders below the input, beside `ParsedPreview`, never inside a chip.** A
  chip's one click already means "open the picker", so a ghosted value in one
  would mean two things at once, and the reading that lost would be the one the
  user wanted. `SuggestedFacets` gives each guess its own dashed pill whose only
  job is to be taken.
- **Only into an *empty* chip.** A facet with a value has been answered by
  someone with a better claim than the history.
- **Two calls, because they run at different rates.** `buildSuggestionIndex`
  counts a bounded sweep once per session (`SuggestionProvider`, mounted beside
  `CompletionStreakProvider` in the app shell and `DemoShell` alike);
  `suggestFacets` runs against it per keystroke, off the *parsed* title so a
  `#project` already typed is not fed back as evidence for the answer it just
  gave. It is state rather than a ref, unlike the streak, because the chips have
  to fill in when the history lands.
- **`TasksApi.suggestionHistory()` selects six narrow columns, newest-first and
  bounded** — unlike `listTags`, which has to sweep everything because a tag it
  misses does not exist to the app. A suggestion has no such duty.

**Both platforms share one scorer; the difference is the keyboard.** Web binds
Tab to accept, only when there is something to accept, so it still moves focus
otherwise. A phone has no Tab, so a tap is the whole interaction.

Mobile obeys the rule the rest of `QuickAddFields.tsx` lives under: **it may not
call a query hook or reach for the API**, because the widget root mounts its own
React tree with no `QueryClientProvider`. So the index is handed in by the host
exactly as `projects` is — `useSuggestionIndex()` on the two in-app hosts, a
direct `TasksApi` read in `quick-add-root.tsx`. That read uses the *same* bound
as everywhere else, not a cheaper one tuned for a launcher activity: a shorter
history is a different history, and the widget would then guess differently from
the in-app bar for the same title, which is what a shared scorer exists to
prevent.

`suggestionsFor(title)` takes the title rather than holding it, because the hosts
own that state — the same shape as `buildInput(raw)` and `absorbTags(value)`. It
scores the title directly with no parse: mobile's absorber has already stripped
every `#token` on the way in, and a leftover date word costs little because the
parser strips those before a task is saved, so no historical title carries one.

**`suggestionKeys` is its own query root, not under `taskKeys`** — the optimistic
`setQueriesData<Task[]>` sweeps rewrite everything under `taskKeys.all`, and this
cache holds a pair of Maps. It is deliberately **not** in `invalidateTasks()`,
which is where it differs from `tagKeys`: a tag count indexes what exists and is
wrong the moment a task moves. This is a guess from habit, and one more task
barely changes it. Refetching the history after every create
would be the most expensive write in the app, and the suggestion would come out
the same.

## Status ↔ schedule auto-sync

An opt-in rule with two independent halves, both off by default, that keeps a
task's status and its `scheduled_date` from drifting apart. Settings live on
`user_preferences` (`status_sync_*`); the rules are pure functions in
`packages/shared/src/status-sync.ts`.

- **promote** — a task whose scheduled date lands on or before the *horizon*
  moves up to `status_sync_status`. It never moves a task backwards, so
  `in_progress`, `done`, and `cancelled` are untouched. Overdue counts as inside
  the horizon. It fires on a *change*, not continuously — see below.
- **backfill** — a task set to `status_sync_status` *or past it* gets its
  `scheduled_date` set to the horizon, if it had none or had one further out.

The horizon is stored in both representations at once (`_horizon_days` and
`_horizon_key`), with `_horizon_kind` selecting the live one. That way switching
modes in the settings UI remembers the other, and neither column is ever null.

**Both halves are applied in `TasksApi.create`/`update`**, not in the apps. That
is the one door web, mobile, and MCP write through, and it folds the rule into
the *same* UPDATE rather than chasing it with a second write. Settings are read
once per instance and cached for a minute; call `invalidateStatusSyncCache()`
after saving them.

The promote half also has to fire when *no write happens* — when a task's
scheduled day simply arrives. `TasksApi.syncScheduledToStatus()` is that sweep:
one filtered UPDATE, run from `StatusSyncRunner` (web app layout),
`startStatusSyncSweeps()` (mobile `_layout`, on resume), and before the MCP read
tools.

### Promote fires on a change; it is not an invariant

**A status the user set by hand always stands.** Promote runs at two moments and
no others: a write that moves a task's `scheduled_date` inside the horizon, and
the day a task's existing date comes near. A write that leaves the date alone
leaves the status alone.

So the rule reads as: re-dating a task reconsiders where it sits in the queue;
nothing else does. Move a task scheduled for tomorrow from Next back to Not
started and it stays there. Change its date — to any other day inside the
horizon, or from outside to inside — and it goes back to Next, because the date
is the newer instruction. Demote it again after that and it stays demoted again.

This replaced an invariant: promote used to re-apply on *every* write and every
sweep, so a demotion sprang back within seconds. It was doing exactly what the
setting said, and it read as the app refusing the edit, because the only evidence
was a field springing back with nothing to explain it. This section exists so that failure is not
repeated: **an automatic change the user cannot
override and is not told about is indistinguishable from a bug.**

Three precedence rules:

- An explicit `scheduled_date` in the same write always beats backfill.
- Promote is gated on the write moving the date (`dateMoved` in
  `statusSyncPatch`). Creating counts, and so does backfill having just supplied
  a date.
- But on a write that *does* move the date, an explicit `status` still does not
  exempt the row. Setting a Not started task to tomorrow moves it to Next even
  though the same write named a status.

**`user_preferences.status_sync_swept_through` is what makes the sweep a reaction
rather than a standing condition.** It records the horizon the sweep last ran
through; `sweepPromoteRange` turns that into the band of days that have *newly*
crossed in, and the sweep promotes only inside it. Without the lower bound the
sweep re-promotes every near task on every foreground, which restores the invariant this design removed. The write-time
fix alone was not enough.

- **The watermark advances even on an empty run**, and only after the promote
  UPDATE succeeded. Leaving it behind on an empty run reopens the same band next
  pass; advancing it past a band that failed to write skips those days forever.
- **Null means never swept**, and the next sweep takes in the whole list. That is
  both the pre-migration behaviour and what turning the setting on should do.
- **It is reset by `UserPrefsApi.updateStatusSync`** whenever a field that changes
  *which* tasks promote is written — everything except `status_sync_backfill`.
  Changing the rule re-applies it; off-and-on-again is the escape hatch for
  re-applying it over demotions you have changed your mind about.
- **It is deliberately not in `StatusSyncSettingsSchema`.** It is bookkeeping, not
  a setting, and putting it there would make it writable through
  `UpdateStatusSyncInput`.

### Every automatic change is reported

The other half of the fix, and the more important one: **the app tells you when
the rule moved something.** Copy lives in `describeStatusSyncNotice` /
`describeStatusSyncSweep` (`packages/shared`), so the phone and the laptop cannot
word the same event differently, and so it is testable in node — which on mobile
is the only place anything is.

- `TasksApi.create`/`update` return an optional `autoSync: { …, notice }`
  alongside `{ data, error }`. Returned rather than inferred: the interesting
  write is the one that sent *only* a date and got a status change too, and a
  caller reconstructing that would have to hold the prior row.
- `syncScheduledToStatus` returns `notice` and the rows it moved.
- **A create only reports when it overrode an opinion the caller had.** Landing
  in Next with no status asked for is the default arriving, not the rule taking
  something away — and a toast on every quick-add is how a feature gets switched
  off.
- **Mobile routes it through `lib/auto-sync-notice.ts`**, a module-level notifier
  the root installs, because `task-queries.ts` and `status-sync.ts` are plain
  modules and cannot call `useUndoToast`.
- **Web announces it on a window event** (`lib/auto-sync-events.ts`), same
  reasoning as `task-delete-events.ts`: there is no single web write door. Fifteen
  components call `getClientTasksApi().update()` directly, so the announcement is
  made by a Proxy in `tasks-client.ts` — the seam they all get their API from, and
  the same seam demo mode hangs on. A Proxy rather than a subclass, because
  `TasksApi`'s methods call each other (`complete` goes through `update`) and a
  subclass would announce one write twice.

"Today" is resolved through `user_preferences.timezone`, never the process clock.
See the timezone note under Dates above.

## Architecture

```
apps/web       — Next.js 16 (App Router, Tailwind); also hosts the MCP endpoint at /api/mcp
apps/mobile    — React Native / Expo (tabs template)
apps/mobile/wear — Wear OS app, tile and complications: Kotlin + Compose, its own APK
apps/mcp       — Thin stdio entry point for the MCP server (Claude Code)
packages/shared      — Zod schemas, types, constants, utils (leaf package)
packages/api-client  — Supabase client, TasksApi, ProjectsApi, LocationsApi
packages/ui          — Design tokens (colors, spacing, typography)
packages/task-engine — NLP parser, focus algorithm, scheduler, categorizer
packages/mcp-server  — MCP tools + resources, shared by both transports
supabase/            — SQL migrations, RLS policies, edge functions
```

## Commands

```bash
pnpm install              # Install all deps
pnpm build                # Build all packages
pnpm dev                  # Start all dev servers
pnpm typecheck            # Type-check all packages
pnpm lint                 # ESLint for web and mobile
pnpm test                 # Unit tests
pnpm db:start             # Local Supabase from supabase/migrations (needs Docker)
pnpm test:db              # Database tests, against that
pnpm --filter web e2e     # Browser tests, against that
pnpm --filter web dev     # Start web app only
pnpm --filter mobile start  # Start Expo dev server (then `a`=android, `i`=ios)
node e2e/run.mjs          # In apps/mobile: Android emulator tests. See e2e/README.md
pnpm --filter @do-done/mcp build  # Build MCP server
```

### Running the app to look at it

`.claude/launch.json` names the servers an agent starts with `preview_start`
(`web`, `mobile`, `storybook`, `mcp`). **Never launch a dev server with a bare
shell command** — nothing can find it afterwards.

**The `web` entry sets `"autoPort": true` deliberately.** Worktrees are a normal
way to work here, so a second session is often already holding port 3000. Without
the flag the server refuses to start and there is no way to see the change at
all. With it, 3000 is still used whenever it is free; the flag only engages when the
alternative is no server at all.

**The cost: connecting Google Calendar only works on port 3000.**
`api/calendar/connect` builds its `redirectUri` from the request origin, and
Google Cloud Console has only `http://localhost:3000/api/calendar/callback`
registered, so any other port returns `redirect_uri_mismatch`. Free 3000 before
testing that flow. Nothing else is port-sensitive: `APP_URL` is pinned to the
deployed URL even locally, so the MCP OAuth issuer does not vary with the port,
and the mismatch fails loudly on your *own* origin rather than quietly landing on
another session's server.

`README.md` and `docs/HANDOFF.md` both say `localhost:3000`, so the port the tool
prints can disagree with the docs. The printed one is right.

**Verify against `/demo`, not a login wall.** It needs no session and seeds its
own data — see *The demo sandbox*. Copy `.env.local` and `apps/web/.env.local` in
from the main checkout first: a worktree has neither, and without them the auth
proxy 500s on every route, including `/demo`.

## Code style

- Strict TypeScript everywhere. No `any`.
- Validate with Zod schemas from `@do-done/shared`.
- ES modules (`"type": "module"`); use the `.js` extension in imports.
- Functional React components with named exports.
- Access data only through `@do-done/api-client`. Never write raw Supabase
  queries in an app.
- Check `.error` on every Supabase response. Never assume success.

## Database

Supabase PostgreSQL with row-level security. Migrations live in
`supabase/migrations/`. Key tables: tasks, projects, locations, task_locations,
calendar_sync, user_preferences. All tables use UUID primary keys and a `user_id`
column for RLS.

### Two migrations must never share a version number

Supabase keys `schema_migrations` on the 14-digit prefix alone — not the
filename, not the contents. If two branches both add a migration numbered
`20260815000002`, the first one pushed claims the number and `supabase db push`
then treats the second file as already applied: it skips it and exits 0. The
migration never runs and nothing reports a failure.

This happened. `20260815000002_aisle_memory.sql` and
`20260815000002_status_sync_sweep_watermark.sql` were concurrent PRs, the
watermark reached the ledger first, and `list_term_aisles` was missing from
production while every push reported success. Nothing surfaced it, because
`AisleTermsApi.load()` returns an empty map when the read fails — the feature
degrades to its own fallback by design.

`tools/check-migrations.mjs` fails the build on a duplicate version, and
`.github/workflows/migrations.yml` runs it on every PR. A pull request is checked
out as the merge commit, so both branches' files are in the tree and the collision
is caught before either can be applied. **When you add a migration, number it past
every version already in the ledger** — check `supabase migration list --linked`,
not just the files on your branch.

## Releases

`docs/releases.md` has the whole of it: what each check can and cannot see, and what to do
when one fails.

- **Phones get a merge only after `CI passed` and `Android app` succeed on that commit.**
  `ci.yml` calls `eas-update.yml` as a job that needs both. Do not give `eas-update.yml` a `push` trigger
  again.
- **Apply a migration that adds something before merging the code that uses it.** Before an
  update, and after every production deploy, `tools/release/schema.mjs` asks production for
  every table, column and function the migrations create. The list comes from a database
  built from `supabase/migrations`, so a new migration needs no change there. It cannot see
  a changed function body, trigger, policy or index.
- **The live site gets a merge only after `CI passed` succeeds on that commit.** This is a
  Deployment Check in the Vercel project's settings, not in this repo. It finds the job by
  name, so renaming `CI passed` holds every deploy.
- **A failure on `main` opens or updates an issue**, "A release from main failed".
- **The repo is public, so its workflow logs are too.** Never print a key or a row of data,
  and never give a workflow the service key.

## Environment variables

Copy `.env.example` to `.env.local` and fill in:

- SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
- NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
- POWERSYNC_URL
- GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
- DO_DONE_USER_ID (for the MCP server)
- SUPABASE_JWT_SIGNING_KEY (for the hosted MCP endpoint, see *The hosted endpoint
  queries as the user*)

Mobile reads `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY` from
`apps/mobile/.env` — the same project under the names `lib/supabase.ts` reads.

## MCP server

One implementation (`packages/mcp-server`), two transports:

- **stdio** — `apps/mcp/dist/index.js`, registered in `~/.claude.json` for Claude
  Code.
- **Streamable HTTP** — `apps/web/src/app/api/mcp/route.ts`, deployed with the web
  app and added in Claude as a custom connector pointing at
  `https://<your-app>/api/mcp`.

The HTTP endpoint is stateless: it builds a fresh `createDoDoneServer()` per
request, bound to the authenticated user. That per-request construction is
required, not an optimisation — the tool registrars capture their user id when
they are constructed.

**Anything here that touches dates must say which date it means.** DoDone
schedules on `scheduled_date` and almost never sets `deadline_date`, so a client
that treats "dated" as "has a deadline" reports a full week as empty. Tools answer
date questions through `get_agenda`, emit every date with its relative reading,
and resolve "today" through the user's timezone rather than the process clock
(which is UTC when hosted). See `packages/mcp-server/CLAUDE.md` → Dates.

### The hosted endpoint queries as the user

**`/api/mcp` reads and writes Supabase as the signed-in user, so row-level
security applies.** It used to pass the service-role client, which skips those
policies, and one query without a `user_id` filter returned another account's
task.

After the route has checked the caller's OAuth token, `createUserScopedSupabase`
(`apps/web/src/lib/supabase/user-scoped.ts`) builds a client that sends the
publishable key plus a five-minute token naming that user. The route signs the
token itself with `SUPABASE_JWT_SIGNING_KEY`, because the caller has no Supabase
session.

- **The `user_id` filters in the API classes stay.** They are a second check, and
  the only one on the stdio server, which still uses the service role on the
  user's own machine.
- **The service role is still used where there is no user**: the OAuth store, the
  calendar worker and the Google webhook.
- **A missing or malformed key answers 500.** It does not fall back to the service
  role. A fallback would keep the endpoint working with row-level security off,
  and nothing would show it.
- **The signing key can impersonate any user.** Treat it like the service-role
  key: Vercel Production and a local `.env.local` only, never logged, never
  committed.
- **Supabase has to trust the key.** Generate one with `supabase gen signing-key
  --algorithm ES256`, import it as a standby key (Dashboard → Settings → JWT
  Keys), then click *Rotate keys*. A standby key is not trusted: its tokens are
  refused until it has been rotated in. After the rotation Auth signs user
  sessions with it too, and the old key stays trusted until someone revokes it.
- **Do not revoke the imported key while this endpoint uses it**, including after
  a later rotation moves it to *Previously used*. Put the new key in Vercel first.
- **If it leaks**, rotate to another key, put a new imported key in Vercel, and
  revoke the leaked one. Revoking ends every session that key signed.

Check a key before deploying it:
`node --no-warnings --env-file=apps/web/.env.local tools/check-mcp-signing-key.mjs`.

`pnpm --filter web test:mcp` runs the route against a throwaway local Supabase
built from `supabase/migrations`. It needs Docker and the Supabase CLI, and it is
the test that shows the policies hold when a filter is missing. It is not part of
`pnpm test`, and CI runs it in the
`Database tests` job.

### OAuth

Claude's custom-connector form accepts a URL and an optional OAuth client
id/secret, with nowhere to put a static token. So the web app is also an OAuth 2.1
authorization server:

```
/.well-known/oauth-protected-resource[/api/mcp]  RFC 9728 — discovery entry point
/.well-known/oauth-authorization-server          RFC 8414 — endpoint directory
/api/oauth/register                              RFC 7591 — dynamic client registration
/oauth/authorize                                 consent screen (needs a session)
/api/oauth/authorize                             records the consent decision
/api/oauth/token                                 code + refresh grants
/api/oauth/revoke                                RFC 7009
```

The implementation is in `apps/web/src/lib/oauth/` (`crypto.ts`, `store.ts`,
`config.ts`). State lives in the `oauth_*` tables, which have RLS enabled and no
policies, so only the service role can reach them.

Rules that must not be relaxed:

- **PKCE S256 is mandatory.** Clients are public, so this is what secures the code
  grant. "plain" is rejected.
- **Codes and tokens are stored only as SHA-256 hashes, and are single-use.**
  Redemption and refresh rotation are atomic conditional UPDATEs, not
  read-then-write.
- **Redirect URIs must match exactly**, with the RFC 8252 loopback-port exception
  for native clients. Never prefix-match.
- **A bad `client_id` or `redirect_uri` renders an error, never a redirect.**
  Redirecting to an unvalidated URI is how an authorization server becomes an open
  redirector.
- `MCP_BEARER_TOKEN` is an optional static fallback (scoped to `DO_DONE_USER_ID`)
  for Claude Code's `--header` flag. Unset it to require OAuth.

`APP_URL` pins the OAuth issuer and must be the URL clients actually reach. The
OAuth paths and `/api/mcp` are in `PUBLIC_PATHS` in `proxy-helper.ts` so the auth
proxy does not redirect them to `/login`. `/oauth/authorize` handles its own
session check so it can round-trip through `/login?next=…`.

> Hand-editing `claude_desktop_config.json` does not work on Claude Desktop
> v1.22209.3 — the app rewrites that file and strips `mcpServers`. Its Chat tab
> sees remote connectors only. Use the hosted endpoint for Chat, and the Claude
> Code tab for the local stdio server.

## Public routes (web)

Two routes work without a session. Both are listed in `PUBLIC_PATHS` in
`proxy-helper.ts`. `/` is matched **exactly** — every other entry there is a
`startsWith` test, and `"/"` is a prefix of everything.

| URL | What it is |
| --- | --- |
| `/` | The landing page: marketing plus the sign-in form. A signed-in visitor gets "Open DoDone" instead. It used to `redirect("/inbox")`, which made the app's front door a bare login form. |
| `/demo` | The whole app, running against an in-memory sandbox. |

### The demo sandbox

`tasks.user_id` is a foreign key onto `auth.users`, so anything database-backed
needs a real user per visitor. The options were one shared login that any
passer-by could wreck for everyone, or anonymous sign-ins — which are disabled on
the project and would create a row per crawler. The sandbox avoids both, needs no
environment variables, and works on every preview deploy. It also gives Claude a
way to drive the real UI, which the login wall made impossible.

- **`lib/demo/mode.ts` decides demo-ness from the URL**, not from a cookie or a
  context. `getClientTasksApi()` is called from deep inside components that know
  nothing about where they are mounted; the path is the one thing always available
  to them.
- **`lib/demo/api.ts` holds stand-ins for `TasksApi` / `ProjectsApi` /
  `UserPrefsApi` over a plain array.** They are not a fake `SupabaseClient`:
  faking the client would mean reimplementing PostgREST, `.or()` filter grammar
  and all, to arrive back at the same array operations. They reach callers through
  a cast, so nothing type-checks them at the call sites. `api.test.ts` sweeps both
  prototypes instead — a missing method is a runtime `undefined is not a function`
  that only ever fires in the demo.
- **The seam is `tasks-client.ts` / `projects-client.ts` /
  `user-prefs-client.ts`.** Every web mutation already went through those, so
  swapping the object is all it takes and no component knows it might be in a
  demo. Three components used to construct `new TasksApi(createClientSupabase(),
  …)` inline and now go through `getTasksApiFor(userId)` /
  `getProjectsApiFor(userId)`. A fourth doing that would silently bypass the demo.
- **`lib/demo/store.ts` is the database**: one immutable object, mirrored into
  **sessionStorage** so a link shared with a room full of people gives each of
  them their own copy, and re-seeded when its `seededFor` day goes stale.
  Replacing the whole object on every write stands in for the `router.refresh()`
  the real app relies on — a refresh here would re-run a server component that has
  nothing to say.
- **Demo screens render nothing until `useDemoData().ready`.** The seed is dated
  from the reader's calendar day and the server's day is UTC, so anything
  date-shaped rendered server-side would be a hydration mismatch.
- **`SidebarNav`, `SortableProjectList`, and `taskPath()` prefix their links with
  `/demo` when inside it**, derived from `usePathname()` rather than passed down. A
  bare `/today` would bounce the visitor to the login wall the demo exists to
  avoid. Settings is dropped from the demo nav (there is no account behind it), and
  `AppShell` takes `userEmail={null}` and `showGarden`: no account footer, but
  the garden column, which reads the sandbox's days worked (`DemoGardenApi`).

## `#` in a title: project first, tag otherwise

A `#token` is matched against the user's own project list, Todoist-style.
`#groceries` files the task into **Groceries** if that project exists, and becomes
a tag if it does not.

Precedence inside a token is fixed: `#xs`…`#xxl` (estimate) → `#p1`…`#p4`
(priority) → project → tag. So a project named "M" loses to the size code rather
than shadowing it.

Three pieces read the same text and **must agree**:

- `parseTaskInput` (`packages/task-engine`) parses a whole quick-add string at
  submit.
- `extractTitleShortcuts` (`packages/shared`) runs on every keystroke in the title
  fields.
- **Every "+ tag" control** — the two task editors and mobile's quick-add chip row
  — classifies the bare word it is handed.

All three take the project list as an *optional* argument and delegate the match
to `matchProject` in `packages/shared/src/project-match.ts`. Omit the list —
Storybook, the mobile widget root, any surface with no projects available — and
every token is a tag, exactly as before.

**The "+ tag" field is a `#token` without the `#`.** It classifies its word
through `classifyShortcutToken` on the same size → priority → project → tag
ladder. It used to store whatever was typed, so `#personal` in the title filed the
task into Personal while `personal` typed into the tag box two inches away created
a tag of the same word, and `p1` there created a tag literally named "p1". A
classification rule the user cannot see must behave the same everywhere it can be
reached, so it is a shared function rather than a comment.

- **Match on a normalised key** (lowercase, alphanumerics only). A token is `\w+`
  and can never contain a space, so without normalising both sides every
  multi-word project would be unreachable by typing. `#sideproject` and
  `#side_project` both reach "Side Project". A name that normalises to nothing
  (emoji only) matches nothing rather than everything.
- **The surfaces differ in where the match lands.** Mobile's absorber fills the
  Project *chip*, the same way it already fills Priority and Estimate. Web has no
  absorber in quick-add, so the match shows in `ParsedPreview`, which updates as
  the text changes, and the chip stays the explicit override — the same way typed
  `p1` has always behaved there.
- **A typed project beats the section's**, same as priority: adding inside "Work"
  and typing `#home` means Home. An explicit chip still beats both.
- **The parse needs a project list, so on web it reads `QuickAddProvider`**
  (`useQuickAdd` → `useQuickAddContext`) rather than a prop. That is why a project
  created inline from the quick-add modal is also registered with the provider —
  otherwise it could not be typed by name until the next page load.

`/name` resolves against the same list. Unmatched, it stays the bare name it
always was (`parsed.project`); only `parsed.project_id` ever reaches a task.

## Tags: listing them and filtering by one

**A tag is not a row anywhere.** `tasks.tags` is a bare `text[]` — no tag table, no
join table, no per-user registry. So "the user's tags" is a question only the task
list can answer, and a tag exists exactly as long as some task carries it.
Everything below follows from that.

`summarizeTags` in `packages/shared/src/tags.ts` is the single answer: rows in, one
`TagSummary { tag, task_count, open_count }` per distinct tag out, ordered by open
work then alphabetically. Web's index, mobile's, the demo sandbox, and the MCP tool
all call it, so a count cannot mean one thing on the phone and another on the
laptop.

| Surface | Where |
| --- | --- |
| Web | `/tags` (sidebar) → `/tags/<tag>`; every tag chip on a row links to the latter |
| Mobile | Projects tab → tag button, and Settings → Tags → `/tags/<tag>` |
| MCP | `list_tags`, plus a `tags` filter on `list_tasks` |

- **Matching is exact, including case.** `#Work` and `#work` are two tags — in the
  column, in `applyDisplay`'s tag filter, and in PostgREST's `overlaps`. Folding
  case in the index alone would make a card's count disagree with the list that
  card opens, and an index of counts must never do that. Normalising tags where
  they are *written* is a real change and a separate one.
- **Counts come from a sweep of the task rows, not from a loaded list.**
  `TasksApi.listTags()` selects two narrow columns with no `.range()` — the same
  shape and cost as `ProjectsApi.listWithCounts`. The per-view `availableTags` that
  feeds the Display menu's tag pills is a different thing and stays as it is: it
  can only see the slice on screen, which is right for narrowing the list in front
  of you and useless as an index of what exists.
- **`TasksApi.listByTag` uses `overlaps("tags", …)`** — the first caller of the
  `idx_tasks_tags` GIN index, which had been dead since it was created. Filtering a
  fetched page in the client would miss everything past the limit, which on a tag
  view is the entire point of the page.
- **A tag view is an ordinary list**, so web hands it to `TaskDisplayView` and the
  whole Display menu works. `viewKey` is the bare `"tag"`: one saved config for the
  surface, not one per tag, or the preference would reset every time a new tag was
  coined.
- **No quick-add on a tag view, on either platform.** Nothing in the composer seeds
  a *tag*, so a task typed there would be created without one and drop out of the
  list it was typed into — the bug the Today bar had before `contextFacets`.
- **A missing tag is not a 404.** "Never existed" and "nothing carries it any more"
  are the same state, so `/tags/<gone>` renders an empty view that explains itself.
  A link from a task someone just untagged has to land somewhere.
- **The tag chip is the one chip on a web row that navigates rather than edits.**
  Every other chip opens a popover in place, so this is a `Link` that stops the
  click reaching the row — otherwise the editor would open over the page it just
  navigated to. It shows its `#` now that it goes somewhere. **Mobile rows show no
  tags**: that row collapses everything into `rowSubline`'s single line of text by
  design (see *The task row*), and a tappable chip would be the first thing to
  break that.
- **Mobile's tag summary is its own query root** (`tagKeys`, not under `taskKeys`).
  The optimistic `setQueriesData<Task[]>` sweeps rewrite anything under
  `taskKeys.all`, and this cache holds `TagSummary[]`. `invalidateTasks()`
  invalidates it explicitly, since any write can move a count.
- **MCP can now read what it could already write.** `create_task` and `update_task`
  have always accepted `tags` while nothing could list or filter by them, so an
  agent could only guess at spellings. `search_tasks` still will not find a tag —
  tags are not in the `fts` vector — which is why `list_tags`' description says so.

## Linking to a task (web)

Every task has an address, and the editor keeps the address bar accurate:

| URL | What it is |
| --- | --- |
| `/task/<id>` | Canonical and context-free. What "Copy link" and each Google Calendar event hand out. A standalone page that opens the editor as it loads (`OpenTaskOnArrival`), since the details are what a link-follower came for. Closing it leaves the task's row. |
| `/inbox?task=<id>` | The editor, mirrored onto the view it was opened from. Written while the modal is up, so the address bar is always shareable and Back closes the modal. |

`OpenTaskProvider` (`apps/web/src/lib/open-task.tsx`) owns the single editor for
the whole authenticated app. It is mounted once in `(app)/layout.tsx`, not per row,
for two reasons: a link can open a task with no row on screen, and a task showing
in two lists still opens exactly once.

It writes the URL with the **native History API**, not `router.push`. A router
navigation would re-run the underlying list's server components on every row click
and change nothing — the list is already rendered, and the editor is a layer above
it. `popstate` keeps state and URL in agreement.

The arrival open adds no history entry (`open(task, { replace: true })`), so
Back leaves the page rather than closing an editor nobody asked for. It opens
once per task id, so the refresh after an edit does not reopen a closed editor.

**A row follows the status it is handed.** `TaskItem` keeps a local `completed`
flag so a tick paints at once, and it re-syncs from `task.status` when that
changes. It used to be set once, so a task completed in the editor still read as
open on any surface that keeps completed rows — the task page first among them.

`TaskItem` falls back to its own local modal state when the provider is absent
(Storybook, unit tests), which is why `useOpenTask()` returns null rather than
throwing.

The auth proxy carries the destination through sign-in (`?next=`), so a task link
handed to someone signed out survives the login round-trip. `safeNext` on the login
page stops that being an open redirector.

## Click feedback (web)

**Every route under `(app)` needs a `loading.tsx`.** This is required, not polish.
These routes are dynamic server components — auth comes from cookies, rows from
Supabase — so without a fallback Next.js skips prefetching them *and* blocks the
entire client-side transition until the server render lands. Clicking a sidebar
item changed nothing on screen for a second or two: not the rows, not even the
active pill, because `usePathname()` only updates once the navigation commits.
Nothing was producing feedback at all. The fallback is what lets the transition
commit on the click, and it enables partial prefetching, so most navigations then
land instantly.

Feedback has three layers, each covering what the one before it cannot:

1. **`active:` styling** on every sidebar row (`PRESS` in `sidebar-nav.tsx`). CSS
   only, so it fires on pointer-down, before React or the network. Note the
   explicit short duration: Tailwind's default 150ms is tuned for hover and reads
   as lag on a press. Project rows get the background but **not** the scale — they
   are also dnd-kit drag handles, and an inline `transform` cannot share the
   property with a utility class.
2. **The active pill moving**, the moment the transition commits — which the
   `loading.tsx` files make immediate.
3. **`NavPendingDot`** (`useLinkStatus`), only for when the shell has not
   prefetched and the click really is waiting on the network.

Layers 1 and 3, and the skeletons, start invisible and fade in after ~140ms
(`.dd-skeleton`, `.dd-link-pending` in `globals.css`), so a navigation faster than
that shows no placeholder rather than a flash. The skeletons carry the real page
title in the real type and the geometry of a real task row, so the destination is
readable on the first frame and the swap is a fill-in rather than a jump. That is
also why `PageSkeleton` takes `maxWidth` (`/calendar` is `max-w-7xl`, everything
else `max-w-3xl`).

**One CSS trap, already paid for: do not drive the pending dot with a fade-in
animation plus a pulse animation.** Two animations on `opacity` means the later one
wins outright, and a pulse whose `0%`/`100%` frames are implicit resolves them to
the *underlying* opacity — 0 here. The dot pulsed between invisible and almost
invisible. It is now one keyframe set whose first quarter is the fade-in.

`app-shell.test.tsx` mocks `next/link`, so that mock must export `useLinkStatus` or
every test in the file dies on the nav rows.

## A failed read must not render as an empty account (web)

**Every server page under `(app)` must tell "the read failed" apart from "there is
nothing here."** They used to be the same thing on screen.

`TasksApi` and `ProjectsApi` return `{ data, error }` and set `data` to `[]` when a
read fails. So a page that destructured `data` and dropped `error` rendered an
outage as an empty list, under its own empty-state copy: "No tasks in your inbox."
The detail pages were worse — `if (error || !task) notFound()` told the user a task
did not exist because a read had 401'd, on a link they had just been handed.

This shipped, and a Supabase incident then rejected every authenticated read with
`PGRST303 JWT issued at future`. The app reported a full account as empty for
hours, and it looked exactly like data loss.

- **`lib/read-result.ts` is the seam.** `read()` throws `ReadError` when a list read
  fails. `readRow()` is for `getById`, and returns `null` only when the row is
  genuinely absent.
- **`readRow` exists because `.single()` reports "no rows" as an error**
  (`PGRST116`, HTTP 406). Routing that through `read()` would turn every real 404
  into "could not load". Only that one code means absent; anything else, including
  an error with no code at all, is a failure.
- **The fix is in the web helper, not in the shared API.** Switching `getById` to
  `.maybeSingle()` would read better, but mobile's `task-queries.ts` and
  `list-queries.ts` branch on that `error`, and MCP reads it too.
- **`app/(app)/error.tsx` is the boundary**, so the shell and sidebar survive and
  the user can navigate away. Its copy says the data is still there, because the
  whole failure was that an outage read as deletion.
- **It takes `unstable_retry`, not `reset`.** This is Next 16. `reset` only
  re-renders what the boundary already has; `unstable_retry` re-fetches, which is
  the only useful thing to do when the fetch is what failed.
- **`requireServerApis()` redirects when there is no session** rather than handing
  back a null API. A signed-out visitor used to get the same empty lists a failed
  read did.
- **Calendar events are deliberately exempt.** `getDisplayEvents` is best-effort and
  returns `[]` — events are decoration on a page whose substance is the tasks, and a
  Google outage should not blank the list.
- **The boundary does not cover `(app)/layout.tsx`, and the layout must not
  throw.** Next's error file wraps its segment's page and everything nested
  below it, but *not* the layout in the same segment — errors bubble to the
  nearest boundary *above*, and there is none above `(app)`. (`global-error.js`
  is a different thing: it is for the root layout, and replaces `<html>`.)

  Adding a boundary above would be the wrong fix anyway. A throw in the layout
  takes the shell with it, so the user would lose the sidebar, the nav, *and*
  the tidy error card the page was rendering inside it — worse than the bug.

  So the layout reports instead of throwing. `projectsUnavailable` rides from
  `(app)/layout.tsx` through `AppShell` to `SidebarNav`, and the Projects
  section says "Couldn't load projects" in place. The shell keeps working; one
  section admits it is blind.

  - **The case this exists for is partial failure.** In a total outage the
    page's error card already explains the empty sidebar beside it. When only
    the layout's read fails you get a working task list next to an empty
    Projects section, and without this there is no explanation anywhere.
  - **Lists share that read and stay silent.** Two notices for one cause reads
    as two faults.
  - **The notice is `neutral-500`, not the `neutral-400` of the headings above
    it.** Those are uppercase labels you skim; this is a sentence you have to
    read, and 400 on the light sidebar is about 2.5:1. Measured: 4.54:1 light,
    6.94:1 dark.
  - **`hasPlaces` still swallows its error**, hiding the Places nav row when
    the locations read fails. Lower stakes — Settings links to Places
    unconditionally, so there is always a way in.

## Calendar events on mobile

Today and Upcoming show the user's Google Calendar events beside their tasks,
the same events the web views show. Today draws them in a "Today's schedule"
card above the list. Upcoming draws them under each day's section header.

**The phone cannot read Google itself.** That needs the refresh token and the
client secret, and neither leaves the server. So `lib/calendar-queries.ts` calls
the web app's `/api/calendar/events` route with the Supabase access token as a
Bearer header, and `apps/web/src/lib/calendar-events.ts` serves that route and
the web pages from one function.

- **The web app URL defaults to production.** `EXPO_PUBLIC_WEB_APP_URL` only
  overrides it, for pointing a build at a laptop or a preview deploy. It used to
  be required, and that was the whole failure: an `EXPO_PUBLIC_*` var has to
  reach the bundler, so every EAS build and every OTA bundle inherited whatever
  the EAS environment held, and where it held nothing the query was disabled and
  the phone showed no events at all. The host is already a constant of this
  project, pinned in `ios.associatedDomains` in the same `app.config.ts`.
- **The device timezone rides along as `?tz=`.** The screens bucket events by
  the device's local day, so the server has to resolve the window in that same
  zone. The stored web preference can differ, through travel or through never
  having been set.
- **`useLocalDay` is what keeps the window on the current day.** A query key
  built from `todayLocalISO()` at render freezes overnight, because the focus
  refetch re-runs the old key without re-rendering. The screen would go on
  asking for yesterday.
- **A failed fetch says so. An empty answer does not.** A disconnected calendar,
  "Show calendar events" switched off, and a Google outage all come back from
  that route as a successful empty list, and the screens render tasks-only for
  each, matching web. Only an HTTP failure reaches `isError`, and that is the
  one case `CalendarEventsNotice` draws a line for. Both used to produce the
  same `[]`, which is how a build that could not reach the web app read as a
  clear week.
- **That notice is one muted line under the title bar, not `ListError`.** The
  tasks loaded, so the screen keeps working and only the calendar part reports a
  problem. Same shape as the sidebar's "Couldn't load projects" on web. It has
  no Retry button: pull-to-refresh already refetches it, and a button there
  would sit above a list that is not the thing that failed.
- **Every route the phone calls must be in `PUBLIC_PATHS`** (`proxy-helper.ts`).
  The phone sends a Bearer token and no cookie, so the auth proxy redirects any
  other route to `/login`. `fetch` follows that redirect and gets the login
  page's HTML with a 200. `/api/calendar/events` and `/api/calendar/list` were
  missing, so the phone reported "couldn't load" on every launch. The routes
  check the token themselves through `authenticateRequest`.
- **Events are read-only here.** A row opens Google Calendar, which is where
  events are edited.

### Connecting, syncing and Find a time (mobile)

**The phone can now connect Google Calendar, manage the connection, and use
Find a time.** Settings → Google Calendar (`app/google-calendar.tsx`) connects,
picks the calendar synced tasks are added to, runs Sync now, shows when it last
synced, and disconnects. The task editor has a **Find a time** chip under its
calendar. All of these used to be web-only.

Every call goes through the web app with the Bearer token, the same way events
do (`lib/calendar-actions.ts`). `select`, `sync`, `disconnect` and
`suggest-slots` now authenticate through `authenticateRequest`, so they take a
cookie or a Bearer token, and they are in `PUBLIC_PATHS`. `disconnect` answers
a Bearer caller with JSON and a form post with the 303 web expects.

**Connecting from the phone keeps Google's one registered redirect URI.**
Google Cloud Console has only `/api/calendar/callback` registered, so the
phone's flow goes through that callback too:

1. The app posts to `/api/calendar/connect/app` with its Bearer token. The
   server signs an OAuth `state` holding the user id, a 10-minute expiry, the
   redirect URI and the SHA-256 of a random verifier. It returns the Google URL,
   the state and the verifier.
2. The app opens the URL with `expo-web-browser`'s `openAuthSessionAsync`.
   After consent, Google redirects to the web callback. The callback sees a
   phone state (`app1.` prefix), checks the signature and expiry, and redirects
   to `dodone://calendar/connected` with Google's code and the state.
3. The app checks the state is the one it started with, then posts the code,
   the state and the verifier to `/api/calendar/connect/app/finish` with its
   Bearer token. The server exchanges the code only if the state is valid, its
   user is the token's user, and the verifier's hash matches.

Why it is built this way:

- **The callback cannot exchange the code itself.** The in-app browser has no
  DoDone session, so the callback does not know whose connection it is. The
  signed state says so, but trusting it alone would let someone send a victim a
  link signed for their own account and receive the victim's calendar. The
  finish step closes that: the code lands on the victim's phone, and the
  victim's token names a different user than the state.
- **The access token never goes in a URL.** Only Google's code does, and it is
  useless without the client secret. The verifier comes back in a JSON body and
  stays in memory.
- **The redirect target is a constant** (`APP_RETURN_URL` in
  `apps/web/src/lib/calendar-app-connect.ts`). Nothing in the request chooses
  it, so the callback is not an open redirect. A web-started flow, whose state
  is a bare user id, behaves exactly as before.
- **The state is signed with a key derived from `GOOGLE_CLIENT_SECRET`**, so no
  new environment variable is needed.
- **The callback and the connect/app routes are in `PUBLIC_PATHS`.** The
  callback still checks for a cookie session itself on a web-started flow.
- **`+native-intent.tsx` ignores `dodone://calendar/connected`.** The auth
  session already receives that URL. On Android the OS also hands it to the
  running app, and without this the router would open a screen that does not
  exist.
- `saveCalendarConnection` (`apps/web/src/lib/calendar-connection.ts`) stores
  the tokens and queues the first push for both the web callback and the phone's
  finish route.

**`expo-web-browser` was already in the native build** (a dependency since the
app was scaffolded), so connecting ships over OTA. It is still required lazily
inside `connectGoogleCalendar`, so screens that import the module for other
calls do not load it.

**Find a time** is the web's `schedule-button.tsx` on the phone
(`components/FindTimeSheet.tsx`). It shows up to three free slots from
`/api/calendar/suggest-slots`, which counts Google events when connected and
the user's own timed tasks either way.

- **Each slot now carries its wall-clock `date` and `time` in the user's
  timezone.** A task stores its scheduled day and time as wall-clock values in
  that zone, and the server computes slots in that zone too. The phone applies
  those fields as they are (`slotSchedule` in `lib/find-a-time.ts`). For an
  older server without them, it reads `start` in the device's zone, which is
  what web does.
- **A picked slot goes through the editor's `setField`**, not `updateTask`. The
  editor's autosave holds the row as it last saw it, and a separate write would
  race it. It sets the day, the time and the estimate, because the slot was
  sized for that estimate (30 minutes when the task had none).
- **The editor sends its current estimate**, which may not be saved yet, so the
  slots match what the editor shows.

**What has been checked, and what has not.** Node tests cover the state
signing and checking, the return-URL reading and the slot handling. The routes
and the callback's redirects were exercised against a local web app. The
screens have not been looked at on a simulator or a device: the simulator's app
was signed out, and they were merged on typecheck alone. The real Google
consent and code exchange have not run end to end either: Google only
redirects to the registered callback, which is production (or port 3000
locally), and production only had these routes after merge. Android's handling
of the return URL has not been seen on a device.

## Cold start (mobile)

**"Nothing scheduled today" is an answer, and the app must not give it before it
has one.** The mobile query cache is in memory, so every launch began with
`data === undefined` on every list, and every screen rendered its empty state into
that gap. The app opened by telling the user their day was clear, then filled in a
moment later. Web never had this problem: its pages are async server components, so
the rows arrive with the HTML.

Three pieces, all under `apps/mobile`:

- **`lib/query-persist.ts`** writes the query cache to AsyncStorage, restored by
  `PersistQueryClientProvider` in `app/_layout.tsx`. Launch opens on the rows the
  user last saw, refreshed underneath. A snapshot older than `CACHE_MAX_AGE_MS`
  (24h) is dropped rather than shown. **`gcTime` in `query-client.ts` is the same
  24h and must stay in step** — otherwise a restored list for a tab the user has not
  opened is garbage-collected before it is ever observed, and the next write-out
  persists the cache without it.
- **A list whose last refetch failed stays in the snapshot** (`hasRowsToKeep`), until
  its rows are 24h old. Offline every refetch fails, and ticking a task off causes
  one. Only successful queries used to be saved, so the next offline launch said
  "Couldn't load your tasks".
- **A persisted query's data must survive `JSON.stringify`.** The snapshot is
  written as JSON, which has no representation for a Map or a Set — both come
  back as `{}`. That is not stale data, it is data of the wrong *type*, and
  every screen here copes with the first and none with the second.
  `useListCounts` caches a Map: restored from a snapshot it arrived as a plain
  object, the first row of the Lists screen called `.get` on it, and the whole
  app went to the error boundary — on every cold start, for anyone with a list.
  `UNPERSISTED_KEY_PREFIXES` keeps such a query out of the snapshot entirely, so
  it refetches on launch and draws a skeleton, which is what the screens are
  built for. `useAisleMemory` and `useSuggestionIndex` cache Maps too. **Caching
  a Map is still allowed; it just will not be persisted, and its key must be in
  that list.** The filter goes by key rather than by walking the data, because
  `dehydrate` asks it of every query on every save, and a walk was a pass over
  every cached task. `query-persist-keys.test.ts` scans `lib/` and fails when a
  Map-holding query is missing from the list; `holdsMapOrSet` is a shallow
  backstop that never walks an array. `CACHE_KEY` is `v2` because the old
  snapshots already hold the broken shape and cannot be repaired by a reader.
- **The snapshot is saved once the cache goes quiet**, not on every cache event.
  TanStack's `PersistQueryClientProvider` dehydrates the whole cache on each
  event, and one write produces dozens; the persister's throttle only spaced out
  the write. `lib/query-persist-provider.tsx` is that provider with the save
  swapped for `subscribeDebouncedPersist` (`lib/persist-scheduler.ts`): 1.5s of
  quiet, never more than 10s behind, and flushed when the app goes to the
  background, since a backgrounded app can be killed without warning. The
  restore, `IsRestoringProvider` and the owner check are TanStack's and
  unchanged.
- **`lib/list-load-state.ts`** decides skeleton vs. empty vs. error, once, for every
  list screen. `hasData` is `data !== undefined`, **not** `length > 0`: a restored
  empty list is a real answer and gets the empty state, while a cache that has never
  held one gets the skeleton. It is a plain function over a plain input because
  `apps/mobile` has no renderer to test a hook with.
- **`components/ListPlaceholder.tsx`** draws it: `ListSkeleton`, an `UpdatingBar`
  that delays itself ~350ms (focus and invalidation refetch often, so a bar
  bound straight to `isFetching` strobes), and `ListError`, without
  which an offline first launch pulses a skeleton forever.
- **`lib/section-rows.ts`** answers the last question in that chain: is this list
  empty? That is a question about tasks, not about rows. Every section flattens to a
  header row, and `applyDisplay` emits sections that hold nothing: the "none"
  grouping always emits one, and a status grouping emits a column per status so
  there is somewhere to drag a task to. So `data` is never empty on a list with no
  tasks, `DraggableFlatList`'s own `data.length === 0` test never fires, and
  `ListEmptyComponent` never renders. An empty Inbox therefore drew nothing at all —
  no rows, and no "Inbox is empty" either, since its one row was the "none" group's
  8px spacer header. `SectionedDraggableList` decides it with `hasTaskRows` and hands
  the list no rows when the caller gave it a `ListEmptyComponent` to show instead. A
  caller that passes none keeps its headers, which is why All, Today's grouped branch
  and Upcoming's grouped branch now pass one.

**The bar stays down for the refetch that follows a local write.** The
optimistic patch already drew the change, so a bar over it said "something might
change" about a list that just had. `invalidateTasks()` stamps the time
(`lib/local-write.ts`), and a fetch starting within 1.5s of it is a reconcile.
Pull-to-refresh and the focus refetch go through `refetch()`, so they still get
the bar. It fades out rather than vanishing mid-sweep. The skeleton is drawn in
the real list's shape and fades out over the rows that replace it.

**That bar is the only signal a background refresh gets.** `RefreshControl`'s
spinner belongs to the *gesture*, so every list drives it from `usePullToRefresh`
(`lib/query-client.ts`) rather than from the query's `isRefetching`. The
obvious-looking `refreshing={isRefetching}` hits the same trap: when
`useRefreshOnFocus` still refetched on every tab switch, the platform drew its
pull-to-refresh circle — a control the user is meant to have *dragged* into view —
unprompted at the top of every list on every tap of the tab bar.

**A focus refetches only a list older than ten seconds**, and never on the mount's
own focus. `useRefreshOnFocus` used to call `refetch()` on every focus, and
`refetch()` cancels a fetch in flight by default, so it cancelled the mount fetch
(two requests per list on a cold start) and the fetch `app/quick-add.tsx` starts
before closing (the new task arrived a round trip late). The rule is
`shouldRefetchOnFocus` in `lib/focus-refresh.ts`, and the refetch passes
`cancelRefetch: false`.

**A screen off view does not refetch.** Tab screens and screens under the top of a
stack stay mounted, so a tick on Today used to refetch and re-render All, Inbox,
Lists and any open project. Their list queries pass `subscribed: useScreenActive()`
(`lib/screen-activity.ts`): off view they go inactive, an invalidate marks them
stale, and they refetch when the screen comes back. Their caches still take every
optimistic patch and are still persisted. A screen under the quick-add composer or
the deep-linked task editor counts as on view, because both are transparent modals
drawn over the list, and the composer relies on the list beneath it refetching
while it is up. Callers that are not screens, like the Tasks tab badge, pass
nothing and stay subscribed.

**The cache is restored only for the account that wrote it**, and that check lives
*inside* `restoreClient`, not in the auth listener. Restore and the auth event
resolve independently, so clearing after the fact is a race the previous user's rows
can win.

### Starting offline with an expired token

**The stored session says who is signed in, not `supabase.auth.getSession()`.**
An access token lasts an hour. Starting the app with no network after that, auth-js
tries to refresh the token, gives up after about 25 seconds, and answers null: the
same answer it gives for someone signed out. The app used to show the login screen
and delete the saved lists. Now it opens on them.

| Piece | Where |
| --- | --- |
| The rules: what each auth event means for who is signed in | `lib/account.ts` (pure) |
| The live value, `ready()` and `useAccount()` | `lib/account-store.ts` |
| Signing out, with or without a network | `lib/sign-out.ts` |
| What a request does without a token | `lib/signed-in-fetch.ts` |

- **The stored session is what tells the two nulls apart.** auth-js deletes it on
  a sign-out or a refused refresh token, and sends `SIGNED_OUT`. It keeps it when
  only the network failed. So the account is read from storage at launch, and after
  that only `SIGNED_OUT` signs the person out.
- **To ask who is signed in, read `accountStore`.** Call `getSession()` only for a
  token to send. `accountStore.ready()` never waits for the network.
- **`useAuth()` has `live` beside `session`.** `session` is null only when signed
  out, so effects that clear something test that. `live` says the token is good, so
  effects that read or write the server wait for it, and run when it arrives.
- **Queries are paused until the token is refreshed** (`onlineManager`, set in
  `query-persist.ts`). Paused, a list shows its saved rows and no progress bar. A
  list with nothing saved shows its error and retry (`isStuck` in
  `list-load-state.ts`).
- **Other requests fail at once while the token cannot be refreshed.** supabase-js
  asks auth-js for a token before each one, and auth-js answers one caller at a time
  after up to 25 seconds of retrying. Adding one task is several requests, so
  quick-add spun for over two minutes. `failFastGetSession` answers "no token"
  from the first refresh that gets no answer until one succeeds, including to
  callers that were already waiting. auth-js goes on
  refreshing on its own timer, so after the network is back it can take up to about
  30 seconds before requests go out again.
- **An app left open offline goes `offline` too, once its token has run out.**
  auth-js sends no event for a refresh that failed on the network, so the sign is a
  refresh request that gets no answer (`accountAfterUnreachableRefresh`). It counts
  only when the token has really expired. auth-js starts refreshing 90 seconds
  before that, and the server accepts the token until then. A 502, 503 or 504
  counts as no answer, as it does in auth-js. The next failed refresh comes within
  about 40 seconds of the expiry. A request made in those last 90 seconds can still
  wait until then.
- **So `live` can turn false while the app is open, and an effect must not clear
  anything because of it.** The garden and the completion streak are cleared by
  effects that depend on `userId` alone.
- **Going offline releases the pull-to-refresh spinner** (`settledOrOffline`). A
  paused refetch does not settle until the token is refreshed.
- **No data request goes out as an anonymous visitor while someone is signed in.**
  With no token supabase-js sends the public key instead. The database then answers
  a read with an empty list and no error, which would replace the saved rows, and a
  write with "no such row". `guardedFetch` answers such a request itself with the
  database's own expired-token error, PGRST301.
- **Signing out works offline.** auth-js tells the server first and keeps the
  session when that fails. `signOut()` deletes it anyway. The refresh token stays
  valid on the server, but this phone no longer has it.
- **Changing accounts deletes the saved lists before the owner marker changes.**
  The account is known before the restore runs, so a marker changed first would let
  the previous account's rows through.
- **The saved lists still expire after 24 hours** (`CACHE_MAX_AGE_MS`). Offline for
  longer than that, the app opens signed in with nothing to show.
- **A home-screen widget the launcher redraws in this state still shows the sign-in
  prompt.** The app's own refresh leaves the widgets as they were.

Seen on the iOS simulator against a local stand-in for Supabase: the offline start,
the token refresh when the server came back, a refused refresh token, a change of
account and an offline sign-out. Not seen on Android.

The token running out while the app is open was seen on the iOS simulator too, on a
network that accepts connections and never answers. The account went offline 4 to 7
seconds after the expiry. The tasks and the garden stayed, a pull-to-refresh started
just before let go, and quick-add failed at once (it is queued now). Five seconds after the network came
back the lists were read again and the task could be added. Not seen on Android.

## Rows that arrive (mobile)

**A row that appears because of something the user did opens up; it does not
appear at full height.** Rows already animated on the way out. On the way in
they popped in a round trip later and pushed the list down in one frame: an
undone completion, a task from quick-add, the next task promoted into Focus, a
shopping item moving into or out of Got it, a section opened.

- **`useRowExit` has an arrive mode.** The row mounts clamped to zero height
  and opens over `ROW_ARRIVE_MS`, which is the completion's own collapse time.
  `depart()` is the same fold without the hold or the sideways travel, for a
  row leaving without anything having happened to the task.
- **The row's height is read from a view inside the shell**, not from the
  shell. An arriving shell is zero high when it first lays out. The content
  inside it keeps its natural height only because the shell wears
  `CLAMPED_SHELL`, which is `overflow: 'scroll'`. Both values crop the same, but
  under `hidden` the layout engine offers the content the clamped height, so it
  measured 0, had nothing to open towards, and popped in after 260ms. Every
  arrival did that until this was found.
- **Only rows a write marked arrive** (`lib/row-arrival.ts`). A row cannot tell
  a write from a virtualized remount, so the write paths mark the ids and a row
  asks once as it mounts. The mark lasts 8s until the first mount (a quick-add
  waits on a refetch), then 600ms, so two mounted lists showing the same task
  both open and scrolling back to it later does nothing.
- **Undoing a completion or a delete puts the row back in the cache.**
  `toggleComplete` and `deleteTask` remember the lists a task was dropped from,
  for twice the undo window, and the undo reinserts it where it was before the
  write goes out. The row it was undone from had already unmounted, so before
  this nothing could animate it.
- **Section changes keep ghosts** (`lib/section-transitions.ts`). A row that
  leaves the data is gone on the next render, so folding it shut means drawing
  it for the length of the fold. That covers a section collapsing, a task moving
  between Today's sections, and the header of a group whose last
  task left on a list with `hideEmptyGroups`. Any other config change (a
  regroup, a filter) snaps.
- **Today keys rows by section** (`rowKey` takes the section now), so a task
  promoted into Focus mounts fresh and opens there while its old row folds
  below the header. The two heights add up to one row throughout, so the rows
  under both stay still. A task the user dragged across is left alone.
- **Today's list stays mounted when the day empties.** It used to be swapped for
  a separate empty view in one frame, list and headers and all. The message is
  its `ListEmptyComponent`, passed only when the day is really empty, and fades
  in.
- **`draggable-flatlist`'s own layout animations are not used.**
  `enableLayoutAnimationExperimental` reads `global.LayoutAnimationRepository`,
  which Reanimated 4 does not have, so it would throw on the UI thread.
  `itemEnteringAnimation` plays on every cell mount, scroll-backs included.
- **A picked-up row lifts** (`RowLift`): a 2% scale and a shadow on the
  library's spring, in place of the grey tint it swapped to in one frame.
  Reduce motion keeps the tint.

Reduce motion turns all of it off: rows arrive and leave with the data.

**Seen on the Android emulator**, frame by frame: undoing a completion, and folding
a section shut and open. The other arrivals have not been watched, and none of it
has been seen on a phone.

## Dragging a row (mobile)

**A long press starts a drag, and there is no handle.** A row can be asked to do
three things and has one body to ask with. Reordering is the one that *must* be a
hold: `DraggableFlatList` needs the finger still down when `drag()` is called, so
it cannot be a tap. Multi-select used to own the hold, which is why every row
carried a `reorder-three` grab handle — dragging had to live somewhere else, and
that somewhere was ~36px of horizontal space on every row of every list, spent
permanently on the rarer of the two actions. The handle is gone and the hold
reorders, matching the projects list, which has long-pressed to reorder since it
was written.

Multi-select is now an explicit mode, armed from **`ListActionsMenu`** — the ⋯
button in each list's top bar — and left with Done on the bulk bar. That is the
right trade for a mode: it is asked for rather than fallen into, and the gesture it
used to occupy was one the finger reached for constantly while trying to move a
task.

- **`lib/row-gesture.ts` holds the rule as two pure functions**, tested in node like
  the rest of `lib/` (there is no renderer here). `rowLongPressAction` returns
  `'drag'` only on a list that can reorder and only while selection is *not* armed:
  a row in selection mode is a target and nothing else, since a drop would rewrite
  the task the user is in the middle of picking. That is the same reason the swipe
  panels are disabled there.
- **`onLongPress` is `undefined`, not a no-op, when there is nothing to hold for.** A
  `Pressable` carrying an `onLongPress` swallows the press that would otherwise have
  fired `onPress`, so a list that cannot reorder (search, Completed) would eat a slow
  tap.
- **A row put down where it was picked up writes nothing.** The library reports that
  as a drop with `from === to`, which used to reach the reorder branch: a write
  restating the order on every long press, and on a view sorted by anything other
  than manual, a switch to manual sort for holding a row. `resolveDrop` in
  `lib/section-rows.ts` reads it as `hold` (never moved) or `none` (moved and came
  back). A list can give `hold` a meaning through `onHold`; only a shopping list does.
- **`isActive` on `TaskSelectionValue` is its own flag**, no longer
  `selectedIds.size > 0`. The menu arms the mode with nothing picked yet, and under
  the old derivation that state was indistinguishable from "not selecting" — the rows
  would not have become targets and the first tap would have opened the editor.
- **`BulkActionBar` appears with the mode, not with the first selection**, since it is
  both the confirmation that the ⋯ item was heard and the only way out. Its five
  buttons are withheld until something is picked; a row of controls that would act on
  nothing invites a tap that does nothing.
- **The menu opens as a bottom sheet**, like every other menu in the app. An anchored
  popover would have to know the height of two different kinds of header, and the
  sheet lands under the thumb.
- **A menu row that opens another modal has to wait for this one to go.** On iOS a
  `Modal` presented while another is still dismissing never appears — no error, the
  row simply does nothing. Every action here navigated, so nothing hit it until
  "Edit project" tried to open a sheet and did nothing at all. `ListActionsMenu`
  holds the action and runs it from the modal's `onDismiss`, which is iOS-only, so
  Android still runs it inline rather than waiting for a callback that never fires.
  That rule is `useRunAfterDismiss` now; see *Bottom sheets (mobile)*.
- **The bulk bar slides up with the mode and down when it ends**, and grows by its
  button row when the first task is picked. Its sheets are rendered outside the bar:
  picking an option ends selection in the same tick as it closes the sheet, and the
  sheet has to stay mounted to slide away. Android's back button ends the mode.
- **The bar's top row is as tall as the tab bar's**, so the tab icons no longer show
  above it, and "Done" fills that height. The plus button goes away while the mode is
  on, because the bar covered the lower half of it.
- **Every bulk action can be undone** (*Undo for reschedules and bulk actions*).
- **The Move sheet ticks a project only when every selected task is in it**
  (`sharedProjectId`). A mixed selection ticks nothing. "No project" used to be ticked
  whatever was selected.

The cost is discoverability: nothing on the row now says it can be dragged. That is
already true of the projects list, and the alternative was a permanent visual cost on
every row for a hint each user needs once.

**The query cache has to agree with the finger before the write goes out, not
after.** `SectionedDraggableList` keeps a local copy of the order so a drop lands
instantly, but it re-seeds that copy from `sections` — that is, from the cache — on
any change to any task in view. So while the cache holds the pre-drag order, the list
is one cache write away from re-laying itself out into it and back.

A cross-section move used to guarantee exactly that. It was
`updateTask(id, patch).then(() => reorderTasks(ids))`: two writes, each with its own
optimistic patch and its own `invalidateTasks()`, and only the second one carried the
order. The first patch landed a cache that agreed the task had moved section but still
carried its old `sort_order` — the only thing that decides a row's place *within* a
section (`TasksApi.list` orders by it alone, and `generateFocusList` breaks ties by
it). So the row appeared in the wrong slot, the list re-rendered around it, then did it
twice more as the two refetches came back. Three full re-layouts in about a second,
which is what read as the whole screen flashing.

- **`moveTask(id, input, orderedIds)`** in `lib/task-queries.ts` is the one door for a
  drag that both re-files a task and re-orders its destination: one optimistic apply of
  *both* halves, both writes, one invalidate. All four cross-section drag handlers
  (Today, Upcoming, and both branches of `GroupedTaskList`) go through it.
- **`reorderTasks` patches the cache too**, via `patchCachedOrder`: the moved task
  takes a provisional key between its neighbours and every list is re-sorted. That
  reproduces what the refetch will return, so the reconcile is a no-op rather than
  a second opinion. A drop writes the moved task alone (see *Task order*), so there
  is no section-wide stamp for the cache to wait on.

`lib/task-move.test.ts` asserts on the cache *mid-flight*, with the writes held open,
because the settled state was never the problem.

The other half of a drag's aftermath is the refresh spinner, covered one section up:
every one of these invalidates used to drop `RefreshControl`'s circle over the list,
landing it on the row the finger had just released.

**A drop remounts the rows it shifted.** While a row is dragged, the library moves the
rows it passes with a transform. After the drop it keeps each row's transform until that
row reports its new layout. On Android that report comes a few frames after the new order
is drawn, so every shifted row was drawn one row away from its new place, then jumped
back. That was the flash after a drop, and the moment a slot showed another task's title.

- `SectionedDraggableList` adds a count to the list key of each shifted row, so the
  render that draws the new order draws those rows as new views with no transform.
  `rowsToRemount` in `lib/section-rows.ts` picks the rows.
- **Only rows on screen are remounted**, read from the list's viewability reports. A new
  key throws away the size the list measured for that row, and the list estimates the
  rows it has not drawn from those sizes.
- **The count stays with the row**, so the cache's copy of the same rows, arriving a
  moment later, keeps the same keys and remounts nothing.
- A refused drop (`onMove` returning `false`) needs this too. The rows go back to places
  whose layout never changed, so no `onLayout` would ever clear their transforms.
- **Every mounted row takes part in a drag.** The library only shifts rows inside
  the range React Native last reported as visible, and that report stops at the first
  row with no height. A completed row has none for a moment as it collapses, so after
  ticking a task off the range covered only the rows above it until the next scroll:
  a dragged row passed the rows below without them making room, and dropped back where
  it started. `SectionedDraggableList` sets the range to every row when a drag begins,
  through the library's `onAnimValInit`. Seen on the iOS simulator, before and after.
- **A sorted view switches to manual sort on the drop**, not when the write returns
  (`makeManual` in `GroupedTaskList`). Switching after the write showed the new order
  sorted by the old field for a round trip, so the row went back to its sorted place and
  then jumped to where it was dropped. A failed write puts the old sort back.
- **Not yet seen on a device.** Typecheck and the node tests pass.

### Every optimistic sweep goes through `patchTaskLists`

**Not every cache under `taskKeys.all` holds a `Task[]`.** `useParentTask` caches a
*single* task under `taskKeys.detail(id)` — the "↳ parent" breadcrumb on a subtask row
— and `{ queryKey: taskKeys.all }` matches it by prefix. Every optimistic updater in
`lib/task-queries.ts` is array-shaped (`old.map`, `old.filter`, `.sort`), so all of
them met it with `is not a function`.

That throw leaves no trace. It comes out of `setQueriesData` synchronously — before the
`try` that owns the write and before the `finally` that invalidates — and every caller
swallows the rejection. `setQueriesData` walks the cache in insertion order, so the
lists it reached first kept their optimistic patch. The row left its list, nothing was
ever sent, and the task was still sitting where it started when the next screen was
opened. One subtask row anywhere on screen was enough, and the detail cache then
outlived it (`gcTime` is 24h, and it is persisted), so swipe-to-Tomorrow, delete and
every bulk action stayed dead for the rest of the session.

- **`patchTaskLists(updater, scope?)` is the one door**, and it skips anything that is
  not an array; `cachedTaskLists()` is the read side. A guard rather than a narrower key
  filter, because the invariant is one any future query can break again just by caching
  a task on its own.
- **`taskKeys.detail` is named beside the list keys** so the exception is visible next
  to the rule it breaks, instead of spelled out inline at the hook.
- **A skipped cache is reconciled by `invalidateTasks()`** like everything else, so the
  breadcrumb still follows a renamed parent.
- **The swipe panel's Today / Tomorrow now reports a failed write.** The row leaving the
  list is the entire feedback that gesture gives, so a silent `.catch(() => {})` there
  made a reschedule that sent nothing look exactly like one that worked.
  `lib/task-cache-shape.test.ts` is the regression, and it asserts the *write went out*,
  not just the settled cache.

## One write re-renders one row (mobile)

**A tick, a swipe or an edit must re-render only the rows it changed.** It used to
re-render every row in every mounted list, on the JS thread, and with All, Today and
Upcoming mounted at once that backlog showed up as late taps and blank cells while
scrolling. Most of it is identity: a cell is skipped only when everything it is handed
is the same object as last time.

- **`flattenReusing` keeps unchanged rows** (`lib/section-rows.ts`). TanStack's
  structural sharing keeps an unchanged task at the same reference, so a row is reused
  when its task, key and section are. A field edit still makes a new row, because the
  edited task is a new object. This replaced a `JSON.stringify` of every task on every
  render, plus an effect that copied the rows into state and rendered twice.
- **`renderItem` and every renderer handed to the list keep their identity.** The drag
  library memoises each cell on `renderItem` and the row. So the views read what their
  header renderers need (config, counts, events) through refs, and a header still
  redraws because its section is a new object whenever its count or state changes.
- **Counts a row reads at the tap are getters**, not numbers. See *When the sparks
  fire*.
- **The views use `useProjects()`**, not `useProjectsWithCounts()`, for names and
  colours. The counts change on every tick, which handed `applyDisplay` a new project
  list and rebuilt every section.
- **`SectionedDraggableList` and `GroupedTaskList` are `React.memo`**, so the views
  memoise their `refreshControl` and empty states rather than building them inline.
- **`windowSize` is 9**, not the default 21, which kept about 250 rows mounted on All.
- **`StruckText` keeps its line rects in a ref** until the row is struck, and reveals
  the rule by two opposing `translateX` transforms rather than an animated `width`.
  The reveal is the same left-to-right sweep per line. A `scaleX` would be cheaper but
  stretches every rule from one origin, so short lines would finish late.
- **Not yet seen on a device.** Typecheck, the node tests and a full Metro bundle pass.

### What a row costs to mount (mobile)

**An idle row carries no animation it is not running.** Scrolling a list mounts rows
all the time, and every animated style, shared value and gesture a row creates is paid
for on the JS thread as it scrolls into view. Measured on a Release build of the iOS
simulator, scrolling All mounted about 120 rows, and these were the costs (in CPU
instructions, which repeat to within about 2% between runs):

| Part of the row | Share of the scroll's work, before |
| --- | --- |
| gesture-handler's `ReanimatedSwipeable` | 40% (its hidden buttons alone were 18%) |
| The exit animation hook | 11% |
| The strike-through | 4% |

So:

- **`SwipeRow` replaces `ReanimatedSwipeable`** (`components/SwipeRow.tsx`). An idle row
  has one pan gesture and one animated style. The buttons behind it are mounted when a
  swipe first uncovers them, and go once the row is home. Their widths are passed in,
  because measuring them would mean mounting them. See *Swiping a task row*.
- **The check, the halo and the burst mount when they play** (`CompletionMarks.tsx`,
  `CompletionSpark.tsx`). A row that was done when it appeared draws a plain tick.
- **The strike-through's animation mounts with the rule** (`StrikeRule` in
  `StruckText.tsx`), the first time the row is struck.
- **Only a subtask subscribes to its parent's query** (`ParentCrumb` in `TaskItem.tsx`).

These changes took the same scroll from 36.7 to 22.2 billion instructions, and the JS
thread from about 1.8s blocked to about 0.6s. Both figures, and the table, were
measured with the Reanimated patch described below, which was later removed.

### An idle animated view costs work on every frame

**A view in a list row returns no animated style until it first moves.**
Reanimated keeps a list of every view that has ever returned one, and it does not
take an identity style such as `translateX: 0` as nothing. That whole list is
used again, changed or not, in two places:

- **On every scroll event during a fling on Android**, on the main thread.
  `getPendingUpdates` in Reanimated 4.1.7 returns every view on the list, not the
  ones that changed.
- **On every React Native commit**, on the JS thread. On Android a scroll is a
  commit per frame, because the scroll offset is kept in the view tree.

Each idle row had five of these views and well over a hundred rows are mounted,
so a list of still rows took most of the main thread while it scrolled. The views
were the drag library's cell, the lift, the exit, the swipe and the ring.

There are two ways to stay off the list, and a row uses both:

- **Build the animation on first use.** `RowExitMotion`, `LiftMotion` and the
  drag library's `CellMotion` draw nothing. They hold the shared values and the
  animated style, and hand the style up to the row in a layout effect. The row
  mounts one the first time it needs it. This also saves the setup for every row
  that scrolls into view. Use it when JS starts the animation.
- **Return `{}` until it first moves**, with a `moved` flag that then stays true
  (`SwipeRow`, `FoldAway`, `usePopOnChange`, `TimelineTaskBlock`). Use it when a
  gesture starts the animation, since a round trip to JS would be late.

Both are sticky. A view that has moved goes on returning its style, identity
included, so it gets the repeat updates the next section says Android needs.

`lib/idle-rows.test.ts` reads the source and fails when a row gains an animated
style that is there while idle. Nothing on screen looks wrong when that happens.

**The drag library is patched** (`patches/react-native-draggable-flatlist@4.0.3.patch`).
It is JavaScript only, so the Gradle problem below does not apply to it. Besides
`CellMotion`, the patch does two things:

- **A cell re-renders only when its row does.** The list re-renders every mounted
  cell each time it mounts a few more, with a new `children` element, so the
  library's own memo never skipped one.
- **The scroll offset is reported to JS once per frame**, not twice, and not at
  all when nobody listens.

Two smaller costs went at the same time. Rows share one subscription to the
project list (`useProjectById`) instead of an observer each, and day labels share
their formatters (`formatCalendarDay`), since `toLocaleDateString` builds one per
call and that takes most of a millisecond on Android.

Measured by flinging All with 300 tasks, 16 flings in about 12 seconds, on a
release build on the Android emulator. Three runs of each build, alternating, on
a quiet Mac:

| | Before | After |
| --- | --- | --- |
| Main thread, CPU time | 4.9 to 5.7s | 1.1 to 1.8s |
| JS thread, CPU time | 7.9 to 8.3s | 3.3 to 4.6s |
| Median frame | 26 to 28ms | 17 to 22ms |
| Frames Android counts as janky | 4 to 9% | under 1% |

Scrolling has not been tried on a real phone, or on iOS. On iOS the scroll itself
does not commit every frame, so the gain there should be smaller.

### Do not make Reanimated skip unchanged transforms

Reanimated compares `transform` by reference. A style worklet returns a new array every
time it runs, so every animated view counts as changed when it mounts, and is re-applied
on every React Native commit after that. It looks like waste, and a patch to compare by
value did make scrolling cheaper. **It also left the quick-add card stuck behind the
keyboard on Android, so it was removed.**

Reanimated can lose an update that lands while React Native is committing. When the
keyboard finishes opening, the style runs once more with the same numbers and is sent
again, and that repeat is what puts the lost one right. Comparing by value dropped the
repeat. On the emulator the card was stuck in 3 of 56 openings with the patch, and in
none of 120 without it. Any transform driven by a shared value can lose its last update
the same way.

The safe way to cut that cost is fewer animated views per row, which is what the section
above does.

If a package with native code ever needs patching, do not use pnpm's
`patchedDependencies`. It names the package's folder `..._patch_hash=<hash>`, and the
Android build stops on the `=` with "no such option". iOS, the typecheck and the Metro
bundles all pass, so only a Gradle build shows it.

## The tab bar minimizes as you scroll (mobile)

Scrolling down a list shrinks the bottom tab bar: the labels fade, the icons
scale to 80%, and the row goes from 50pt to 30pt. Scrolling up restores it. All
four tabs stay in place and stay tappable the whole time.

**A hand-written bar has to draw everything the default one did.**
`tabBarBadge` is the one that bit: the Tasks tab's inbox count is set in
`app/(tabs)/_layout.tsx` and would simply never have appeared. It renders
inside the scaling wrapper, so it shrinks with the icon rather than floating
free of it as the bar minimizes.

**It minimizes, it does not hide.** Hiding chrome is the pattern for reading
surfaces, where the session is long and the content is what matters. A task list is
scan-and-act: you scroll to find a row, tick it or open it, and switching views
is often the next thing you do. A switcher you have to scroll back up to reach
has been taken away rather than tidied.

The gain is 20pt of list, which is about a third of a task row. The bar also
sheds five labels and 40% of its height, and that visual weight is most of why
the change reads as roomier than 20pt sounds.

**The safe-area inset is never interpolated.** Shaving it too would roughly
double the gain, and it is what iOS 26's own minimized tab bar does, but it puts
the icons' bottom edge within a few points of the home indicator's gesture zone,
where the system eats the first upward swipe.

### Where the pieces live

| File | What |
| --- | --- |
| `lib/tab-bar-motion.ts` | The policy: thresholds, the state machine, the interpolations. Pure, node-tested. |
| `lib/tab-press-motion.ts` | The press policy: the ripple's curves and the icon's pop. Pure, node-tested. |
| `lib/tab-bar-minimize.tsx` | The provider holding the one shared value, plus `useTabBarScrollSync` for lists. |
| `components/MinimizingTabBar.tsx` | The bar. Passed to `<Tabs tabBar={...}>` in `app/(tabs)/_layout.tsx`. |

`progress` is a single Reanimated shared value, 0 expanded to 1 minimized. The
bar's height, its labels' opacity, its icons' scale and the add button's resting
place are all derived from it on the UI thread. Two separate animations could
only agree at the ends, which on a scroll-driven change is most of the time they
are visible.

### The bar floats, so every list adds its own bottom padding

`BottomTabView` lays its tab bar out as a flex sibling of the screens. A bar with
an animating height in that flow would resize the screen, and therefore
re-measure the `FlatList` inside it, on every frame of a scroll. So the bar is
`position: absolute` and out of flow entirely.

Two consequences:

- **Every list on a tab needs extra bottom padding** — the expanded bar's
  height — so its last row can scroll clear of the bar. That is
  `useTabBarScrollSync().contentInset`, added to whatever padding the screen
  already asked for. It is constant, never the animated height: a padding that
  tracked the sweep would re-measure the list every frame, which is the thing
  the floating bar exists to avoid.
- **The add button rests above the expanded bar and translates down** by exactly
  what the bar sheds, off the same shared value. A transform, not an animated
  `bottom`, so the sweep costs no layout. Off a tab there is no provider, the
  progress stays 0, and it sits in the corner it always did.

### A press plays its own animation

Tapping a tab plays two animations: a ripple spreads out from behind the icon,
and the icon dips and springs back. Both start on press-**in** and run to the
end, whether the finger lifts, stays down, or slides off.

**The animation runs on its own timer because the finger hides the tab.** A
thumb stays on the tab it just hit, so feedback that lasts only while the touch
lasts is never seen. Before this, Android used the platform ripple, which just
holds a flat tint while the press is held. iOS dimmed the tab's opacity, which
cleared the moment the finger lifted. Google Maps and Todoist use the pattern
this copies.

- **One hand-written ripple on both platforms.** `android_ripple` is removed.
  Keeping it would draw two ripples on Android, and the platform ripple cannot
  run on its own timer.
- **The ripple is centred on the icon, not on the touch point.** A tab is a
  quarter of the screen wide, so a ripple starting wherever the thumb landed
  would often start far from the icon.
- **The row clips the ripple** at the top and bottom. It still reads as a
  ripple when the bar is minimized to 30pt.
- **It appears fast and fades slowly.** `TAB_RIPPLE_RISE` is 16% of the 420ms
  run. A slow appearance would make the tap feel laggy.
- **The ripple's shared value rests at 1 between presses.** `rippleOpacity`
  returns 0 at both 0 and 1, so nothing needs resetting. A second tap restarts
  the run from 0.
- **The icon's scale is the minimize scale times the press scale**
  (`pressedIconScale`). A tab can be pressed while the bar is minimizing, and
  using only one of the two would make the icon jump size during the press.
- **The press spring is underdamped** (ζ ≈ 0.54, about 13% overshoot). The
  minimize spring is critically damped because it should not draw attention.
  The press should, and the overshoot is what makes it look like a pop.
- **Reduce Motion skips both animations** and dims the tab while pressed, as
  before.
- **Each tab is its own component.** It needs two shared values, and hooks
  cannot be called inside the bar's `map`.
- **A press also plays a selection haptic** (`hapticSelection`). Every tab press
  does something: it navigates, swaps the Agenda or Tasks view, or pops a stack
  back to its index.
- **Not yet seen on a device.** Typecheck, the node tests and a full Metro
  bundle pass; the animation itself has not been watched on a simulator.

### Rules in the state machine

`nextMinimizeState` runs once per scroll frame on the JS thread and returns its
own argument on all but two frames of a scroll. The shared value is written only
on an actual flip, so the spring starts once per direction change.

- **Hysteresis, or the bar flickers.** A momentum scroll changes direction
  constantly. Minimizing needs 24pt of downward travel from the last turning
  point; expanding needs 12pt upward. `anchor` is that turning point, not the
  last offset — a reversal has to be measured from where the finger changed its
  mind.
- **Expanding is deliberately half the threshold of minimizing.** The failure
  modes are not symmetrical. A bar that minimized too eagerly costs a glance; a
  bar that will not come back means the user is pulling at their own navigation
  and getting nothing back.
- **Neither rubber band is a gesture.** The top one is easy — it reads as a
  negative offset. The bottom one is not: flick to the end of a list and it
  overshoots ten or fifteen points and settles back, which arrives as a clean run
  of *decreasing* offsets sitting right on the 12pt expand threshold. Reaching
  the bottom of a list popped the bar open about half the time. `clampToScrollRange`
  needs the list's scroll range, which is why the lists also report
  `onContentSizeChange` and `onLayout`. That range is tracked **per list**, not in
  the provider: all five tab screens are mounted at once and each has its own.
- **`canMinimize` is a one-way veto.** It can keep the bar out, never trap it in.
  Its callers are things that can get stuck — a drag whose end never fires, an
  accessibility flag read asynchronously at launch — so a stuck veto leaves the
  bar permanently expanded, which is the app as it was before this existed.
- **A drag freezes it.** Dragging a row near the bottom auto-scrolls the list,
  and that is the library moving it, not the user.
- **A tab change resets it**, state and anchor both. The list you arrive at has
  its own offset.

### Accessibility

- **Reduce Motion turns it off rather than making it instant.** Elsewhere in the
  app that setting lands on the end state, because the end state is the thing
  that happened — a task really is done and its row really is gone. Nothing
  happened here. The minimize *is* the decoration, so the right response is to
  leave the bar alone rather than jump-cut it between two sizes on every flick.
- **A screen reader turns it off too.** VoiceOver and TalkBack scroll the list
  themselves, so the bar would resize under an exploring finger.
- **Labels are still announced when they are invisible.** `accessibilityLabel`
  carries them, so nothing a screen reader needs rides on the label's opacity.
- **A minimized 30pt row is under every platform's touch minimum**, so each tab's
  `hitSlop` reaches down into the safe-area inset (dead space) and 10pt up into
  the list, which reserves far more than that in padding.

The bar is hand-written rather than a wrapper around `BottomTabBar` because that
component takes its height from `tabBarStyle`, a plain style prop on an RN
`Animated.View`, with nowhere to put a Reanimated value. Press handling is copied
from the default: emit `tabPress`, navigate only if nothing prevented it and the
tab isn't already focused. `@react-navigation/bottom-tabs` is now a direct
dependency of `apps/mobile` for that component's prop types; it resolves to the
same copy expo-router already uses.

**This is pure JS and ships over OTA.** No new native module, no config plugin.
Verified on the iOS simulator; the Android half is the same code with no
platform branches except the press ripple, and Android's stretch overscroll
doesn't move `contentOffset` at all, so the bounce rule is inert there.

## The task editor sheet (mobile)

**Everything under the finger runs on the UI thread.** The sheet's rise, its drag, and
the backdrop's dimming are one Reanimated shared value — `translateY`, in pixels below
the sheet's resting place — written by worklet gesture handlers and read by two
`useAnimatedStyle`s. Nothing about the motion crosses into JS until the sheet is
off-screen and there is a close callback to fire.

It used to be a plain `Animated.Value` with `useNativeDriver: false` and a
`runOnJS(true)` pan, which put every frame on the JS thread — the same thread the editor
mounts on. Opening a task fires three requests, lays out a month grid, and used to mount
six nested `Modal`s, all inside the 280ms the open animation had to run in. The
animation lost every time.

- **`lib/sheet-motion.ts` holds the policy as pure worklets**, tested in node like the
  rest of `lib/`: when a release dismisses (a *projected* rest position, so a short fast
  flick counts and a flick back up never does), how long the closing sweep takes
  (velocity-matched, so a flicked sheet does not decelerate the instant the finger
  leaves), and the backdrop's opacity for a position. The `'worklet'` directives ship
  those to the UI thread; `babel-preset-expo` adds `react-native-worklets/plugin` on its
  own, and under vitest the directive is an inert string.
- **`SHEET_HEIGHT_RATIO` and `styles.ghRoot.height` must stay in step.** The slide is
  measured against the ratio, so a sheet taller than its travel never fully leaves the
  screen.
- **The height a worklet reads must be a `SharedValue`, not a ref.** Reanimated copies
  captured values into the UI runtime, so `ref.current` read from the memoised gesture is
  whatever it was on the first render, forever.
- **The backdrop is derived from the sheet, never animated alongside it.** It was a flat
  `rgba(17,24,39,0.4)` under `animationType="none"`, so the screen went dark in a single
  frame while the sheet was still off the bottom, and came back only after it had
  finished leaving. Deriving it is also what makes it follow a *drag*: half dismissed is
  half lit. The style's colour is opaque now; restoring the alpha would multiply the two.
- **The body owns the drag until it has nothing left to scroll.** `activeOffsetY(12)`
  claims downward drags, which is also how you scroll a list back up, so the pan samples
  the ScrollView's offset in `onBegin` and stands down unless it was already at the top.
  Without that the editor lurched toward the floor instead of scrolling.

### The editor's fields stay above the keyboard

**On Android the editor is not a `Modal`.** It had the problem `ProjectFormSheet` had
(see *A project's colour and its icon*): a `Modal` gets its own window, that window ignores
`adjustResize` under edge-to-edge, and `useAnimatedKeyboard` cannot see a keyboard raised
over it. So Notes, the tag field and "Add subtask" were typed behind the keyboard.

The editor is rendered by about ten screens, so it could not move to one host the way
`ProjectFormSheet` did without changing every call site. `RootPortal`
(`components/RootOverlay.tsx`) moves only the drawing instead:

- **The component renders `<RootPortal>` where it rendered `<Modal>`.** `RootOverlayHost`,
  mounted once in `app/_layout.tsx` after the navigator, draws what it is handed. Every
  hook still runs in the caller's tree, so the props and the call sites are unchanged.
- **Context does not travel with it.** The sheet sees the providers above the host (query
  client, undo toast, gesture handler), not the screen's. Nothing in the editor needs a
  screen-level one. A future one that does would have to be lifted above the host.
- **A later portal draws on top**, and an update keeps an entry's place
  (`lib/root-overlay-store.ts`). That is how the location sheet, opened from inside the
  editor, sits over it.
- **`KeyboardLift` pads the sheet's contents by the keyboard's height every frame**, on
  the UI thread. Padding, not a transform, for the reason `ProjectFormSheet` gives: the
  body has to get shorter so it can scroll. The Close bar rides above the keyboard.
- **A ScrollView that shrinks keeps its focused child in view by itself**
  (Android's `ScrollView.onSizeChanged`), so the field moves up with the keyboard.
  `revealScrollDelta` (`lib/keyboard-reveal.ts`) is a fallback that runs once the
  keyboard has landed, and does nothing when the field is already visible. It leaves a
  note taller than the body alone while any of it shows, since only the native text view
  knows where the cursor is.
- **Android's back button is a `BackHandler`**, registered while the sheet is open.
  React Native calls the newest handler first, so back closes the editor before the
  screen under it, and the location sheet before the editor.
- **The pickers inside are still `Modal`s.** Their windows sit above the activity's, so
  they draw over the editor as before.
- **An entry sets `OVERLAY_Z_INDEX` on its root.** The dev banner and the PR preview pill
  are siblings of the host with zIndex 9999. Without it the pill drew over the Close bar
  and took its taps. Android `elevation` still outranks zIndex, so the undo toast now
  draws over the editor, where the `Modal` used to hide it.
- **The back handler reads the close through a ref.** Re-registering it when Reduce
  Motion changes would make it the newest handler, and back would skip the location
  sheet above it.
- **The status bar looks the same.** RN 0.81 makes a `Modal`'s window edge-to-edge and
  copies the activity's status-bar style onto it, so both versions draw the backdrop
  under a transparent status bar with the same icons.
- **iOS keeps the `Modal`.** There, a `transparentModal` route (quick-add, `task/[id]`) is
  a separately presented view controller, so anything in the root view would be behind
  it. The body sets `automaticallyAdjustKeyboardInsets`, which insets it by the keyboard
  and scrolls the focused field into view during the keyboard's own animation.
- **The cost: TalkBack is no longer confined to the sheet.** A `Modal`'s window kept the
  screen reader inside it. The root view does not, so swiping past the sheet's last
  element can reach the screen behind the backdrop.
- **Not yet seen on a device.** Typecheck, the node tests and a full Metro bundle pass.

Two render-cost rules, both because **the editor re-renders on every keystroke in the
title** — autosave holds the task in React state:

- `ScheduleCalendar` and `SubtasksSection` are `React.memo`ed and their props kept
  stable. `SubtasksSection` takes `parentId`/`parentDepth` rather than the parent `Task`
  for exactly this reason: a `Task` prop is a new object on every keystroke and would
  defeat the memo on the renders it exists to skip.
- A picker's rows are mounted only while it is open, plus the length of its exit.
  Six of them used to live permanently inside every open editor, each rebuilding its
  option rows per keystroke and holding a host view it never showed. The pickers are
  `BottomSheet`s now and always rendered by the editor, but `BottomSheet` renders no
  children while closed, and each picker keeps its rows in a body component, so a
  closed picker is one element and no host views.
- `TagRow`, `MetaField`, `NotesField` (as `MemoNotesField`) and the cover's art
  (`CoverArt`) are memoised for the same reason, with stable handlers. The notes read view
  re-parses every URL when it renders, so before this a title keystroke re-parsed the notes.

**The sheet opens in one piece.** Four rules, each of which removed a visible jump:

- **Sections below the fold mount after the rise.** Places, subtasks, notes, attachments
  and Repeat mount when the open animation ends (`opened`, set from the `withTiming`
  callback whether it finished or a drag cancelled it), then fade in. They sit below
  everything already on screen, so nothing visible moves when they arrive. A drill to
  another task mounts them at once, because the sheet is already open.
- **Sections glide when one above them changes height.** Every body section carries
  `layout={BODY_LAYOUT}`, a Reanimated `LinearTransition`. The calendar fades between the
  strip and the month grid, crossfades between months, and fades in the second week. The
  layout animations are on views inside the body. Never put one on the sheet itself,
  whose transform belongs to the open and the drag.
- **What the cache already holds is drawn first.** Subtasks are seeded from cached rows
  (`cachedSubtasks`), the parent crumb from `cachedTask`, and `app/task/[id]` opens on the
  cached row instead of waiting for `getById`. The subtask fetch still runs and fills in a
  short seed, and keeps the seed when it fails. The deep link's fetch also still runs,
  because the persisted cache can hold a task deleted on another device; a `PGRST116`
  closes the sheet. The parent crumb is the exception: it fetches only when nothing was
  cached, because after a drill the cached copy has the parent's last save in it and a
  fetch can race that save.
- **The deep-link route draws no dim.** The editor's backdrop already follows the sheet;
  the route's own 40% layer stacked to about 64%, showed alone while the task loaded, and
  faded out as a second step after the sheet had gone.

**Autosave patches the cache; it does not refetch.** Each save writes the row into the
cached lists that hold it (`patchSavedTask`). The full refetch runs once, when the editor
body unmounts, which every close path and every drill has in common. A save still queued
at that moment is waited for, so the refetch reads the row after it, with a 4s fallback if
it never lands. The rule is `createEditorReconciler` in `lib/editor-reconcile.ts`,
node-tested. Refetching on every save meant a pause between words refetched every list
under the sheet, on the JS thread the title field was using. The trade: a row the edit
moves to another list (re-dated off Today, ticked done) moves when the sheet closes.

- **The side effects of a write still run on every save.** `patchSavedTask` calls the
  same `notifyTaskWritten()` that `invalidateTasks()` does: reminders, widgets, the watch
  and geofences. A reminder set in the editor has to be armed even if the sheet is never
  closed (set 3pm at 2:40, press Home).
- **The host's `onSaved` runs through the reconciler**, once, after the close settles
  (`afterClose`), and not on a drill. It used to run in the close handler, before the
  last save was sent, so it refetched the row without it. It is skipped when something
  saved and it is `invalidateTasks` itself, which every host passes today, so the lists
  are refetched once rather than twice. `app/task/[id]` no longer refetches on close for
  the same reason.

Reduce Motion lands every one of these on its end state (`ReduceMotion.System`). None of
it has been seen on a device: typecheck, the node tests and a full Metro bundle pass.

**Subtask writes are optimistic, and a failure is reported inside the section.** A tick
or a delete changes the row on the tap and goes through `toggleComplete` / `deleteTask`,
so the lists behind the sheet move with it. A failed write puts the row back
(`lib/subtask-edits.ts`) and prints a line under the subtask card. It is not a toast:
the undo toast is drawn by the app root, under the editor's `Modal` window, so a toast
raised while the editor is open cannot be seen. The add field clears before the create
goes out, so text typed during the round trip is kept and a second Return cannot create
the same subtask twice.

## Bottom sheets (mobile)

**Every menu and picker is a `BottomSheet`** (`components/BottomSheet.tsx`). It rises
from the bottom edge while the backdrop darkens, and slides back down on close. Before,
the sheets did three different things: most faded in place, the Display sheet slid
its dark backdrop up the screen with it, and several were removed from the tree while
their `Modal` was visible, so they vanished in one frame.

- **It is still an RN `Modal`, with `animationType="none"`.** The `Modal` is what puts a
  picker above the task editor, which is itself a `Modal`. The motion is one shared
  value, `translateY`, animated on the UI thread with the editor's timings from
  `lib/sheet-motion.ts`, and the backdrop's opacity is derived from it.
- **It stays mounted until its exit lands.** Callers pass `visible={open}` and keep it
  rendered. It renders no children while closed, so put an expensive body in its own
  component and it costs nothing until opened.
- **The bottom padding includes the safe-area inset** (`sheetBottomPadding`). RN 0.81's
  `ReactModalHostView` reports `navigationBarTranslucent` as true whenever edge-to-edge
  is on, so a `Modal` window draws under the navigation bar, and the old fixed 28px put
  the last row under three-button navigation.
- **Only the grabber drags.** Several sheets hold a `ScrollView`, and sharing a drag with
  one is the problem the editor's `dragVerdict` exists for. The release rule is the
  editor's `shouldDismiss`.
- **Android back closes it; Reduce Motion lands on the end state.**
- **A row that opens another modal uses `useRunAfterDismiss`.** On iOS it holds the
  action until the `Modal`'s `onDismiss`, which now fires after the slide. On Android it
  runs inline. `onClosed` is the other hook: it fires once the sheet is fully gone on
  both platforms, and quick-add uses it to hand focus back to the title field after the
  month grid closes.
- **`useSheetMotion` is the motion on its own**, for a sheet that cannot be a `Modal`.
  `ProjectFormSheet` uses it.
- **Not yet seen on a device.** Typecheck, the node tests and a full Metro bundle pass.

## The completion animation

The most repeated gesture in the app, and one shape on both platforms. Timings and rules
live in `@do-done/shared`, because the two implementations have nothing else in common
(CSS plus inline styles on web, Reanimated worklets on mobile) and the constants are the
only thing keeping them from drifting.

```
-90 →   0   the ring flinches under the press          anticipation
  0 → 220   the check springs and the ring fills
 20 → 360   a hairline halo rings out and dissolves    anticipation
 40 → 230   the strike-through is drawn, left to right
  0 → 400   sparks, on a completion that earned one    gated
420 → 680   the row slides right as its height closes  exit
```

**Nothing may outlive the 680ms envelope.** That keeps `TASK_COMPLETE_EXIT_MS` governing
every list drop and leaves the write path, the hold, the per-id chaining, and the undo
window untouched. `completion-motion.test.ts` asserts the relationships rather than the
numbers: the line finishes with the check (230 against 220 — one is the control
acknowledging the tap, the other the text, and the eye may be on either), and everything
inbound lands before the hold ends.

**The spark burst must finish inside the *hold*, not just the envelope.** The row turns
on `overflow: hidden` the moment it starts collapsing, so a particle still in the air is
sliced off at the row's edge as it shrinks. `SPARK_MS` is 400 against a 420ms hold. The
stagger is spent *within* that, never added to it — a particle that starts late flies for
less time — so all ten land on the same frame. Web varies each particle's
`animation-duration`; mobile re-bases each one off the single shared progress value.

**Two platform differences that look like drift and are not:**

- Web hangs the squash off `:active`, so it really is the press, firing on pointer-down
  ahead of React. Mobile folds it into the completion, because a 22px ring is under the
  thumb at exactly the moment a press-driven squash would be visible, and
  swipe-to-complete has no press at all.
- React Native cannot animate `textDecorationLine`, so `StruckText` draws the rule itself
  from `onTextLayout` line rects behind one widening clip. Web uses an inline background
  gradient that fragments per line, so each rule ends where its line's text does.

**The halo and the burst mark a *moment*, not a state**, and are rendered only for the
frames they run in. Keying either off "is completed" would set every row in a Completed
list going the instant the page painted.

### When the sparks fire

Celebrating every completion turns the animation into something users wait out. By the
fortieth task of the week it is an interruption, and the next request is a switch to turn
it off. `sparkReason` is the gate. It returns *why* rather than a boolean, so tests can
assert the reason:

| Reason | Fires when |
| --- | --- |
| `project-finished` | the last open task in the project |
| `last-in-section` | the last open task in this list's section |
| `streak` | the first completion of a day whose predecessor also had one |
| `effort` | estimated at two hours or more |
| `priority` | P1 or P2 (`p2`'s label is "High") |

Finishing outranks what finished it: the last task in a project being a two-hour P1 makes
the moment the project ending, not the task's size.

**A row cannot know it emptied a section, so its surroundings tell it.** Web publishes
counts through two contexts in `task-row-behavior.tsx`. Section and project are provided
at different depths — a project page groups by status, so the project's last open task is
not the last in any group — and one context would have the inner erase the outer. Mobile
passes props, matching the split already documented on `keepsCompleted`, and the
props are getters (`lib/section-counts.ts`) that read the count when the row is
tapped. A plain number changed on every completion in the section and
re-rendered every row beside the one that was ticked.

**A missing count means "this surface cannot tell" and is deliberately different from
zero**, so the inbox, search, and the drag overlay never fire those rules rather than
firing them wrongly. Counts are read at the tap, not at render: by then the row has
already told its list it is done.

**Streak needed a data model that did not exist.** `tasks.completed_at` is the only
substrate and nothing aggregated it. `packages/shared/src/streak.ts` buckets timestamps
into the reader's *local* days (a task finished at 11pm belongs to the day the user was
living in), and `claimStreakDay()` both answers and records in one call. One call rather
than a read plus a note, because *any* completion starts the day — splitting them would
let a second completion moments later claim it again. It is claimed only when completing;
reopening is a correction and must not mark a day nobody worked. The history is fetched
once per session (a provider on web, a module singleton on mobile) and read synchronously,
because the row decides inside the tap handler, where an `await` would cost the frame the
animation exists to use. Not loaded means `false`: an unknown history costs a burst rather
than inventing one.

**Reduced motion lands on the end state and drops the decorative layers** on both
platforms. It never simply plays slower.

One trap already paid for: putting the drawn rule on the text means axe stops measuring
that text's contrast (`color-contrast` skips anything with a background-image), so five
pre-existing findings on completed titles went quiet without the rendering changing. Noted
in `globals.css` — that contrast is ours to watch now, not axe's.

## Everyday moments settle with a small overshoot

**A menu opening, a chip taking a value, a new task landing and a count
changing each go about 5% past their end value and come back.** They used to
appear in one frame or fade in on ease-out. That was correct, but nothing
showed that an action had landed except the end state.

The overshoot is small on purpose. These happen dozens of times a session, and
a bigger bounce would become something to wait out, the same reason the sparks
are gated (see *When the sparks fire*). Every one finishes inside 500ms.

`packages/shared/src/happy-motion.ts` holds the curve, the spring and every
scale and duration. `happy-motion.test.ts` checks that the web curve and the
mobile spring overshoot within two points of each other, and that each moment
finishes inside the completion envelope.

| Moment | Web | Mobile |
| --- | --- | --- |
| A menu or popover opens | `.dd-pop-in` in `globals.css`: scales up from 94% and moves 4px toward its anchor | Chip popovers: `popInEntering`. Bottom sheets rise 8pt past rest and settle |
| A chip takes a value | `playPickPop`: dips to 92%, pops to 106%, settles | `usePopOnChange(…, 'pick')`, the same three steps |
| A task the user just added | `playArrival`: the row drops 6px into place and its ring pops up from 50% | The ring pops up from 50% as `useRowExit`'s arrive mode opens the row |
| A count changes | `playCountBump` on `SectionCount` | `usePopOnChange(…, 'count')` on `SectionCount` and the tab badge |

- **Only the user's own change animates.** Every pop skips the first render, so
  a page load, a remount or a scroll shows nothing. A chip pops when it takes
  or changes a value, never when it is cleared: clearing is the chip going
  quiet, not something arriving.
- **A new row's height does not overshoot; its ring does.** A height that went
  past its size would push the rows below down and back. The ring moves
  nothing else.
- **Web arrivals are marked by the create** (`markArrival` in
  `lib/happy-motion.ts`), the same idea as mobile's `lib/row-arrival.ts`. A
  mark waits 8s for its row and lasts 600ms once claimed, so a task showing in
  two lists arrives in both. Quick-add now refreshes through the row watcher
  (`useRowMotion`), so the rows below glide down to make room instead of
  jumping. The watcher skips its own fade-in for an arriving row, or the two
  animations would fight over its opacity.
- **A web row that remounts mid-arrival continues the bounce.** React re-keys
  rows as the refresh lands, and StrictMode runs mount effects twice in
  development. Without the guard in `playArrival` the row bounced twice.
- **Web menus animate `scale` and `transform`, never `translate`.** Tailwind
  4's translate utilities write the separate `translate` property, so the bulk
  bar's menu keeps its `-translate-x-1/2` centring during the animation. The
  fill mode is `backwards`, so the panel's own styles apply afterwards.
- **`globals.css` repeats the curve and duration as custom properties**
  (`--dd-happy-ease`, `--dd-pop-in-ms`). `happy-motion-css.test.ts` fails if
  they drift from the shared constants.
- **The sheet overshoot is a fixed 8pt, not a spring from the bottom.** A
  spring's overshoot grows with its travel, which on a tall sheet would be a
  30pt bounce. While the sheet is above rest, a white strip behind its lower
  edge (`skirtOpacity`) fills the gap that would show the backdrop. Only
  `BottomSheet` opts in. `ProjectFormSheet` sits on the keyboard, where the gap
  would open above the keys, so it keeps its plain rise. The task editor's
  sheet is unchanged.
- **Reduce Motion skips all of it** and shows the end state.
- **Checked on the iOS simulator and in `/demo`, not on Android.** On iOS, a
  screen recording measured frame by frame showed each of the four: the sheet
  rising 8pt past rest with no gap under it, the popover growing in, the chip
  dipping and popping, the new ring overshooting by about 5% and the count pill
  growing about 14%. On web each animation fires once per action.

## The garden

**The garden grows one step for each day worked, never shrinks, and never dies.**
A day worked is a local day with at least one finished task. It replaced Pip,
the virtual pet.

| Piece | Where |
| --- | --- |
| Days worked, recorded by a trigger | `supabase/migrations/20261206000001_garden_days.sql` |
| Reading them | `GardenApi.days()` in `packages/api-client/src/garden.ts` |
| Growth, wilting, the words | `buildGarden`, `gardenCaption` in `packages/shared/src/garden/` |
| The 3D scene | `createGardenView` in `packages/garden-3d` |
| Web | `components/garden/GardenPanel.tsx`, the right-hand column at `xl` |
| Phone | `components/GardenStrip.tsx` on Today (a picture: `lib/garden-picture.ts`), `app/garden.tsx`, `lib/garden.ts` |
| Android widget | `widgets/GardenWidget.tsx`, `components/GardenWidgetSnapshot.tsx` |
| Zen mode | `GardenZen.tsx` on web, the same `app/garden.tsx` screen on the phone |
| Agents | `get_garden`, read-only |

- **Days live in their own table, written only by a trigger on `tasks`.**
  Computing them from `completed_at` would lose a day whenever a finished task
  is deleted (soft delete, purged an hour later) or un-completed. The trigger
  covers every write path, the Wear app's direct writes included. It buckets by
  `user_preferences.timezone`, skips list items and deleted rows, never deletes,
  and never fails the task write.
- **Nothing about the garden is stored.** `buildGarden` replays the days with
  randomness seeded by the user id and each day's date, so every device draws
  the same garden and a new day only adds to it. Its tests hold it to that.
- **Wilting is a level the renderer draws, not damage.** 5, 10 and 21 days
  without a finished task droop, close and sleep the garden. The first day
  back brings it halfway back until the next day worked. No plant is ever
  removed.
- **The host passes three.js in** (`createGardenView(THREE, …)`), so web and the
  phone each load one copy. three is pinned to **0.166.1**, the version
  expo-three supports: later versions need `FinalizationRegistry`, which
  Hermes lacks. Colour management is off so hex colours draw as picked.
- **On the phone, three is a static ES import and shadow maps are off.**
  `require('three')` loads a build that calls `process.emitWarning`, and
  expo-gl fails shadow maps with `INVALID_OPERATION`. The renderer draws a
  round shadow under each plant when shadows are off. expo-gl is a native
  module required lazily, so an OTA bundle on an older build simply shows no
  garden.
- **A re-read that finds nothing new publishes nothing.** The phone re-reads the
  days 1.5s after every task write, and most writes do not add a day. `rebuild()`
  in `lib/garden.ts` keeps the account, the date and the days the garden was
  built from, and publishes a new state only when one of them changes. A new
  state rebuilds the whole scene of a garden on screen and can compile shaders,
  so it used to cost that after every write.
- **The phone draws one garden frame at a time.** expo-gl records GL calls on the
  JS thread and runs them on its own, from a queue with no limit. A loop that
  drew on every `requestAnimationFrame` filled that queue whenever the GPU was
  slower than the screen, and the next shader compile blocked JS until the whole
  queue had been drawn: over 10 minutes on the iOS simulator, where a frame
  took about a second. `createFramePacer` (`lib/garden-frames.ts`, node-tested)
  records a frame only once the last one is drawn.
  - Every draw goes through it. The phone passes `autoDraw: false`, so
    `setState`, `resize`, `rotateBy`, `zoomBy`, `resetZoom`, `resetView`,
    `setZen` and `setBottomInset` change the scene without drawing it. A new
    call that draws must do the same.
  - `onReady` waits until a second frame has really been drawn, and is never
    called once the scene is gone. Today and the widget take their picture then.
  - It draws nothing while the app is away. On iOS expo-gl stops running its
    queue the moment the app resigns active.
  - expo-gl has no call that says a frame is drawn, and `fenceSync` is not
    implemented there. `glDrawn` in `lib/garden-gl.ts` uses a zero-size snapshot
    on iOS, which is queued behind the drawing and then rejected, and a timed
    `flushEXP` on Android. Neither works on the other platform; the comment
    there says why. Check both when expo-gl is upgraded.
- **Two frames queued back to back leave an undefined picture on iOS.** expo-gl
  then presents twice after the last one, and the second present has nothing
  drawn for it, so its contents are undefined. Under Reduce Motion nothing
  draws again to cover it. A trace of a cold start showed this happening every
  time with the old code, and one present per draw with the pacer. This is the
  likely cause of a solid magenta strip seen once. The magenta itself did not
  come back in about 25 cold starts of the old code, so that link is not proven.
- **The widget shows a picture the app took.** A headless widget update can't
  open a GL context, so the app snapshots an invisible GL view at the widget's
  size whenever what the widget shows changes. The picture only updates while
  the app runs.
- **Today shows a picture of the garden, not the live scene.** three.js
  computes every frame on the JS thread. For a 90-day garden on the iOS
  simulator that was about 30ms of CPU a frame, so with Today open the JS
  thread was busy all the time and every tap and scroll waited behind it.
  `GardenStrip` now draws the scene once when the garden changes (the key is
  `pictureKey`: the days, the wilt, the size and the running bundle), takes a
  snapshot, saves it in the cache folder and unmounts the GL view. The full
  garden screen is still live. The cost: the strip no longer sways.
- **On Today the garden is a 72dp row**: a small picture with the caption beside
  it. It was a 160dp banner. With a few overdue tasks and the day's events below
  it, the first task that could be ticked off started 71% of the way down the
  screen.
- **three.js loads only when something is drawn.** `GardenStrip` and
  `GardenWidgetSnapshot` `require` `GardenScene` at the moment they need it,
  so a launch with a current picture never evaluates three.js or compiles a
  shader.
- **Web loads three.js in its own chunk** with a dynamic import inside
  `GardenCanvas`, and never on the server.
- **The garden zooms** (`packages/garden-3d/src/zoom.ts`). See *Zooming* below.
- **Not yet seen on a real phone.** The strip and the full garden were seen on
  the iOS simulator, where GL is software and too slow to judge speed. Dragging
  turns the garden there, at a frame every second or two. The Android half of the
  frame pacing has only run in node tests. `docs/garden-verification.md` is the
  checklist.

### Zooming

**You can zoom in on any part of the garden, down to a few flowers.** Zooming
out stops at the whole garden. The Today strip and the widget don't zoom.

| Where | How |
| --- | --- |
| Web panel | Trackpad pinch, Ctrl + scroll, or the + and − buttons, which show on hover and while zoomed |
| Web zen mode | The same, and a plain scroll. The buttons are always there |
| Phone, full garden | Pinch. Moving both fingers moves the view |

- **The spot under the pointer or between the fingers stays still.** That is
  also how you reach the garden's edge: zoom in over it. The + and − buttons
  zoom on the middle of the view.
- **A zoom is a share of the distance that fits the garden, plus an offset**,
  applied on top of it. So a new plant, a resize or zen mode keeps the zoom.
- **The offset may only use the room that zooming in has made** (`clampZoom`).
  At full size that is none, so zooming all the way out always ends centred.
- **A plain scroll over the web panel scrolls the panel.** The panel is a
  scrolling column, so zooming there would trap the page's scroll.
- **Leaving zen mode on web shows the whole garden again.** Double-click resets
  the angle and the zoom.
- **The closest distance is 4 units** (`CLOSEST`). The cherry tree grows to
  about 3, and much closer would put the camera inside it.
- **What was checked:** web in a browser, with made-up touch and Safari pinch
  events. The phone's pinch on the iOS simulator. Safari itself, a real phone
  and Android have not been tried.

### Zen mode

**The garden can fill the screen with nothing else on it.** On web the panel's
**Expand** button opens it over the whole window. On the phone, tapping the full
garden (or its expand button) hides the caption panel, the close button and the
status bar. There are no settings, sounds or timers.

- **There is one canvas, and it moves.** `MovableGarden` in `GardenPanel.tsx`
  renders it into its own div and moves that div between the panel and the zen
  dialog. A second canvas would be a second WebGL context drawing the same
  garden. Moving one also keeps the angle the user turned it to.
- **On web it is a native modal `<dialog>` in `<body>`.** The browser keeps
  focus inside it and makes the page behind unreachable. It is not inside the
  panel, because the panel is hidden below `xl`: a window made narrower would
  hide the dialog and leave the page blocked. Escape and the close button leave
  it, and focus goes back to Expand.
- **The app's shortcuts are stopped while it is open.** P would hide the panel it
  came from, and Q and ⌘K would open something behind the garden. A capture
  listener in `GardenZen.tsx` stops them without blocking Tab, Enter or the
  browser's own shortcuts. There is no shortcut to open it.
- **The only words are the day count, and they fade** after five seconds. The
  panel still has them all.
- **`setZen` in the renderer changes the camera.** It fits the whole block in
  view at every window shape (`gardenDistance` in `packages/garden-3d/src/camera.ts`,
  tested). The small views crop the sides on purpose, so the plants are big
  enough to see; that rule cut off both sides of the garden in a 1280x900
  window. The camera also drifts about 14 degrees to each side over 90 seconds,
  on top of wherever the user has turned it.
- **Reduce Motion turns off** the drift, the move in and out, and the fades.
- **Web draws at most 4 million pixels a frame** (`MAX_PIXELS` in
  `GardenCanvas.tsx`). A demo-sized garden is about 313,000 triangles a frame
  with its shadow pass. At the cap it held 60fps on an Apple-silicon Mac at
  1280x900, 1728x1000 and 2560x1080. Slower machines were not measured.
- **On the phone the scene always fills the screen**, behind the panel. The GL
  surface is measured once, when it is created, so it cannot be resized when the
  panel goes. `setBottomInset` centres the garden above the panel instead, and
  zen mode eases it to the middle of the screen. One button stays and dims to
  45%. A tap anywhere and Android's back button also leave.
- **The tap is handled inside `GardenScene`** (`onPress`). A `Pressable` around
  the scene would hold the touch, and the drag inside it would never start.
- **What was checked on the phone half:** the iOS simulator only. Entering,
  leaving, the drag, the centring and dark mode all work there. The simulator
  takes two to five seconds to draw one full-screen frame, so nobody has seen
  the motion, and Android has not been tried.

## Shopping lists

A list of things to buy is not a project and not a note. People keep them in
Apple Notes and Google Keep because a task app makes twenty words cost twenty
rows of ceremony — and then pay a different cost, because the grocery list sits
in the same drawer as everything they are trying to think about.

**An item is a task. A list is a project with a `kind`.**

```
projects.kind = 'tasks' | 'list'
projects.is_shopping      shopping list or checklist; read only on a list
tasks.is_list_item        derived from kind, by trigger
```

A thing you are going to buy is a small task: it gets ticked off, it can carry a
photo of the label, it can be moved, and it has to come back when you tap it by
mistake while walking. All of that exists and is already careful. A list is *not*
a task — a task is finished once, and a shopping list is **standing**: it empties
and refills forever. As a task it would be a permanently open row, or a
recurrence pretending this Saturday's groceries are last Saturday's work.

`TasksApi` being the one door web, mobile and MCP write through is what decided
it. Undo, the optimistic cache patch, the 680ms completion gesture, offline
persistence, attachments, the widgets — a `list_items` table does not cost a
migration, it costs re-deciding all of those and re-deciding them again each time
one changes. And `matchProject` meant `milk #groceries` filed into a list the day
the column landed.

### One flag isolates list items, and one door applies it

`tasks.is_list_item` is **derived, never written by a caller**:
`task_sync_is_list_item` sets it from the project on insert and on every
re-parent, and `project_cascade_kind` re-flags a whole project when its kind
changes. Denormalised rather than joined because PostgREST cannot express "where
the project's kind is not 'list'" — an embedded `projects!inner(kind)` drops
every task with no project at all — and because a rule you can forget is a rule
that shows someone their groceries in Today.

`TasksApi` grew a third door beside `read()`:

| | Sees |
| --- | --- |
| `base()` | live rows of both kinds. Only the two below may call it. |
| `read()` | the task universe. All fifteen existing reads, unchanged. |
| `readItems()` | list items. `listItems`, `listItemsIn`, `listCounts`, `clearGot`, `clearGotIn`. |

**Reads by *id* deliberately use `base()`.** The isolation is about lists of
tasks, not about addressing one: an item has a `/task/<id>` link and opens in the
editor, so `getById`, `update`'s prior-state read and `subtreeIds` would
otherwise 404 on rows the app itself had just linked to.

Four rules that are not in that function:

- **An item never enters the task universe** — not Inbox, Today, Upcoming, All or
  Focus. `filterTasks` carries the same condition as a second lock, and as the
  *first* one for anything that builds a list without the API (the demo sandbox
  reads its store directly). `DisplayContext.includeListItems` is the explicit
  opt-in; it is **not** a `DisplayConfig` field, so it can never light the
  "Filter · N" badge or be persisted into a saved view.
- **A list is one row, never forty.** The only way a list reaches Today is a trip
  you deliberately scheduled.
- **Buying bananas does not celebrate.** `sparkReason` returns null for an item —
  `openInProject === 1` is the last item of *every* grocery run, forever, so the
  most repeated action in the app would become the most celebrated one. The gate
  is inside that function so neither row component can forget it. The streak is
  gated at the two call sites instead, because `claimStreakDay()` has a side
  effect and has to be turned away *before* the call.
- **Lists do not count.** `busyness` carries `is_list_item = false` explicitly,
  since it doesn't go through `TasksApi.read()`, and the `garden_days` trigger
  skips list items, so buying milk never grows the garden.

The calendar trigger learned the same clause: a dated item re-parented into a
list would otherwise leave a live event pointing at a tin of tomatoes.

### A list is a shopping list or a checklist

**`projects.is_shopping` turns the shopping features on.** With it off, a list is
a plain checklist: no aisle groups or aisle rings, no `@store`, no store controls,
no pantry, no "Probably due", and it is left out of All shopping. A packing list
or a reading list is a list of things to tick off, and an aisle header over
"passport" was the lexicon guessing at a list that is not about shops.

| | Shopping list | Checklist |
| --- | --- | --- |
| Grouping | aisles, in walking order | one flat group |
| Ring | the aisle's colour and icon | the neutral ring |
| `@` in the composer | names a store | an ordinary character |
| Ticking off | records the buy in the pantry | records nothing |
| Words | "Got it", "Put away", "3 in the cart" | "Done", "Clear done", "3 done" |
| In All shopping | yes | no |

- **It defaults to true**, in the column and on read. Every list was a shopping
  list before the column existed, so `isShoppingList()` treats an absent value as
  true and only `false` makes a checklist. Read it through that function, which
  also checks `kind`: the column means nothing on a project.
- **The forms send it only when it says something the default does not**: `false`
  on create, and a change on edit. A rename from a bundle that predates the
  migration (`20261004000001_list_is_shopping.sql`) would otherwise name a column
  the table lacks.
- **Nothing cascades.** An item on a checklist is still `is_list_item`, still
  outside the task universe, still read through `readItems()`. That is why there
  is no trigger, and why the switch can be flipped back without losing anything.
- **The pantry gate is in `TasksApi.update`**, beside the record it gates. It
  reads the list's `is_shopping` inside the fire-and-forget, so the tick never
  waits on it. A failed read, or a database without the column, records as
  before. `apps/web/src/lib/demo/api.ts` mirrors it.
- **The words live in `listCopy(shopping)`** in `packages/shared/src/lists.ts`, so
  the phone and the laptop cannot name the same action differently. "Put away" is
  a shopping word for a second reason: it is safe because the pantry recorded each
  item. A checklist has no pantry, so its clear says "Clear done". Both undo.
- **The switch is in the list's own form**: `ProjectFormSheet` on mobile, a
  checkbox in `ProjectForm` on web. A new list starts as a shopping list.
- **The List widget follows it** (`buildListGroups(…, { shopping })`): a checklist
  pinned there is one flat group with neutral rings.

### All shopping: every shopping list on one screen

**One view shows the items of every shopping list, grouped by aisle.** Groceries
and household things both come from Target, and walking two lists in one shop
means switching between them at every aisle.

| Surface | Where |
| --- | --- |
| Web | `/lists/shopping`. A card heads `/lists`, and a link heads the sidebar's Lists section. |
| Mobile | `/lists/shopping`. A row heads the Lists tab. |
| Android | a pinned icon, and the long-press menu entry when it was the last list screen |

`ALL_SHOPPING_ID` (`"shopping"`) is what the view goes by wherever a list id is
expected: the URL, the Lists tab's resume memory, the query cache and the shortcut
id. A list's id is a uuid, so the two cannot collide. The route is a static
segment beside `[id]` on both platforms, and both routers match the static one
first.

- **It is offered from two shopping lists** (`offersAllShopping`). With one it is
  that list again under a second name. The route works with any number, including
  none, because a pinned icon or a bookmark made earlier has to land on something
  that explains itself.
- **Each row names its list first** (`itemSubline`'s `listName`). It is the one
  surface where rows come from more than one list.
- **The composer adds to the list shown by a pill row.** One pill per shopping
  list, defaulting to the list last added to from this view
  (`defaultAllShoppingTarget`; AsyncStorage on mobile, localStorage on web).
  A typed `#household` beats the pill and lights it, the same precedence
  quick-add gives a typed `#project` over the page. `extractListToken` takes it
  out of the title, and has to run before `extractStoreTokens`, whose run reaches
  the end of the line.
- **The pantry appears only as the composer's suggestions**, read from the list
  the pills point at. "Probably due" and the drawer are a record of one list, and
  over several they would put things back on a list the view does not single out.
- **"Put away" clears every shopping list's cart** (`clearGotIn`), as one undo.
- **One screen component, not two.** Mobile's `components/ListDetail.tsx` and
  web's `ListView` take the mode from their props: a list, a checklist, or
  `ALL_SHOPPING_ID` / `list={null}`. The burst composer, the tick animation's
  keying and the keyboard lift are the same in all three, and a copy is how one
  stops matching the others.
- **On mobile its cache is `listKeys.itemsFor('shopping')`**, under
  `listKeys.items()` like every list. That is what lets the optimistic sweeps in
  `task-queries.ts` tick a row off here without knowing the view exists.
  `addListItem`'s `alsoInto` appends a new item to it, since only the screen adding
  the item knows it is in this view.

### Store hints change the order, never what is shown

What matters to someone shopping is not partitioning by shop. It is **not missing
an item because it was filed under the shop they are not standing in**. Every
partition scheme fails that silently, so: one list per *kind of shopping*
(Groceries, Amazon, Hardware — these genuinely differ), and the shop is an
optional per-item hint.

`orderForShop` puts unhinted items and this shop's items together, and sinks the
rest into a collapsed **Better elsewhere** that still shows its count. A hint
records a *preference* ("the bread is better at TJ's"); treating it as a filter
turns a mild preference into a missed item. With no shop known — the ordinary
case — nothing is elsewhere and the list is simply itself, which is how the
feature degrades to a plain list when location is declined or absent.

**An item may name several shops, and one match is enough to keep it here.**
Plenty of things are sold in more than one place. The original rule was one hint
per item, on the grounds that "here or here or here" is not much of a hint; the
failure that produced was worse than vagueness, and it was the exact failure this
section exists to prevent. Milk hinted at Trader Joe's sank into Better elsewhere
while you stood in Target, which also sells milk.

**`orderForShop` still has no caller.** It sorts a list for the shop you are
standing in, which needs an answer to "which shop is that". Only Places and
geofencing can give one, and neither is wired to a list yet. The function and its
tests are written; the surface that would use them is not. Everything else about
store hints — typing one, showing one, changing one — works without it.

Hints ride in `tags` under an `at:` prefix (`STORE_TAG_PREFIX`) rather than a
column: tags already round-trip through every capture surface and MCP, and a
column would be nullable on every task in the app to describe a field only items
can have. A repeating field is also the one shape a scalar column could not have
taken without a join table. `sameStore` matches on a normalised key and lets
either side contain the other, because the hint is typed by a person ("trader
joes") and the shop name comes from OpenStreetMap ("Trader Joe's #142"); the same
key deduplicates, so "Trader Joe's" typed in the composer and "trader joes" typed
at the shelf are one shop rather than two.

`storeHints` reads them, and three setters write them: `addStoreHint`,
`removeStoreHint` and `toggleStoreHint`, over `withStoreHints`. Three rather than
one call with a flag, because the controls really are separate — web's row has an
"add a shop" field and one ✕ per shop, and mobile's sheet has a list of shops that
tick on and off. `storeLabel` is the phrase they are named by: "Target",
"Target or Costco", "Target, Costco or Aldi".

#### Typing a store: `@` names one, and `@ @` names two

`@` names a store the way `#` names a project. Typing `milk @Trader Joe's` in a
list composer creates an item called "milk" carrying the tag `at:Trader Joe's`.

`#` could not be reused. It means project first, tag otherwise, and a shopping
list is a project, so `#target` becomes ambiguous the day someone names a project
Target. `@` was unused, and it reads correctly out loud: milk at Trader Joe's.

**The run of tokens reaches the end of the line, and ` @` separates them.**
`milk @Target @Trader Joe's` is one item at two shops. A store name can contain
spaces and real ones usually do, so a `\S+` token would handle `@target` but read
`@Whole Foods` as a store called "Whole" and leave "Foods" in the item name. The
rule is that the shops go last.

The first `@` must start the line or follow a space, so an email address inside an
item name is left alone. A trailing `@` with nothing after it matches nothing,
which is the correct reading of a half-typed token.

**`typingStoreToken` reports only the last token**, because that is the one the
autocomplete is answering: with `milk @Target @tra` the open question is "tra".
`storesTyped` reports the ones already settled, which is what the suggestion list
leaves out — so a second `@` offers the shops you have not picked yet rather than
repeating the first.

**Only the list composers parse it.** `parseTaskInput` reads every task title in
the app, where `@` usually means a person, so a global rule would file "@sam" as a
shop. `extractStoreTokens` is called by the two list composers and nowhere else.

Three places to set a store:

| Where | Control |
| --- | --- |
| The composer | Type `@`. Stores already on the list are suggested; Tab accepts the first. |
| The row (web) | A `<datalist>`-backed field adds one, on hover. Each shop's own name in the subline removes it. |
| The item sheet (mobile) | `ItemSheet`, which used to be the aisle picker. Opened by holding a row and letting go without moving it. Every shop ticks on and off; the sheet stays open. |

Tab is the same binding `SuggestedFacets` uses for the history's guesses, so the
two cannot come to mean different things.

**The row control is a text input, not a `<select>`.** The answer it collects is
"one of these, or a new one", and a select can only express the first half. Using
one would make the composer the only place a store could ever be created, which is
wrong for the row you are looking at when you realise the bread is better
somewhere else. A `<datalist>` gives the suggestions and keyboard support without
a custom popover.

**Adding and removing happen in different places on web, and that is a layout
result rather than a preference.** The field adds and then clears itself: it
cannot hold two values, and it is a fixed width the row's title has to share its
line with. Removing therefore happens on the shop's own name in the subline,
where the shops are already printed. Two earlier arrangements are worth not
retrying — a chip cluster sized by its contents in the row's right-hand slot left
a title 23px on a 368px row, one character per line; giving that slot a fixed
width fixed the crush and moved the cost to hover, where two stacked chips grew
the row and pushed the rows below it down under the pointer.

The ✕ is **absent** at rest rather than transparent. Reserving its width leaves a
gap in every store line — "Costco  or Aldi" — which is a small permanent wrongness
on the state people look at almost all the time, where letting it appear on hover
nudges the rest of one line right, once, before the pointer has aimed at anything.
That line is laid out as text rather than flex, so the separators keep their
spaces: a flex container trims the leading and trailing space of every child, and
"Costco , Aldi" is what that produces.

**Mobile's sheet stays open across a store tap**, unlike an aisle pick, which
closes it: the answer is not finished after one tap. That is also why the screen
holds the long-pressed item by *id* rather than by value — a `Task` snapshot would
keep the tags it was opened with, and the ticks would stop moving after the first
tap. Shops named on the item but not used elsewhere on the list are listed too, or
they would carry a tick nothing on screen showed.

Suggestions come from `storesOnList`, which counts bought items as well as open
ones, and counts an item at two shops once for each. The cart is where the previous
shop's stores are, so dropping them when an item is ticked would empty the
suggestions when they are most useful, and a shop only ever used as a second choice
would never reach them at all.

**Setting a store is one write. Correcting an aisle is two.** A store has no
lesson to record, because it describes one purchase rather than the words. Buying
batteries at Target once does not mean batteries always come from Target. "Bananas
are produce" is a fact about the language, so that one is stored.

### Aisles: guessed from a built-in lexicon

An item's aisle is guessed from its name, and the list is grouped by it in
walking order, so a shopping list reads as a route rather than an inventory.
`packages/shared/src/food.ts` is the whole thing.

**This looks like the mistake `suggestCategories` already made, and is not.**
That dead keyword table maps "gym" to "Health", and it is wrong for everyone
whose projects are named differently — which is everyone, because a project list
is personal. Food categories are not: "bananas" is produce in every household on
earth, and the category set is a property of supermarkets rather than of this
user's filing scheme. There is nothing personal to get wrong, only the language —
a much smaller and much more stable problem. It is the one place in DoDone where
shipping a lexicon beats learning from history.

Two rules decide between competing matches:

- **The longest phrase wins.** "ice cream" beats "cream", "chicken stock" beats
  "chicken", "frozen peas" beats "peas".
- **Between equal-length matches, the rightmost wins**, because an English noun
  compound is head-final. That single rule gets *both* "chocolate milk" (dairy)
  and "milk chocolate" (snacks) right, which no first-match scan could.

A word is looked up as written, then singularised, then pluralised — the lexicon
is written the way people write shopping lists, which is not consistently
("candles" plural, "sourdough" singular).

- **A single-word entry must be unambiguous across aisles.** "wrap" was listed
  under bakery for tortilla wraps and put *Gift wrap* in the Bakery aisle. It is
  gone; a tortilla is reachable by its own name, and the ambiguous phrases ("gift
  wrap", "cling wrap") are listed where they belong so longest-match resolves
  them. Same shape as "toilet roll" vs "rolls" and "dish soap" vs "hand soap".
- **Unrecognised is a first-class state, not a failure.** It groups into a
  trailing **Other** — never "Uncategorised", since the user did not fail to do
  anything, we did.
- **`groupByAisle` collapses to one unlabelled group** when grouping would gain
  nothing: fewer than `AISLE_GROUP_MIN_ITEMS`, everything in one aisle, or nothing
  recognised at all. So a caller renders the result unconditionally and gets a flat
  list exactly when a flat list is right, which is what stops an Amazon list of
  electronics looking like a broken grouped one.
- **A correction is a tag** (`aisle:frozen`, the same mechanism as the store hint)
  and always beats the guess, with no confidence that could overturn it: the
  lexicon guesses about language, and the user is looking at the shelf. It survives
  every future change to the lexicon, which is why it is stored rather than
  recomputed.

#### Aisle corrections are remembered

A tag fixes *that row*. A shopping list is standing, so the same words come back
next week on a new row and would be guessed wrong again. `list_term_aisles` is the
lesson that outlives the item: normalised item text → aisle, per user.

**It cannot be learned from history, which is the obvious idea.** "Clear bought"
soft-deletes the items and `purgeDeleted()` destroys them an hour later, so
anything derived by sweeping past items would forget everything the user taught it
by the end of the afternoon. Hence a table rather than a `suggestFacets`-style
sweep — the one place in the app where that shape does not apply.

- **The key is the whole item text, minus a leading quantity** (`learnableTerm`) —
  not a head word. Learning "milk" from a correction to "chocolate milk" would be a
  guess about which word carried the intent, and wrong exactly when it mattered: it
  would re-file every other milk on the list. Under-generalising costs one more
  correction; over-generalising costs trust in the grouping. The quantity strip is
  the one concession, because "6 eggs" and "eggs" are obviously the same lesson.
- **The composite primary key `(user_id, term)` is the concurrency story.**
  Teaching is an upsert, so two devices correcting the same word settle on
  last-writer-wins rather than duplicating.
- **`itemAisle` resolves most-specific-first**: this row's own tag, then what was
  taught, then the lexicon.
- **"Automatic" un-teaches**, deleting the row rather than storing a blank. A
  stored "no aisle" would be a third state that has to beat the guess, and nothing
  in the UI means that. It is also why the option is not labelled "Other": clearing
  hands the word back to the lexicon, which usually has an opinion, so the row does
  not land in the Other group.
- **A memory that fails to load is an empty map, never an error.** Without it the
  lexicon still guesses, which is a good answer; a list that refused to render
  because a preference did not load would be a much worse one. The mobile write is
  best-effort for the same reason — the row is already right.
- Web seeds it server-side (so the first paint is already in the taught groups,
  with no visible re-shuffle) and reloads it client-side after a correction. That
  second read is also the only source the demo sandbox has, which is why it is not
  a server-prop-only design with a demo special case beside it.
- **The cart is never grouped.** It is a record of what happened, not a route
  through anything, and aisle headers over it would imply something was left to
  walk.
- **One walking order, not one per store.** Every supermarket differs, but they
  differ around this shape, and wrong-but-consistent still beats unordered.
  Per-store ordering is a real follow-up.

Correcting is a `<select>` on web — keyboard-operable and labelled for free, and
the control genuinely is "which of twelve" — revealed on row hover or its own
focus. On mobile it is behind the long press, because the row's two tap targets
are already spoken for (see *The item row* below) and a third visible control
would cost mis-ticks. Holding a row and dragging it under another aisle's header
files it there. Holding it and letting go without moving opens `ItemSheet`, which
also offers the aisles the list has nothing in. See *Dragging an item (mobile)*.

#### The aisle is what the ring carries

`AISLE_COLOR` and `AISLE_ICON` in `packages/shared/src/food.ts` give each aisle a
hue and a Phosphor icon, and `aisleRing` hands a row both. On mobile the item
row's leading circle draws them, so a shopping list reads as a route before a
word of it is read.

- **Because the project cannot.** On a task the ring carries the project, which
  is the thing that differs down a list. Every item on one shopping list has the
  *same* project, so drawing it would paint the screen one colour and say
  nothing. The aisle is the variable that actually differs, and it is nominal —
  produce is not more than dairy — which is what hue is for. Same reasoning as
  `rowGutter`'s, in *The task row*.
- **Twelve hues cannot all be told apart at 21px, and do not have to be.** The
  icon is the primary reading and the list is already grouped under aisle
  headers. The colour is what makes the grouping visible while scrolling, and
  what makes a mis-filed item stand out among its neighbours.
- **The icons are the same `ph:` tokens `projects.icon` holds**, so
  `parseProjectIcon` draws them and no surface needs a second code path. Fill
  weight for the reason the project picker defaults to it: at this size a line
  weight lands under a device pixel. `food.test.ts` asserts every aisle's token
  parses — a name that is not in the curated catalogue draws an empty ring, on a
  device, with no error anywhere.
- **A completed item's ring fills with its aisle colour**, so the cart stays as
  colour-coded as the list above it.
- **Unrecognised gets `NO_AISLE_COLOR` and no icon** — chosen rather than
  missing, the same way a task with no project gets a deliberate neutral.
- **The aisle is computed per item, not taken from the section.**
  `groupByAisle` collapses to one unlabelled group on a short list, so reading the
  group would leave a three-item list with grey rings.

### The surfaces

Both apps go through `@do-done/shared/lists` — `openItems`, `gotItems`,
`summarizeList`, `listSubline`, `itemSubline`, `splitProjects` — so a count cannot
mean one thing on the laptop and another on the phone. An empty list says
**"Nothing on it"**, not "0 items": empty is a shopping list's resting state, not
a number worth printing.

| | Where |
| --- | --- |
| Web | `Lists` under Projects in the sidebar → `/lists` → `/lists/<id>` |
| Mobile | The **Lists** tab → `/lists` → `/lists/<id>` |

Neither list screen uses the app's list machinery — not `TaskDisplayView`, not
`GroupedTaskList`. Every axis those exist to offer (group by status, sort by
deadline, filter by priority) is meaningless on things to buy, and the row they
draw spends its width on a project ring and an urgency gutter a list has no use
for. What is left is a checkbox, a word, and a field that must not lose focus.
Mobile does use `SectionedDraggableList`, the drag layer underneath
`GroupedTaskList`, so an item can be dragged between aisles the way a task is
dragged between sections. That component draws no rows of its own.

**The composer commits without dismissing** — Enter clears the field and keeps the
keyboard, the sheet and the list; a running "N added" is the receipt. Capture here
is a burst, not one item, which is the one place a list composer must diverge from
the task composer. On mobile that is `blurOnSubmit={false}` plus
`submitBehavior="submit"`.

On mobile the composer has four more rules, all in `components/ListDetail.tsx`:

- **The row lands before the server answers.** `addListItem` puts a stand-in row
  in the cache, with an id starting `pending:` (`lib/list-item-add.ts`), and
  swaps the real row into its place when the insert returns. A failed insert
  takes the stand-in out, takes the "N added" count back down, and names the
  item in the toast. The stand-in ignores touches until the swap, because a
  tick or an edit would write to an id the database does not have. A refetch
  that lands mid-add merges the stand-ins back in (`fetchListItems`), or a
  burst would blink each row out for a round trip.
- **The text lives in `ListComposer`, not in the screen.** Held in the screen,
  every keystroke re-rendered the native header, every row and the pantry
  drawer. For the same reason the header's options, the row callbacks and the
  list's header, footer and empty elements are memoised.
- **The sheet moves in and out.** The scrim fades, and the card slides and
  fades on a view inside the one the keyboard moves, so the two transforms
  never overwrite each other. Closing keeps the card drawn until its exit has
  played, so it leaves with the keyboard instead of vanishing ahead of it. The
  plus button fades back in. Android's back button closes the sheet before it
  pops the screen. Reduce Motion lands on the end state.
- **The regroup at six items fades.** When the list splits into aisles, or
  folds back into one group, the list dips to 35% opacity and fades back up
  over 260ms. An opacity on a wrapper is the one thing that can animate here
  without fighting `SectionedDraggableList`, which positions its own cells.
  It is not a true crossfade: the old layout is gone on the frame the new one
  draws.

**Put away soft-deletes**, which is what makes a list standing rather than
disposable: the list survives, its history does not pile up in it, and the ids it
returns are an undo token `TasksApi.restore` takes directly. It was called "Clear
bought" until the pantry landed — see *Putting a list away no longer destroys
anything*.

**Web's sidebar section appears only once a list exists.** A permanent heading
for an unused feature is exactly the clutter this design argues against.

**Mobile went the other way**: Lists is one of the four tabs, always there. A
tab is not a heading in a list of headings — the bar has four slots and each one
is a place, so a permanent slot costs reach rather than clutter. See *The bottom
bar (mobile)*.

#### The item row: the circle completes, the text opens the editor

An item is a task, so it has everything a task has — notes, a photo of the label, a
store hint, a deadline. The row is the only way in to any of that, so its two
halves do two different things:

- **The circle ticks it off.** Nothing else does. On mobile the ring is 21px and
  the thumb is not, so its `hitSlop` stretches the target to the full height of the
  row and past its left edge — a walking tap still lands without looking.
- **The words open the item's editor** — web's app-wide `OpenTaskProvider` modal,
  mobile's `TaskEditModalV2` sheet.

The whole row used to tick. A click meant for "what did I write here" bought the
thing instead, and the only sign was a row moving into the cart.
`list-view.test.tsx` is the regression on web; there is no renderer on mobile, so
that half is verified on the simulator.

**On mobile the tick is the same gesture a task's is** (`components/ListItemRow.tsx`).
It was not: the row had no animation, no haptic, no undo, and it only reached the
cart when the refetch landed. It now shares `useRowExit`, `StruckText` and the
timings in `@do-done/shared` with `TaskItem`, so the ring flinches and fills, a
halo rings out, the title is struck through, and the row holds at full height
before collapsing. Swipe right to tick off, swipe left to delete — both with the
undo toast the rest of the app gives.

- **Not `TaskItem` itself**, for the reason the screen is not `GroupedTaskList`:
  that row spends its width on an urgency gutter, a project ring, a focus star and
  a subtask breadcrumb, none of which an item has. What is shared is the
  behaviour, not the layout.
- **The swipe-left panel is one tile.** A task offers Today and Tomorrow beside
  Delete; a thing to buy has no day worth moving.
- **No burst and no streak**, as before. `sparkReason` already returns null for an
  item — the last thing in the basket is the last thing in *every* basket — and
  buying milk must not hold a run of working days alive.
- **A tick moves the row; it does not remove it.** So `toggleComplete` patches the
  item's status into `listKeys.items()` in place rather than filtering it out, the
  one root in the app with that shape. Without it the row collapsed out of its
  aisle and the item reappeared in the cart a round trip later, which reads as it
  vanishing and coming back. `lib/list-item-complete.test.ts` asserts the frames in
  between, since the settled state was always right.
- **The row key carries which side of the list the row is on**, not just the
  id (`rowKey` on `SectionedDraggableList`). A row shrinks its own height on the way out, and the patch above then moves
  it between the aisles and the cart. Keyed by id alone, React reconciles those as
  the same element whenever the row lands at the same index in the flattened list,
  so the instance survives with its exit state still collapsed and is drawn at zero
  height in its new section. With one item on the list that is *every* time: a
  "Got it · 1" header over nothing at all. This is the `keepsCompleted` trap on the
  task row, reached from the other direction, and it is invisible to CI — there is
  no renderer here, so it was caught on the simulator and can only be caught there.

#### Dragging an item (mobile)

**A long press picks an item up, the same as a task.** Drop it under another
header and it is filed there. Let go without moving it and `ItemSheet` opens,
which is what the long press did before.

| Dropped into | Write |
| --- | --- |
| an aisle | an `aisle:` tag, plus the lesson the item sheet teaches |
| Other | the tag and the lesson cleared, if the lexicon does not know the words |
| Got it (Done on a checklist) | `status: 'done'`, which on a shopping list records the buy in the pantry |
| out of Got it | `status: 'not_started'`, as an un-tick on the ring does |

`itemDrop` in `apps/mobile/lib/list-item-drop.ts` holds that table as a pure
function, tested in node.

- **A drop into Other is refused for words the lexicon knows.** No tag means "no
  aisle" (see *Aisle corrections are remembered*). Clearing the tag hands milk back
  to the lexicon, which files it under Dairy, so the row would land somewhere it
  was not dropped. It goes back to where it was picked up instead. A caller refuses
  by returning `false` from `onMove`. Invalidating does not work for this: a
  refetch that comes back unchanged leaves `sections` unchanged, nothing re-seeds
  the rows, and the row stays where the finger left it.
- **Only aisles with something in them are drop targets.** `groupByAisle` emits no
  empty groups, and twelve empty headers would bury a short list. The item sheet
  still lists every aisle.
- **A short list has no aisles to drag between.** Under `AISLE_GROUP_MIN_ITEMS` it
  is one unlabelled group, so its sections are that group and Got it. Reordering
  and ticking by drag still work.
- **A drop writes the one item that moved.** A new item gets the last key in the
  user's order (*Task order*), so it lands at the bottom of its aisle, where people
  look for it, whatever was dragged before. This used to need the dragged run
  ranked below zero (`aheadOfNew`), because items were created with 0 and a drag
  stamped 1000 and up.
- **The lesson is put in the cache before the write** (`previewAisleLesson`). The
  drop changes the row's tag in the cache at once, and a row with no tag falls back
  to the memory, which still holds the old lesson until the write lands. Without
  the preview, an item dragged into Other stopped in its old aisle for a round trip
  first.
- **A checklist drags too.** It is one flat group plus Done, so a drag reorders an
  item or ticks it. Holding still does nothing there (`onHold` is absent), because
  a checklist has no aisle or store to correct.
- **In All shopping a drop moves one item.** That view interleaves every shopping
  list's items in the task order, and each list's own view sorts by the same
  order, so the item keeps the same place relative to its list's other items in
  both.
- **Dropping into Got it plays no completion animation and offers no undo toast**,
  the same as dropping a task into a Done column. Dragging it back out is the undo.
- **The hold and the drag share a start.** `resolveDrop` tells them apart by
  whether the drop slot ever moved (`onPlaceholderIndexChange`), because
  `from === to` alone cannot tell a row that never moved from one that went out and
  came back. A thumb that wobbles without shifting the slot still opens the sheet.
- **Not yet seen on a device.** Typecheck, the node tests and a full Metro bundle
  pass.

#### The row shows the store and the scheduled day

`itemSubline` in `@do-done/shared` builds the muted line under an item's name. It
returns the shops, then the scheduled day, then the deadline. The caller joins the
parts with a middot.

**The shops are one part, not one each.** `storeLabel` names them as a phrase —
"Target or Costco" — because the caller's middot separates *kinds* of fact, and
"Target · Costco · Sat" reads as three of the same kind when two of them are one.

**An unset field adds nothing to the line.** No placeholder, no empty chip, no
reserved space. Most items have a name and nothing else, so most rows are a single
word. This is the rule `rowSubline` follows for tasks.

**An overdue item prints its age rather than its date** — "3 days ago", not
"Aug 26". The age says this is something you keep forgetting, which a date does
not.

`itemSubline` does not call `rowSubline`, because a task row and an item row need
different facts. An item has no project worth naming, since it is the list you are
looking at. It has no status worth naming, since the tick says it. It has no
recurrence. It does have a store, which a task row has nowhere to show. The only
part they share is the date.

Two layout rules:

- **The title wraps.** Web used to set it to one line with an ellipsis, inside a
  grid that split into two columns from `sm`, so names clipped at roughly half the
  page width. The grid splits at `lg` now, and the title wraps to as many lines as
  it needs.
- **Both rows align to the top.** A ring centred against a two-line title looks
  detached from the word it ticks off. On mobile this meant moving `flex: 1` off
  the title and onto the column that wraps the title and its subline. Flex-basis
  resolves against the container's main axis, so a `flex: 1` left on a `Text`
  inside a column sets a vertical basis of 0 and collapses the title to height 0.
  This is the same mistake already documented on the task row's title.

**A list's own name, icon and colour are editable from the list.** Web's
`ProjectActions` — the same Edit button a project page has, since the form behind
it already knows how to say "Edit list" — sits in the header of `/lists/<id>`.
Mobile's `ProjectFormSheet` grew an edit mode beside its create mode (prefill,
Save, and a Delete behind a confirm), opened from the pencil in the list's title
bar. That sheet is also mobile's only way to delete a list.

**Two cache bugs came out of the same root**, and both are worth not
re-introducing. A list's items live under `listKeys`, not `taskKeys`:

- The optimistic sweeps in `task-queries.ts` are scoped to `taskKeys.all`, so
  ticking an item wrote to Supabase and left the row exactly where it was until the
  screen was left and re-entered — on the one surface where the tick *is* the
  feedback. `TASK_LIST_ROOTS` is now the list of roots holding a `Task[]`, and every
  sweep walks all of them. Only `listKeys.items()` is in it: `index()` caches
  `Project[]`, which is an array and would sail through an `Array.isArray` guard
  into an updater written for tasks.
- `createProject` invalidates the project caches, which the lists index is not among,
  so a list created on the phone left the screen saying "No lists yet".
  `ProjectFormSheet` invalidates lists explicitly after every write.

`listKeys` is therefore *defined* in `task-queries.ts` beside `tagKeys` and
re-exported from `list-queries.ts`, because the reverse import would be a cycle.

### The pantry: what you bought before

A shopping list never finishes. It empties and refills, and most of what goes on
it has been on it before. `list_pantry` records that history, so putting an item
back is one click instead of typing the word again.

**The history could not be derived from past items.** `TASK_TRASH_RETENTION_MS` is
one hour, and `purgeDeleted()` runs on every launch and every return to the
foreground. Putting a list away soft-deletes its bought items, and the purge
destroys them within the hour. Anything computed by sweeping past items would have
forgotten the week by that afternoon.

Keeping those rows instead is the obvious alternative and does not work. Buying
milk weekly for a year is 52 rows for one word, each carrying its own tags,
attachments and sort order. The drawer would have to group them back into one line
anyway, and "deleted" would stop meaning deleted.

```
list_pantry (user_id, list_id, term)
  title            as last written
  last_bought_at
  buy_count
  gaps             days between the last ten buys, oldest first
  stores           every shop it was last bought at
```

`term` is `learnableTerm(title)`, the same key `list_term_aisles` uses, so "6 eggs"
and "eggs" are one entry. The composite primary key handles concurrency the same
way that table does: two devices ticking milk settle on last-writer-wins rather
than creating a duplicate row.

**The pantry is per list. `list_term_aisles` is per user.** They are kept separate
on purpose. "Bananas are produce" is a fact about the language and holds on every
list someone keeps. "Milk comes from Trader Joe's" is a fact about one kind of
shopping. Folding one into the other would scope the aisle memory down to a single
list, so the pantry stores no aisle at all and `itemAisle` still answers that
question.

**Every shop is remembered, not the last one.** An item put back from the drawer
arrives carrying all of them, because an item named at two shops was named that way
for a reason and re-adding the second at the shelf every week is the work the drawer
exists to remove. An item bought without naming a shop leaves the remembered ones
alone rather than clearing them: an unnamed buy says nothing about where, and the
remembered shop is still the best guess there is.

**A buy is recorded in `TasksApi.update`**, the one door web, mobile and MCP all
write through. `clearGot` was the other candidate and would miss two cases: an item
ticked but never cleared, and an item deleted by hand after being bought.

The write is fire-and-forget, and its errors are swallowed. The task row is already correct. A lost pantry entry costs
one extra correction later; a failed tick costs the user the thing they came to
buy.

`list_pantry.stores` replaced a single `store` column in
`20260830000001_pantry_stores.sql`. That migration leaves the old column in place
and keeps a single-store overload of `record_pantry_buy` beside the new `text[]`
one, so a client on the previous bundle keeps recording rather than failing: it
writes the new column, and PostgREST picks the overload by the argument names in
the request body. `PantryApi` reads `stores` and falls back to `store`. None of
that covers a client running *ahead* of the migration — a select naming a column
the table does not have fails outright, and `load` reports that as an empty
pantry — so apply the migration before shipping the bundle.

**`record_pantry_buy` does the upsert, the count and the gap in one statement.**
Reading the row, computing the gap in the client and writing it back would take two
round trips on one of the most repeated actions in the app, and would lose a buy
when two devices tick the same item at once. Same-day repeats are ignored, so tick,
untick and tick again cannot inflate the count or store a zero-day gap.

**A missing or unreadable `list_pantry` degrades to a plain shopping list.**
`PantryApi.load()` returns an empty array rather than throwing, so the drawer and
the due strip simply do not render, and the record error is swallowed inside
`TasksApi.update`. The row and `@store` need no schema change and work either way.

#### Putting a list away no longer destroys anything

"Clear bought" is now **Put away**. The write is unchanged — the bought items are
still soft-deleted, and `TasksApi.restore` still takes the returned ids as an undo
token. What changed is that each of those items was recorded in the pantry when it
was ticked, so nothing worth keeping is lost.

**So clearing stays one unconfirmed tap.** Making it harder would cost time on
every shopping trip to prevent a loss that no longer happens. The extra step moved
to deleting a pantry entry instead, which is the one action on these screens that
cannot be undone: an ✕ on hover on web, a long press on mobile, one item at a
time.

#### The drawer, and what it leaves out

The drawer sits below the list and holds three bands: last 2 weeks, last 2 months,
earlier. `pantryBands` builds them, newest first within each, and drops any band
that is empty.

**Only the first band is open.** After a year "Earlier" holds hundreds of rows, and
a list screen should not open two screens below its own list. You reach that band
through the composer instead: `searchPantry` matches a few typed letters against
every entry, including those in collapsed bands, and adds the item with its store
attached.

**Entries already on the list are excluded**, from both the drawer and the
suggestions. This stops the drawer duplicating the list. It also makes an
accidental tick self-correcting: un-ticking puts the row back on the list, which
hides its pantry entry again.

**The sandbox seeds a history across all three bands.** An empty drawer shows
nothing useful, and a visitor to `/demo` has no shopping history of their own.

#### Cadence: measuring the rhythm rather than guessing it

The two-week and two-month bands approximate an item's buying rhythm rather than
measuring it, so they mis-sort some items. Rice bought three weeks ago lands next
to a genuine one-off. Milk bought fifteen days ago drops a band.

Once an item has been bought three times, its own gaps answer the question
directly. The list opens on **Probably due**: entries past their own measured
interval, each a pill that adds the item. The bands stay below for anything with
fewer than three buys, which is every entry on the first shop after this ships and
a shrinking share afterwards.

**Entries are ranked by how far past its rhythm each item is, not by age.** Two
weeks late on milk matters more than two weeks late on rice, and only the ratio
captures that.

Four rules, each of which stops the feature becoming annoying:

- **Three buys before it claims anything** (`CADENCE_MIN_BUYS`). Two buys is one
  gap, and one gap proves nothing. Salt bought in January and again in March would
  otherwise announce a two-month rhythm.
- **A median, not a mean.** This is why `gaps` is an array rather than a running
  average. One holiday drags a mean far enough that a weekly item never reads as
  due again.
- **Due expires** (`CADENCE_STALE_FACTOR`, three times the interval). Past that an
  item has been abandoned rather than left late. Without the ceiling every item
  eventually becomes due and stays due, and something given up on years ago ranks
  first.
- **The label hedges.** `cadenceLabel` says "about weekly", not "every 7 days". The
  estimate comes from a handful of shopping trips, and the wording should say so.

The strip is capped at six pills (`CADENCE_MAX_SUGGESTIONS`), and due entries are
removed from the bands below, so nothing is offered twice on one screen.

### Known traps

- **A write built from a filtered getter destroys what the filter hid.** The demo
  sandbox's `create`/`update`/`reopen` did `write([...this.tasks, task])`, and
  `write` replaces the whole array — which already made the previous delete
  un-undoable, and would have wiped every list item. They build from `allTasks` now.
- **An optimistic append plus a parent re-sync is a race**, and which side wins
  differs by surface: against Supabase the append lands first, but the demo's write
  is synchronous so its re-render arrives *before* the append and the row showed
  twice. Both composers dedupe by id. Mobile's stand-in row is swapped for the
  real one by the same rule: if a refetch has already brought the real row in,
  the stand-in is dropped rather than replaced (`settlePendingItem`).
- **`Project.kind` and `Task.is_list_item` are optional on read**, and default to
  `tasks`/`false` through `projectKind()`. A deploy that lands ahead of its migration
  must not fail to parse, and defaulting either the other way would hide a whole
  project's tasks from the app.

## Deleting a task

The other way a row leaves a list, and until recently the only one with no gesture
at all: the row was there, the list came back one shorter, and nothing on screen
said which. **Deletion is the opposite of the completion gesture**, not a red
repaint of it, and the two must not be confusable at a glance:

```
completion   hold at full height reading as done, then slide RIGHT   filed
deletion     dim and tint where it stands, then slide LEFT           removed
```

```
  0 → 200   the row dims to 50% under a red wash    hold
200 → 440   height closes as it slides 36px left    collapse
```

**Direction carries it.** Rightward continues mobile's swipe-right-to-complete;
leftward continues the swipe that reveals Delete. A tap inherits each vector for
free, and neither reads as the other even peripherally. The deletion is also
*shorter* than the completion's 680ms and travels further. That hold marks a
state the task passed through; this one only has to be long enough to see which
row is going.

Constants and their rationale live beside the completion's in
`packages/shared/src/constants.ts`. `delete-motion.test.ts` asserts the
relationships rather than the numbers: leftward against rightward, shorter against
longer, and both envelopes comfortably inside the undo window.

- **The row hears about its own deletion through a window event**
  (`lib/task-delete-events.ts` on web). A completion is started by a control *in*
  the row, so the row can animate itself; nothing about a deletion is. It comes from
  the right-click menu, the editor modal (which may be open over a different page
  entirely), the bulk bar, and a keyboard shortcut — none of which own a row, and two
  of which act on rows that are not mounted. The fan-out comes with it: a task showing
  in two lists is two rows, and both are leaving.
- **`useDeleteTasks` is the one door**, and it fixes the sequence at the door rather
  than at four call sites: announce, write, toast, then refresh once the envelope is
  spent, so the removal lands on an already-invisible row. Two of those call sites used
  to show an undo toast, one showed nothing at all, and deleting from the editor modal
  was a permanent delete with nothing offering it back.
- **The condemned wash outranks selection and hover both.** A row that is going has
  nothing useful left to say about being picked or pointed at, and this is the only
  moment red means "leaving" rather than "overdue".
- **The dim holds its value through the collapse.** Letting it lapse there multiplies
  a row fading to zero by one fading back to full, and the row visibly *brightens* on
  its way out — which is why the travel layer carries two transition durations, one per
  property.
- **Mobile has no confirm dialog either.** It had one, and its stated reason was the
  absence of an undo; that reason is gone. Asking first *and* offering an undo
  afterwards is asking twice. `deleteTask` takes a `holdMs` so the optimistic cache
  patch waits for the animation, exactly as `toggleComplete` does.

### A row that moves to another list (mobile)

The third exit, for a task that still exists and is still open but now belongs
somewhere else. It fades where it stands, then closes, and does not travel:

```
completion   hold reading as done, then slide RIGHT   filed
deletion     dim where it stands, then slide LEFT     removed
move         fade where it stands, then close         moved
```

```
  0 → 180   the row fades out at full height    fade
180 → 400   height closes, no slide              collapse
```

Constants are `TASK_MOVE_*` in `packages/shared/src/constants.ts`, tested beside
the deletion's in `delete-motion.test.ts`. `useRowExit().startMove()` plays it.

It plays in two places. Each used to make the row vanish in one frame, and the
rows below jumped up a row height.

| Where | What moves the row |
| --- | --- |
| Swipe left → Today / Tomorrow | `updateTask(id, input, { holdMs })` |
| Reopening on the Completed screen | `toggleComplete(id, false, { holdMs })` |

- **The write goes out on the tap; only the cache patch waits.** Same contract
  as `deleteTask`'s `holdMs`. A failed write never moves the row, and the row
  un-collapses.
- **The list decides whether a reschedule leaves, not the row.** "Tomorrow"
  takes a row off Today, moves it to another day on a date-grouped Upcoming, and
  leaves it where it is on All grouped by status. Each list passes `TaskItem` a
  `leavesSection` predicate built from the function it places rows with
  (`lib/row-leave.ts`): Today's universe, Upcoming's `upcomingSectionKey`, or
  `applyDisplay` for `GroupedTaskList`. A row whose section does not change gets
  no exit. Moving between Overdue, Focus and Other on Today is a move within the
  list.
- **A row that moves to another section of the same list snaps back to full
  height when the patch lands.** The list keys rows by id, so it reuses the
  collapsed instance in the new section. Left alone, that is the row-key trap
  in *The item row*: a row drawn at zero height. `TaskItem` calls
  `useRowExit().reset()` in a layout effect when the task it was moving
  changes, so the reset lands before that frame is painted.

### Overdue is an ordinary section on Today (mobile)

**A late task on Today can be opened, ticked, swiped, selected and dragged like
any other row.** Overdue used to be a red card in the list's header, with rows of
its own that offered reschedule buttons and nothing else. A late task could not be
opened or completed from Today, and "Select tasks" skipped it.

- **It is the first section of Today's list**, and is left out when nothing is late.
- **"Reschedule all" in its header opens the quick days** for every task in it. It is
  a `SectionHeaderAction`, a gesture-handler button, because the header is pinned
  (see `SectionHeaderButton`).
- **The rows fold away after it.** They have played no exit of their own, so
  `noteLeaving` names them and `planTransitions` keeps them, and their header, as
  ghosts for the length of the fold.
- **Dragging a task out of Overdue also schedules it for today**, or it would go
  straight back. A drop into Overdue is refused.
- **`rescheduleInput` (`lib/reschedule.ts`) builds every one of these writes.** It
  moves a deadline that would be left in the past. Left behind, the deadline keeps the
  task overdue.
- **A drag to another day, everywhere else, goes through `dropDayInput`**
  (`packages/shared/src/utils.ts`): Upcoming and the lists grouped by date, on web and
  mobile. It moves a deadline only when that deadline has already passed, and clears it
  on a drop among undated tasks. A deadline still to come stays, because a drag says
  when you plan to do the task, not when it has to be finished.

### A row that moves to another list (web)

**An edit that moves a row animates the move.** Web lists come from the
server, so every edit ends in `router.refresh()`. A rescheduled task used to sit
unchanged for the length of the round trip, then vanish, and the rows below
jumped up in one frame.

Two parts, both started from `applyPatch` in `task-item.tsx`, which every row
edit goes through: the right-click menu (`onApply`) and the inline chips.

- **The row answers at once.** The new value paints on the row before the
  write goes out. If the edit touches a field that can move the row
  (`MOVING_FIELDS`: scheduled date, deadline, project, status), the row also
  dims to 55% until the refreshed row arrives. A failed write puts the row back
  and shows a toast.
- **The list animates whatever the refresh changed** (`lib/row-motion.ts`).
  The row cannot know whether it is leaving: Today drops a task moved to
  tomorrow, Upcoming moves it to another day, All keeps it. Only the new render
  knows. So `beginRowMotion` measures every `[data-task-shell]` once a frame
  while the write is in flight. When the DOM changes it compares the last
  measurement with the new layout:

  | Row | What plays |
  | --- | --- |
  | Gone from the DOM | A copy fades out where it stood (`TASK_MOVE_FADE_MS`) |
  | Same task id, new place | Glides there (`TASK_MOVE_COLLAPSE_MS`), after the fade if something left |
  | New | Fades in |

  These are mobile's move timings, so the two platforms close a gap the same
  way. Rows match by task id, not by DOM node, so a row React remounts in
  another group still glides.

- **Every refresh goes through `useRowMotion().refresh`**, never
  `router.refresh()`, and lint enforces it. React in Next 16.2 can finish a
  refresh and then not draw it until some other state changes. About a third of
  completions and undos stayed off the screen that way. The provider nudges
  React every 250ms while a refresh is pending (`NUDGE_MS`).
- **`RowMotionProvider` owns the refresh**, mounted in `(app)/layout.tsx` and
  `DemoShell`. The watcher must run until the refreshed list is in the DOM, and
  the component that made the edit is often the row that leaves, which never
  sees its own transition end. Without the provider (Storybook, tests) nothing
  animates and the edit still lands.
- **It uses `Element.animate`**, which composes over the rows' inline styles
  and CSS transitions without writing to them.
- **A glide only restarts when the row's place in the layout changes.** One
  edit produces several DOM changes (the paint, the write, the refresh, the
  copy going in). Restarting on each one cut the hold short.
- **It skips changes that are not edits**: a navigation (the path changed),
  more than 8 rows leaving, or most of a list replaced.
- **Reduce motion turns it off.**
- **Bulk edits use it too** (`useBulkActions`). Completion and deletion keep
  their own exits; the completion's Undo uses the watcher to fade the row back
  in.
- **The provider runs one refresh at a time.** A refresh asked for while one
  is in flight runs once that one settles. Two that overlap while a history
  traversal is settling make Next give up on the soft refresh and load the page
  again, on the URL the first one started from. Closing the task editor did
  exactly that: it pops its `?task=` entry with `history.back()` and refreshes,
  and the save it flushes on the way out refreshes again. The page reloaded and
  the editor opened again on the task just closed.
- Not verified at real network speed: the demo writes instantly, so it was
  checked there with a temporary delay added to the demo's `update`.

#### The task editor holds a move until it closes

**An editor edit that moves the row is shown on the list when the editor
closes, not while it is open.** The editor sits over the list behind a blurred
backdrop. A row that moved there was simply gone when the editor closed, and
the rows around it had already jumped.

- **While the editor is open, a save that leaves a moving field different from
  the row the list shows does not refresh the list.** `movesRow` in
  `lib/row-motion.ts` is the test, over the same `MOVING_FIELDS` the row uses.
  Other saves refresh as they land, as before, so a renamed task still renames
  under the editor.
- **Closing plays the held move.** `closeNow` measures the list, dims the row
  (`dimTaskRows`: the same 55% as a row's own pending edit, put on with
  `Element.animate` because the edit was not made by the row), and then
  refreshes. A row that leaves fades out from the dim; one that stays has the
  dim lifted when the watch stops.
- **A save still waiting at close plays the move instead of the close.** The
  autosave flushes it as the editor unmounts. A refresh sent at close could read
  the row before that save lands, so the close hands its watch to that save's
  `onSaved`. If that save fails, the dim lifts when the watch times out (10s).
- **A drill to another task does not play the move.** The list stays as it was
  until the editor closes, and the close's refresh moves the row without a dim.
- **The trade:** a task moved in the editor stays in place under it until close.
  Mobile's editor makes the same trade (*The task editor sheet (mobile)*).

### "Show completed" marks the row done in place

On a list that keeps done tasks, completing passes `keepInLists` to
`toggleComplete`, which marks the row done in every `taskKeys.lists()` cache
instead of filtering it out. Filtering removed it from `everything` and
`project`, which do hold done tasks, so the check never showed and the row came
back under Done a round trip later. Each view's own filter hides done rows when
Show completed is off (`filterTasks`, `todayUniverse`, Upcoming's section
builder), so the in-place patch never shows a done row where it should not.

- **The inbox cache is still filtered.** Its query is `status = inbox`, and the
  Tasks tab badge counts it directly. For the same reason the Inbox screen
  passes `keepsCompleted={false}`, so its row plays the completion exit even
  with Show completed on.
- **Curated Upcoming never keeps a done row**, whatever the config says, so it
  no longer passes `keepsCompleted`. With Show completed on, its rows used to
  skip the exit and vanish.
- **The patch waits `TASK_COMPLETE_HOLD_MS`** (`TASK_COMPLETE_CHECK_MS` for a
  reopen), so the check is seen where the row is before the row moves into its
  Done section. The row does not collapse, so the row-key trap in *The item row*
  does not apply: an instance reused in its new section is still full height.
- **Reopening patches the active lists in place too**, and tag and search
  results are patched in place on both. Before, a reopened row there kept its
  done styling until the refetch.

**Not yet seen on a device.** Typecheck, the node tests and a full Metro bundle
pass.

### Undo gives back the same task

**Nothing is destroyed when you delete.** `tasks.deleted_at` is stamped, the row is
hidden from every read, and `restore()` clears the column again. So the task that comes
back is the same row: same id, same subtasks, same attachments, same location links,
— and every `/task/<id>` link handed out before the delete still works.

It used to recreate from a client-side snapshot (`create(toCreateInput(task))`), which
gave back a *new* row wearing the old title. Its subtasks and files had gone with the
cascade the moment the hard delete landed, and nothing the client held could bring them
back. The Undo button was misreporting what it did.

| Method | What it does |
| --- | --- |
| `TasksApi.delete(id)` | Stamps `deleted_at` across the subtree. Returns the ids it touched. |
| `TasksApi.restore(ids)` | Clears it again. One UPDATE, idempotent. |
| `TasksApi.purgeDeleted()` | Hard-deletes anything past `TASK_TRASH_RETENTION_MS`, clearing the Storage bytes first. |

- **The returned ids are the undo token.** They were computed against the *live* tree,
  so a subtask deleted separately five minutes ago is not among them and the parent's
  undo correctly leaves it deleted. They also cover rows the caller never knew about — a
  task's subtasks are not on screen, so undo cannot work off what the list handed it.
- **Every read filters, and there is one place to forget it.** `TasksApi.read()` is the
  private helper all fifteen reads start from, and it is the *whole* mechanism:
  **`tasks_select` is the plain `user_id = auth.uid()` and must stay that way.** Reads
  outside `TasksApi` — busyness, project counts, the calendar re-push
  routes — each carry the filter explicitly, because a deleted task that still counts
  against its project makes the sidebar disagree with the list it opens.
- **A select policy may not hide a deleted row, and this was tried.**
  `20260810000002` added `and deleted_at is null` to `tasks_select` as a backstop, and it
  made deleting impossible. Postgres applies SELECT policies to an UPDATE's *result* rows
  when the statement has a RETURNING clause, and PostgREST's UPDATE always has one — it
  reads the count back out of a CTE even under `Prefer: return=minimal`. The write landed,
  the resulting row had `deleted_at` set, the policy rejected it on the way back, and every
  delete on both apps came home 403. (The USING clause being checked against the row as it
  *was* is true, and is the other half of the sentence.) It also killed `purgeDeleted()`,
  whose `not deleted_at is null` lookup runs over the anon key from the apps and matched
  nothing. `20260811000001` reverts it; the reasoning is written out there.
- **`restore()` never reads the rows it restores.** It is one UPDATE by id, which is what
  makes it idempotent and lets it run without the caller holding anything but the ids
  `delete()` returned.
- **The calendar trigger knows about it.** A soft delete is an UPDATE, so the trigger's
  DELETE branch never fires and a deleted task's Google Calendar event would sit there
  forever. One clause — `deleted_at is null` — in each syncable predicate turns a delete
  into the existing "enqueue a delete" branch and a restore into the existing "enqueue an
  upsert" one. `isSyncable` in the calendar worker carries the same clause and **must stay
  in step**, or an upsert queued from before the delete re-creates the event.
- **This is not a trash can.** Nothing in either app lists deleted tasks or offers a way
  to reach them, and `TASK_TRASH_RETENTION_MS` is an hour — close to the undo window rather
  than comfortably past it, because "deleted" has to keep meaning deleted. The window is
  slack for the purge sweep, not a feature.
- **The purge is driven from the apps**, riding along with the status-sync sweep on both
  platforms (web's `StatusSyncRunner`, mobile's `sweepStatusSync`). Same shape, same
  reasoning: one filtered read that finds nothing in the ordinary case, and no
  infrastructure a preview deploy will not have. It never triggers a refresh — the rows it
  destroys have been invisible since they were deleted.
- **The demo sandbox soft-deletes too**, and needs the filter in *two* places:
  `DemoTasksApi`'s `tasks` getter, and `useDemoData`. The demo screens read the store
  directly rather than calling `list()`, so without the second one a deleted task simply
  stayed on screen. The real app has no equivalent gap; its lists are server components
  that go through `TasksApi` like everything else.

### Undo for reschedules and bulk actions (mobile)

**A swipe to Today or Tomorrow, every action on the bulk bar and "Reschedule all"
show a toast with Undo.** Bulk delete used to ask first and say "This cannot be
undone", which was false. It does not ask now, the same as deleting one task.

| Piece | Where |
| --- | --- |
| Which fields go back, in what order, and the toast's words | `lib/undo-write.ts` (pure) |
| The writes | `undoFieldChanges`, `reopenTasks` and `restoreTasks` in `lib/task-queries.ts` |

- **`updateTask` and the `bulk*` writes return `undo`.** It puts back the fields the
  write changed, for the rows that landed, and throws if any did not go back.
- **The rows return on the tap**, into the lists they were in before the write. The
  refetch has usually dropped them from those by then.
- **A status goes back in a second write.** The status ↔ schedule setting moves a task
  to Next when its date changes, and the undo changes the date again. It ignores a
  status sent in the same write as a date.
- **The auto-sync notice goes in the same toast** (`callerShowsNotice`). One toast shows
  at a time, so a second would replace the first and take its Undo away.
- **Undoing a bulk move sends parents before subtasks**, because moving a parent moves
  its subtasks.
- **A subtask filed in a different project from its parent goes back to its own.** The
  move takes it along, and afterwards nothing says where it was. So a bulk move reads
  the subtasks first (`TasksApi.listDescendants`), and the undo writes those ones after
  their parents (`strayedSubtasks`).

### The undo window

`UNDO_TOAST_TTL_MS` is **9 seconds**, up from six, and both platforms read it from
`@do-done/shared` so the promise cannot differ by platform. Six was measured against the
wrong thing: the time it takes to *read* the toast, not the time it takes to notice the
list is wrong, work out which row went, decide that was not what you meant, and get the
pointer down there.

The toast is the only way back from a deletion, so it stops being a white card on a white
page:

- **Dark on both themes**, outside the page's palette entirely. It is the only element on
  screen that is temporary and irreversible if missed.
- **Undo is a filled control**, not a text link beside a message.
- **The window is drawn draining** — a hairline bar under the button, linear because it
  reports a fact rather than expressing a feeling. That is the difference between "there is
  an Undo" and "there is an Undo *and you have time*", which is why the window was
  widened.
  Web sets the CSS animation's duration from the constant; mobile drives an
  `Animated.Value` from the same mount as the dismiss timer. Either way the bar and the
  timer cannot disagree.
- **⌘Z takes it back** (web), bound only while a toast with an undo is up, and never when
  the event target is an input, textarea, or contenteditable. The shortcut is a convenience
  over the button and must never be the reason a half-typed title loses its last word. The
  binding is advertised on the button, since one nobody is told about is one nobody
  presses.

Three mobile rules, in `components/UndoToast.tsx` with the decisions in
`lib/undo-toast-motion.ts`:

- **Showing a toast re-renders nothing else.** The context carries only `show`,
  and both it and the value object are stable. The toast's own state lives in a
  child `ToastHost`. Every task row reads this context and context ignores
  `React.memo`, so a new value object per toast re-rendered every row on screen
  while the completed row was still animating out.
- **A second toast replaces the first in place.** It keeps full opacity, swaps
  the text, dips a few points and springs back, and restarts the bar and the
  timer. It used to reset opacity to 0 first, so two completions in a row
  blinked. A fade-out unmounts only if it finished and its toast is still the
  current one (`shouldUnmountAfterFade`); otherwise a toast shown within the
  150ms fade after tapping Undo was wiped at once.
- **On a tab screen it sits beside the add button and follows the tab bar.** It
  rests above the expanded bar, inset from the right by the add button's width,
  and moves down by what the bar sheds as it minimizes, off the same shared
  value, as a transform. The toast is mounted in the root layout, above the tab
  navigator, so `TabBarMinimizeProvider` publishes its progress through
  `useVisibleTabBarProgress()` while the tab bar is on screen. That includes a
  transparent modal over the tabs (quick-add, a task), which unfocuses them but
  still draws the bar (`tabsShowing`). Off the tabs it sits above the safe
  area, and a toast that is up when the bar comes or goes slides to its new
  height. Reduce Motion lands on the end state; the draining bar still drains,
  because it is information.

## Swiping a task row (mobile)

Swipe **right** for the single Done/Reopen action, which the row plays itself and then
closes. Swipe **left** for Today / Tomorrow / Delete, which are buttons and wait to be
tapped.

### Wait for the swipe to settle before completing

**A swipe past the threshold says two things, and they are sequential**: the row is let go
of, and *then* the task is done. Both used to fire on the release frame, so the check had
sprung, the halo had rung out and the strike-through was drawn while the row was still 90px
to the right and travelling. The travel then read as the row catching up with something
that had already happened, which is what made a return that really was animating feel like
a snap back to the edge.

Two constants in `apps/mobile/lib/swipe-actions.ts`, derived from each other and tested
together:

- **`SWIPE_RETURN_SPRING`** is the spring the row travels home on. It is deliberately
  underdamped (ζ ≈ 0.81) with clamping off, so the row decelerates into its resting place
  instead of arriving there. gesture-handler's default was critically damped, which has
  no deceleration to see. The overshoot is ~1.4%, and that is the intent: past the row's
  own edge there is only the list background, so a bounce big enough to *see* would read
  as a gap opening beside the row.
- **`SWIPE_RETURN_MS`** is how long the completion waits, matched to that spring's envelope
  (~3% of the distance left, the frame the row visibly lands on). It is a delay in front of
  the completion, not an extension of it: the 680ms exit envelope, the hold the write waits
  out, and the undo window are all downstream and untouched.

- **`energyThreshold` is what ends that spring.** The panel behind the row stays
  mounted until it does. The spring used to set `restDisplacementThreshold`, which
  Reanimated 4.1 no longer reads, so it ran on long after the row looked home and
  the green panel showed through the completed row as it faded.

The wait is a timer, not the spring's finish callback. That fires when the spring
is *numerically* at rest — later than the frame the eye reads as landed, and never at all if
anything interrupts it, and a swipe that silently failed to complete the task is far worse
than one that completes a frame early. `handleToggle` cancels any pending timer, so a ring
tap during the return cannot be undone by the swipe that was still owed. Reduce motion skips
the wait: there is no travel to wait for.

**The rows swipe with `SwipeRow`** (`components/SwipeRow.tsx`), not gesture-handler's
`ReanimatedSwipeable`, which cost 40% of scrolling a list (see *What a row costs to
mount*). What a release does is `swipeRelease()` in `lib/swipe-actions.ts`, tested:
right far enough completes, left far enough opens the buttons, and a row that is open
only ever closes. The old library reported the direction of the *gesture* rather than
the panel that opened, and reading that backwards once made the delete gesture complete
the task. `swipeRelease` names the outcome instead.

- **The buttons are mounted when a swipe first uncovers them**, and go when the row is
  home. The widths come from constants beside the styles that draw them.
- **A row caught mid-spring does not jump**: a drag starts from where the row is.
- **While the buttons are out, a tap on the row only closes it**, the same as before.
- **Checked on the iOS simulator and the Android emulator**, not on a phone: swiping,
  the buttons and completing. On iOS, a plain swipe of about 0.35s did not open the panel there, on the old
  library as well as the new one, while faster and slower ones did.

**Those three buttons may not be `Pressable`s**, and this is not a style preference. They
are rendered *inside* `SwipeRow`, so the row's pan gesture is their ancestor, and it
activates after ten points of horizontal travel. React Native cancels the press responder
the instant an ancestor gesture handler activates — the same rule that stops a button firing
when you start a scroll on it. So a tap whose thumb was still gliding out of the swipe that
opened the panel was swallowed whole: `onPress` never ran, nothing was written, and the
swipeable's release handler re-settled the panel where it already was. No error, no toast,
no row movement, and a second tap usually worked. They are `BaseButton`s from
gesture-handler now, with `disallowInterruption`, so the press is decided in the arena the
pan competes in and claims the touch on the down event rather than losing to the pan
afterwards. The trade is that a drag can no longer *start* on a button; the row body is
still there to drag, and it is what closes the panel.

**The cancel, the patch and the rollback around an optimistic write must name the same
roots.** `patchTaskLists` grew a second one when shopping lists arrived
(`listKeys.items()` holds ordinary task rows), while `cancelQueries` and the snapshot either
side of it still said `taskKeys.all` alone. Both gaps read as the same thing — the row not
moving. `invalidateTasks()` refetches `listKeys.all` after *every* write, so on a list there
is usually a fetch in the air; it was sent before this write existed, so its answer is the
state the user is trying to change, and landing on top of the patch puts the row back for a
whole round trip. `cancelTaskFetches()` and `snapshotTaskLists()` both walk
`TASK_LIST_ROOTS` now, and `task-optimistic-scope.test.ts` is the regression.

**Completion writes are serialized per task id** (`completionChains` in
`lib/task-queries.ts`). Undo is a second write to the same row while the first is still in
the air — the toast goes up as the completion is sent, and the row is still being held for
its collapse animation — so fired concurrently the two UPDATEs race and the row keeps
whichever reached Postgres second. Chaining makes the last *intent* the last write. The
sequence number a call claims before joining the queue also tells a superseded write to
leave the cache alone; otherwise its `dropFromLists()` fires mid-undo and takes back the row
the user just recovered.

The toast waits for the write to land, and a failed undo reports that instead of leaving a
button that visibly does nothing. `Toast.undo` is therefore optional: a message-only toast
renders without the button.

Delete is the exception to all of it — a hard delete behind a confirm dialog, with no undo.
`TasksApi.delete()` clears Storage bytes and cascades subtasks; there is no row left to
restore.

## The task row: two coloured slots (mobile)

**The row has exactly two places colour is allowed, and each carries one
variable.** Everything else that used to be a chip is one muted line of text.

| Slot | Variable | Why that channel |
| --- | --- | --- |
| The **ring** (leading circle) | Project — its colour, and its `icon` when set | Hue is a *nominal* channel: it says which, not how much. A project is a label with no ordering, so colour fits it. |
| The **gutter** (10px, left of the ring) | Urgency — a red dot when overdue, then a bar whose length falls with the rank, nothing for a P4 | Priority is *ordinal*, and the channels that carry order are position and length. Red–orange–yellow only reads as a ranking because traffic lights taught us, and that breaks the moment a user picks red for their "Home" project. |

Rules, all of which matter:

- **P4 draws nothing; P3 does.** They are not the matched pair the names suggest.
  `tasks.priority` is `not null default 'p4'`, so P4 is what a task gets by *not*
  being triaged — the widget, a deep link, and every MCP create land there. A mark
  for P4 would be a mark for absence on nearly every row, and a signal that fires
  everywhere stops being a signal. P3 is the lowest rank someone actually chose, so
  it is the lowest one worth drawing. It is the only cool mark in the column: slate,
  so it reads as ranked rather than urgent, and deliberately not the indigo accent,
  which means *selected* everywhere else.
- **A task cannot *not* have a priority.** The column is `not null default 'p4'` — no
  null, no `none`, and no surface offers one. So P4 does two jobs indistinguishably:
  it is the rank called "Low", and it is what a task carries when nobody chose. That
  is why the line falls there rather than somewhere tidier. Separating them would let
  all four ranks draw, but it means a migration plus every priority surface (the check
  constraint, `TaskPriority`, the focus score, the `#p1`–`#p4` parser, display grouping
  and filters, both pickers, the widget, the MCP enums). Until someone wants that, this
  is where it stands.
- **"Low" is the only name that rank has**, on both platforms, in the editor, the
  context menu, and the quick-add chip. Mobile's composer briefly offered a fifth row
  reading "No priority", which set the draft to null and so created a P4 — the same task
  the Low row makes, under a name for a state that does not exist. Re-tapping the
  selected rank still clears the chip, and that is also a P4; it just reads as undoing a
  choice rather than as a fifth rank.
- **Overdue outranks priority** in the gutter, and is the only thing in that column that
  is ever red. Being late is also said in the title's weight, so it reads from further
  away than a coloured chip did.
- **An unset field takes no space at all** — no placeholder, no empty chip. `rowSubline`
  returns only the parts that exist, so a bare task renders a title and nothing else.
- **The surface hides a day, never the value.** A row prints its scheduled day like any
  other fact, "Today" included; `hideScheduledDay` is how a caller says *I have already
  named this day* — a section header reading "Today" or "Tomorrow", an Upcoming day
  column, or the Today screen, which sets it per row so a Focus task scheduled Friday
  still says Friday. This used to be decided by the value: `schedulePart` swallowed
  "Today" wherever it appeared, on the Today-screen reasoning above, and so on Inbox,
  All, a project, a tag and search a task scheduled today rendered exactly like an
  undated one — while tomorrow's said "Tomorrow". The one day a list most needs to point
  out was the one day it did not. An overdue task ignores the flag and prints its *age*
  ("3 days ago"), which is the actionable form, and which no header ever repeats:
  "Overdue" is not a day.
- **A project with no icon is a first-class state**, not a fallback — the ring is still
  its colour. A task with no project gets a deliberate neutral.
- **Completion fills the ring with the project's colour**, the same way for every
  priority. Done is a state, not a rank; the reward must never vary by how important the
  task was.

The decisions are pure functions in `packages/shared/src/task-row.ts` (`rowGutter` /
`rowSubline` / `rowEstimate`), not in the component, because `apps/mobile` has no
renderer to test a component with (see Testing) and because web will want the same
answers when its row follows. `RECURRENCE_PRESETS` moved there too, so the label a row
prints can never drift from the option the editor's picker set.

**Both platforms encode it the same way, and only the anchor is shared.** The two
`TaskItem`s are independent (`apps/web` Tailwind, `apps/mobile` StyleSheet). They agree
on the ring and the gutter — both call `rowGutter` — but not on what follows the title:

- **Mobile** collapses every chip into `rowSubline`'s single line of text, because
  nothing in that row was interactive anyway.
- **Web keeps its chips**, because there they are *editors*: priority, project, estimate,
  and schedule each open a popover in place. Collapsing them into text would delete four
  inline controls to save a line. The project chip drops only its colour dot, which the
  ring now carries. Turning them into a subline that swaps back to editors on hover is a
  real option, and a separate change.

**Web-only detail:** the gutter is also the priority editor's button, so a P4 row has an
invisible control. A faint placeholder fades in under the pointer (`group-hover/row`) to
keep it discoverable.

**A title with no `flex` of its own.** `styles.title` must not set `flex: 1`. The text is
handed to `StruckText`, which wraps it in a View — a *column* container — so `flex: 1`
there means `flexBasis: 0` on the **vertical** axis and collapses the title to height 0.
Filling the row is `StruckText`'s root's job. When this was wrong, every row without a ★
rendered no title at all, on every screen; only focused rows survived, because the star
gave the row a height to centre against.

Two follow-ups deliberately left out: dropping the project from the subline when it
repeats the row above (needs list-level context at every call site — `hideProject` is the
prop, and `app/projects/[id].tsx` already passes it), and the section-header changes
(capacity, create-into-group). One divergence worth revisiting: web still paints an
overdue date chip red, so an overdue row there says it three ways (gutter, weight, chip)
where mobile says it two.

One behaviour was removed on purpose: the row's project chip used to open a picker
inline. The chip is gone and no other element in the row is a natural target, so the
picker now lives only in the editor, one tap away.

## Task sizes

**There is one list of sizes, `TASK_SIZES` in `packages/shared/src/task-size.ts`.**
The pickers on web and mobile read it, and so do the typed `#xs` to `#xxl` codes.

| Code | Name | Stored minutes |
| --- | --- | --- |
| XS | Extra small (under 30 min) | 30 |
| S | Small | 60 |
| M | Medium | 120 |
| L | Large | 240 |
| XL | Extra large | 480 |
| XXL | Huge (16 hrs or more) | 960 |

There used to be three copies, and they disagreed: typing `#l` set 4 hours, while
the pickers called 4 hours "ML" and used "L" for 8 hours. The parser's patterns
(`packages/task-engine/src/parser.ts`) are still written out by hand, so change
them with the list.

- **An estimate that is not a preset keeps its own time.** 45 minutes reads
  "Small · 45m" (`describeTaskSize`).
- **The clock fills as a 12-hour face does** (`clockFill`): 1 hour is 1/12, 4
  hours is 1/3, 16 hours is full. Sizes double, so the wedge doubles too. An equal
  sixth per size would show even steps for times that are not even.
- **No "~" before a time.** An estimate is understood to be approximate.

## The task card (web)

**An ordinary task fits without scrolling.** The card was 900px of content for a
task with nothing in it, and is about 440px now. Four changes did most of that:

- **A section with nothing in it draws nothing.** Subtasks, notes, files and
  places each have a button in the footer, and appear in the body once used. The
  button reaches the section through a ref (`TaskSectionHandle`), because a file
  picker only opens from inside the click that asked for it.
- **One banner holds the project, priority, size, link, menu and close.** Those
  were a stripe, a banner, a top bar and a footer.
- **The calendar strip is this week and the next**, with shorter cells. "More
  dates" swaps the strip for whole months.
- **Time, Repeat and Deadline sit on the date's line.**

Rules to keep:

- **The project's icon is shown at full strength on a white tile, beside its
  name.** It was an 86px watermark at 30% opacity running off the corner.
- **The banner's colour is the project's, darkened until white text passes 4.5:1**
  (`lib/cover-color.ts`). Amber and lime need it; a dark colour is left alone.
- **Hovering the size bar never changes the size shown in words.** The hover names
  the segment and previews the fill. The words at the right are the saved value,
  and they open the full list, which is where "No estimate" is.
- **The clock sits beside the size in words, never at the left edge.** There it
  was a ring above the title and read as the task's checkbox. With no size set
  it is an empty ring, so it is not drawn at all.
- **Every web calendar starts its weeks on Sunday**: this strip, the months under
  "More dates" and the `/calendar` page. They share `startOfWeek` in
  `lib/week.ts`. The strip started on today for a short time, so that no cell was
  a past day. That moved every weekday to a new column each day, and people look
  for a weekday by its column. The cost is that the days already gone this week
  are drawn dimmed and cannot be picked, which on a Saturday is six of them.
- **Time, Repeat and Deadline open against the window** (`floating` on
  `PopoverPanel`). The card is short, and it clips whatever hangs past it.
- **The whole card takes a dropped file** (`lib/use-file-drop.ts`), since an empty
  attachments section leaves nothing to drop on. Dragging text is ignored.

Mobile's editor keeps its own layout. Only the size names changed there.

## Quiet rows and detailed rows (web)

Web can now draw the row either way, and it is a Display setting:
`DisplayConfig.rowStyle` is `"quiet"` or `"detailed"`.

| | What the row shows |
| --- | --- |
| `quiet` (default) | One muted line under the title, plus a date column on the right. Colour appears twice: the project ring and the urgency gutter. |
| `detailed` | The chips as they were — each fact its own filled pill, and each pill an editor you open in place. |

Quiet is what the mobile row has always drawn. Both platforms now build that
line with `rowSubline` from `@do-done/shared`, so they cannot word the same task
differently.

- **It is a setting because the trade is real.** Quiet gives up four inline
  editors (project, estimate, status, and the chips' hover targets) to get a
  calm list. Which one you want depends on whether you are reading the list or
  working through it, so it is a control rather than a decision.
- **It is a top-level field, not a `filters` clause** — same reasoning as
  `showSubtasks`. It describes how a list draws, not a narrowing the user
  applied, so it must never light the "Filter · N" badge.
- **It defaults to `quiet`, and `parseDisplayConfig` backfills that** for every
  config saved before the field existed. This deliberately changes how existing
  saved views look; the setting is how you get the old row back.
- **Mobile has no such switch.** It has never had chips to go back to.
- **`useIsQuietRow()` threads it**, exactly like `useIsCompact()` — through
  `TaskRowBehaviorProvider`, because `TaskItem` is rendered from a dozen call
  sites that shouldn't each have to carry the value.

Two shared-package additions make the split possible without duplicating rules:

- **`rowSchedule(task, ctx)`** returns the "when" part on its own — the
  schedule, or what a finished task says in its place. `rowSubline` calls it for
  its first part, so there is one implementation.
- **`RowSublineContext.hideSchedule`** drops exactly what `rowSchedule` returns,
  for a caller drawing the date in a column of its own. Web's quiet row sets it;
  mobile does not, because a phone row has no width for a column.
- **`RowSublineContext.hideStatus`** is the status-shaped twin of
  `projectName: null`: a status-grouped list has already put the word in the
  header above every row it applies to. Web passes its existing
  `hideStatusBadge`; mobile's `GroupedTaskList` passes `config.group ===
  'status'`, which it had never suppressed before.

**A row under a header that names its day leaves the day out**, the rule
mobile already follows with `hideScheduledDay`. `SectionDayProvider`
(`lib/task-row-behavior.tsx`) publishes the day for each Upcoming day column
and for the "Today" and "Tomorrow" date groups. The row's date then shows only
the time. With no time it is hidden until the row is hovered, not removed,
because it is still the button that reschedules the task.

**"Today" and "Tomorrow" headers print their date too**, in muted text after
the word, on both platforms and in both the Upcoming view and the Display
menu's date grouping. Every other day header is a date, so without it the
first two could not be read against a calendar. The grouping carries the day
on `DisplayGroup.day`; each platform formats it the way its other day headers
are written.

**The quiet row drops the edit pencil and halves the action strip** (`w-12` →
`w-6`). A click on the row already opens the editor, and so does the context
menu. The strip still reserves a fixed width, and that part is not cosmetic:
the date is placed by `ml-auto` against this strip, so a strip that varies in
width moves the column the dates are trying to form.

## Sticky list headers

**The page title and the group headers stay on screen.** Before this, one screen
into a long list nothing said which list you were in or which section a row sat
under.

The two platforms needed opposite fixes. On web everything scrolled away. On
mobile the screen title was already pinned — it is a `View` above the list, not
part of it — and only the section headers were missing.

### Web

Three CSS variables in `globals.css`, applied through three classes, because the
offsets stack:

| Token | What it is |
| --- | --- |
| `--dd-appbar-h` | The app shell's own top bar. `3.5rem`, zeroed at `md` where the bar is `md:hidden`. |
| `--dd-pagebar-h` | The list's own sticky title bar. |
| `--dd-stick-top` | What a sticky *group* header sets `top` to. |

`.dd-stick-scope` raises `--dd-stick-top` for the subtree `StickyPageBar` wraps,
so a group header pins under the page bar on a view that has one and under the
app bar on a view that doesn't (the project page draws its own heading). No call
site carries a number of its own.

- **`StickyPageBar` keeps the big title in flow and hands off to a 48px bar.**
  Pinning the heading at full size would spend ~56px of every screen on a word
  the sidebar already highlights. The Display menu lives in the bar, so it stays
  reachable — it used to scroll away with the title.
- **The handoff is an IntersectionObserver on a sentinel, not a scroll handler.**
  It answers the question when it changes rather than on every frame, and it
  works however the scroll happened. `rootMargin` accepts neither `calc()` nor a
  custom property, so the tokens are resolved to pixels in JS and re-resolved on
  resize — crossing the `md` breakpoint changes one of them.
- **A pinned header must have an opaque background.** Without one, rows scroll
  through the words instead of under them. A static screenshot cannot show that
  failure, which is why `STICKY_SECTION_HEADER` carries the background rather
  than leaving it to each call site.
- **Group headers already sat inside their own `<section>`**, which is exactly
  the containment sticky wants: a header pins while its own rows are on screen
  and is pushed out by the next one.
- **Two sections are deliberately not sticky.** Today's Focus is capped at
  `FOCUS_MAX` (3) rows, so a header there could never pin before the section
  ended; and both Focus and Overdue are tinted cards, where a pinned band would
  have to match the card's fill exactly or read as a seam.

### Mobile

`SectionedDraggableList` is a `DraggableFlatList` over a flattened array of
header-and-task rows — that flattening is what lets a task be dragged between
sections — so `SectionList`'s `stickySectionHeadersEnabled` is not available and
the indices are computed instead.

**`ListHeaderComponent` occupies index 0 when present**, and VirtualizedList
matches `stickyHeaderIndices` against `dataIndex + stickyOffset` without adding
the offset itself. Forget it and every section pins its first task instead of
its name, which looks deliberate enough that nobody would report it.

**Nothing is pinned while a row is being dragged.** React Native pins a header
by wrapping its cell in `ScrollViewStickyHeader`, so the cell's own `onLayout`
reports its position inside that wrapper and does not fire when the header
moves. `react-native-draggable-flatlist` uses that event to measure each cell,
and to clear the offset it gave a cell during a drag. A pinned header kept that
offset after the drop: dragging a task from Next into Not started on All left
the Next header drawn one row too low, over the first task of its section, with
an empty gap where it belonged.

- `SectionedDraggableList` passes no sticky indices while a drag is active.
  React remounts a header cell whenever its wrapper is added or removed, so the
  headers measure themselves fresh when a drag starts and carry no offset out of
  it. The rule is `stickyHeaderIndices` in `lib/section-rows.ts`.
- The cost: a header pinned at the top of the screen goes back to its place in
  the list for the length of the drag.
- The library cancels a drag without calling `onDragEnd` when the list's row
  order changes under it (a refetch landing mid-drag). The re-sync effect ends
  the drag state itself in that case, or the headers would stay unpinned.
- Not yet seen on a device. The typecheck, the node tests and a full Metro
  bundle pass.

The Completed screen was already a `SectionList` with
`stickySectionHeadersEnabled`, so it needed no change.

A shopping list was a `SectionList` too, and was missed: it kept its own copy of
the old 11px uppercase grey header long after the four screens above moved. It
is a `SectionedDraggableList` now, so its headers pin by the rules above, drag
included. It uses `SectionHeader`, with the aisle's own colour on the dot — so the header
and the rings under it say the same thing — and its rows went full-bleed to match
every other list. They had been floating white cards, which a sticky header sits
badly over and which leaves a swipe panel opening outside the row it belongs to.

### The label itself

`text-xs font-semibold uppercase tracking-wider` dated the app more than
anything else in it, and it also failed at its job: at 12px, grey, in caps the
header was quieter than the near-black rows it named. It is sentence case at
13px (web) / 14px (mobile) in the body colour now, with the count as a pill
rather than "(6)", so it reads as a quantity rather than as part of the
sentence.

The group's colour moved to the dot beside the label instead of tinting the
words. Tinting both spent the same signal twice, and that is what forced the
text so light.

One shared module per platform, `components/section-header.tsx` and
`components/SectionHeader.tsx`, replacing four copies of the same StyleSheet.
Four copies is how a section comes to be named one way on one screen and
another on the next.

### The contrast this exposed

A subline is not a chip. Once the metadata stopped being decoration beside the
title and became the only place a project, an estimate or a place is stated, the
neutral it was drawn in stopped being defensible: `neutral-400` measures 2.5:1
on white. Both platforms' sublines moved to `neutral-500` (4.8:1), and the count
pill to `neutral-600` (`neutral-500` on a `neutral-100` pill measures 4.35:1,
under the bar for 11px text). Mobile's section header went from `#6b7280`
(4.39:1) to `#111827`.

The quiet row's date column has the same problem in a second place: the chip it
replaced sat on its own `orange-50` fill, which lifted `orange-600` to a passing
ratio, while the same text on the page measures 3.58:1. It is `amber-700`
(5.03:1) now — the reason `colors.status.warning` in `packages/ui` is amber and
not yellow.

**Known and measured: muted text is marginal on a *selected* row.** Selection
paints the row `indigo-50`, and because the metadata is now text rather than
chips with their own fills, it composites over that: `neutral-500` measures
4.24:1 there, `red-600` 4.27:1, `amber-700` 4.50:1. Darkening the resting
palette to clear a transient multi-select state would make every ordinary row
heavier to fix the rare one, so it is left as is. The aggregate still moved a
long way the right direction — Chromatic's accessibility diff for the change
was net −422 contrast violations.

## Attachments

A task can carry files. Two halves that must stay in agreement:

| Where | What |
| --- | --- |
| `task_attachments` | The metadata row — name, mime type, size. Cascades with the task. |
| `task-attachments` Storage bucket | The bytes, at `{user_id}/{task_id}/{uuid}.{ext}`. |

**The leading `user_id` segment is required.** Storage RLS can only see an object's path
— it cannot join back to `tasks` — so the owner has to be *in* the key.
`attachmentStoragePath()` in `packages/shared/src/attachments.ts` is the only thing that
builds one. The bucket is private; every read is a short-lived signed URL from
`AttachmentsApi.signedUrls()`.

**Write order is deliberate in both directions.** Upload puts the bytes down before the
row, and deletes the object again if the insert fails. Remove deletes the bytes before
the row. A row pointing at absent bytes renders as a permanently broken attachment,
whereas bytes with no row are merely invisible — so the failure always lands on the
invisible side.

**`TasksApi.delete()` clears the bucket first**, across the task's whole subtree. The
`task_attachments` foreign key cascades, but a cascade only reaches the metadata: a
Storage object has no foreign key to follow, so without this the bytes would sit there
forever with nothing pointing at them. The subtree walk is bounded by the depth-2 trigger
and short-circuits to a single query for a task with no children.

**Rendering is classified once, in `attachmentKind()`** — by extension first, MIME type
second. A `.md` file arrives as `text/plain` from a browser, as
`application/octet-stream` from Android's document picker, and sometimes with an empty
type from a drag-and-drop; the extension is the only signal that survives all three. SVG
is deliberately not an inline image: it can carry a `<script>`, and inlining one would
run it in the app's own origin.

Markdown renders on both platforms but through different machinery, because React Native
has no DOM:

- **Web** — `react-markdown` + `remark-gfm`, with `MARKDOWN_COMPONENTS` mapping its
  elements onto the modal's type scale (there is no `@tailwindcss/typography` here).
  `rehype-raw` is deliberately absent: attachment content is untrusted, so raw HTML in an
  uploaded file must stay inert text.
- **Mobile** — `parseMarkdown()` from `@do-done/shared` returns a typed block tree that
  `MarkdownView.tsx` draws with `<Text>`/`<View>`. Keeping the parse in the shared package
  is also what makes it testable, since `apps/mobile` has no renderer in CI.

Mobile uses two pickers because the platforms split them — `expo-image-picker` for the
library, `expo-document-picker` for files — and reads bytes with `expo-file-system`'s
`File(uri).bytes()` (Hermes has no `atob`, and base64 would inflate a 10 MB file by a
third in memory). **All three are native modules, so mobile attachments need a fresh
`eas build`. They will not arrive over OTA.**

`attachmentKind()` also classifies **audio**, which is what every voice note is. Playback
is `expo-audio` on mobile and a plain `<audio controls>` on web — the browser's transport
is keyboard-accessible and already has a scrubber, so a hand-rolled one would be worse.
Both platforms sign a URL for audio the same way they do for images (`needsSignedUrl`),
and both label a file matching `isVoiceNoteFileName()` as "Voice note" rather than showing
its timestamped storage name.

## Voice notes

**A recording produces two artefacts and DoDone keeps both**: the audio, as an ordinary
attachment, and the transcript, as the task's text. Keeping the audio is the feature, not
a nicety — a recogniser mishears names and numbers constantly, so the recording is the
record of what was said and the transcript is a convenience over it.

**One microphone session produces both.** `expo-speech-recognition` will persist the audio
it is already listening to (`recordingOptions: { persist: true }`), which is why there is
no separate recorder module: two things contending for the mic means one of them silently
gets nothing on Android. It was already a dependency, so the capture half needed no new
native module.

| Where | What |
| --- | --- |
| `packages/shared/src/voice.ts` | `splitTranscript`, `appendTranscript`, file naming, the duration cap. Shared so a sentence cannot become the title on the phone and the description on the web. |
| `apps/mobile/lib/voice-session.ts` | Pure decisions: transcript accumulation, level normalisation, the completion gate, error copy. |
| `apps/mobile/lib/voice-capture.ts` | `useVoiceCapture` — the native module, lazily required so Expo Go degrades to `supported: false` rather than crashing. |
| `apps/mobile/lib/voice-note.ts` | `attachVoiceNote` — bytes out of the cache, up to Storage, cache file deleted. |
| `apps/mobile/lib/use-voice-quick-add.ts` | The create-then-attach flow both quick-add surfaces share. |
| `apps/mobile/components/VoiceRecorder.tsx` | The card: level meter, clock, live transcript. |

Rules that look arbitrary and are not:

- **The transcript splits into a title and a description, but only where there is no
  title yet.** Quick-add takes the first believable sentence as the title, falling back to
  a word-boundary cut at `VOICE_TITLE_MAX_CHARS` when the recogniser returned no
  punctuation (Android's default). The task editor *appends* the whole thing to Notes,
  because the task already has a title. A sentence boundary is only believed after three
  words — dictation punctuates abbreviations too, and "Call Dr." would otherwise title the
  task with half a name.
- **A final result is folded in by prefix, not by appending.** Android's continuous mode
  emits one result per utterance; iOS re-sends everything said so far. Appending blindly
  stutters on iOS, replacing blindly loses every Android segment but the last, and the
  prefix test needs no platform check.
- **A session hands over only once `end` *and* `audioend` have both fired.** The file is
  explicitly unsafe to read before `audioend`, so completing on `end` alone ships a
  truncated WAV — a bug that reproduces on one phone and not another. A grace timer covers
  a recogniser that dies mid-session.
- **The recording is uploaded after the task is created, never before.** An attachment row
  points at a `task_id`, so there is nothing to attach to until then; the file waits in the
  cache across the gap between speaking and submitting. A failed upload reports itself and
  keeps the task — and keeps the local file, since destroying the only copy of what someone
  said over a transient network error is the one unrecoverable outcome here.
- **The name and MIME type come from the URI the recogniser wrote**, not from an
  assumption: Android writes WAV, iOS may write CAF, and neither announces which.
  `attachmentKind` reads the extension before the MIME type, so guessing wrong renders the
  app's own recording as an anonymous download chip.
- **`VOICE_MAX_DURATION_MS` is the attachment size limit expressed as a clock.** 16 kHz
  mono PCM is about 32 KB/s, so the 10 MB bucket ceiling is a little over five minutes.
  Four leaves headroom, and a counter the user can watch is kinder than rejecting a
  five-minute upload after the fact.
- **The recorder is a plain card, not a `Modal`.** Every surface it appears on is
  keyboard-anchored, and an Android `Modal` opens a new window and drops the IME — the same
  reason `QuickAddFields`' chip popovers are inline.
- **The quick-add title field wraps, and the dictated note scrolls.** A dictated title runs up
  to `VOICE_TITLE_MAX_CHARS`, and a second dictation appends to it. The field used to be one
  line, so most of a dictated title scrolled sideways out of sight. It now grows to about
  five lines and then scrolls. Return still adds the task: `submitBehavior="submit"` keeps
  it from inserting a newline. The note below it held the rest of the transcript in three
  lines with an ellipsis. It now shows six and scrolls past that.

### Ways in

Four entry points, all reaching the same composer:

| Entry | How |
| --- | --- |
| The plus button on a list screen | Long press |
| `dodone://quick-add?voice=1` | In-app deep link, opens straight into recording |
| `dodoneadd://voice` | The "Voice task" launcher shortcut — `QuickAddActivity`, floating over the live home screen |
| Task editor | 🎙 Record, beside Photo and File; transcript appends to Notes |

`QuickAddActivity` answers both `dodoneadd://open` and `dodoneadd://voice`, and the launch
URI is the *only* thing that tells them apart. `quick-add-root.tsx` reads it via
`getInitialURL`, and `isVoiceLaunch` (`lib/quick-add-launch.ts`) matches it. **That match
and the shortcut's `data` URI must stay in step**, which is what `withAndroidShortcuts.test.ts`
asserts; a mismatch is silent on the device and opens the wrong door with no error. The
composer does not mount until the URI has been read, because mounting on the default and
correcting afterwards races a permission dialog over a keyboard that should not have
appeared.

## Design system

- Accent: indigo-500 (#6366f1)
- Font: Inter
- Spacing: 4px grid
- Aesthetic: Things 3 cleanliness, Linear speed
- Tokens in `packages/ui/src/theme.ts`

### Mobile follows the system colour scheme

**No screen in `apps/mobile` writes a hex colour. It reads a token by what the
colour is for.** `lib/theme.ts` holds two tables, `LIGHT_COLORS` and
`DARK_COLORS`, with names like `background`, `surface`, `text`, `textMuted`,
`border`, `accent` and `dangerSoft`. Each token has a comment saying where it
goes. The light table is the palette the app was always drawn in (Tailwind gray
and indigo). The dark table is built around `#191b22`, the dark home-screen
widget's card, so a phone in dark mode shows the same surface in the app and on
the home screen.

| Piece | Where |
| --- | --- |
| The two tables, `liftColor`, `contrast` | `lib/theme.ts` (pure, node-tested) |
| `makeStyles`, `useColors`, `useLift`, `useScheme` | `lib/use-theme.ts` |
| The navigation theme built from the tokens | `navigationTheme` in `app/_layout.tsx` |
| Contrast checks in both schemes | `lib/theme.test.ts` |

```ts
const useStyles = makeStyles((c) => ({ row: { backgroundColor: c.surface } }));

function Row() {
  const styles = useStyles();
  const c = useColors(); // for a colour in JSX, such as an icon's `color`
}
```

- **Styles are built at most twice for the life of the app**, once per scheme.
  `makeStyles` caches the `StyleSheet` for each, so a hot row such as `TaskItem`
  reads a cached object on every render. Each component subscribes to the scheme
  through `useColorScheme`, so a scheme change re-renders the components that
  draw colour once, and nothing re-renders for any other reason. A memoised
  renderer that reads colours lists `styles` or `c` in its dependencies; a new
  renderer on a scheme change is fine because the change is rare.
- **A user's colour is lifted, never replaced.** A project's colour, an aisle's,
  a priority's and a calendar's are data. In dark they go through `useLift()`,
  which mixes them 28% toward white so they show on the dark surface and keep
  their hue: someone who picked green for Home finds green in both schemes. The
  widgets' `themedColor` uses the same `DARK_LIFT` from the same file, so a
  project is one colour in the app and on the home screen. Swatches in the
  colour picker are not lifted, since they show the value being picked.
- **Two accent tokens, because dark needs them to differ.** indigo-500 is 3.4:1
  on the dark surface, so `accent` (text and icons) is lifted to `#8b8ef9`
  there. `accentFill` (a button or a ticked box behind white text) stays
  indigo-500 in both, because white on the lifted colour is only 3.3:1.
- **The contrast bars hold in both schemes.** `textMuted` clears 4.5:1 on a
  surface in both; on a fill or the screen background use `textTertiary`, which
  is why the section header's date and count use it. `textFaint` is for
  placeholders, done titles and decorative icons only. Dark has more room, so
  its muted text also clears 4.5:1 on the background. `lib/theme.test.ts`
  asserts every pair, and pins the two light accent pairs that were already
  4.47:1.
- **The native header and the body agree.** `APP_THEME` is built from the same
  tokens, picked by scheme. Before this it was `DefaultTheme` always: the
  navigation theme followed the system while the screens could not, so the
  header on a list, a project, Settings and Completed turned black above a light
  body.

**The two halves ship differently.** The tokens are JS and go out over OTA.
`userInterfaceStyle: "automatic"` in `app.config.ts` is native and only takes
effect on a fresh `eas build`. Until an iOS build carries it, iOS reports light
and the app stays light, which is a safe state. Web is separate: it carries
`dark:` variants and its own `prefers-color-scheme` blocks in `globals.css`.

There is no in-app switch. The app follows the system and nothing else.

### A project's colour and its icon

Both are the identity channel on every task row's ring, so both are chosen from a
menu rather than typed.

- **`PROJECT_COLOR_OPTIONS`** (`packages/shared/src/constants.ts`) is twelve wide and
  two deep: a bright spectrum, then the same sweep darker, ending on four neutrals.
  The grid is `grid-cols-12`, not a wrapping row — a palette that reflows to 11-and-1
  loses the pairing that lets two projects both be "the green one" and still be told
  apart at 20px.
- **`COMPACT_PROJECT_COLORS`** is the older set of eight, used by the *inline* "new
  project" forms: web's project popover and mobile's quick-add chip. Four wrapped rows
  of dots is fine in a dialog and a wall in a popover over a keyboard, and capture is
  not where a colour gets chosen carefully.
- **`packages/shared/src/project-icons.ts`** is the emoji catalogue: ten groups plus
  **Symbols**, which are not emoji at all. `projects.icon` has always accepted a free
  string rendered as text, so ★ and ◆ work and take the row's own text colour. The
  group exists to say so, since nothing did.
- **Two length budgets, and the catalogue satisfies both.** Postgres counts code points
  and `ProjectSchema` counts UTF-16 units, so a ZWJ family (7 and 11) passes the column
  and is rejected by the client. Sequences that long are not offered, and
  `normalizeProjectIcon` drops one rather than truncating it, since half a ZWJ sequence
  renders as two unrelated emoji. `firstGrapheme` is the cluster reader, written by hand
  because `Intl.Segmenter` is not dependable on Hermes. That budget is
  `PROJECT_EMOJI_MAX_LENGTH` (10) and is about the glyph; `PROJECT_ICON_MAX_LENGTH` (64)
  is the column. Different numbers for different reasons.

### `projects.icon` holds two kinds of value

The picker has an **Icons** tab (a curated Phosphor set, MIT) beside the emoji one, and
the column stores whichever was chosen:

**409 icons across the same 11 groups the emoji tab uses**, out of Phosphor's ~1,500. It
is curated rather than complete because the path data ships in the mobile JS bundle with
no code splitting: 409 icons in three weights is 697 KB, and the whole library would be
about 2.2 MB for a picker most people open once per project. Search is what makes a set
this size usable, so an icon carries keywords as well as a label.

**An icon appears in exactly one group.** The picker drops its group headers as soon as a
search or a group filter narrows the list, and keys the cells by icon name alone — so the
same name in two groups collides on a React key in the view people actually use. Where two
groups both want a reading, each takes a sibling icon: Work has `buildings` and Travel has
`city`, Nature has `snowflake` and Food has `jar`. `phosphor.test.ts` asserts it.

| Stored value | What it is |
| --- | --- |
| `🚀` | A character. Printed as text. |
| `ph:briefcase:fill` | A Phosphor icon, drawn from `PHOSPHOR_PATHS`. |

**`parseProjectIcon` in `packages/shared/src/phosphor.ts` is the only thing allowed to
decide which**, and every surface in both apps and the widget goes through it. Guessing
fails loudly: a row that mistakes a token for a glyph renders the literal text
`ph:briefcase:fill` inside a 20px ring. The few places that genuinely need a `string` — a
chip label, a menu row — call `projectIconText`, which yields the character or nothing.

- **An unknown name is `none`, not an emoji.** A token this build has no paths for (a
  trimmed catalogue, an older client, a hand-written row) draws a bare coloured ring, which
  is the only failure here that still looks deliberate.
- **The weight rides in the token**, so it belongs to the project rather than to a setting
  elsewhere. That lets the picker offer it beside the grid, where the choice is being made,
  and means a row needs no second read to draw itself. The app names the three weights for
  what they are — Phosphor's `bold` is **Outline**, `fill` is **Fill**, `duotone` is **Light
  fill** — because "Bold" beside "Fill" reads as two points on one scale.
- **Fill is the default.** The glyph in the ring is 11–12px and Phosphor draws on a 256px
  grid, so a line weight lands under a device pixel while a solid shape survives.
- **`phosphor-data.generated.ts` is generated, ~699 KB, and shared by all three renderers.**
  Web builds `<svg>` elements, mobile builds `react-native-svg` ones, and the widget takes
  **markup** from `phosphorSvgMarkup`, because the launcher's host draws none of React
  Native — the same reason the Quick Add tile ships as a string. Regenerate with
  `tools/phosphor/emit.mjs` against `@phosphor-icons/core`; the curated list is
  `tools/phosphor/catalogue.mjs`.
- **`react-native-svg` is a native module.** Mobile draws nothing for a Phosphor icon until
  a fresh `eas build` is installed. It will not arrive over OTA, the same way attachments
  and voice did not. Emoji are unaffected.

The picker **expands in flow on both platforms and never floats.** Web's dialog is
`overflow-hidden` (which is what rounds its header and footer), so an absolutely positioned
panel is clipped the moment it passes the footer. On mobile an Android `Modal` would open a
second window and drop the IME. The form grows and its body scrolls instead.

**On mobile the grid mounts a screenful first and the rest over the next frames.** Mounting
all 409 icons in one render stalled the panel before it appeared. It cannot be a `FlatList`
instead: it scrolls inside the form's vertical `ScrollView`, where a `FlatList` warns and
renders every row anyway. `lib/icon-grid.ts` holds the batch sizes. Opening the panel or
switching tab starts from the first batch. A search, a group filter or a weight change keeps
the count already mounted, so narrowing remounts nothing and a weight change keeps the scroll
position. The grid is one wrapping container with the section labels as full-width items, so
a cell keeps its parent and stays mounted when a search narrows the list. The cells, `ProjectIcon` and the picker are memoised,
so a keystroke in the search box or the name field re-renders only what changed.

`ProjectFormSheet` is the whole of it on mobile — create, edit and delete, for a project
and for a list alike — so the full palette and both icon tabs are reachable there.

**`ProjectFormSheet` is not a `Modal`, and should not become one again.** On Android,
React Native 0.81 draws a `Modal` in a window of its own, and with edge-to-edge on, that
window ignores `adjustResize`. Reanimated's `useAnimatedKeyboard` listens on the
activity's window only, so it cannot see a keyboard raised over a `Modal` either. The form
focuses its name field on open, so the keyboard covered everything but the sheet's title,
and nothing in the sheet could react to it.

- **`ProjectFormHost` draws it, once, in `app/_layout.tsx`**, after the navigator, where
  `BulkActionBar` also sits. That puts it over the tab bar and in the activity's window.
  Screens call `openProjectForm({ kind, project, onDeleted })`.
- **The keyboard lift is padding, not a transform.** The frame's bottom padding follows
  the keyboard height every frame, and the sheet shrinks to the space that is left, with
  its fields in a `ScrollView`. A transform would push a tall sheet (one with the icon
  grid open) off the top of the screen. Cancel and Create sit below the scroll, so they
  stay on screen.
- **The sheet mounts on open and unmounts once its exit has finished**, so its fields
  are seeded once from the row. It rises and leaves through `useSheetMotion`, the same
  motion as every `BottomSheet`, on an inner wrapper; the keyboard lift stays padding
  on the frame around it. Each request gets its own key, so a sheet opened while the
  last one is still leaving starts fresh. Before, they were re-seeded whenever the `project` prop changed, so a refetch
  while the sheet was open could replace a half-typed rename.
- **Android's back button closes it**, through `BackHandler`. `Modal`'s `onRequestClose`
  used to do this.
- **Not yet seen on a device.** Typecheck, the node tests and a full Metro bundle
  pass. The keyboard behaviour can only be checked on a phone.

The task editor and its location sheet have the same problem but are rendered by the
screens, so they use a general version of this host, `RootPortal`. See *The task editor
sheet (mobile)*. `ProjectFormHost` was left as it is.

**Where it is opened from differs by screen, and the reason is the header.** A list's
detail bar has no ⋯ menu, so editing is a pencil beside "Put away". A project's already
has Display and ⋯, so **Edit project** is a row in that menu instead: a
third icon for an action taken once or twice in a project's life is the trade this app
keeps refusing elsewhere.

**Deleting a project does not delete its tasks.** `tasks.project_id` is
`references projects(id) on delete set null`, so they are unfiled and stay in the task
universe; the confirm says so. That is also why the delete is behind a confirm at all —
a task has an undo toast and `restore()` behind it, and this has neither.

### The quick-schedule options have icons; the calendar does not

Today / Tomorrow / This week / This weekend / Next week each carry a glyph, on the
`QUICK_SCHEDULE` entries in `packages/shared/src/utils.ts`. They used to be five
identical calendars, which meant the label did all the work.

**The set mixes two families on purpose.** Five calendar variants would be one
consistent family and unreadable at 16px — `calendar-blank` and `calendar-dots`
differ by about three pixels there. So the two options with a strong metaphor take
it (`sun-horizon` for tomorrow, `couch` for the weekend), and the two that only mean
"further out" take `caret-right` and `caret-double-right`, where one chevron against
two carries the ordinal difference the same way the row gutter's priority bar does.

- **`QUICK_SCHEDULE_ICON_WEIGHT` is `bold`, not the `fill` a project icon defaults
  to.** Two reasons, and the second decides it: these sit at 16–17px on a flat menu
  row rather than at 12px inside a ring, so a line survives; and Phosphor draws
  `caret-right` as a solid triangle in `fill`, which reads as "play" rather than
  "further out". `quick-schedule.test.ts` asserts the weight is not `fill`, because
  nothing else would notice.
- **The two chevrons are in `EXTRA` in `tools/phosphor/catalogue.mjs`**, a second
  list `emit.mjs` unions into `PHOSPHOR_PATHS` while leaving `PHOSPHOR_CATALOGUE`
  alone. The picker offers 409 icons and the file holds 411: a chevron has to be
  drawable without being something a project can be called.
- **Mobile draws these as Phosphor rather than Ionicons**, which is otherwise the
  icon language for its chrome. Ionicons has no sunrise and no couch, so matching web
  would have meant one control with a different glyph set per platform.
  `MenuItem.phosphor` is the opt-in and `MenuItem.icon` stays required, so a row
  still has an Ionicon to fall back to.
- **The icon is drawn where the options are stacked, not where they are pills.** The
  quick-add date popover, the row's reschedule grid and both mobile pickers list the
  five one under another. The context menu and the two web bulk bars lay them out as
  wrapped pills, where every label is visible at once — there the glyph adds nothing
  and costs 16px a pill, which pushed that cluster from two rows to three inside a
  256px menu. The overdue section keeps its bare buttons for that reason and one
  more: its three are a hand-picked subset, not this list.

**Nothing date-shaped elsewhere gets these glyphs**, and that is the rule rather than
work left undone. A calendar cell, an Upcoming day column and a "Tomorrow" section
header already say which day they are, by position and by the date printed in them —
a couch on every Saturday would be decoration that never varies, and a mark that
appears everywhere carries no information. These five exist to tell five *options*
apart at the moment of choosing, which is the only place the question is live.

## Testing

Vitest everywhere (`pnpm test` → `turbo run test`). Web component tests run in jsdom from
`apps/web/vitest.config.ts`; the packages run plain node tests.

`.github/workflows/ci.yml` runs everything below on every push to main, and everything except
the Android app on every pull request. `CI passed`, the check main requires, fails if any of
the jobs that run on a pull request did.

| Layer | Command | What only it can catch |
| --- | --- | --- |
| Types, lint, unit tests | `pnpm typecheck`, `pnpm lint`, `pnpm test` | Logic, and patterns the lint rules name |
| Database | `pnpm db:start`, `pnpm test:db`; and `pnpm --filter web test:mcp`, which starts its own | Policies, triggers, constraints, bad queries, a migration that does not apply |
| Browser | `pnpm db:start`, `pnpm --filter web e2e` | The production web build, the auth proxy, the API routes the phone calls |
| Mobile bundle | `npx expo export` in `apps/mobile` | An import that would break an over-the-air update |
| Android app | `pnpm db:start`, then `node e2e/build-apk.mjs && node e2e/run.mjs` in `apps/mobile` | A title with no height, a control behind the keyboard, a gesture that does nothing, a native crash |

**A bug fix adds the check that would have caught it**, in the cheapest layer that can. If a
pattern match would have, add a rule to `no-restricted-syntax` in that app's
`eslint.config.mjs`, with a message that says what went wrong. Show the test failing without
the fix.

- **The database and browser suites never touch production.** `tools/testing/local-supabase.mjs`
  reads the local stack's address from the CLI and refuses any other host. Never run
  `supabase config push`: `supabase/config.toml` holds test settings.
- **They extend themselves.** An API method no test calls fails `test:db`. A new page, a new
  table, or a new API route the phone calls is found on disk or in the catalog and tested.
- **Any browser test fails if the page throws, logs an error, or has a database call
  rejected**, whatever it was checking. Lists update before a write lands, so a rejected write
  looks fine on screen.
- **A known bug is a `test.fixme` with a comment**, so it stays visible.
- **The lint warning limits (`--max-warnings`) only go down.**
- **To work on a browser test**, run `node e2e/serve.mjs` in `apps/web` once, then use
  `E2E_REUSE=1 pnpm --filter web e2e`. Rebuild after changing app code.
- **The Android app job is the only one that draws a mobile screen.** It runs a release build
  on an emulator, signed in to the local stack. It takes 9 to 12 minutes, so it runs on `main`
  after a merge and not on pull requests. Do not add it to `CI passed`. For a risky mobile
  change, start it on the branch first: Actions → CI → Run workflow. `apps/mobile/e2e/README.md` says how to run it
  and how to add a flow. It covers a handful of flows, so most screens are still undrawn.

**Keep every workspace package on one vitest version.** No package here depends on
`@testing-library/jest-dom` directly, so its `/vitest` entry resolves `vitest` through its
own path in the pnpm store and calls `expect.extend()` on whatever copy it lands on. When
`apps/web` was on 4.x and `packages/*` on 3.x, it extended the copy no test ran against, and
all 26 `toBeInTheDocument()` assertions failed with `Invalid Chai property`. Same version but
two physical copies does it too, which is why `@types/node` is pinned to `^20.19.39` across
**every** workspace package, `apps/mobile` included, to stop pnpm peer-splitting the install.

To check: after `pnpm install --frozen-lockfile`, `ls node_modules/.pnpm | grep '^vitest@'`
should print exactly one line (a dirty `node_modules` keeps stale directories and will show
more). `grep '^@types+node@'` should print one line too.

**`react` is pinned the same way, for the same reason.** A package that ships a hook
(`packages/api-client`, whose `useAutoSaveTask` the task editors share) needs `react` only as
a devDependency, but pnpm resolves that copy separately — and anything with a `react` peer
that the package pulls in (`use-debounce`) then resolves against *it*, not the app's. Render
such a hook in a jsdom test and it runs against a second React whose dispatcher is null:
`Cannot read properties of null (reading 'useRef')`. So `packages/api-client` is pinned to
the exact version `apps/web` uses (`19.2.4`, no caret), and `apps/web/vitest.config.ts` sets
`resolve.dedupe: ["react", "react-dom"]` as a backstop. `apps/mobile` stays on Expo's
`19.1.0` — no vitest there, nothing to split.

**`apps/mobile` tests logic only — there is no renderer.** Its `vitest.config.ts` runs
`lib/`, `widgets/`, and `plugins/` tests in a node environment and nothing else: query-cache
logic, the widget task handler's decisions, and the XML a config plugin emits, none of which
need pixels. Anything that draws needs a device or a simulator, and neither exists in CI; a
jsdom shim would only prove things about a React Native that is not the one that ships. What
the suite is for is sequencing the eye cannot check on a device anyway — `toggleComplete`'s
completion hold, for instance, where the write must go out before the row leaves and the
invalidate must not land during the animation.

Modules that reach for native code (`./supabase`, `./widgets`, `./query-client`,
`./location-queries`, `./wear`) are `vi.mock`ed per test file, so each test names the seam it
stands in for rather than relying on a global setup.

**Component and screen bugs cannot fail in that suite.** A missing task title once shipped to
main and over OTA because nothing in CI could render a row. The emulator flows in
`apps/mobile/e2e` are where a check for one goes.

The pre-existing workaround for the old React breakage is the `vi.mock` of
`./task-edit-modal-v2` in `task-item.test.tsx` and `draggable-upcoming.test.tsx`. Those
isolate the modal for speed too, so they were left alone.

Note that `pnpm test -- --force` passes `--force` to vitest, not turbo. To bypass the turbo
cache, call it directly: `./node_modules/.bin/turbo run test --force`.

## Storybook and Chromatic

Storybook lives in `apps/web/`. It loads `*.stories.tsx` files alongside components and uses
`@storybook/nextjs-vite`.

```bash
pnpm --filter web storybook        # dev server on :6006
pnpm --filter web build-storybook  # static build to storybook-static/
pnpm --filter web chromatic        # publish to Chromatic
```

Stories cover the main surfaces: TaskItem, TaskEditModalV2, TaskForm, WeekView, TodayView,
SidebarNav, ScheduleButton, the pet panel, and more (~18 `*.stories.tsx` files under
`apps/web/src/components/`).

Chromatic publishes Storybook on every push and PR and detects visual regressions. Setup:
sign up at chromatic.com, connect the repo, add the project token as the
`CHROMATIC_PROJECT_TOKEN` GitHub Actions secret. The `.github/workflows/chromatic.yml`
workflow does the rest. Visual diffs appear as a PR check; accept or reject them in the
Chromatic UI. For local runs, set `CHROMATIC_PROJECT_TOKEN` in your shell and run
`pnpm --filter web chromatic`.

**The "UI Tests" check is required on main**, so pending visual diffs block a merge until the
baselines are accepted.

## Running mobile on the iOS simulator

This is how to see the iOS UI. CI draws the Android app only. Two traps, both of which
cost a cycle the first time:

- **`npx expo run:ios` does not work on this Mac.** It fails with `CommandError: No code signing certificates are available`, even with no `--device` flag, because its device probe
  hits a broken `devicectl` and concludes you are building for a physical iPhone. Build for
  the simulator SDK directly instead, from `apps/mobile/ios`:

  ```bash
  xcodebuild -workspace DoDone.xcworkspace -scheme DoDone -configuration Debug \
    -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
    -derivedDataPath build CODE_SIGNING_ALLOWED=NO
  ```

  The `.app` lands at `ios/build/Build/Products/Debug-iphonesimulator/DoDone.app`. Install it
  on a booted simulator (bundle id `com.beamer408.dodone`) and run `npx expo start
  --dev-client` alongside it — a Debug build needs Metro on :8081. Fast Refresh means JS edits
  need no rebuild.

- **`pod install` needs `export LANG=en_US.UTF-8`** or CocoaPods warns and can misbehave.

Setup in a fresh worktree: `pnpm install`, build the workspace packages, copy in
`apps/mobile/.env`, then `npx expo prebuild -p ios --no-install` and `pod install`.
**Prebuild rewrites the `ios`/`android` npm scripts** to `expo run:*` — revert that. `ios/`
and `android/` are gitignored.

`expo-notifications` throws `getRegistrationInfoAsync` on launch because a simulator cannot
issue a push token. It is harmless and does not happen on a device.

iOS shows nothing about the Android-only surfaces: the home-screen widget, the launcher
shortcuts, `QuickAddActivity`, and geofencing. The emulator tests in `apps/mobile/e2e` do not
cover those either, but `build-apk.mjs` there gives you an APK to try them with by hand.

## Mobile native builds (EAS)

The mobile app uses native modules (the Android home-screen widget, geofencing, voice input)
that do not run in Expo Go. To test those, build a custom dev client APK once:

```bash
npm i -g eas-cli                  # one-time
eas login                         # one-time
cd apps/mobile && eas init        # one-time: writes projectId into app.config.ts
eas build --profile development --platform android   # cloud build, ~10-15 min
```

Install the APK on the device, run `pnpm --filter mobile start`, open the dev client, and scan
the QR code.

Build profiles in `apps/mobile/eas.json`:

- `development` — APK with dev client and debugging tools
- `preview` — APK for internal testing (no dev client)
- `production` — AAB for the Play Store

After the dev client is installed you can iterate on JS without rebuilding. Only adding a new
native module requires a fresh build.

### The native app and the JS bundle

A React Native app is two artifacts with a contract between them, and most rules in this file
follow from it:

- **The native app** — compiled Swift/Objective-C/Kotlin, containing Hermes and every native
  library. Built once, slowly.
- **The JS bundle** — your `.ts`/`.tsx`, bundled. Rebuilt constantly, fast.

The JS can only call native libraries that were compiled into the native app.

`runtimeVersion: { policy: "appVersion" }` in `app.config.ts` names that contract. `eas update`
publishes a JS bundle stamped with that version to a channel (`development` / `preview` /
`production`), and an installed app accepts only bundles whose version matches its own. Merging
to main publishes to `preview` once CI has passed on the merge (see *Releases*).

**Practical rule:** if you changed only `.ts`/`.tsx`, never rebuild — it ships over OTA. If you
added a native module or changed `app.config.ts`, rebuild, and bump the version if it is going
out over OTA.

### Previewing a pull request on a phone

**Every PR that touches `apps/mobile/**` or `packages/**` is published as its own
OTA update**, on the EAS channel `pr-<number>`, by
`.github/workflows/eas-update-pr.yml`. The job keeps one comment on the PR with a
QR code and the steps to load it. Closing the PR deletes the channel and branch.

An installed preview build switches onto that channel from Settings → App version
→ **Preview a pull request** (`app/preview-pr.tsx`), or from
`dodone://preview-pr?number=<n>`, which is what the QR code opens. A **PR #n**
pill (`components/PrPreviewBanner.tsx`) sits in the bottom-left corner while a
preview is loaded, and tapping it leads back to main.

- **The switch is a request header override.**
  `Updates.setUpdateRequestHeadersOverride({ 'expo-channel-name': 'pr-<n>' })`
  persists across launches, so a preview stays loaded until it is left. It needs
  no `disableAntiBrickingMeasures`, because it only changes a header the build
  already sends. `lib/pr-preview-runtime.ts` holds the calls; the rules are in
  `lib/pr-preview.ts`, node-tested.
- **Going back works even though main may be newer or older.** expo-updates loads
  an update regardless of age when the running one fails the new channel's
  manifest filters, and EAS filters by branch.
- **A preview only ever exists for code that contains this screen.** A preview
  without it would have no way back to main short of clearing the app's data. A
  PR branched before this feature gets the workflow from its merge commit but not
  the screen, so the job publishes nothing for it until main is merged in.
- **Never on a production build**, and not in a dev client, which loads its
  bundle from Metro or a URL instead. The comment carries a dev-client link for
  that case.
- **It changes the app, not the data.** A preview talks to the same Supabase
  project as everything else.
- **The screen lists what there is to try.** It reads the repo's open pull
  requests from GitHub's API and shows each one's "How to try it" section, so
  nobody needs a number. `howToTrySection` and `parsePullRequestList` in
  `lib/pr-preview.ts` do the reading, node-tested. The repo is public, so the
  request carries no token; GitHub allows 60 an hour per network, and past that
  the screen says so and still takes a typed number. A PR whose description has
  no such section is listed last, and one without a published preview reports
  that when you try to load it.

### Installs too old to accept OTA updates

**A build stops accepting OTA updates the moment a published bundle imports a native module
that build does not have.** The update downloads, throws on launch, expo-updates rolls back to
the last bundle that started, and — because `CheckForUpdateProcedure` will not re-offer an
update with `failedLaunchCount > 0` — every check from then on returns "no update available".
The app sits on an old bundle reporting that it is current, and the only signal is the sha in
Settings → App version not moving.

Adding `expo-document-picker` / `expo-image-picker` / `expo-file-system` (attachments) and
`expo-audio` (voice) each drew that line. Installs older than those need a new APK, not an
update.

`describeNoUpdate()` in `apps/mobile/lib/update-check.ts` makes this legible:
`Updates.checkForUpdateAsync()` returns a `reason` alongside `isAvailable: false`, and only
`noUpdateAvailableOnServer` means you are current. Reporting every reason as "Up to date" is
what hid the problem, so an unrecognised reason deliberately does not claim currency either.

### Android widget setup

- Widgets are declared in `apps/mobile/app.config.ts` under the
  `react-native-android-widget` plugin. Widget JSX lives in `apps/mobile/widgets/`.
- **`widget-task-handler.ts` is registered from `index.js`, the bundle entry, and
  nowhere else.** `registerWidgetTaskHandler` is `AppRegistry.registerHeadlessTask`: it
  names the JS entry point the launcher's widget update runs. That update arrives through
  a headless worker that starts the ReactHost with **no activity and no React tree**, so
  anything registered from a component — or from a module only a component pulls in — has
  not run yet, the task key is unregistered, and nothing draws. Expo Router route modules
  load via `require.context`, whose entries are lazy getters, so `app/_layout.tsx` (where
  this used to live) evaluates only when the router renders. The widgets drew only while
  the app was warm, and were blank whenever they were added or updated with it closed. A
  blank widget gives no other signal: no crash, no log, just an empty cell.
- **Everything reachable from `widget-task-handler.ts`'s static imports must load in that
  cold context**, so it stays tiny (React plus the Quick Add tile). Supabase,
  `@do-done/api-client`, and the task engine are behind `await import(...)` on the branch
  that needs them.
- Widgets read the Supabase session from AsyncStorage, shared with the main app.
- **The in-app refresh asks the launcher what is placed before reading anything.**
  `refreshTaskWidgets()` runs after every write, and its task read used to run
  whether or not a widget existed. `widgetRefreshPlan` (`lib/widget-refresh-plan.ts`)
  skips the shared read when no Today, Upcoming or Next up widget is placed, and
  skips the List widgets when none is. It runs 800ms after a write and the watch
  sync 2s after, so the two reads do not land on the JS thread together.

### The task widgets draw the app's row

Today, Upcoming, and the 4×1 **Next up** strip all render the two-slot row described under
*The task row*: ring for the project, gutter for urgency, one muted subline for the rest.
The row's decisions are **not** reimplemented here — `rowGutter` / `rowSubline` /
`rowEstimate` from `@do-done/shared` are the same functions the in-app row calls, so a
widget and a list can never disagree about what a task is. Priority used to colour the
checkbox here, which put an ordinal variable in a nominal channel on the one surface that
never said which project a task belonged to.

Five rules the widget adds, all about a launcher cell being small:

- **`loadWidgetTasks` fetches projects as well as tasks**, because the ring needs a colour
  and an icon. A projects failure returns an empty list rather than propagating: every ring
  falls back to neutral, which is a duller widget but still a correct one. Letting it take
  the task list down would turn a cosmetic outage into an empty home screen.
- **The rows scroll.** Today, Upcoming and List put their rows in the library's
  `ListWidget`, an Android ListView, under a header bar that stays put. They used to show
  only what the cell's height allowed and end in "+N more", so on a short cell most of the
  list could only be reached in the app. `layoutRows` in
  `widgets/widget-layout.ts` now lists every task up to `WIDGET_MAX_LIST_ROWS` (50), and
  "+N more" appears only past that. The cap exists because each row is drawn to two images
  (light and dark) and written to disk on every update, and an update follows every task
  write.
- **The cell's height decides density, not which rows appear.** Below `COMPACT_BUDGET_DP`
  the sublines all go. A subline costs 42% more row height (34 dp against 24), so a short
  cell shows noticeably fewer rows at once with them. A widget is read at a glance, and a
  glance does not scroll. There are exactly two densities and no truncated middle ground, and the choice
  is made inside `layoutRows` from the budget, so no caller can get it wrong.
- **A group header owns its day, so the rows beneath do not repeat it.**
  `WidgetGroup.namesTheDay` drives `rowSubline`'s `hideScheduledDay`, the date-shaped twin of
  `projectName: null`. Overdue is deliberately *not* a day group: "3 days ago" is the one
  genuinely actionable thing those rows say. The project name **stays** in the subline — the
  ring is a fast cue, the name is the readable one, and a project with no icon would
  otherwise be a colour the user has to have memorised.
- **The card has a dark variant**, via the library's own `renderWidget({ light, dark })`. One
  component tree; a theme is an argument to it (`widgets/widget-theme.ts`). A project's colour
  is **lifted toward white, never replaced** — someone who picked green for Home has to find
  green on both cards. The dark card is `#191b22` rather than black, so it keeps an edge
  against an AMOLED wallpaper.

**`widgets/widget-render.ts` is why the two render paths cannot drift.** The launcher's
headless handler and the app's own foreground refresh (`lib/widgets.ts`, called from
`invalidateTasks`) both build the light/dark pair from it. A refresh that passed a single tree
would silently drop the dark card until the next 30-minute tick — a bug that only reproduces
on a phone set to dark.

**`ListWidget` draws each item to its own image, and that puts four rules on the tree.** None
of them fails at build time or in a type-check. Each one either throws, which leaves the widget
blank, or puts a tap in the wrong place. `widgets/widget-scroll.test.ts` builds the real tree
with the library's own tree builder and its real widget components, and checks them.

- **An item's root is a full-width `FlexWidget` with padding, never margin.** The library draws
  the image from the item's own bounds, so a margin on the root is dropped from the picture but
  still offsets the tap areas laid over it. Taps inside an item keep working: the root's
  `clickAction` becomes the tap on the row, and the ring's becomes a hit area on top of it.
- **The list is never 0 tall, and never shorter than its tallest item.** The library throws on
  the first and requires the second. `listHeight` floors it at a subline row.
- **At most two `ListWidget`s, and never one inside another.** The tree builder throws
  otherwise. Each widget here uses one.
- **No component may return `null`.** The tree builder calls each function component and reads
  `.type` off what it returns. `WidgetProjectIcon` returned `null` for a project with no icon,
  so the List widget's picker threw for anyone with such a project and never drew. A `ph:`
  token this build cannot draw did the same to a task row. It returns an empty `FlexWidget`
  now.

**Scrolling is pure JS and ships over OTA.** `ListWidget` is in the library's native code, and
its config plugin registers `RNWidgetCollectionService` whether or not a widget uses a list
(true of 0.20.1, the version in the lockfile).

Three things that can only be checked on a device: an 18 dp ring is well under Material's 48 dp
touch minimum (its tappable box is padded to 26×24, as far as it goes without making every row
taller), `TextWidget` has no `lineHeight`, so the dp constants in `widget-layout.ts` are
padding-and-margin sums rather than a typographic ideal, and the list itself. Nothing in CI can
show that the launcher scrolls it, or that a ring tapped in a scrolled row completes that row.

**Adding the Next up widget changes `app.config.ts`, so it needs a fresh `eas build`.** The
row redesign itself is pure JS and ships over an update.

### The List widget is pinned to something you pick

**Today, Upcoming and Next up answer a question with one answer per user.** "Everything in
one list" is not a question until you say *which* list, so the **List** widget is the only
one that stores anything: `widget:list-target:<widgetId>` in AsyncStorage, written by a tap
on the widget's own picker.

Per widget id, not per user, so two of these side by side show Groceries and Hardware. That
is the whole reason the pick is not a `user_preferences` column: a widget id belongs to this
launcher on this device, it means nothing to the laptop, and syncing it would have two phones
fighting over one row. AsyncStorage is also the one store a cold headless widget update can
already read — it is where the Supabase session comes from.

**The widget asks in its own cell.** `react-native-android-widget` has no configuration
activity, and adding one is native code plus a fresh build to ask a question the card can ask
itself. An unpinned widget draws the picker: one tappable row per list and project, each with
the ring the app draws beside that name everywhere else. A tap is the whole interaction.

| State | What it draws |
| --- | --- |
| signed out | the prompt every widget shows |
| unpinned | the picker |
| pinned | the list, with two swap arrows in the header to re-open the picker |

`targetDecision` in `widgets/widget-target.ts` is the rule, pure so the node suite covers it.
Every way it can be wrong is silent on a home screen:

- **A pin to a list that no longer exists falls back to the picker**, the same way the Lists
  tab's resume memory falls back to its index. A list deleted on the laptop must not strand
  the phone, and the widget is the one surface with no back button.
- **It never expires**, for the reason `lib/tab-resume.ts` gives: a month later Groceries is
  still the list you keep, and a time limit would only make the home screen unpredictable.
- **One candidate and nothing pinned picks itself.** A picker with one row is a question with
  one answer.
- **`WIDGET_DELETED` forgets the pin.** The launcher reuses widget ids, so a pin left behind
  is inherited by the next widget that happens to get that id — which opens on a list the
  user never chose and reads as the widget being broken.
- **The picker offers every candidate.** Its rows scroll like the task rows, so a short cell
  holds all of them. It used to drop the rest behind "+N more — make the widget taller". A
  picker that omits the list you keep looks like the list is gone.

#### One widget, two bodies

A shopping list and a project are both `projects` rows and the app already draws them
differently, so the widget does too rather than averaging them into a shape that is wrong for
both. `widgets/widget-list-layout.ts` holds both, pure and node-tested.

| Pinned to | Grouped by | Ring | Subline | Subtitle |
| --- | --- | --- | --- | --- |
| a list | aisle, in walking order | the aisle | `itemSubline` — the shops, then the day | `listSubline` |
| a project | overdue, then "To do" | the project | `rowSubline` | "5 left" |

- **The ring is resolved in the layout, not in the component**, because what it carries
  depends on the kind of row. `WidgetTaskRow.ring` is a raw colour plus an icon token, and
  `themedColor` applies the dark card's lift to either kind — so a home screen in dark mode
  cannot treat an aisle ring and a project ring differently.
- **The aisle is computed per item, never taken from the section.** `groupByAisle` collapses
  to one unlabelled group on a short list, and reading the group would leave a three-item
  list with grey rings. Same rule as the app's own list screen.
- **The cart is not drawn.** Aisle headers over it would imply something was left to walk, and
  on a launcher cell it would spend the whole height on things already bought. It is reported
  in the subtitle instead — "8 items · 3 in the cart" — which is what says there is something
  to put away. That is also the one case where the subtitle survives an empty body
  (`keepSubtitleWhenEmpty`).
- **Neither body names its own subject on every row.** `hideProject` is the project-shaped
  twin of `namesTheDay`: the widget's title already says Work. Both groups keep their dates,
  though, because seeing when things are is most of why a project gets pinned.
- **A project widget shows overdue and "To do", not the project screen's status columns.**
  `applyDisplay` emits a column per status even when empty on purpose — they are drop targets
  — and a launcher cell has neither the height for five headings nor anything to drop onto.

#### Its data cannot come from the sweep the others share

A shopping list's items are exactly the rows `TasksApi.read()` filters out, so `loadWidgetTasks`
cannot answer for this widget, and *which* list is a per-widget question the other four never
ask. `widgets/widget-list-data.ts` is the separate path.

- **`requestWidgetUpdate`'s `renderWidget` may return a promise**, which is what lets each
  widget resolve its own pin from `info.widgetId` rather than being handed a list it might not
  be showing.
- **`createListWidgetLoader()` memoises one sweep.** The project list and the aisle memory are
  read once however many of these are on the home screen, and two widgets pinned to the same
  list cost one query. Deliberately per-sweep rather than module-level: a widget update is the
  one moment the data is meant to be re-read.
- **A completion propagates both ways.** Ticking a project's task off here removes it from
  Today, and ticking one off Today removes it from a List widget pinned to that project, so
  each handler sweeps the other family.
- **`widgets/widget-actions.ts` names the click actions once.** `clickAction` is a bare string
  on one side and a comparison on the other with the launcher in between and nothing
  type-checking the pair, so a rename that reaches one side produces a tap that does nothing,
  with no error.
- **The handler inlines the widget's name** rather than importing it from `widget-list-data.ts`,
  which pulls in Supabase — and that file's *static* graph is what a cold, appless launcher
  update has to evaluate before anything can be drawn. `widget-list-handler.test.ts` pins the
  two together.

**Adding this widget changes `app.config.ts`, so it needs a fresh `eas build`.** It will not
arrive over OTA.

### Quick-add widget (floats over the home screen)

The 1×1 "Quick Add" widget mimics Todoist's: tapping it opens a quick-add sheet over the live
home screen without launching the main app.

- The widget (`widgets/QuickAddWidget.tsx`) opens `dodoneadd://open` — a scheme distinct from
  the app's `dodone` scheme so it resolves *only* to the translucent activity, with no
  disambiguation chooser. `react-native-android-widget` cannot target an activity by
  component, hence the dedicated scheme.
- **`plugins/withQuickAddActivity.js`** is a config plugin that, on every `expo prebuild`,
  generates a translucent `QuickAddActivity` (`.kt`), registers it in `AndroidManifest.xml`
  with `Theme.App.QuickAddTranslucent` and the `dodoneadd` intent-filter, and adds that style.
  The activity runs in its own task (`taskAffinity=""`, `launchMode="singleTask"`,
  `excludeFromRecents`) with `windowSoftInputMode="adjustResize"` — without that it defaults
  to pan, and the window slides up *underneath* the composer's own keyboard offset.
- **`QuickAddActivity` mounts a second registered JS root, `"QuickAdd"`** (see `index.js`, the
  custom bundle entry that also imports `expo-router/entry` for the main `"main"` root). Both
  roots share one ReactHost and JS bundle, so the Supabase session is shared.
- That root is `quick-add-root.tsx`, which renders `components/QuickAddComposer.tsx`. It
  dismisses with `BackHandler.exitApp()`, which finishes only the quick-add task and returns
  to the launcher.
- **The Date / Priority / Project / Estimate / Place chips live in `components/QuickAddFields.tsx`**
  (`useQuickAddFields` + `QuickAddChipRow` + `QuickAddPickers`), reusing selectors exported
  from `components/TaskEditModalV2.tsx`. Every mobile capture surface shares them: this widget
  composer and the in-app `dodone://quick-add` modal, which is where every list screen's plus
  button lands too (see *Capture is a button on mobile*).

  **Nothing in that module may call a TanStack Query hook or reach for an API** — the widget
  root has no QueryClientProvider. Both the project list (`projects`) and the inline "New
  project" action (`onCreateProject`) are handed in by the host, which is the only piece that
  knows what else has to hear about a new project: the in-app hosts pass `createProjectOrNull`
  from `lib/task-queries` and let it invalidate the cache, while the widget root reads
  `ProjectsApi` directly and keeps its own array. The widget used to pass neither, which is why
  its Project chip was missing and `#groceries` silently became a tag on the one surface where
  it could not be a project. A surface that omits the list still treats every `#token` as a tag.
  While the list loads, the Project chip is drawn dimmed and does nothing, so it holds its place
  in the row instead of appearing later and pushing Estimate sideways. A host whose read fails passes
  `[]`, so the chip never stays inert for the whole session.
- **Every quick-add surface has a door to the full editor**, because the chips will never cover
  notes, subtasks, attachments, or the month calendar, and a capture surface that dead-ends
  there is one you have to abandon. The rule is the same on both platforms: **create the task
  first, then open the editor on the persisted row** — both editors autosave, so neither has
  anywhere to keep unsaved state. Web has "More options →" (modal) and an expand icon (bar,
  inline composer), both via `openEditor` in `use-quick-add-composer.ts`; `allowEmpty` there
  creates a throwaway "New task" that `TaskEditModalV2`'s `draft` prop deletes again if the
  editor closes untouched. Mobile passes `onExpand` to `QuickAddComposer` and **requires a
  title**, since it has no `draft` equivalent and the alternative would be orphan "New task"
  rows. Where the editor opens is the host's call: in place for `app/quick-add.tsx`, but the
  widget root deep-links `dodone://task/<id>` and dismisses, since a 3400-line sheet wanting
  the router and the query cache has no business in a translucent launcher activity.
- **Two composer rules keep the surface from jumping around**, both matching Todoist: the card
  rides the IME via Reanimated's `useAnimatedKeyboard` (frame-synced inset, not a post-hoc
  `keyboardDidShow` measurement), and the chips open their options as **inline popovers in the
  same window**, because an Android `Modal` opens a new window and drops the keyboard. Only the
  full month grid takes over the screen, and it hands focus back to the input on close.
- **Widget artwork is inline SVG via `SvgWidget`** (`widgets/dodone-mark.ts`). Do **not** use
  `IconWidget`: it renders the icon name as *text* in a typeface the app has to ship itself, so
  `icon="add"` with no `material.ttf` literally drew "add" on the home screen.
- **The tile paints its squircle twice** — once as the SVG, once as a `backgroundColor` on the
  `FlexWidget` behind it — deliberately. `SvgWidget` hands the string to AndroidSVG and swallows
  a parse failure with a bare `printStackTrace`, so artwork alone has a silent path to fully
  transparent. It is sized to a centred square of `min(width, height)` from `widgetInfo`, not
  `match_parent`: a launcher cell is taller than it is wide, and square artwork would letterbox
  inside its own background.
- **The handler draws the tile for every action except `WIDGET_DELETED`.** With
  `updatePeriodMillis: 0` there is no update tick, so an action it declines to draw for leaves
  the tile exactly as it was — and for a fresh widget, that is blank forever. `_layout.tsx`
  also calls `repaintQuickAddWidget()` once per launch, so opening the app heals a tile whose
  one render was lost.
- **Test the tap flow in a preview/release build** — `expo-dev-client` intercepts launches in
  debug builds. After changing the widget's size, remove and re-add it on the device.
- **None of this has been confirmed on a device.** See
  [`docs/android-widget-verification.md`](docs/android-widget-verification.md) for the checklist
  it still needs, the `ImageWidget` fallback if `SvgWidget` turns out not to render, and the
  build problems (stale checkouts, APK signing, launcher caching) that have already cost three
  install cycles.

### Launcher quick actions (app shortcuts)

Long-pressing the DoDone icon offers **Add task / Voice task / Search / Today / Upcoming**, each
pinnable to the home screen, plus one shopping list named for itself — see the sub-section below.
These are not widgets: the launcher draws them, so a pinned one takes exactly one cell and sits
flush with the app icons around it. That is why they exist alongside the 1×1 quick-add widget
rather than instead of it.

- `plugins/withAndroidShortcuts.js` writes `res/xml/shortcuts.xml`, the icon drawables, and the
  labels, then hangs a `meta-data` tag off MainActivity. They are static shortcuts, so they
  exist from install with no runtime native code.
- **Labels must be `@string/` references.** Android silently drops a `<shortcut>` whose label is
  a literal — no build error, the row just is not there.
- **Intents must be explicit** (`targetPackage` + `targetClass`); an implicit one never launches.
  The deep link rides along as the intent's `data`, which is what `expo-linking`'s
  `getInitialURL` reads. Add task and Voice task both target `QuickAddActivity` directly, so the
  composer floats over the home screen exactly as the widget does; the rest target MainActivity.
  Those two differ *only* in their `data` URI — see Voice notes → Ways in.
- **Each icon ships twice**: an `<adaptive-icon>` in `drawable-anydpi-v26` so the launcher masks
  it to the same shape as the app icons, and a plain circle vector in `drawable/` for API 24-25,
  which has no mask. The glyph is scaled into 24..84 of the 108 viewport, inside the safe zone
  no mask can clip.
- `plugins/withAndroidShortcuts.test.ts` asserts the generated XML, including that every
  `dodone://` target has a route file. Every failure mode here is silent on the device, so the
  test is the only place they surface. It is why `vitest.config.ts` includes `plugins/**` as
  well as `lib/**`.

#### A shopping list gets one too, and its label is the list's name

Long-pressing the icon also offers a shopping list by name — **Groceries**, not "Open a list" —
and any list can be pinned to the home screen as its own icon.

**None of that can be a static shortcut.** A static shortcut's label is a string resource fixed
at build time, and a list's title is the user's own text. So these are *dynamic* and *pinned*
shortcuts, written at runtime through `ShortcutManagerCompat`, which has no JS API. That is the
whole reason `modules/list-shortcuts` exists — a local Expo module, autolinked because it sits
in `apps/mobile/modules`, which is expo-modules-autolinking's default `nativeModulesDir`.

The two kinds do different jobs and are limited differently:

| | How many | Where it appears |
| --- | --- | --- |
| Pinned | No limit | One home-screen icon per list, created on request |
| Dynamic | One | The app icon's long-press menu |

**All shopping gets one too**, through the same module with no Kotlin change.
Its shortcut is `list:shopping`, labelled "Shopping" under the icon (the full
name truncates to "All shopp…") and "All shopping" in the menu, on the accent
colour. It is pinned from the "Add to Home screen" button in that screen's title
bar, or a long press on its row in the Lists tab.

- **It is in every plan**, whatever lists exist. The sync disables anything pinned
  that is not in the plan, with "This list was deleted." The view is not a list
  and cannot be deleted, so leaving it out would show that message on an icon
  whose target still works.
- **It takes the menu slot only when it was the last list screen.** The fallback
  for no memory stays the first list, because the fallback exists to put a list
  in front of someone who has never opened one.

- **One dynamic entry, because the menu holds four.** Most launchers show four shortcuts there,
  Launcher3 sorts manifest ones ahead of dynamic ones, and it then reserves up to two of the four
  slots for dynamic shortcuts by evicting the *last* static ones (`PopupPopulator.MAX_SHORTCUTS`
  is 4, `NUM_DYNAMIC` is 2). So the list entry costs the fourth static action its slot, and a
  second list entry would cost the third as well for no gain. With the five declared actions that
  means the visible menu becomes Add task / Voice task / Search / *the list*, and Today falls off.
  Today is the right one to lose: tapping the app icon already lands on the Agenda tab, which
  opens on Today. Upcoming was already the fifth of five and so already invisible there.
- **The menu entry is the list you were last in**, read from the same `lib/tab-resume.ts` memory
  the Lists tab opens on, so the app icon and the tab cannot give two different answers to "which
  list is mine". With nothing remembered it falls back to the first list rather than leaving the
  slot empty — someone who has never opened a list from the tab is exactly who benefits from
  finding one in the menu, and the fallback corrects itself the moment they open any list.
- **A shortcut's id is `list:<uuid>` and never changes**, which is what makes a pinned icon
  survivable. `sync` therefore calls `updateShortcuts` as well as `setDynamicShortcuts`:
  `setDynamicShortcuts` cannot reach a pinned copy, so without it a "Groceries" icon someone
  renamed to "Big shop" would read the old name forever, with nothing in the app to show it.
- **A deleted list's pinned icon is disabled, not removed.** The launcher owns a pinned shortcut
  and the app cannot take it back, so the honest end state is an icon that says why it stopped
  working. `disableShortcuts` carries that message.
- **`prune` is what stops an outage wiping the home screen.** `ProjectsApi.list()` sets `data` to
  `[]` when a read fails, so acting on an empty result would disable every pinned list icon over a
  dropped connection — the same failure web's `lib/read-result.ts` exists to prevent one layer up.
  The flag is false whenever the caller could not read the lists for certain (signed out, or a
  failed request); it then clears the menu entry and touches nothing pinned.
- **The icon is the list's colour with a white list glyph**, drawn with Canvas primitives — no
  bundled drawable, no `R` class. The list's own icon is deliberately *not* drawn: deciding
  whether a stored string is an emoji or a `ph:` token belongs to `parseProjectIcon`, and a second
  implementation of that rule in Kotlin is how a shortcut comes to draw the literal text
  `ph:cart:fill` on someone's home screen. The colour and the label already tell two icons apart.
- **Pinning is a button first and a gesture second.** The button is **Add to Home screen** in a
  list's edit sheet (`ProjectFormSheet`), where the other once-per-list answers already live —
  not a third icon in the list's title bar, which already spends its two slots on "Put away" and
  the pencil. The long press on a row in the Lists index is the shortcut for someone who already
  knows, and it is `undefined` rather than a no-op off Android, because a `Pressable` carrying an
  `onLongPress` swallows the press that would have fired `onPress`.
- **Nothing claims the icon was added.** `requestPinShortcut` reports that the *request* was
  issued; Android's own dialog does the asking and never says what the user chose. So only the two
  failures speak.
- **`lib/list-shortcut-plan.ts` holds every decision and is pure**, node-tested like the rest of
  `lib/`. `modules/list-shortcuts/module.test.ts` covers the seam the compiler cannot: the Kotlin
  class name against `expo-module.config.json`, `Name(...)` against the string JS asks for, the
  `AsyncFunction` names against the JS methods, and the `@Field` names against what JS sends. All
  of those agree only by string, and all of them fail silently on a device. That is why
  `vitest.config.ts` now includes `modules/**` as well.

**This needs a fresh `eas build`; it will not arrive over OTA.** It does *not* draw the line
described under *Installs too old to accept OTA updates*, though: `index.ts` uses
`requireOptionalNativeModule`, which resolves to null on an older build rather than throwing, so
the bundle still launches there and the feature is simply absent. That is why `version` in
`app.config.ts` is unchanged.

> **Unverified on a device**, like the widgets and geofencing beside it. There is no Android SDK,
> JDK, or emulator on this machine, so the Kotlin has never been compiled and nothing here has
> drawn a pixel. What CI covers is the plan, the deep link and the JS↔Kotlin seam. Still to check
> on a phone: that the module autolinks, that the list appears in the long-press menu and which
> static action it displaces, that the icon renders rather than coming out blank, that a rename
> reaches a pinned icon, and that a deleted list's pinned icon reports itself instead of doing
> nothing.

### Location reminders (geofencing)

A task can carry reminders at places — "buy milk when I get to Tesco", "post the letter when I
leave the office". `task_locations` links a task to a location with a `trigger_type` of `enter`
or `exit`; a task can have several.

**Surfaces (mobile)**

- `components/LocationReminderSheet.tsx` — the 📍 row in the task editor. A search field over
  tappable places: the first tap attaches the reminder, and direction, radius, and whether to
  keep the place are adjusted afterwards.
- **The Place chip in quick-add** (`QuickAddFields.tsx`), on both quick-add surfaces: the
  in-app composer and the Android widget's floating one. See *A place from quick-add* below.
- `lib/location-permission.ts` — the permission ask both of those use. **Only setting a
  reminder may prompt for location**, never opening a screen, and it explains itself before
  the OS asks.
- `app/locations.tsx` (Settings → Saved places) — rename, re-radius, delete. Also lists any
  *one-off* place currently holding a region, since those count against the cap the warning on
  that screen is about.
- `lib/location-queries.ts` — query hooks and mutations. Every write ends in a geofence sync;
  the OS holds its own copy of the regions.

**Surfaces (web) — reads and writes everything, fires nothing.**

Web had no awareness of locations at all, so a task set up on the phone showed no date and read
as one nobody had planned. It now edits the same rows through the same `LocationsApi`; only the
geofence stays on the phone, because no browser can wake an app when you walk into a shop. Each
web surface says so.

| Where | What |
| --- | --- |
| `components/task-locations.tsx` | `LocationSection`, the **Places** block in the task editor. Same flow as the sheet: search, one click attaches, then direction / radius / "Save place" / remove. |
| `components/map-preview.tsx` | The web twin of mobile's `MapPreview`, same tiles from the same projection. |
| `app/(app)/places/` | The **Places** view: every place, and the open tasks waiting at each. Mobile's screen shows a count; web lists and links the tasks, since it has the width. |
| `lib/task-locations-context.tsx` | One `listTaskLinks()` read for the whole app, so a row can show a place chip without a query per row. |
| `lib/supabase/locations-client.ts` | `getLocationsApiFor` / `getClientLocationsApi` — the demo seam, mirroring `attachments-client.ts`. |

- **Places is in the sidebar, not under Settings** — the reverse of mobile, and the same split
  web already makes for Tags. A phone's nav is scarce; a laptop is where you sit down and ask
  what is waiting for you where. **The row appears only once a place exists**, like the Lists
  section, and Settings links to the page until then. `hasPlaces` comes from a `listAll()` in
  `(app)/layout.tsx`.
- **The row chip states, it does not edit.** Every other chip on a web row opens a popover; a
  place needs a search field, a direction, a radius and a map, which is a panel. So the chip
  names the place and the row's own click opens the editor. `locationRowLabel` in
  `@do-done/shared` is deliberately shorter than `locationReminderLabel`, which the editor's card
  uses.
- **The editor announces its writes on a window event** (`lib/task-location-events.ts`), because
  the badge provider and the editor sit at opposite ends of the tree — the same shape as
  `task-delete-events.ts`.
- **Never prompt for location on open.** `positionIfAlreadyAllowed()` asks the Permissions API
  whether geolocation is *already* granted and reads a position only then. This is web's version
  of `getLastKnownPosition()`. "Use where I am now" is the one control that prompts, because the
  user pressed it.
- **The demo sandbox implements locations for real** (`DemoLocationsApiImpl`), unlike attachments,
  which are inert there. An attachment needs a Storage bucket the demo has no session for; a place
  is four numbers and a name, and place search is a keyless public geocoder. The seed ships three
  places, and the stub mirrors the one-off prune trigger and the delete cascade by hand.

**Shared, so the two cannot drift:** `place-search.ts` and `map-tiles.ts` moved out of
`apps/mobile/lib` into `@do-done/shared` unchanged, and `shared/src/locations.ts` holds
`TaskLocationLink`, the trigger labels, and the phrasing both editors use.
`LocationsApi.getTaskLocations` now returns links with the place joined on — it always embedded
`locations(*)` and every caller re-cast it by hand — and `listTaskLinks()` is the batch read the
row chips need.

**Capture: search first, saving never required.** Three rules, each of which was a usability bug
first:

- **A place does not have to be saved.** Attaching writes a location with `is_saved = false` —
  geofenced exactly like a saved one, hidden from the pickers, and deleted by a database trigger
  when its last `task_locations` row goes (`20260805000002_one_off_locations.sql`). "Save place"
  promotes the same row, so the task links survive. Client-side cleanup would have leaked rows on
  the paths that do not go through the client (a deleted task, a cascade), and a leaked one-off
  place is invisible by construction, since nothing lists it.
- **A name is never asked for.** `locations.name` stays NOT NULL because it is what the
  notification says, but it comes from the search result ("Target") or the reverse-geocoded street
  line, not from the user.
- **Search is type-ahead** (`lib/place-search.ts`), biased toward the last known position and
  labelled with distance so "the closest one" is easy to pick. The provider is **Photon** (OSM
  data, keyless): `expo-location`'s `geocodeAsync` returns coordinates with no label, so it cannot
  populate a suggestion list at all, and Nominatim's usage policy forbids autocomplete.
  `geocodeAsync` stays as the "look up what I typed" fallback when Photon is unreachable. Reading
  the position for bias uses `getLastKnownPosition()`, which returns null rather than prompting or
  waiting for a fix, so opening the sheet stays free.

**A place from quick-add.** The quick-add chip row has a fifth chip, **Place**, after Estimate.
It opens a full-width popover with an Arriving / Leaving switch, a search field, and the saved
places. Picking one sets the chip; the reminder is written once the task exists.

- **The pick is a draft until the task is created.** A `task_locations` row needs a `task_id`,
  so `QuickAddComposer` writes it after the create, the same way a voice note is uploaded
  (`attachQuickAddPlace` in `lib/quick-add-place.ts`, node-tested). A searched place becomes a
  one-off location, like the editor sheet makes. A saved place is only linked.
- **Permission is asked when the place is picked, not after the create.** Asking afterwards
  would leave a task with a reminder that cannot fire if the user says no. A refused grant
  leaves the chip empty.
- **A failed write keeps the task and says so.** The alert waits for its button before the
  host closes, because the widget's activity would close a non-blocking alert with it.
- **Capture gets less than the editor.** No radius, no "Save place", no map, no
  "Use where I am now", and no OS-geocoder fallback when Photon is down. Those stay in the
  editor sheet, which the composer's expand button opens on the same task.
- **No typed syntax.** `@` already means a shop in list composers and a person everywhere
  else, so a place is chosen from the chip only.
- **The hosts hand in saved places**, as they do projects: `useLocations()` in
  `app/quick-add.tsx`, a direct `LocationsApi.list()` in `quick-add-root.tsx`. Search works
  without them. Photon search is the one network call `QuickAddFields` makes itself; it is
  keyless and needs no query cache, so it is safe in the widget root.
- **Not seen on Android.** The permission alerts over the widget's floating activity, and
  coming back from the "Allow all the time" settings page into it, can only be checked on a
  phone.

`components/MapPreview.tsx` draws the pin, its radius, and your own position from raster tiles
(`lib/map-tiles.ts` holds the Web-Mercator projection, tested in node). Deliberately not
`react-native-maps`: that is a native module, so it would need a fresh dev-client build and a Maps
API key before anyone could see a pixel. The trade is that it cannot be panned and the pin cannot
be dragged.

The sheet tracks the IME height itself and shrinks its list to fit, because `edgeToEdgeEnabled`
turns off Android's `adjustResize`, so nothing moves on its own and a bottom-anchored sheet is
simply behind the keyboard. It reads `useAnimatedKeyboard` every frame on the UI thread, as
`QuickAddComposer` does. It used to set a margin from `Keyboard` events, which on Android are the
"did" events: the sheet sat behind the rising keyboard and jumped up after it landed. On Android it
is drawn through `RootPortal` rather than a `Modal`, for the reason in *The task editor sheet
(mobile)*.

**Engine** (`lib/geofencing.ts`)

- **`registerUserGeofences()` never prompts.** It registers only locations with at least one *open*
  task, so finished work stops waking the device, and a user with no location reminders is never
  asked for location at all.
- **`requestGeofencePermissions()` is the prompting path** — foreground, then background, then
  notifications (Android 13+ needs POST_NOTIFICATIONS, and a location reminder that cannot notify
  does nothing).
- Requires both foreground and background location, the latter shown only after foreground is
  granted, per Android policy. Since Android 11 the background grant has no dialog: the OS
  deep-links to the app's Location settings screen for "Allow all the time".

**Why it is not just "notify on enter"** — three rules, tuned in
`packages/shared/src/constants.ts`:

- **Dwell.** An enter fires the moment you clip the boundary, so driving past the shop would fire
  the reminder. Notifications are scheduled `GEOFENCE_DWELL_SECONDS` out and cancelled if the
  opposite transition lands first. This is why regions register with `notifyOnEnter` *and*
  `notifyOnExit` even when only one direction has tasks — without the opposite event there is
  nothing to cancel on.
- **Cooldown.** Position drift makes regions flap. Once a task fires for a place it stays quiet for
  `GEOFENCE_COOLDOWN_MINUTES`.
- **Region cap.** iOS silently stops monitoring past 20 regions (`GEOFENCE_MAX_REGIONS`), so we
  trim by open-task count and mark the rest "Paused" on the places screen rather than letting them
  fail invisibly.

Radius presets start at 100 m (`LOCATION_RADIUS_PRESETS`) because a typical urban fix lands 20-60 m
off; tighter regions miss arrivals and emit spurious exits while you sit still. The default is
200 m.

Dwell and cooldown state live in AsyncStorage, not module state — the background task runs in a
fresh JS context after the OS kills the app.

> **The firing half has never run on a device.** Geofences, the dwell filter, the notification
> channel, and all three permission prompts are unverified outside a type-checker; none of them
> execute in Expo Go or CI. See "Where things stand" in
> [`docs/HANDOFF.md`](docs/HANDOFF.md) for the order to check them in. Each failure mode here is
> silent.
>
> The *editing* half is verified, on web: the task editor's Places block and the Places view were
> driven in a browser against `/demo`, including live Photon search and real OSM tiles.

## The watch (Wear OS)

Three surfaces on the wrist, and one thing feeding all of them.

| | What it is | DoDone's |
| --- | --- | --- |
| **App** | launched from the watch's app list, has its own screens | Today / Upcoming / Inbox, complete, reschedule, add by voice |
| **Tile** | one card, reached by swiping sideways from the watch face | "TODAY" — three tasks, a summary line, an Add chip |
| **Complication** | a data slot *on* the watch face, laid out by the face | five: progress, count left, overdue, next task, add |

**React Native does not run on Wear OS**, so none of `apps/mobile`'s screens
could be reused. The watch app is Kotlin and Compose for Wear OS, in
`apps/mobile/wear/`, and it is a second Android *application* module — a separate
APK, going to the Wear OS track of the same Play listing.

It lives outside `android/` because that directory is gitignored and regenerated.
`plugins/withWearApp.js` copies the tree in on every prebuild, adds
`include ':wear'` to `settings.gradle`, and puts the Compose compiler plugin on
the root buildscript classpath — Kotlin 2.x moved Compose out of the compiler, and
Expo's generated project does not carry it because nothing else in an Expo app
uses Compose.

**It compiles, and has never run.** The first build was done in a cloud
session with the Android SDK installed, from a clean `expo prebuild`: the watch
APK (debug and release, with R8), the phone-side module and the phone app's
Kotlin all compile. That build found four faults, all fixed: a Compose version
that does not exist (`compose-material3` jumped from `1.0.0-alpha37` to
`1.5.0`), a `kotlinVersion` the config plugin read before anything set it, a
phone module with no `versionName` and no React Native dependency, and one type
mismatch. No emulator or watch has drawn a pixel of it. See
[`docs/wear-os-verification.md`](docs/wear-os-verification.md) for the order to
check things on a device.

CI still has no Android SDK. The JVM tests in `wear/src/test` cover the rules
below that are pure Kotlin, and run with `./gradlew :wear:testDebugUnitTest`
from the generated `android/` project.

### The phone decides what a row says; the watch draws it

Every row in the snapshot arrives with its subline, its gutter, its ring colour
and its icon already computed — by the same `rowSubline` / `rowGutter` /
`ringColor` the in-app row and the home-screen widgets call. `buildWearSnapshot`
in `apps/mobile/lib/wear-snapshot.ts` is where that happens, and it is pure so
the node suite covers it.

The alternative was porting those rules to Kotlin, and that would be the worst
case of the drift the shared package exists to prevent: a second implementation,
in a second language, on the one surface nothing in CI can render. It also makes
the watch cheap — a tile renders on a coin-sized battery and gets handed strings
rather than a task list and a rule set.

- **The two dated lists reuse the widgets' grouping** (`buildTodayGroups`,
  `buildUpcomingGroups`), for the reason `buildNextUp` gives: a watch and a home
  screen disagreeing about what is next is worse than either showing nothing.
- **Inbox is one group with no header.** Every other list here is grouped by day,
  and the Inbox is the one screen that is explicitly untriaged.
- **`WEAR_MAX_ROWS_PER_LIST` is 40, and the cap is not cosmetic.** A `DataItem`
  payload is capped at 100 KB and exceeding it fails the put rather than
  truncating it — so the whole watch would go stale, silently, for the users with
  the most tasks. There is a test asserting a full snapshot stays under 50 KB.
- **A Phosphor project icon arrives empty**, leaving a bare coloured ring.
  Drawing one needs `PHOSPHOR_PATHS`, ~697 KB of generated path data, ported into
  the watch APK to render a glyph at 14 dp. A ring with no icon is already a
  first-class state.
- **Rings use the light table.** `ringColor`'s dark variant lifts a colour toward
  white for a dark *card*; on a black watch face that lift washes the twelve
  palette hues into each other, and the ring is the only thing telling two
  projects apart.
- **Shopping-list items never reach the watch**, tasks or counts. A list is
  walked with a phone in your hand.

### The watch is always dark

The phone follows the system colour scheme. The watch does not: it is always
dark. A watch screen is OLED, glanced at for two seconds, often in the dark, and
a white card on a wrist at night is the one thing every Wear OS guide agrees not
to draw.

The palette in `wear/.../ui/Theme.kt` also lifts two colours the phone does not:
the accent goes from `indigo-500` (3.4:1 on black) to `indigo-400` (6.5:1), and
the subline from `#9CA3AF` (3.2:1) to `#B6BCC8` (6.9:1). A watch subline is 12sp
and read at arm's length in whatever light there is.

### Which door a write goes through is a rule, not a fallback order

| Write | Path |
| --- | --- |
| Complete, reschedule | the phone when it is reachable, Supabase directly when it is not |
| Create | the phone, always — queued when it is not reachable |

A completion is one field. `TasksApi.update` does a little more around it —
stamps `completed_at` and records a shopping item in the pantry — and of those
only the stamp changes what the user sees, so `WearWriter` does that part itself
and is right about the row. The garden's day worked is recorded by a database
trigger, so a completion made directly by the watch grows the garden too.

A create cannot be done that way. `parseTaskInput` is what makes "call the bank
tomorrow" a task scheduled tomorrow, and it is several hundred lines of
TypeScript. A watch that guessed at it would file dictated tasks undated, which
is worse than one that waits — so a create is relayed or it queues.

- **`lib/wear-write.ts` reads what the watch sent**, and returns null for
  anything it does not recognise rather than throwing. The watch APK does not
  ship over OTA, so a watch running *ahead* of the phone's bundle is an ordinary
  state, and the snapshot still has to go back afterwards.
- **A relayed create names no status**, so it inherits the `inbox` default. Same
  reasoning as the quick-add widget and the launcher shortcut: the watch has no
  view context, and capture is not triage.
- **The queue is bounded at 40 and persisted.** Unbounded, a watch out of range
  for a week grows a preference file until something fails; in memory, the
  promise is broken by the next tile refresh.
- **A tick moves the row before the write lands.** `SnapshotStore` remembers
  locally-completed ids and filters them out of the app, the tile *and* the
  counts — a tile saying "3 left" over a list of two is worse than either number
  being stale, because the two disagree on the same screen.
- **A tick that never lands comes back.** A relay reports success when the
  message reaches the phone, not when the phone applies it, and the phone can
  still fail: a refused background start, a network error, the headless
  timeout. Each local mark records when its write left the watch, and
  `keptCompletionMarks` drops it once a snapshot built more than two minutes
  later (`LANDING_GRACE_MS`) still lists the task. The row reappears, which is
  the truth. Before this, the mark lasted as long as the task stayed open, so
  the task was hidden on the watch and open everywhere else. The write is not
  retried, because a task reopened on the phone after the tick has to stay open.
- **Signing out clears the write queue too.** It is keyed to no account, so a
  queued create would otherwise be filed in the account that signs in next.

### The watch cannot refresh its own credentials

It is handed a Supabase **access token** with each snapshot, and that lasts about
an hour. It is deliberately not handed the refresh token: Supabase rotates one
when it is spent, so two clients holding the same one sign each other out — the
watch would take the phone down with it, silently, an hour after pairing.

So the phone pushes a fresh token on three triggers, and they are not
interchangeable. **None of them runs until a watch has been seen from this
phone**: `hasWatchApp()` once, or the watch asking, and then a stored flag. A
phone with no watch used to read the task list and build a snapshot after every
write for nobody. The flag is stored rather than checked live, because the live
check sees only connected watches, and a watch out of range still needs the
snapshot the Data Layer will hand it when it is back. The signed-out clear is
not gated: it reads nothing, and it is the one put that must not be missed.

- **Every task write**, debounced, through `invalidateTasks()` — the same
  chokepoint the widget refresh and the geofence sync hang off.
- **Every foreground**, from `app/_layout.tsx`. This one is about the token, not
  the tasks: a phone opened after a night asleep holds a session the watch
  expired out of hours ago. It is deliberately **not** gated on there being a
  session, unlike the effects around it — signing out is exactly when the watch
  has to hear from us, because it is holding a task list and a token that nothing
  else would take back.
- **The watch asking.** `WearSyncRequestService` (a `WearableListenerService`)
  starts a headless JS task, which is the only thing that can reach the session.
  This covers a phone that has not been opened in hours, which is when a watch is
  most useful.

`lib/wear.test.ts` covers the sequencing, which is the half that fails silently:
a relayed write lands before the snapshot that reports it, two syncs never
overlap, each caller is handed a promise for *its own* run — the headless task's
JS context is torn down when its promise resolves, so a caller handed the
in-flight one would take its own sync down with it — and the session payload
carries no refresh token.

`doSync` loads Supabase behind `await import` rather than `require`, which is
where it differs from `lib/widgets.ts`. That one is called from a synchronous
function and has no choice; the cost of the choice is that its body cannot be
exercised outside Metro.

**The headless task is registered in `index.js`, at bundle evaluation**, for
exactly the reason the widget handler and the geofence task are: it starts the
runtime with no activity and no React tree, so anything registered from a
component has not run yet and the task key is simply unknown.

### The tile and the complications are pushed, never polled

Neither carries a refresh interval (`UPDATE_PERIOD_SECONDS` is 0, and the tile
sets no freshness interval). A watch face polling DoDone every fifteen minutes
would spend battery to find nothing changed nine times out of ten.
`DataLayerListenerService` nudges them when a new snapshot lands. Midnight is
the one change nothing pushes, and the next section covers it.

- **Both read `SnapshotStore.stored`, which is a `SharedPreferences` read.** A
  tile is rendered while the wrist is already turning, and a complication has
  about a hundred milliseconds; neither has any business awaiting a Data Layer
  round trip.
- **Five complication services, not one offering five types.** A watch face slot
  picks a *provider*, so five providers is what puts five named choices in the
  face's picker. One would appear once and choose for the user which reading they
  got.
- **The overdue complication is empty when nothing is overdue.** A persistent
  "0" is a mark that appears on every ordinary day, and a mark that appears
  everywhere carries no information.
- **"Nothing to show" is `NoDataComplicationData`, never null.** A null answer
  means "keep the previous data" (the library's own KDoc says so), so the
  overdue complication used to stay on "2" after both tasks were done.
- **`COMPLICATION_SERVICES` is a hand-written list**, and there is a test
  asserting every service in the manifest is in it. A complication missing from
  it still installs and still shows a value — it just never refreshes, so it sits
  on this morning's number all week.
- **`proguard-rules.pro` keeps the tile, the complications and the listener.**
  Nothing in the module references them by name, so R8 would strip them, and a
  stripped tile is one the watch simply does not list.

### The tile and the complications switch days on their own

Nothing rebuilds a snapshot at midnight. The phone sends one on a write, on a
foreground, or when the watch app asks. So a tile glanced at before the phone is
opened in the morning showed yesterday's Today list, and its sublines said
"Tomorrow" about today.

The phone now sends two days in one snapshot. `buildWearSnapshot` builds
today's view and a `next` view from the same rows, judged at the next local
midnight, and stamps each with the instant it stops being true (`validUntil`).

- **The watch only picks between them.** `WearSnapshot.at(now)` returns today's
  view, the next day's, or `EXPIRED` once both have passed. It never re-buckets
  rows by date, for the same reason the snapshot exists: a second copy of the
  grouping rules in Kotlin.
- **The tile and the complications are handed timelines.** `periodsFrom(now)`
  gives one entry per period (today, tomorrow, expired), and the system switches
  between them on the watch's own clock. Nothing wakes for midnight.
- **Expired means "out of date", not yesterday's numbers.** The tile drops its
  rows and says "Out of date. Open DoDone on your phone"; each reading
  complication goes empty. The Add complication is a button, not a reading, and
  stays.
- **Drawn with anything but today's view, they ask the phone for a fresh
  snapshot**, at most once every 15 minutes. The next day's view is a forecast
  from yesterday's rows: anything that changes a task at midnight on its own,
  such as the status-sync sweep, is not in it until the phone answers.
- **A complication timeline's default has to share a type with every entry that
  has data.** The entries cover every moment from zero on, so the default is
  never drawn; it is taken from the first entry with data. A `NoData` default
  would reject an overdue count that starts after midnight.
- **Two days of three lists fit the payload.** Every list at the 40-row cap,
  with every subline part present, measured about 63 KB against the Data Layer's
  100 KB. `wear-snapshot.test.ts` holds it under 75 KB.
- **`now` is threaded through the grouping to make this possible.**
  `buildTodayGroups`, `buildUpcomingGroups`, `todayUniverse`,
  `generateFocusList` and `isDeadlineToday` take an optional `now` that defaults
  to the clock, so no other caller changed.

### The whole row opens the task; nothing on it completes

The one deliberate divergence from the phone's row, where the ring ticks and the
words open the editor. A 24 dp ring on a 45 mm watch is under every touch minimum
there is, and the two targets would be four millimetres apart on a screen operated
by a fingertip while walking. Completing is the first button on the screen the row
opens: one tap further on, and impossible to hit by accident.

Two more layout rules on that screen:

- **Add is at the top of the list, list-switching at the bottom.** Adding is what
  a watch is best at and what a user arrives with in mind; switching lists is the
  rarest thing there.
- **The other two lists are named, not cycled.** A single cycling button would fit
  one slot instead of two, and the user could not see where the second tap goes. On
  a watch, a control you have to try in order to understand has already cost more
  than the space it saved.

### Two copies of the contract, and a test that they agree

`WearContract.kt` exists twice — once in `modules/dodone-wear/`, once in `wear/` —
because the phone module and the watch app are separate Gradle modules with no
shared source set, and a third module for six strings would be a module nothing
here can compile either.

`plugins/withWearApp.test.ts` asserts they match, along with the manifest's path
filter, the declared capability, the headless task name `index.js` registers, and
that every class the wear manifest names actually exists. **Every one of those
fails silently on a device**: a path typo leaves the watch listening to a channel
nothing writes to, and shows an empty list forever.

`WEAR_SNAPSHOT_VERSION` is checked in the same test, one way: the watch may lag
the phone, never lead it. The phone's bundle ships over OTA and the watch APK does
not, so a phone running ahead is the ordinary state after every JS release. A
snapshot the watch cannot read is **dropped, not stored** — overwriting the last
readable one would turn a newer phone into an empty watch, and the user cannot
tell "your watch app is old" from "you have nothing on".

### Settings says whether there is a watch

**Every way this feature fails is silent.** An empty list on a wrist looks exactly
like a clear day, and there is nowhere on the watch to tell "not paired" from
"nothing to do". The phone is the only surface that can, so Settings → App version
carries a **Watch** row: Checking… / Connected / Not connected. Three states, not
two — showing "Not connected" while the capability query is still out would send a
user with a perfectly good watch off to reinstall it.

**This needs a fresh `eas build`, and two of them.** The phone half adds a local
Expo module with native code, so it will not arrive over OTA; the watch half is a
separate APK entirely, built by the `wear-preview` / `wear-production` profiles in
`eas.json`.

## Notifications

Everything the app posts is a **local** notification, scheduled on the device. There is no push
server: no FCM/APNs credentials, no token table, no cron, no edge function. Two kinds, on three
Android channels:

| Kind | Channel | Fired by |
| --- | --- | --- |
| Location reminder | `location-reminders` (HIGH) | `lib/geofence-task.ts`, from the OS geofence event |
| Daily / weekly digest | `digests` (DEFAULT) | `lib/digests.ts`, armed ahead of time |
| Task reminder / day-start roundup | `task-reminders` (HIGH) | `lib/task-reminders.ts`, armed ahead of time |

**Three channels, not one.** Android lets a user silence a channel without silencing the app, and
"a reminder because I walked into a shop", "a summary of my morning" and "the task I set for 3pm is
at 3pm" are genuinely different subscriptions. One shared channel would make muting the digest also
mute the thing you are standing in front of. The digest channel is DEFAULT rather than HIGH on the
same logic: a heads-up banner every single morning is what gets a channel muted. The task channel
is HIGH, like the location one — a reminder whose whole value is landing at 2:55 for a 3pm task is
worth interrupting for, and arriving silently an hour later is the same as not arriving at all.

`lib/notifications.ts` is the one seam onto `expo-notifications`. Every entry point lazy-requires
the module through it, because it was removed from Expo Go in SDK 53 and importing it there throws
at *bundle* time — taking the whole app down rather than the one feature.

**`cancelAllScheduledNotificationsAsync()` must never be called.** The geofence dwell filter works
by scheduling a reminder a couple of minutes out and cancelling it if you leave again, so at any
moment the queue may hold a notification that *is* the location feature working. A digest re-arm
that cleared everything would eat it, and the symptom — a location reminder that fires only when
you do not happen to open the app in the two minutes after arriving — is one nobody would reproduce
deliberately. Both schedulers track their own identifiers and cancel only those.

### The status bar icon is a silhouette, and needs an asset of its own

**Android draws a notification's small icon from its alpha channel alone.** Every opaque pixel is
painted white and the colour is thrown away. Nothing else about the artwork survives, so the source
has to be one white glyph on transparency.

With no icon of its own, `expo-notifications` falls back to the launcher icon.
`assets/images/icon.png` has no alpha channel at all, and the adaptive icon is opaque edge to edge,
so every DoDone notification drew a **plain white circle** in the status bar. It was still a
notification and it still opened the right task. It just said nothing about which app had posted
it, which on a bar already holding five other apps' icons is the whole job.

`assets/images/notification-icon.png` is the fix, registered through the `expo-notifications` block
in `app.config.ts` beside `color: "#6366f1"`, the accent Android tints the icon and the app-name
line with in the shade. iOS needs neither: it draws the app icon.

- **The asset is generated, not drawn.** `node tools/notification-icon/emit.mjs` rasterises the
  solid half of the DoDone mark at 96x96, white on transparency, from the same path data
  `widgets/dodone-mark.ts` holds. There is no image library in this repo, so the script carries its
  own SVG arc sampler and PNG writer. It shades each pixel by its distance to the stroke's
  centreline, which is what gives the round caps and round joins the mark is drawn with.
- **The faded trailing glyph is dropped.** A silhouette has no opacity to draw it with, so both
  copies would flatten to the same white and merge into one unreadable shape at 24dp.
- **The glyph fills 82 of the 96 px**, which is 20.5dp inside the 24dp box the status bar gives it.
  Filling the box outright leaves the mark's round caps touching the icons either side.
- **`plugins/notification-icon.test.ts` asserts the rule against whatever file the config points
  at.** Nothing in a build, a type-check or a screenshot reads the alpha channel of a drawable the
  system UI flattens later, so a coloured or opaque replacement would reach a device unremarked.
  That is the same reason `plugins/` is in that suite at all.
- **This is the one part of the notification stack that does not ship over OTA.** It is a config
  plugin, so it lands on a fresh `eas build` and not before. An installed build keeps drawing the
  white circle through any number of updates.

### Register the geofence task at the bundle entry

`TaskManager.defineTask` names a JS entry point the OS looks up **by name**, and it delivers a
boundary crossing by starting the runtime with *no activity and no React tree*. A task that has not
been defined by then is not queued — the event is dropped, expo-task-manager logs "Task
'DO_DONE_GEOFENCE' has not been registered" somewhere nobody is looking, and nothing arrives.

The definition lived in `lib/geofencing.ts`, which is imported only from `app/_layout.tsx` and two
components. Expo Router loads route modules through `require.context`'s lazy getters, so none of
them had evaluated when the event came in. Location reminders therefore fired only while the app
was already open and rendered, and **never in the case the feature exists for**: phone in a pocket,
app closed, walking into a shop.

This is the same bug that left the home-screen widgets blank, and it has the same fix.
`lib/geofence-task.ts` holds the task and nothing else, and **`index.js` — the bundle entry —
imports it.** `lib/geofencing.ts` keeps only registration and permissions.

- **The static import graph of `geofence-task.ts` is paid for on every cold start**, including the
  headless ones a launcher widget update runs. So `./supabase`, `@do-done/api-client` and the
  *values* from `@do-done/shared` are behind `await import(...)` inside the handler. The last one
  matters more than it looks: `@do-done/shared` is a barrel, so importing one constant statically
  evaluates the Zod schemas and the ~697 KB generated Phosphor table before a widget can draw a tile
  that needs none of them.
- **Nothing else runs at that module's scope.** The foreground presentation handler and the channel
  setup used to; they are concerns of a *running* app and now live in `app/_layout.tsx`. Doing them
  at bundle evaluation loaded expo-notifications on every headless start to configure something only
  a live app can use.
- **The handler reads `getSession()`, not `getUser()`.** `getUser()` round-trips to the auth server,
  and this code runs on a phone just woken in someone's pocket, possibly with no usable connection —
  where a failed auth call means no reminder at all. `getSession()` reads local storage. The queries
  still authenticate, so an expired token fails them rather than the whole handler.
- **A soft-deleted task no longer greets you at the shop.** That query does not go through
  `TasksApi.read()`, so it carries the `deleted_at` filter itself.
- **A tapped notification goes somewhere.** `lib/notification-routing.ts` maps the payload to a route
  — a location reminder opens *its task*, since the notification body is a task title.
  Registered in `_layout.tsx`, because responding to a tap needs the router the background task does
  not have. Unknown payloads route nowhere rather than guessing: yanking someone off the screen they
  were on is worse than doing nothing.

### Digests are scheduled ahead, then re-armed

A local notification's text is frozen the moment it is scheduled, and nothing server-side exists to
compose one. So `lib/digest-plan.ts` plans several occurrences out to `HORIZON_DAYS` (8),
`lib/digests.ts` computes each one's copy from the current task list, and the whole plan is
**cancelled and re-armed on every launch and every return to the foreground** — the same trigger, and
the same reasoning, as the status-sync sweep.

A repeating DAILY trigger is the obvious thing to reach for and is useless here: it would deliver the
same frozen sentence every morning until the app was next opened — which is precisely how it would
fail the user it is meant to serve.

- **`MIN_LEAD_MS` (2 min) exists because re-arming cancels.** An app opened at 07:59:30 would
  otherwise cancel the 08:00 digest and schedule its replacement for an instant already past — which
  expo-notifications delivers immediately, as a digest arriving the moment you open the app to read
  the list it describes.
- **A digest with nothing to report is not sent.** `buildDailyDigest` / `buildWeeklyDigest` return
  null for an empty window. A notification that arrives every morning to say the day is empty is the
  fastest way to get the feature switched off — and it teaches the user to swipe this app's
  notifications away unread, which is also how they miss a location reminder. The settings screen
  says so, so the first quiet morning reads as the rule rather than as a bug. "Send one now" is the
  one exception: the user asked, so "nothing today" is the correct answer to a button that exists to
  prove the feature works.
- **Times resolve through `user_preferences.timezone`, never the device clock.** A digest is a
  wall-clock event in the user's life, and the two disagree while travelling. `zonedClockToUtc` does
  the conversion; `digest-plan.test.ts` pins it in two zones.
- **A failed prefs or task read leaves the existing schedule alone.** Usually a dropped connection,
  and disarming on that would silently kill the feature for anyone who opened the app on a bad train.
- **The weekly covers the seven days *from* the digest, not a calendar week.** Someone asking for
  their week on Monday means the week they are about to have.
- **Both switches default off**, in the column and in the schema, for the reason `status_sync_promote`
  does: nobody should find that a deploy started sending them notifications. Turning one on is also
  the only place the app asks for the notification grant, and it does not save the switch if the grant
  is refused — a switch reading "on" above a feature the OS will never let post is exactly what makes
  a notification feature look broken rather than declined.

The copy and the settings schema are in `packages/shared/src/notifications.ts`, so a digest cannot
read one way on the phone and another on the laptop, and — more immediately — so the date arithmetic
is testable in node, which is the only place `apps/mobile` can test anything.

**The digest half is pure JS and ships over OTA.** `expo-notifications` was already in the native
build. The one piece of this stack that does need a rebuild is the status bar icon those
notifications draw with, which is a config plugin: see *The status bar icon* above.

> **Unverified on a device**, like the geofencing it sits beside. What CI covers is the arithmetic and
> the copy (`digest-plan.test.ts`, `notification-routing.test.ts`,
> `packages/shared/src/notifications.test.ts`); delivery, channels, and the permission prompt need a
> real build. **Web has no notifications at all** — that needs a service worker and VAPID keys, and is
> a separate change.

### Per-task reminders

The digests describe a *day*. These describe a *task*: on the day it is scheduled, at the time it is
scheduled for. Off by default, like everything else here.

| Shape | When it fires |
| --- | --- |
| A task with a **time** | At `scheduled_time`, less `notify_task_reminder_lead_minutes` |
| Tasks with **only a day** | Named together in one day-start roundup at `notify_day_start_time` |

**The roundup is one notification, not N.** Most DoDone tasks carry a `scheduled_date` and no
`scheduled_time`, so one reminder each would mean ten at 09:00 on an ordinary Tuesday. A channel that
behaves like that gets muted within a week — and muting it also silences the timed reminders the
feature exists for. `buildDayStartRoundup` in `@do-done/shared` names the first three and counts the
rest.

The three files mirror the digests' three exactly, so the two read side by side:
`packages/shared/src/task-reminders.ts` (eligibility and copy), `apps/mobile/lib/task-reminder-plan.ts`
(which instants, and how many fit), `apps/mobile/lib/task-reminders.ts` (arming, identifiers,
lifecycle).

- **The OS budget is capped explicitly.** iOS keeps at most **64** pending local notifications per app
  and silently drops the rest — no error, the 65th just never arrives. Every scheduler here shares that
  one budget, so task reminders take `MAX_TASK_REMINDERS` (48) of it, soonest first, and log what they
  dropped. Same failure mode as the 20-region geofence cap, same treatment: trim by a rule we chose
  rather than letting the OS discard an arbitrary tail.
- **It re-arms on writes as well as on foreground**, which is the one place it diverges from the
  digests. A digest describes an aggregate, so being stale for a few hours is harmless. A reminder is
  armed against one specific task at one specific instant, and the moment it most needs to exist is the
  moment that task is created: type "call the bank at 3pm" at 2:40 and pocket the phone, and
  foreground-only re-arming would never arm it. So `invalidateTasks()` calls
  `scheduleTaskReminderSync()` — debounced 5s, the same shape as the widget refresh and the geofence
  sync beside it.
- **A re-arm that arrives mid-run is queued, not dropped.** The write that triggered it is exactly the
  one missing from the plan being armed.
- **Overdue work is never announced.** Its day already came and its reminder already went; announcing
  it again would mean every slipped task pinging forever. Overdue belongs to the digest, which is a
  separate switch. This is also why the arming path does one query where the digest does two.
- **A list item is never announced.** A notification is the loudest surface in the app, so it is the
  last place a tin of tomatoes should turn up. Enforced in `isRemindable`, so neither the timed path
  nor the roundup can forget it.
- **A task is announced once.** `reminderAnchor` picks `scheduled_*` if there is one and falls through
  to `deadline_*` otherwise — the same precedence `bucketDate` uses in the weekly digest. Falling
  through rather than ignoring the deadline means a hard external cutoff with no plan still gets said
  out loud, which is the date whose arrival you least want to learn about afterwards.
- **A lead can push a reminder into the previous day**, and `applyLead` returns the day as part of its
  answer so it can. The horizon bounds the task's day rather than the shifted instant, so a task at
  00:30 on the first day still gets its heads-up the night before.
- **Times resolve through `user_preferences.timezone`**, never the device clock, and `MIN_LEAD_MS`
  applies for the reason it does for digests: the re-arm cancels and recreates, and an instant that
  passes in between is delivered *immediately* — a 9am reminder arriving at 2pm because the app was
  opened.
- **`parseTaskClock` is deliberately more tolerant than `parseClockTime`.** `tasks.scheduled_time` is a
  free `text` column the Google Calendar pull also writes into, so a value can arrive as `"09:30:00"`.
  A reminder silently not arming over a trailing `:00` is a bug nobody would reproduce.

**This is pure JS and ships over OTA**: no new native module. (The status bar icon these draw with
is not, and is the exception noted above.) **Web still has no notifications**, unchanged: that needs
a service worker and VAPID keys.

> **Unverified on a device**, like the digests and geofencing beside it. CI covers the arithmetic, the
> eligibility rules, the cap and the copy (`task-reminders.test.ts` in both packages,
> `task-reminder-plan.test.ts`); delivery, the channel and its importance need a real build.

## Password-manager autofill

Login fields on **both** platforms carry explicit autofill metadata. Without it the OS cannot classify
them and 1Password never offers to fill:

- Mobile (`apps/mobile/components/LoginScreen.tsx`): `autoComplete` (→ Android `autofillHints`),
  `textContentType` (→ iOS AutoFill), and `importantForAutofill`.
- Web (`apps/web/src/components/auth-card.tsx`): `name` and `autocomplete`.

Both flip the password field between `current-password` and `new-password` based on signin/signup mode,
so managers offer generation instead of a fill.

### The signed-out screen is rendered in place, not navigated to

Correct hints are necessary and were never sufficient on Android. **A screen you *navigate to* is one
the OS will not offer autofill on**, and for a while that was this app's login screen: nothing appeared
on either field, from 1Password or from Gboard.

Android builds its autofill view structure per *activity*, and a native-stack navigation replaces that
activity's content without telling `AutofillManager`. The documented remedy is
`AutofillManager.cancel()`, which neither React Navigation nor react-native-screens calls and which no
JS API reaches. So the fill session stays pinned to the screen you navigated away from, the fields you
navigated *to* are not in it, and the OS answers "Content can't be autofilled". Open upstream on both
sides with no fix — react-native-screens#349 and #3130, react-navigation#12210 and #12717.

**The tell takes five seconds on a phone: background the app and come back.** Resuming the activity is
the other thing that rebuilds the structure, so autofill works for the rest of that launch. A fill
prompt that appears only after that round-trip is this bug and not the hints.

So being signed out is a **state of the app, not a destination inside it**.
`components/LoginScreen.tsx` is rendered by `app/_layout.tsx` *in place of* the navigator, and the
`(auth)` route group is gone — a file under `app/` is a route whether or not anything links to it, and
a route is arrived at by navigating. Two consequences worth keeping:

- **Signing out unmounts the navigator**, so the previous account's screens and their queries go with
  it. The `router.replace('/(auth)/login')` this replaced did that too; a login screen layered *over*
  the navigator would not, which is why it is not one.
- **`settings.tsx` returns to the tab root before signing out**, because whatever route was last on
  screen is where the navigator remounts on the next sign-in.

**The hints were never the problem**, and it is worth not working that out again: RN's JS layer rewrites
`current-password` → `password` and `new-password` → `password-new` before they reach Android's
`autofillHints` (`autoCompleteWebToAutoCompleteAndroidMap` in RN's `TextInput.js`), so the
iOS-flavoured spellings on that screen are right on both platforms. Passing an Android-invalid value
would be silent and total, though — RN logs one line to logcat and calls
`setImportantForAutofill(IMPORTANT_FOR_AUTOFILL_NO)`, hiding the field from the framework outright.

**App ↔ site association is a separate mechanism.** It is what makes a saved
`dodone.byebrianwong.com` login match the *app*, rather than the app being its own vault item. It needs
all three of:

1. `ios.associatedDomains: ["webcredentials:dodone.byebrianwong.com"]` in
   `apps/mobile/app.config.ts` (already set; EAS syncs the capability at build).
2. `APPLE_APP_ID` (`<TeamID>.com.beamer408.dodone`) in the web deployment, served at
   `/.well-known/apple-app-site-association`.
3. `ANDROID_CERT_FINGERPRINTS` (comma-separated SHA-256, usually the EAS upload key *and* the Play
   app-signing key), served at `/.well-known/assetlinks.json`.

Both routes 404 when their env var is unset, because a malformed association file is worse than a
missing one — Apple and Google cache them. `/.well-known` is in `PUBLIC_PATHS` in `proxy-helper.ts`;
Apple's spec forbids a redirect there.

**Neither env var is set yet**, and the iOS entitlement needs a fresh `eas build` to take effect.
Checklist with commands and verification steps:
[`docs/autofill-setup.md`](docs/autofill-setup.md).

> Test autofill in a preview/release build, and make sure 1Password is selected under Android
> Settings → Passwords & accounts → Autofill service.

## Google sign-in (mobile)

The mobile login screen has a "Continue with Google" button above the email
field, like the web sign-in card. It opens a browser sheet and does not
navigate, so the login screen stays rendered in place of the navigator and the
autofill rules above still hold.

The flow, in `lib/google-sign-in.ts`:

1. `signInWithOAuth({ provider: 'google', options: { redirectTo, skipBrowserRedirect: true } })`
   returns Supabase's authorize URL without opening it.
2. `expo-web-browser`'s `openAuthSessionAsync` opens it in a system sheet
   (ASWebAuthenticationSession on iOS, a Custom Tab on Android). After consent,
   Supabase redirects to `dodone://auth-callback?code=…` and the sheet resolves
   with that URL.
3. `exchangeCodeForSession` turns the code into a session. The auth listener
   swaps the login screen for the app.

- **The mobile client uses PKCE** (`flowType: 'pkce'` in `lib/supabase.ts`).
  On Android any app can register the `dodone://` scheme. With the implicit
  flow the tokens themselves would ride in that URL. With PKCE the URL carries
  a code that is useless without the verifier this client stored. The only
  other auth call this affects is email sign-up: its confirmation link now ends
  on the web with `?code=` instead of a token fragment. The address is
  confirmed either way, and the user then signs in with their password.
- **The PKCE challenge is S256, on a build that has `expo-crypto`.** auth-js
  picks the method by looking at the global `crypto`. With no `crypto.subtle`
  it sends the verifier itself as the challenge ("plain") and logs
  "WebCrypto API is not supported". With no `crypto` at all it also builds the
  verifier from `Math.random`. Hermes has neither. `lib/web-crypto-polyfill.ts`
  fills in `crypto.getRandomValues` and `crypto.subtle.digest` (SHA-256 only)
  from `expo-crypto`, and `supabase.ts` imports it before `createClient`. The
  rules are in `lib/web-crypto.ts`, and its test runs auth-js's own helpers, so
  a later auth-js that decides some other way fails there rather than on the
  phone.
  - `expo-crypto` is a native module, so this needs a fresh `eas build`. It is
    checked with `requireOptionalNativeModule` and required lazily. On an older
    build nothing is installed and sign-in uses "plain" as before. The return
    URL is useless to another app either way, because it carries only the code.
    Because nothing throws on an older build, the app version did not change.
  - Checked on the iOS simulator with a build that has the module: no warning,
    the authorize URL carries `code_challenge_method=s256`, and Supabase
    answers it with a redirect to Google. The same bundle also ran on an older
    build without the module and did not crash. Not seen on Android.
  - The polyfill's `subtle` has `digest` and nothing else. auth-js's
    `getClaims()` reads `'subtle' in crypto` as full Web Crypto and calls
    `importKey`, so on mobile it would throw for an asymmetric JWT instead of
    falling back to `getUser()`. Do not call `getClaims()` on mobile.
- **`dodone://auth-callback` must be in the Supabase redirect allowlist**
  (Dashboard → Authentication → URL Configuration → Redirect URLs). If it is
  not, Supabase silently sends the browser to the Site URL instead, and the
  sheet never returns to the app. It shows the DoDone website inside the sheet.
  A sign-in started about a minute after the URL was added still landed on the
  website, and the next one worked, so a change may take a little while to
  apply.
- **Google's OAuth client must list Supabase's callback.** Supabase sends
  Google `https://qvglgxixiwoolsxnmsag.supabase.co/auth/v1/callback` as the
  redirect URI, for the phone and the web alike. If that URL is not under
  Authorized redirect URIs in Google Cloud Console, Google stops on
  "Error 400: redirect_uri_mismatch" before any account is chosen. It was
  missing until mobile sign-in was added, and was added then (December 2026).
- **`app/+native-intent.tsx` keeps the router from following the callback.**
  On Android the redirect also arrives as an ordinary deep link, and there is
  no route by that name. A running app stays where it is; a cold start lands on
  `/`. The Google Calendar connect return gets the same rule.
- **A sign-in can finish on the next launch.** If Android kills the app while
  the sheet is open, the redirect starts it again with the callback as the
  launch URL. The login screen reads that URL once per process and finishes the
  exchange, since the verifier is in AsyncStorage.
- **`expo-web-browser` is a native module**, but it has been a dependency since
  the repo was created, so every build has it. The button still checks with
  `requireOptionalNativeModule` and hides itself if the module is missing,
  because a native module that throws at import would take down the login
  screen.
- `parseAuthCallback` and `isAuthCallbackPath` (`lib/auth-callback.ts`) are the
  pure parts, tested in node.
