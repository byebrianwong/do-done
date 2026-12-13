"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import type {
  Aisle,
  AisleMemory,
  PantryBand,
  PantryEntry,
  Project,
  Task,
} from "@do-done/shared";
import {
  aisleOptions,
  defaultAllShoppingTarget,
  extractListToken,
  isShoppingList,
  listCopy,
  gotItems,
  groupByAisle,
  itemAisle,
  itemSubline,
  listSubline,
  openItems,
  addStoreHint,
  removeStoreHint,
  storeHints,
  storeLabel,
  storeSuggestions,
  storeTag,
  storesOnList,
  storesTyped,
  summarizeList,
  typingStoreToken,
  applyStoreToken,
  extractStoreTokens,
  withAisle,
  lastBoughtLabel,
  pantryBands,
  searchPantry,
  cadenceLabel,
  dueEntries,
} from "@do-done/shared";
import { getClientTasksApi } from "@/lib/supabase/tasks-client";
import { getClientAisleTermsApi } from "@/lib/supabase/aisle-terms-client";
import { getClientPantryApi } from "@/lib/supabase/pantry-client";
import { useOpenTask } from "@/lib/open-task";
import { ComposerActionGlyph } from "@/components/composer-action-glyph";

/** Which list "All shopping" adds to next. See `defaultAllShoppingTarget`. */
const ALL_SHOPPING_TARGET_KEY = "dodone.all-shopping.target";

interface ListViewProps {
  /** The list on screen, or null for "All shopping". */
  list: Project | null;
  /**
   * Every shopping list, in the user's order. Only "All shopping" reads it:
   * for the composer's list pills and for the list name on each row.
   */
  shoppingLists?: Project[];
  initialItems: Task[];
  /**
   * The user's aisle memory, as entries — a Map can't cross the
   * server/client boundary. Optional so the demo sandbox and Storybook can
   * omit it and get the lexicon's guesses, which is the correct fallback.
   */
  memoryEntries?: Array<[string, Aisle]>;
}

/**
 * A shopping list, on the web.
 *
 * Deliberately *not* `TaskDisplayView`. That component's whole job is the
 * Display menu — group by status, sort by deadline, filter by priority — and
 * every one of those axes is meaningless on a list of things to buy. What it
 * would contribute is chrome; what a list needs is a text field that stays
 * focused and rows big enough to hit.
 *
 * Local state rather than a router refresh per tick: this is the one surface in
 * the app where the user's hands are moving faster than a round trip, and a
 * server re-render between "milk" and "eggs" would eat a keystroke.
 *
 * **One view, three kinds of list**, the same split mobile's `ListDetail`
 * makes. A shopping list gets aisles, `@store` and the pantry. A checklist
 * (`is_shopping` false) gets none of them. "All shopping" (`list` null) shows
 * every shopping list's items, with aisles and `@store`, the pantry only in the
 * composer's suggestions, and a pill per list to say where a new item goes.
 */
export function ListView({
  list,
  shoppingLists: shopLists = [],
  initialItems,
  memoryEntries = [],
}: ListViewProps) {
  const combined = list === null;
  const shopping = combined || isShoppingList(list);
  const copy = listCopy(shopping);
  const listNames = useMemo(
    () => new Map(shopLists.map((l) => [l.id, l.name])),
    [shopLists]
  );
  /*
    Which list the combined composer adds to: the last one added to, while it
    is still a shopping list, else the first. Per browser, in localStorage:
    a habit of whoever is at this keyboard, not a setting worth syncing.
  */
  const [lastTarget, setLastTarget] = useState<string | null>(null);
  useEffect(() => {
    if (!combined) return;
    try {
      const stored = window.localStorage.getItem(ALL_SHOPPING_TARGET_KEY);
      if (stored) setLastTarget((current) => current ?? stored);
    } catch {
      // Storage blocked: the first list is the default, which is fine.
    }
  }, [combined]);
  const rememberTarget = useCallback((id: string) => {
    setLastTarget(id);
    try {
      window.localStorage.setItem(ALL_SHOPPING_TARGET_KEY, id);
    } catch {
      // As above.
    }
  }, []);
  const chosenTarget = combined
    ? defaultAllShoppingTarget({ lists: shopLists, lastId: lastTarget })
    : list.id;
  const router = useRouter();
  const [, startTransition] = useTransition();
  /**
   * The app-wide editor. An item is a task, so clicking its words opens the
   * same editor every other row in the app opens — which is where notes, a
   * photo of the label, a store hint and the deadline all live. Null outside
   * the provider (Storybook), and the row falls back to plain text there.
   */
  const openTask = useOpenTask();
  const [items, setItems] = useState(initialItems);
  const [draft, setDraft] = useState("");
  // Whether the composer is live, which is what moves the action glyph to
  // the trailing edge. Text counts as well as focus: a half-typed item the
  // user has clicked away from still has something to commit.
  const [composerFocused, setComposerFocused] = useState(false);
  const [addedCount, setAddedCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const addQueue = useRef<Promise<unknown>>(Promise.resolve());
  const inputRef = useRef<HTMLInputElement>(null);

  // The server is the source of truth; re-sync when it sends a different set.
  // The key carries every field a row draws, not just the id and the status:
  // renaming an item or moving its aisle from the editor changes neither, and
  // a key blind to those leaves the list showing the old word.
  const idsKey = initialItems
    .map((t) => `${t.id}:${t.status}:${t.title}:${(t.tags ?? []).join("|")}`)
    .join(",");
  useEffect(() => {
    setItems(initialItems);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  const open = openItems(items);
  const got = gotItems(items);
  const summary = summarizeList(items);
  /*
    Where Enter would send the item. A typed `#household` beats the pill, the
    same precedence quick-add gives a typed `#project` over the page. The
    pill lights up to match, so the highlighted one is always the destination.
  */
  const routedDraft = combined
    ? extractListToken(draft, shopLists)
    : { text: draft, list: null };
  const destination = routedDraft.list?.id ?? chosenTarget;
  /** The item name `addItem` would write. */
  const draftTitle = shopping
    ? extractStoreTokens(routedDraft.text).title
    : routedDraft.text.trim();
  /*
    Every store already named on this list, most-used first. Bought items count
    too. The cart holds last week's stores, and a suggestion list that dropped
    them the moment something was ticked would be empty when it is most useful.
  */
  const stores = useMemo(() => storesOnList(items), [items]);
  /*
    Everything ever bought on this list.

    Loaded on the client rather than passed from the server. The drawer changes
    on every tick, so a server prop would be one refresh behind the action that
    changed it. It is also the only source available to the demo sandbox, which
    is why the aisle memory reloads here too.
  */
  //
  // A checklist has none. "All shopping" reads the pantry of the list the
  // composer is adding to, which is the one list a suggestion would land in.
  const [pantry, setPantry] = useState<PantryEntry[]>([]);
  const pantryListId = shopping ? chosenTarget : null;
  const reloadPantry = useCallback(async () => {
    if (!pantryListId) {
      setPantry([]);
      return;
    }
    const api = await getClientPantryApi();
    const { data } = await api.load(pantryListId);
    setPantry(data);
  }, [pantryListId]);
  useEffect(() => {
    void reloadPantry();
  }, [reloadPantry]);
  /*
    Anything already on the list is left out of the drawer and the composer's
    suggestions. Offering to put back what is on screen is noise, and excluding
    it makes an accidental tick self-correcting: un-ticking puts the row back on
    the list, which hides its pantry entry again.
  */
  /*
    Entries past their own measured buying rhythm.

    A sharper version of the three bands. Two weeks and two months approximate a
    rhythm, so they mis-sort some items: rice bought three weeks ago lands next
    to a one-off. Once an item has been bought three times, its own gaps answer
    the question directly.

    The bands remain, and are the right answer while `buy_count` is 1 or 2 —
    which is everything on the first shop after this ships, and a shrinking
    share of entries afterwards.
  */
  //
  // Neither these nor the drawer appear on "All shopping". Both are a record of
  // one list, and over several they would offer to put things back on a list
  // the view does not otherwise single out.
  const showPantry = shopping && !combined;
  const due = useMemo(
    () => (showPantry ? dueEntries(pantry, { onList: items }) : []),
    [showPantry, pantry, items]
  );
  const bands = useMemo(
    // Excluded from the bands below, so nothing is offered twice on one screen.
    () =>
      showPantry
        ? pantryBands(pantry, { onList: items, exclude: due.map((e) => e.term) })
        : [],
    [showPantry, pantry, items, due]
  );
  const pantryCount = useMemo(
    () => bands.reduce((n, b) => n + b.entries.length, 0),
    [bands]
  );
  // What the composer is typing after an `@`, or null if no token is open. An
  // empty string is a real answer: a bare `@` opens the full list.
  // A checklist has no stores, so `@` is only a character there.
  const storeQuery = shopping ? typingStoreToken(draft) : null;
  const storeMatches = useMemo(
    () =>
      storeQuery === null
        ? []
        : // Shops already named on this line are left out, so a second `@`
          // offers the ones still to pick rather than repeating the first.
          storeSuggestions(stores, storeQuery, { exclude: storesTyped(draft) }),
    [stores, storeQuery, draft]
  );
  /*
    The composer's memory. A few keystrokes should be enough to put back
    something bought repeatedly, with its store already attached.

    Only runs while no `@` token is open. The two suggestion sets answer
    different questions, and one dropdown cannot mean both at once.
  */
  const pantryMatches = useMemo(
    () =>
      storeQuery !== null
        ? []
        : searchPantry(pantry, draft, { onList: items }),
    [pantry, draft, items, storeQuery]
  );
  /**
   * The aisle memory, seeded from the server and then owned here.
   *
   * Both halves earn their place. The server's copy is what makes the first
   * paint correct — without it a taught list would render in the lexicon's
   * groups and visibly re-shuffle. The client reload is what keeps it fresh
   * after a correction, and it is also the only source the demo sandbox has,
   * which is why this isn't a `memoryEntries`-only prop with a demo special
   * case bolted on beside it.
   */
  const [memory, setMemory] = useState<AisleMemory>(
    () => new Map(memoryEntries)
  );
  const reloadMemory = useCallback(async () => {
    const terms = await getClientAisleTermsApi();
    const { data } = await terms.load();
    setMemory(data);
  }, []);
  useEffect(() => {
    void reloadMemory();
  }, [reloadMemory]);
  // A checklist is never grouped: an aisle header over "passport" would be the
  // lexicon guessing at a list that is not about shops at all.
  const groups = useMemo(
    () =>
      shopping
        ? groupByAisle(open, { memory })
        : [{ aisle: null, label: "", items: open }],
    [shopping, open, memory]
  );

  async function addItem() {
    const typedDraft = draft;
    // On "All shopping" a `#list` token picks the list and comes out of the
    // title. Taken out first: the store run below reaches the end of the line
    // and would otherwise swallow it.
    const routed = combined
      ? extractListToken(typedDraft, shopLists)
      : { text: typedDraft, list: null };
    const target = routed.list?.id ?? chosenTarget;
    // `@` names a store, the way `#` names a project. Parsed here rather than
    // in `parseTaskInput`, because elsewhere in the app `@` usually means a
    // person. See `extractStoreTokens`. Only a shopping list has stores.
    const { title, stores: typed } = shopping
      ? extractStoreTokens(routed.text)
      : { title: routed.text.trim(), stores: [] as string[] };
    if (!title || !target) return;
    // Cleared *before* the write, not after: the field has to be ready for the
    // next word immediately, which is what the burst composer exists for.
    setDraft("");
    // Adds wait their turn rather than being refused while one is in flight.
    // Refusing made Enter do nothing on a slow connection, so the next word ran
    // into the one still in the field. One at a time keeps the order typed.
    const write = addQueue.current.then(async () => {
      const api = await getClientTasksApi();
      return api.create({
        title,
        project_id: target,
        ...(typed.length > 0 ? { tags: typed.map(storeTag) } : {}),
      });
    });
    addQueue.current = write.catch(() => undefined);
    const { data, error } = await write.catch((cause: unknown) => ({
      data: null,
      error: cause,
    }));
    inputRef.current?.focus();
    if (error || !data) {
      // Restore exactly what they typed, every `@store` and `#list` included.
      // Rebuilding it from the parsed parts would silently drop one of them
      // when the network fails. The next item may already be half typed, so the
      // failed one goes in front of it rather than over it.
      setDraft((current) => (current ? `${typedDraft} ${current}` : typedDraft));
      return;
    }
    // "The list last added to" is the default for the next item, so a typed
    // `#household` moves the pill for the rest of the burst too.
    if (combined) rememberTarget(target);
    // Append only if the row isn't already here. The optimistic add and the
    // parent's re-sync are in a race, and which one lands first differs by
    // surface: against Supabase the append wins and `router.refresh()` catches
    // up later, but the demo sandbox's write is synchronous, so its re-render
    // arrives *before* this line and a blind append shows the item twice.
    setItems((prev) =>
      prev.some((t) => t.id === data.id) ? prev : [...prev, data]
    );
    setAddedCount((n) => n + 1);
    startTransition(() => router.refresh());
  }

  /**
   * Adds an item back to the list from the pantry.
   *
   * It arrives with the shops it was last bought at — all of them, since an
   * item sold in two places was named that way for a reason. That is the
   * difference between taking a suggestion and typing the word again.
   */
  async function addFromPantry(entry: PantryEntry) {
    // The pantry is the target list's, so the entry goes back there.
    if (busy || !pantryListId) return;
    setDraft("");
    setBusy(true);
    const api = await getClientTasksApi();
    const { data } = await api.create({
      title: entry.title,
      project_id: pantryListId,
      ...(entry.stores.length > 0 ? { tags: entry.stores.map(storeTag) } : {}),
    });
    setBusy(false);
    inputRef.current?.focus();
    if (!data) return;
    setItems((prev) =>
      prev.some((t) => t.id === data.id) ? prev : [...prev, data]
    );
    setAddedCount((n) => n + 1);
    startTransition(() => router.refresh());
  }

  /**
   * Deletes a pantry entry. The only destructive action on this screen.
   *
   * Putting a list away is safe now, so it stays one tap. The friction sits
   * here instead, on the action that cannot be undone.
   */
  async function forget(entry: PantryEntry) {
    if (!pantryListId) return;
    setPantry((prev) => prev.filter((e) => e.term !== entry.term));
    const api = await getClientPantryApi();
    await api.forget(pantryListId, entry.term);
  }

  async function toggle(item: Task) {
    const nextDone = item.status !== "done";
    setItems((prev) =>
      prev.map((t) =>
        t.id === item.id
          ? {
              ...t,
              status: nextDone ? "done" : "not_started",
              completed_at: nextDone ? new Date().toISOString() : null,
            }
          : t
      )
    );
    const api = await getClientTasksApi();
    if (nextDone) await api.complete(item.id);
    else await api.reopen(item.id);
    // Ticking writes to the pantry, so the drawer has to reload. Awaited, or
    // the reload races the write that caused it and the entry appears late.
    if (nextDone && shopping) await reloadPantry();
    startTransition(() => router.refresh());
  }

  /**
   * Move an item to a different aisle.
   *
   * Written as a tag rather than inferred again, so the correction survives
   * every future render *and* every future change to the lexicon — which is
   * the point: the shelf the user is standing at outranks our guess about the
   * word, permanently.
   */
  async function setAisle(item: Task, aisle: Aisle | null) {
    const tags = withAisle(item.tags, aisle);
    setItems((prev) =>
      prev.map((t) => (t.id === item.id ? { ...t, tags } : t))
    );
    // Two writes, and the second one is why this is here. The tag fixes *this*
    // row; the
    // lesson fixes the same words next week, after this item has been cleared
    // and purged. Picking "Automatic" un-teaches, so the lexicon takes the
    // word back rather than a stored blank having to beat it.
    const [api, terms] = await Promise.all([
      getClientTasksApi(),
      getClientAisleTermsApi(),
    ]);
    await api.update(item.id, { tags });
    if (aisle) await terms.learn(item.title, aisle);
    else await terms.forget(item.title);
    await reloadMemory();
    startTransition(() => router.refresh());
  }

  /**
   * Adds a shop to an item, or takes it off again.
   *
   * One write, unlike an aisle correction, which is two. There is no lesson to
   * record: a store describes this purchase, not the words. Buying batteries at
   * Target once does not mean batteries always come from Target, whereas
   * "bananas are produce" is a fact about the language and worth remembering.
   */
  async function addStore(item: Task, store: string) {
    await writeStores(item, addStoreHint(item.tags, store));
  }

  async function removeStore(item: Task, store: string) {
    await writeStores(item, removeStoreHint(item.tags, store));
  }

  async function writeStores(item: Task, tags: string[]) {
    setItems((prev) =>
      prev.map((t) => (t.id === item.id ? { ...t, tags } : t))
    );
    const api = await getClientTasksApi();
    await api.update(item.id, { tags });
    startTransition(() => router.refresh());
  }

  async function clearGot() {
    if (got.length === 0) return;
    setItems(open);
    const api = await getClientTasksApi();
    // The combined cart holds items from every shopping list, so its sweep
    // covers all of them.
    if (combined) await api.clearGotIn(shopLists.map((l) => l.id));
    else await api.clearGot(list.id);
    startTransition(() => router.refresh());
  }

  /** The list a row came from, said only where rows come from more than one. */
  const listNameFor = (item: Task) =>
    combined && item.project_id ? listNames.get(item.project_id) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline gap-3">
        <p className="text-xs text-neutral-500">
          {listSubline(summary, { shopping })}
        </p>
        {got.length > 0 && (
          /*
            "Put away", not "Clear bought".

            The write is the same — items are still soft-deleted — but nothing
            important is lost, because each was recorded in the pantry when it
            was ticked. That is why this stays a single unconfirmed tap on one
            of the most repeated actions in the app. Adding friction here would
            cost time every trip to prevent a loss that no longer happens. The
            friction sits on deleting a pantry entry instead, which is the
            action that really cannot be undone.
          */
          <button
            onClick={clearGot}
            title={
              shopping
                ? "Move the bought items off the list. They stay in Bought before."
                : "Take the done items off the list."
            }
            className="ml-auto rounded-lg border border-neutral-200 px-2.5 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-50 active:bg-neutral-100 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800"
          >
            {copy.clear}
          </button>
        )}
      </div>

      {/*
        The composer sits at the top and never dismisses. Enter commits and
        clears; focus never leaves. A running count with no undo button of its
        own — each row is one tap from being ticked or deleted, so a separate
        undo affordance here would be a third way to do the same thing.
      */}
      {/*
        Which list a new item goes to, on "All shopping" only. One pill per
        shopping list rather than a select: there are usually two or three,
        and a row of them says where the item is going before Enter rather
        than after. A typed `#household` lights its pill.
      */}
      {combined && shopLists.length > 0 && (
        <div
          role="radiogroup"
          aria-label="Add to list"
          className="-mb-2 flex flex-wrap items-center gap-1.5"
        >
          <span className="text-xs text-neutral-500">Add to</span>
          {shopLists.map((l) => {
            const selected = l.id === destination;
            return (
              <button
                key={l.id}
                type="button"
                role="radio"
                aria-checked={selected}
                // The field keeps focus: this is a burst composer, and the
                // pill is picked between two items, not instead of typing.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  rememberTarget(l.id);
                  inputRef.current?.focus();
                }}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                  selected
                    ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300"
                    : "border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800"
                }`}
              >
                <span
                  aria-hidden
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: l.color }}
                />
                {l.name}
              </button>
            );
          })}
        </div>
      )}

      <div className="relative">
        {/*
          The field reserves a gutter on both sides at all times, so the glyph
          has somewhere to sit at either end and the "N added" receipt never
          lands under it. The idle gutter on the right costs 20px of a field
          nothing else was using.
        */}
        <div className="relative flex items-center gap-2 rounded-lg border border-neutral-200 py-2 pl-9 pr-9 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-neutral-800">
          <ComposerActionGlyph
            active={composerFocused || draft.length > 0}
            // The same test `addItem` guards on, so the return key is live
            // exactly when pressing it would write something.
            armed={!busy && draftTitle.length > 0 && !!destination}
            onSubmit={() => void addItem()}
            onFocusField={() => inputRef.current?.focus()}
            idleLabel="Add an item"
            submitLabel="Add this item"
          />
          <input
            ref={inputRef}
            type="text"
            value={draft}
            autoFocus
            onFocus={() => setComposerFocused(true)}
            onBlur={() => setComposerFocused(false)}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              /*
                Tab accepts the top suggestion, and only when there is one.
                This is the binding `SuggestedFacets` already uses, so the two
                never mean different things. With nothing to accept, Tab still
                moves focus as normal.
              */
              if (e.key === "Tab" && !e.shiftKey && storeMatches.length > 0) {
                e.preventDefault();
                setDraft(applyStoreToken(draft, storeMatches[0]));
                return;
              }
              // A pantry hit is added straight away rather than completed
              // into the field. Requiring a second keystroke to confirm would
              // undo the speed the suggestion exists to provide.
              if (e.key === "Tab" && !e.shiftKey && pantryMatches.length > 0) {
                e.preventDefault();
                void addFromPantry(pantryMatches[0]);
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                void addItem();
              }
            }}
            placeholder={copy.placeholder}
            // All shopping with no shopping lists has nowhere to add to. Its
            // empty state below says how to get one.
            disabled={!chosenTarget}
            className="flex-1 bg-transparent text-sm text-neutral-900 outline-none placeholder:text-neutral-400 dark:text-neutral-100"
          />
          {addedCount > 0 && (
            <span className="text-xs tabular-nums text-neutral-400">
              {addedCount} added
            </span>
          )}
        </div>

        {/*
          The stores already on this list, offered while an `@` token is open.
          Two keystrokes and a click covers most shops, and typing a name that
          is not in the list creates it. There is no separate "create" step,
          because the token itself is the store.

          Rendered only when there is something to offer, so a list with no
          stores yet does not show an empty panel on the first `@`.
        */}
        {storeMatches.length === 0 && pantryMatches.length > 0 && (
          <ul className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
            {pantryMatches.map((entry, i) => (
              <li key={entry.term}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void addFromPantry(entry)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-50 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  <span aria-hidden className="text-neutral-400">
                    ↩
                  </span>
                  <span className="truncate">{entry.title}</span>
                  <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-neutral-400">
                    {entry.stores.length > 0 && (
                      <span>{storeLabel(entry.stores)}</span>
                    )}
                    <span>{lastBoughtLabel(entry.last_bought_at)}</span>
                    {i === 0 && (
                      <kbd className="rounded border border-neutral-200 px-1 text-[10px] dark:border-neutral-700">
                        Tab
                      </kbd>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {storeMatches.length > 0 && (
          <ul className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
            {storeMatches.map((name, i) => (
              <li key={name}>
                <button
                  type="button"
                  // The input must keep focus — this is a burst composer and
                  // the next word is already coming.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setDraft(applyStoreToken(draft, name));
                    inputRef.current?.focus();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-50 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  <span aria-hidden className="text-neutral-400">
                    @
                  </span>
                  {name}
                  {i === 0 && (
                    <kbd className="ml-auto rounded border border-neutral-200 px-1 text-[10px] text-neutral-400 dark:border-neutral-700">
                      Tab
                    </kbd>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/*
        Sits above the list rather than inside the drawer. This is a prompt
        about the trip you are about to make, not a record of past ones, so it
        has to be seen before shopping rather than found afterwards.
      */}
      {due.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 dark:border-indigo-900/60 dark:bg-indigo-950/20">
          <p className="font-mono text-[10px] uppercase tracking-wider text-indigo-500">
            Probably due
          </p>
          <ul className="flex flex-wrap gap-2">
            {due.map((entry) => (
              <li key={entry.term}>
                <button
                  type="button"
                  onClick={() => void addFromPantry(entry)}
                  title={`${cadenceLabel(entry)} · last bought ${lastBoughtLabel(entry.last_bought_at)}`}
                  className="flex items-center gap-1.5 rounded-full border border-indigo-300 bg-white px-3 py-1.5 text-sm text-neutral-800 hover:border-indigo-500 hover:bg-indigo-50 dark:border-indigo-800 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800"
                >
                  <span aria-hidden className="text-indigo-500">
                    +
                  </span>
                  {entry.title}
                  <span className="text-xs text-neutral-400">
                    {lastBoughtLabel(entry.last_bought_at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open.length === 0 && got.length === 0 ? (
        <div className="rounded-xl border-2 border-dashed border-neutral-200 py-12 text-center dark:border-neutral-800">
          {combined ? (
            shopLists.length === 0 ? (
              <>
                <p className="text-sm text-neutral-500">No shopping lists.</p>
                <p className="mt-1 text-xs text-neutral-400">
                  Turn on Shopping list in a list&rsquo;s settings and its
                  items show up here.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-neutral-500">Nothing to buy.</p>
                <p className="mt-1 text-xs text-neutral-400">
                  Type above to add to any of your shopping lists.
                </p>
              </>
            )
          ) : (
            <>
              <p className="text-sm text-neutral-500">Nothing on this list.</p>
              <p className="mt-1 text-xs text-neutral-400">
                Type above, or add from anywhere with{" "}
                <code className="rounded bg-neutral-100 px-1 py-0.5 dark:bg-neutral-800">
                  #{list.name.toLowerCase().replace(/\s+/g, "")}
                </code>
                .
              </p>
            </>
          )}
        </div>
      ) : (
        /*
          Grouped by aisle, in walking order — a route through the shop rather
          than an inventory of it. `groupByAisle` returns one unlabelled group
          when there is nothing to gain (too few items, or every item in the
          same aisle, or nothing recognised), so this renders a plain list
          exactly when a plain list is right.
        */
        groups.map((group) => (
          <div key={group.aisle ?? "_"} className="flex flex-col gap-1.5">
            {group.label && (
              <p className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                {group.label}
              </p>
            )}
            <ul className="grid gap-x-8 lg:grid-cols-2">
              {group.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  shopping={shopping}
                  listName={listNameFor(item)}
                  onToggle={toggle}
                  onOpen={openTask?.open}
                  // A checklist has no aisle or shop to set, so the row's
                  // hover controls are absent rather than inert.
                  onAisle={shopping ? setAisle : undefined}
                  onAddStore={shopping ? addStore : undefined}
                  onRemoveStore={shopping ? removeStore : undefined}
                  stores={stores}
                  memory={memory}
                />
              ))}
            </ul>
          </div>
        ))
      )}

      {/*
        Everything ever bought on this list, in three bands.

        The drawer is what makes "Put away" safe. A ticked item is recorded
        immediately, so putting the list away moves things here rather than
        destroying them, and putting one back is a click.

        Only the first band is open by default. After a year "Earlier" holds
        hundreds of rows, and a list screen should not open two screens below
        its own list. The composer's search is the way into that band.
      */}
      {pantryCount > 0 && (
        <div className="mt-2 flex flex-col gap-2 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
          <p className="font-mono text-[10px] uppercase tracking-wider text-indigo-500">
            Bought before · {pantryCount}
          </p>
          {bands.map((band, i) => (
            <PantryBandView
              key={band.key}
              band={band}
              defaultOpen={i === 0}
              onAdd={addFromPantry}
              onForget={forget}
            />
          ))}
        </div>
      )}

      {got.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
            {copy.gotHeader} · {got.length}
          </p>
          {/* The cart is never grouped: it's a record of what happened, not a
              route through anything, and aisle headers over it would imply
              there was still something to walk. */}
          <ul className="grid gap-x-8 lg:grid-cols-2">
            {got.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                shopping={shopping}
                listName={listNameFor(item)}
                onToggle={toggle}
                onOpen={openTask?.open}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Renders one band of the pantry drawer.
 *
 * Uses <details> rather than a hand-rolled disclosure. The element is exactly
 * open/closed state with a label, and it is keyboard-operable and announced to
 * screen readers without extra work.
 */
function PantryBandView({
  band,
  defaultOpen,
  onAdd,
  onForget,
}: {
  band: PantryBand;
  defaultOpen: boolean;
  onAdd: (entry: PantryEntry) => void;
  onForget: (entry: PantryEntry) => void;
}) {
  return (
    <details open={defaultOpen} className="group/band">
      <summary className="cursor-pointer list-none font-mono text-[10px] uppercase tracking-wider text-neutral-400 marker:content-none hover:text-neutral-600 dark:hover:text-neutral-300">
        <span aria-hidden className="inline-block w-3 transition-transform group-open/band:rotate-90">
          ›
        </span>
        {band.label} · {band.entries.length}
      </summary>
      <ul className="mt-1 grid gap-x-8 lg:grid-cols-2">
        {band.entries.map((entry) => (
          <li
            key={entry.term}
            className="group/pantry flex items-center gap-2 border-b border-neutral-100 py-1 dark:border-neutral-800/70"
          >
            {/*
              The name is the button. Unlike an item row, nothing else competes
              for the tap: a pantry entry has one possible action, so the words
              can be the target.
            */}
            <button
              type="button"
              onClick={() => onAdd(entry)}
              title={`Put ${entry.title} back on the list`}
              className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
            >
              <span aria-hidden className="text-neutral-300 group-hover/pantry:text-indigo-500 dark:text-neutral-600">
                +
              </span>
              <span className="truncate text-sm text-neutral-700 dark:text-neutral-300">
                {entry.title}
              </span>
              <span className="ml-auto shrink-0 text-xs text-neutral-400">
                {[
                  storeLabel(entry.stores),
                  cadenceLabel(entry),
                  lastBoughtLabel(entry.last_bought_at),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
            {/*
              Deleting is the only irreversible action on this screen, so it is
              the only control hidden until you point at its row.
            */}
            <button
              type="button"
              onClick={() => onForget(entry)}
              aria-label={`Never suggest ${entry.title} again`}
              title="Never suggest this again"
              className="shrink-0 rounded px-1 text-xs text-neutral-300 opacity-0 transition-opacity hover:text-red-500 focus:opacity-100 group-hover/pantry:opacity-100 dark:text-neutral-600"
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ItemRow({
  item,
  shopping = true,
  listName,
  onToggle,
  onOpen,
  onAisle,
  onAddStore,
  onRemoveStore,
  stores = [],
  memory,
}: {
  item: Task;
  /** False on a checklist, which changes the tick's words and nothing else. */
  shopping?: boolean;
  /** The list the item is on, first in the subline. "All shopping" only. */
  listName?: string;
  onToggle: (t: Task) => void;
  /**
   * Open the item's editor. Absent outside `OpenTaskProvider`, and then the
   * title is plain text rather than a control that would do nothing.
   */
  onOpen?: (t: Task) => void;
  /** Absent in the cart, where an aisle no longer decides anything. */
  onAisle?: (t: Task, aisle: Aisle | null) => void;
  /** Absent in the cart, for the same reason. */
  onAddStore?: (t: Task, store: string) => void;
  /** Absent in the cart, for the same reason. */
  onRemoveStore?: (t: Task, store: string) => void;
  /** Stores already on this list, offered as completions. */
  stores?: string[];
  /** So the select shows the aisle the row is actually filed under. */
  memory?: AisleMemory;
}) {
  const done = item.status === "done" || item.status === "cancelled";
  const aisle = itemAisle(item, memory);
  const stored = storeHints(item);
  /*
    No `truncate`. An item name is short, so two lines is a sensible ceiling,
    and now that the title has the whole row (see the overlay below) almost
    nothing reaches the second one. `break-words` handles the one case wrapping
    cannot: a single long string with nowhere to break.
  */
  const titleClass = `block w-full break-words text-left text-sm ${
    done
      ? "text-neutral-400 line-through dark:text-neutral-600"
      : "text-neutral-900 dark:text-neutral-100"
  }`;
  /*
    The day and the deadline as one muted line, the same shape `rowSubline`
    gives a task row. Empty for most items, in which case nothing renders.

    The shops are pulled out of it and rendered as buttons, because a shop is
    the one thing on this line you can take off from the row. `hideStore` is
    what `itemSubline` has for exactly this.
  */
  const subline = itemSubline(item, { hideStore: true }).join(" · ");
  const tickLabel = listCopy(shopping).tickLabel(item.title, done);
  return (
    /*
      `items-start`, not `items-center`. A row can now be two lines of title
      plus a subline, and a ring centred against that looks detached from the
      word it ticks off.
    */
    <li className="group/item relative flex items-start gap-3 border-b border-neutral-100 dark:border-neutral-800/70">
      {/*
        Ticking is the circle's job and only the circle's. The row's words are
        the door into the item, so the two cannot be one control: a click meant
        for "open this" that buys the milk instead is a mistake the user has to
        notice and undo, and on the surface they use fastest.

        The button is padded rather than sized, so the target is the full height
        of the row even though the ring inside it is 18px.
      */}
      <button
        type="button"
        onClick={() => onToggle(item)}
        aria-pressed={done}
        aria-label={tickLabel}
        className="flex shrink-0 items-center py-2 pr-0.5"
      >
        <span
          aria-hidden
          className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors ${
            done
              ? "border-indigo-500 bg-indigo-500 text-white"
              : "border-neutral-300 dark:border-neutral-600"
          }`}
        >
          {done && (
            <svg className="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none">
              <path
                d="M2.5 6.2 4.8 8.5 9.5 3.8"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
      </button>

      <span className="flex min-w-0 flex-1 flex-col py-2">
        {onOpen ? (
          <button
            type="button"
            onClick={() => onOpen(item)}
            className={titleClass}
          >
            {item.title}
          </button>
        ) : (
          <span className={titleClass}>{item.title}</span>
        )}
        {(listName || stored.length > 0 || subline) && (
          /*
            The shops sit where they always were, in the muted line under the
            title — but each is a button that takes it off.

            Here rather than in the hover overlay below, for two reasons. The
            overlay is invisible at rest, so shops put there would be shown
            nowhere until the pointer arrived. And it is one fixed-width strip
            over the end of the title: chips sized by their contents would
            widen it under the pointer, and two stacked ones would grow the row
            and push the rows below it down.

            So the overlay holds the field that *adds* a shop, and the line
            that already names them is where they come off. The row's height
            never changes, and the shops are stated once.

            The ✕ is absent at rest rather than transparent. Reserving its width
            leaves a gap in every store line — "Costco  or Aldi" — which is a
            small permanent wrongness on the state people are looking at almost
            all the time. Letting it appear on hover nudges the rest of the line
            right instead, once, before the pointer has aimed at anything.

            The line is laid out as text, not as flex, so the separators keep
            their spaces: a flex container trims the leading and trailing space
            of every child, and "Costco , Aldi" is what that produces. It also
            lets a long shop name wrap mid-line like the words it sits among.
          */
          <span className="mt-0.5 block text-xs text-neutral-500 dark:text-neutral-400">
            {/* First, the way `itemSubline` orders it on mobile. */}
            {listName && <span>{listName}</span>}
            {listName && (stored.length > 0 || subline) && (
              <span aria-hidden> · </span>
            )}
            {stored.map((name, i) => (
              <Fragment key={name}>
                {/*
                  The same grammar as `storeLabel`, which is what mobile's row
                  and the pantry drawer print. The phrase has to read the same
                  wherever it appears, even though only this one is editable.
                */}
                {i > 0 && (
                  <span aria-hidden>
                    {i === stored.length - 1 ? " or " : ", "}
                  </span>
                )}
                {onRemoveStore ? (
                  <button
                    type="button"
                    onClick={() => onRemoveStore(item, name)}
                    /*
                      Named rather than left to its content, so a screen reader
                      says what the ✕ does instead of reading the glyph. The
                      shop's own name stays in the label, so a voice command
                      spoken off the visible text still reaches it.
                    */
                    aria-label={`Remove ${name}`}
                    className="rounded hover:text-red-600 dark:hover:text-red-400"
                  >
                    {name}
                    <span
                      aria-hidden
                      className="hidden pl-0.5 text-neutral-400 group-focus-within/item:inline group-hover/item:inline"
                    >
                      ✕
                    </span>
                  </button>
                ) : (
                  <span>{name}</span>
                )}
              </Fragment>
            ))}
            {stored.length > 0 && subline && <span aria-hidden> · </span>}
            {subline}
          </span>
        )}
      </span>

      {/*
        The two editors, lifted out of the row's flow.

        They used to sit beside the title as ordinary flex children. Both are
        `shrink-0` and neither is visible until the row is hovered, so together
        they reserved 208px of a 368px row — 57% of it — for controls a list at
        rest never shows. What was left for the item's own name was 105px, and
        anything longer than two short words wrapped onto a second line. The
        title is the row; it now gets the whole width.

        Absolute rather than collapsed-until-hover, because a control that took
        its space back on hover would re-wrap the title under the pointer. The
        cost is the reverse: a hovered row's controls sit over the end of a long
        title. That is the better trade — an item name is one to three words, so
        the overlap is rare, and it lasts only as long as the pointer does,
        where the wrapping was permanent.

        `pointer-events-none` until hover or focus is required, not tidiness.
        Invisible controls over the title would take clicks meant for it, and
        opening the item is what the row's words are for.
      */}
      {(onAddStore || onAisle) && (
        <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover/item:pointer-events-auto group-hover/item:opacity-100">
          {/* A fade rather than a hard edge, so a title long enough to reach
              the controls is not cut off mid-word against a wall of white.
              It stays `pointer-events-none` even while the rest of the group is
              live: it is decoration, and a click landing on it would be a click
              on the title that did nothing. */}
          <span
            aria-hidden
            className="pointer-events-none h-full w-8 bg-gradient-to-r from-transparent to-white dark:to-neutral-950"
          />
          <span className="flex h-full items-center gap-1 bg-white dark:bg-neutral-950">
            {/*
              Adding a shop: a text input backed by a <datalist>.

              Not a <select>, because the answer is "one of these or a new one"
              and a select cannot express the second half. That would make the
              composer the only place a store could be created, which is wrong
              for the row you are looking at when you realise the bread is
              better somewhere else. A datalist gives suggestions and keyboard
              support with no popover to build.

              Committed on blur and on Enter rather than per keystroke, since a
              store is free text and writing every keystroke would send "T",
              "Tr", "Tra" to the API on the way to "Target".

              It adds rather than holds, and clears itself afterwards, so a
              second shop can follow the first. An item can name several, and a
              single-valued field has nothing to show for two. Taking one off
              happens on the shop's own name in the subline instead — which is
              also the only place the shops appear at rest, since this overlay
              is invisible until the row is hovered.
            */}
            {onAddStore && (
              <label className="shrink-0">
                <span className="sr-only">Add a shop for {item.title}</span>
                <input
                  type="text"
                  list={`stores-${item.id}`}
                  placeholder={stored.length > 0 ? "+ shop" : "Store"}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.currentTarget.value = "";
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    e.target.value = "";
                    if (next) onAddStore(item, next);
                  }}
                  className="w-24 cursor-pointer rounded border-0 bg-transparent px-1 py-1 text-[11px] text-neutral-400 placeholder:text-neutral-400 dark:text-neutral-500"
                />
                <datalist id={`stores-${item.id}`}>
                  {stores.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>
            )}

            {/*
              A native <select>, not a custom popover. It is keyboard-operable
              and screen-reader-labelled for free, and the whole control is
              "which of twelve" — exactly what the element is for. It sits
              outside the tick button because a form control nested in a button
              is invalid and would swallow its own clicks.
            */}
            {onAisle && (
              <label className="shrink-0">
                <span className="sr-only">Aisle for {item.title}</span>
                <select
                  value={aisle ?? ""}
                  onChange={(e) =>
                    onAisle(item, e.target.value ? (e.target.value as Aisle) : null)
                  }
                  className="cursor-pointer rounded border-0 bg-transparent py-1 pl-1 pr-4 text-[11px] text-neutral-400 dark:text-neutral-500"
                >
                  {/*
                    "Automatic", not "Other": clearing a correction hands the
                    word back to the lexicon, which will usually have an opinion
                    — so the row does not land in the Other group, so a label
                    saying it would misdescribe what the control does.
                  */}
                  <option value="">Automatic</option>
                  {aisleOptions().map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </span>
        </span>
      )}
    </li>
  );
}
