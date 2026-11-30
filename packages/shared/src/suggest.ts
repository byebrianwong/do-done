import type { TaskPriority } from "./schemas.js";
import { todayLocalISO } from "./utils.js";

/**
 * Guessing a task's project, priority, estimate and scheduled day from the
 * words in its title.
 *
 * **The training set is the user's own task list.** There is no keyword table
 * for projects and there must never be one: a hard-coded map from "gym" to
 * "Health" assumes project names we cannot know, and it is wrong for everyone
 * whose projects are named differently. What the history says is checkable
 * ("the last four tasks with the word `standup` went to Work"), which is also
 * what makes a suggestion explainable to the person reading it.
 *
 * The one exception is a handful of urgency words ("urgent", "asap"). Those are
 * facts about English, not about anyone's filing scheme, so they suggest a
 * priority even with no history. See {@link URGENCY_WORDS}.
 *
 * Two calls rather than one, because they run at different rates: the index is
 * built once per session from a sweep of the rows, and {@link suggestFacets}
 * runs on every keystroke against it.
 *
 * ## How a title is matched against the history
 *
 * - **Words are reduced to a stem** ({@link stemWord}), so "emails", "emailed"
 *   and "emailing" are one piece of evidence. Exact matching split them three
 *   ways and each part often fell under the support threshold.
 * - **Adjacent word pairs count too** ("pay rent", "dentist appointment"). A
 *   pair is far more specific than either word, so when it has a history it
 *   usually decides the answer.
 * - **Recent tasks count more** ({@link HALF_LIFE_DAYS}). A project layout from
 *   last year should lose to this month's, without being forgotten outright.
 *
 * ## Absent values count against a guess, for priority and date
 *
 * `tasks.priority` is `not null default 'p4'`, so the history cannot tell
 * "chose Low" from "never triaged". P4 is therefore never suggested, but it
 * still takes part in the vote: if most tasks with a word were left at P4, the
 * word says nothing about priority and no guess is made. The same goes for
 * dates: a word whose tasks usually went undated suggests no date.
 *
 * Project and estimate work the other way. A task with no project or no
 * estimate was not filed or not estimated, which says nothing about where it
 * belongs, so those rows are left out of that facet's vote.
 */

/** The columns a suggestion is built from. A whole `Task` satisfies it. */
export interface SuggestionRow {
  title: string;
  project_id: string | null;
  duration_minutes: number | null;
  /** Optional so a caller that predates the field still type-checks. */
  priority?: TaskPriority | null;
  scheduled_date?: string | null;
  /** ISO timestamp. Used for recency and for the lead time to the scheduled day. */
  created_at?: string | null;
}

/**
 * One guess, with everything a UI needs to present it *as* a guess.
 *
 * `because` is not decoration. A suggested value the user cannot account for is
 * indistinguishable from a bug, and this is the whole of the explanation:
 * these words in the title are the ones that pointed here.
 */
export interface FacetSuggestion<T> {
  value: T;
  /** Share of the evidence that pointed at `value`, 0..1. */
  confidence: number;
  /** The title words that produced it, in the order they were typed. */
  because: string[];
  /**
   * `history`: past tasks with these words had this value. `wording`: the
   * word itself means it ("urgent"). The UI explains the two differently.
   */
  source: "history" | "wording";
}

/**
 * Why a day was suggested. `lead` is "tasks like this are scheduled N days
 * after they are written down"; `weekday` is "tasks like this land on a
 * Tuesday". The UI words the explanation from it.
 */
export type DateRule =
  | { kind: "lead"; days: number }
  | { kind: "weekday"; weekday: number };

export interface DateSuggestion extends FacetSuggestion<string> {
  rule: DateRule;
}

export interface FacetSuggestions {
  project_id: FacetSuggestion<string> | null;
  duration_minutes: FacetSuggestion<number> | null;
  priority: FacetSuggestion<TaskPriority> | null;
  scheduled_date: DateSuggestion | null;
}

/** No suggestion for anything. */
export const NO_SUGGESTIONS: FacetSuggestions = Object.freeze({
  project_id: null,
  duration_minutes: null,
  priority: null,
  scheduled_date: null,
});

/** Weighted and raw counts for one value of one facet. */
interface Count {
  /** Recency-weighted. Decides the vote. */
  w: number;
  /** Raw rows. Decides whether there is enough evidence to vote at all. */
  n: number;
}

/** Everything the history says about one term (a stem or a pair of stems). */
interface TermStats {
  project: Map<string, Count>;
  duration: Map<number, Count>;
  priority: Map<TaskPriority, Count>;
  /** Days from creation to the scheduled day, plus the two sentinels below. */
  lead: Map<number, Count>;
  /** 0 = Sunday. Plus `UNDATED`. */
  weekday: Map<number, Count>;
}

/**
 * Pre-counted history. Opaque by intent — the shape is an implementation
 * detail of the scorer, and callers only ever hand it back to
 * {@link suggestFacets}.
 */
export interface SuggestionIndex {
  terms: Map<string, TermStats>;
  /** How many rows the index was built from. */
  rowCount: number;
}

/** A row with no scheduled day. Takes part in the date vote, never wins it. */
const UNDATED = -1;
/** A lead longer than {@link MAX_LEAD_DAYS}. Same treatment. */
const FAR = -2;

/**
 * Longest lead time worth suggesting. Past a month the gap is more likely
 * triage delay or a recurring task's date moving on than a habit.
 */
const MAX_LEAD_DAYS = 30;

/**
 * Words that carry no information about where a task belongs.
 *
 * Deliberately only function words. The verbs that start a task title — buy,
 * call, email, fix, book — look like noise but are the single most
 * discriminating signal in a task list.
 */
const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "then", "than",
  "you", "your", "our", "out", "into", "onto", "off", "about", "after",
  "before", "all", "any", "are", "was", "were", "have", "has", "had",
  "not", "but", "get", "got", "its", "his", "her", "their", "them",
  "when", "what", "who", "how", "why", "some", "more", "one", "two",
  "new", "old", "own", "via", "per", "etc",
]);

/** Shortest token worth counting. Two letters are almost all function words. */
const MIN_TOKEN_LENGTH = 3;

/**
 * How many historical titles must carry a term before it may vote.
 *
 * At 1 a term seen exactly once scores a perfect 1.0 for whichever value that
 * single task happened to have — maximum confidence from one coincidence.
 */
const MIN_TOKEN_SUPPORT = 2;

/** Below this many rows the history isn't a history, and nothing is suggested. */
const MIN_HISTORY_ROWS = 10;

/**
 * Minimum summed evidence for the winner. One term that has *always* gone to a
 * value scores 1.0; so do two that go there half the time. Below that the
 * signal is one ambiguous word and the chip should stay empty.
 */
const MIN_SUPPORT = 1;

/**
 * Minimum share of the evidence the winner must hold.
 *
 * A title whose words point two ways is where a wrong suggestion costs most: it
 * is the moment the user would have stopped to think, and a confident-looking
 * wrong chip stops them doing so.
 */
const MIN_CONFIDENCE = 0.6;

/**
 * Dates need a stronger majority. A wrong project files a task where the user
 * can still see it; a wrong day moves it out of Today or into a week the user
 * is not looking at.
 */
const MIN_DATE_CONFIDENCE = 0.7;

/**
 * An estimate within one step of the median counts as agreeing with it, if at
 * least this share of the evidence does. Estimates are ordered: 1h and 2h agree
 * far more than 1h and 16h, and treating them as unrelated labels meant a word
 * split between 1h and 2h suggested nothing at all.
 */
const MIN_ESTIMATE_NEIGHBOURHOOD = 0.75;

/** A row this many days old counts half as much as one written today. */
const HALF_LIFE_DAYS = 120;

/**
 * The least an old row counts for. A habit from two years ago is weak evidence,
 * not none, and with no newer tasks carrying the word it is still the best
 * answer there is.
 */
const MIN_RECENCY_WEIGHT = 0.1;

/**
 * Words that mean urgency in English, whatever the user's projects are called.
 * One of these in the title decides the priority suggestion, unless the user's
 * own past tasks with that word say otherwise. Like every suggestion, it only
 * fills an empty chip, so a typed `p2` still wins.
 */
const URGENCY_WORDS: ReadonlyMap<string, TaskPriority> = new Map([
  ["urgent", "p1"],
  ["urgently", "p1"],
  ["asap", "p1"],
  ["emergency", "p1"],
  ["critical", "p1"],
  ["immediately", "p1"],
  ["important", "p2"],
]);

const MS_PER_DAY = 86_400_000;

/**
 * Reduce a word to a crude stem, so the forms of one word share evidence.
 *
 * This is not linguistics. The only requirement is that the history and the
 * title being typed go through the same function, so "groceries" and
 * "grocery", or "booked" and "booking", land on one key. A wrong stem that is
 * applied consistently costs nothing; an inconsistent one splits the evidence.
 * Every stem keeps at least three letters.
 */
export function stemWord(word: string): string {
  let w = word;
  if (w.length <= 3) return w;

  if (w.endsWith("ies") && w.length > 4) w = w.slice(0, -3) + "y";
  else if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (/(?:sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);

  if (w.endsWith("ing") && w.length >= 6) w = w.slice(0, -3);
  else if (w.endsWith("ed") && w.length >= 5) w = w.slice(0, -2);

  // "planned" → "plann" → "plan"; "running" → "runn" → "run".
  if (/([b-df-hj-km-np-tv-z])\1$/.test(w) && !/(?:ll|ss|zz)$/.test(w)) {
    w = w.slice(0, -1);
  }
  // "make" and "making" both become "mak". Applied to every stem, so it is
  // consistent; the length guard keeps three-letter words whole.
  if (w.endsWith("e") && w.length > 3) w = w.slice(0, -1);

  return w;
}

/**
 * The comparable words in a title, as typed.
 *
 * Split on anything that isn't a letter or a digit, so `#tags`, punctuation and
 * the `~1h` estimate syntax fall apart into their word halves rather than
 * forming tokens of their own. Numbers alone are dropped — "2" says nothing
 * about a project, and dates have already been read out by the parser.
 */
export function suggestionTokens(title: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of title.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < MIN_TOKEN_LENGTH) continue;
    if (!/[a-z]/.test(raw)) continue;
    if (STOPWORDS.has(raw)) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

/** A term to look up, and the typed words it came from. */
interface Term {
  key: string;
  words: string[];
}

/**
 * Every term in a title: each word's stem, then each adjacent pair of stems.
 * A pair is keyed with a space, which no single stem can contain.
 */
function termsOf(title: string): Term[] {
  const words = suggestionTokens(title);
  const out: Term[] = [];
  const seen = new Set<string>();
  const stems = words.map(stemWord);

  for (let i = 0; i < words.length; i++) {
    const key = stems[i]!;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, words: [words[i]!] });
  }
  for (let i = 0; i + 1 < words.length; i++) {
    const key = `${stems[i]} ${stems[i + 1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, words: [words[i]!, words[i + 1]!] });
  }
  return out;
}

function bump<K>(counts: Map<K, Count>, key: K, w: number): void {
  const c = counts.get(key);
  if (c) {
    c.w += w;
    c.n += 1;
  } else {
    counts.set(key, { w, n: 1 });
  }
}

/** The local calendar day an ISO timestamp falls on. */
function localDay(timestamp: string): string | null {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return null;
  return todayLocalISO(d);
}

/** Whole days from one YYYY-MM-DD to another. Noon UTC keeps DST out of it. */
function daysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from}T12:00:00Z`);
  const b = Date.parse(`${to}T12:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / MS_PER_DAY);
}

function weekdayOf(isoDate: string): number | null {
  const t = Date.parse(`${isoDate}T12:00:00Z`);
  return Number.isNaN(t) ? null : new Date(t).getUTCDay();
}

function recencyWeight(createdAt: string | null | undefined, now: number): number {
  if (!createdAt) return 1;
  const t = Date.parse(createdAt);
  if (Number.isNaN(t)) return 1;
  const ageDays = Math.max(0, (now - t) / MS_PER_DAY);
  return Math.max(MIN_RECENCY_WEIGHT, 0.5 ** (ageDays / HALF_LIFE_DAYS));
}

function emptyStats(): TermStats {
  return {
    project: new Map(),
    duration: new Map(),
    priority: new Map(),
    lead: new Map(),
    weekday: new Map(),
  };
}

/**
 * Count a set of past tasks into the shape {@link suggestFacets} reads.
 *
 * Finished tasks count. A task filed in Work last month still says that the
 * word "standup" means Work, and dropping them would make the index forget
 * precisely the tasks the user has most experience of.
 *
 * `now` is only for recency weighting; it defaults to the clock.
 */
export function buildSuggestionIndex(
  rows: readonly SuggestionRow[],
  now: Date = new Date()
): SuggestionIndex {
  const terms = new Map<string, TermStats>();
  const nowMs = now.getTime();

  for (const row of rows) {
    const rowTerms = termsOf(row.title ?? "");
    if (rowTerms.length === 0) continue;

    const w = recencyWeight(row.created_at, nowMs);

    // Worked out once per row rather than per term.
    let lead: number = UNDATED;
    let weekday: number = UNDATED;
    if (row.scheduled_date) {
      weekday = weekdayOf(row.scheduled_date) ?? UNDATED;
      const created = row.created_at ? localDay(row.created_at) : null;
      const gap = created ? daysBetween(created, row.scheduled_date) : null;
      // A row with no creation time, or one scheduled before it was written
      // (an import, a back-dated entry), says nothing about lead time. It is
      // left out of that vote rather than counted as undated.
      lead = gap === null || gap < 0 ? NaN : gap > MAX_LEAD_DAYS ? FAR : gap;
    }

    for (const { key } of rowTerms) {
      let stats = terms.get(key);
      if (!stats) terms.set(key, (stats = emptyStats()));

      if (row.project_id) bump(stats.project, row.project_id, w);
      if (row.duration_minutes) bump(stats.duration, row.duration_minutes, w);
      bump(stats.priority, row.priority ?? "p4", w);
      if (!Number.isNaN(lead)) bump(stats.lead, lead, w);
      bump(stats.weekday, weekday, w);
    }
  }

  return { terms, rowCount: rows.length };
}

/** An index over nothing — what a surface with no history to hand passes. */
export function emptySuggestionIndex(): SuggestionIndex {
  return { terms: new Map(), rowCount: 0 };
}

/** The summed votes for one facet across a title's terms. */
interface Tally<V> {
  scores: Map<V, number>;
  evidence: Map<V, string[]>;
  /** Sum of every score, including values that may not be suggested. */
  sum: number;
}

/**
 * Sum one facet's votes: every qualifying term splits one vote across the
 * values it has been seen with, weighted by recency, so a term that always
 * means the same thing carries a whole vote and a term that means four things
 * carries a quarter each.
 *
 * That normalisation is what makes the score depend on the title. Without it
 * the winner is whichever value has the most tasks overall.
 */
function tally<V>(
  terms: readonly Term[],
  index: SuggestionIndex,
  pick: (stats: TermStats) => Map<V, Count>,
  allow?: (value: V) => boolean
): Tally<V> {
  const scores = new Map<V, number>();
  const evidence = new Map<V, string[]>();
  let sum = 0;

  for (const term of terms) {
    const stats = index.terms.get(term.key);
    if (!stats) continue;
    const perValue = pick(stats);

    let weight = 0;
    let rows = 0;
    for (const [value, c] of perValue) {
      if (allow && !allow(value)) continue;
      weight += c.w;
      rows += c.n;
    }
    if (rows < MIN_TOKEN_SUPPORT || weight === 0) continue;

    for (const [value, c] of perValue) {
      if (allow && !allow(value)) continue;
      const vote = c.w / weight;
      scores.set(value, (scores.get(value) ?? 0) + vote);
      sum += vote;
      const words = evidence.get(value);
      if (words) {
        for (const word of term.words) if (!words.includes(word)) words.push(word);
      } else {
        evidence.set(value, [...term.words]);
      }
    }
  }

  return { scores, evidence, sum };
}

/** The words behind a value, in the order they were typed. */
function inTypedOrder(words: string[], order: readonly string[]): string[] {
  return [...words].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

/**
 * The value with the largest share, if it clears the support and confidence
 * bars. `suggestable` filters the winner but not the denominator, which is how
 * P4 and "undated" vote against a guess without ever being one.
 */
function winner<V>(
  t: Tally<V>,
  minConfidence: number,
  typed: readonly string[],
  suggestable: (value: V) => boolean = () => true
): FacetSuggestion<V> | null {
  if (t.sum === 0) return null;

  let best: V | undefined;
  let bestScore = 0;
  for (const [value, score] of t.scores) {
    if (score > bestScore) {
      bestScore = score;
      best = value;
    }
  }

  // The top value overall has to be suggestable. If "undated" or P4 holds
  // the largest share, the history's answer is "nothing", not the runner-up.
  if (best === undefined || !suggestable(best)) return null;
  if (bestScore < MIN_SUPPORT) return null;
  const confidence = bestScore / t.sum;
  if (confidence < minConfidence) return null;

  return {
    value: best,
    confidence,
    because: inTypedOrder(t.evidence.get(best) ?? [], typed),
    source: "history",
  };
}

/**
 * The estimate: the exact value if it holds a clear majority, otherwise the
 * weighted median when most of the evidence sits within one step of it.
 *
 * "One step" is a factor of two, which is one notch on the picker's ladder
 * (30m, 1h, 2h, 4h, 8h, 16h).
 */
function estimateWinner(
  t: Tally<number>,
  typed: readonly string[]
): FacetSuggestion<number> | null {
  const exact = winner(t, MIN_CONFIDENCE, typed);
  if (exact) return exact;
  if (t.sum === 0) return null;

  const sorted = [...t.scores.entries()].sort((a, b) => a[0] - b[0]);
  let running = 0;
  let median = sorted[0]![0];
  for (const [value, score] of sorted) {
    running += score;
    if (running >= t.sum / 2) {
      median = value;
      break;
    }
  }

  let near = 0;
  const words: string[] = [];
  for (const [value, score] of sorted) {
    if (value < median / 2 || value > median * 2) continue;
    near += score;
    for (const w of t.evidence.get(value) ?? []) if (!words.includes(w)) words.push(w);
  }
  if (near < MIN_SUPPORT) return null;
  const confidence = near / t.sum;
  if (confidence < MIN_ESTIMATE_NEIGHBOURHOOD) return null;

  return {
    value: median,
    confidence,
    because: inTypedOrder(words, typed),
    source: "history",
  };
}

/** The first date on or after `today` that falls on `weekday`. */
function nextWeekday(today: string, weekday: number): string {
  const from = weekdayOf(today) ?? 0;
  return addDays(today, (weekday - from + 7) % 7);
}

function addDays(isoDate: string, days: number): string {
  const t = Date.parse(`${isoDate}T12:00:00Z`) + days * MS_PER_DAY;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * The scheduled day, from one of two habits:
 *
 * - **Lead time.** Tasks with these words are scheduled N days after they are
 *   written down — the same day, usually. Tried first, because it is right
 *   whatever day it is now.
 * - **Weekday.** Tasks with these words land on one day of the week, however
 *   far ahead they were written ("take out the trash" is a Tuesday).
 *
 * Both count undated rows against the guess.
 */
function dateWinner(
  terms: readonly Term[],
  index: SuggestionIndex,
  typed: readonly string[],
  today: string
): DateSuggestion | null {
  const lead = winner(
    tally(terms, index, (s) => s.lead),
    MIN_DATE_CONFIDENCE,
    typed,
    (v) => v >= 0
  );
  if (lead) {
    return {
      ...lead,
      value: addDays(today, lead.value),
      rule: { kind: "lead", days: lead.value },
    };
  }

  const weekday = winner(
    tally(terms, index, (s) => s.weekday),
    MIN_DATE_CONFIDENCE,
    typed,
    (v) => v >= 0
  );
  if (weekday) {
    return {
      ...weekday,
      value: nextWeekday(today, weekday.value),
      rule: { kind: "weekday", weekday: weekday.value },
    };
  }
  return null;
}

/** Whether enough past tasks carry this word for it to vote. */
function hasHistory(index: SuggestionIndex, word: string): boolean {
  const stats = index.terms.get(stemWord(word));
  if (!stats) return false;
  let rows = 0;
  for (const c of stats.priority.values()) rows += c.n;
  return rows >= MIN_TOKEN_SUPPORT;
}

/** The highest rank named by an {@link URGENCY_WORDS} word in the title, if any. */
function urgencyWord(typed: readonly string[]): FacetSuggestion<TaskPriority> | null {
  let best: { value: TaskPriority; word: string } | null = null;
  for (const word of typed) {
    const p = URGENCY_WORDS.get(word);
    if (p && (!best || p < best.value)) best = { value: p, word };
  }
  return best
    ? { value: best.value, confidence: 1, because: [best.word], source: "wording" }
    : null;
}

export interface SuggestFacetsOptions {
  /**
   * The projects that still exist. A suggestion naming a deleted or archived
   * project is worse than none: the chip would show a name nothing in the app
   * can reach, and accepting it would file the task out of sight.
   */
  projectIds?: readonly string[];
  /**
   * The user's today, YYYY-MM-DD. A suggested day is computed from it.
   * Defaults to the device's local day.
   */
  today?: string;
}

/**
 * What the history says about a title being typed right now.
 *
 * Returns nulls freely and on purpose. This is a *suggestion*, competing
 * against a user who already knows where their task goes — the cost of being
 * silent is one chip tap, and the cost of being confidently wrong is a task
 * filed somewhere they will not look. Every threshold above is set on that
 * asymmetry.
 *
 * Pass the title the parser produced, not the raw input: a `#token` the user
 * has already typed is an explicit answer that outranks anything here, and
 * feeding it back in would have the history agreeing with a decision already
 * made.
 */
export function suggestFacets(
  title: string,
  index: SuggestionIndex,
  options: SuggestFacetsOptions = {}
): FacetSuggestions {
  const typed = suggestionTokens(title);
  if (typed.length === 0) return NO_SUGGESTIONS;

  // The urgency words need no history, so they still work for a new user.
  if (index.rowCount < MIN_HISTORY_ROWS) {
    const urgent = urgencyWord(typed);
    return urgent ? { ...NO_SUGGESTIONS, priority: urgent } : NO_SUGGESTIONS;
  }

  const terms = termsOf(title);
  const live = options.projectIds ? new Set(options.projectIds) : null;
  const today = options.today ?? todayLocalISO();

  // An urgency word the user has no history with wins outright: "urgent" in
  // the title is a statement about this task, and habit with the other words
  // ("renew" was usually High) should not talk over it. Once the word has a
  // history of its own, it votes like any other word, so a user who writes
  // "urgent" and leaves those tasks at P4 gets no P1 suggestion.
  const priority =
    urgencyWord(typed.filter((w) => !hasHistory(index, w))) ??
    winner(
      tally(terms, index, (s) => s.priority),
      MIN_CONFIDENCE,
      typed,
      (p) => p !== "p4"
    );

  return {
    project_id: winner(
      tally(terms, index, (s) => s.project, live ? (id) => live.has(id) : undefined),
      MIN_CONFIDENCE,
      typed
    ),
    duration_minutes: estimateWinner(
      tally(terms, index, (s) => s.duration),
      typed
    ),
    priority,
    scheduled_date: dateWinner(terms, index, typed, today),
  };
}

/**
 * A short sentence saying where a suggested day came from, for a tooltip or an
 * accessibility hint. "usually the same day", "usually on a Tuesday".
 */
export function describeDateRule(rule: DateRule): string {
  if (rule.kind === "weekday") {
    const names = [
      "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
    ];
    return `usually on a ${names[rule.weekday] ?? "weekday"}`;
  }
  if (rule.days === 0) return "usually the same day";
  if (rule.days === 1) return "usually the next day";
  return `usually ${rule.days} days later`;
}

/**
 * The label a suggested day is shown with: "Today", "Tomorrow", or the
 * weekday and date ("Tue Dec 1"). Shared so the phone and the laptop name the
 * same guess the same way.
 */
export function suggestedDayLabel(date: string, today: string = todayLocalISO()): string {
  const gap = daysBetween(today, date);
  if (gap === 0) return "Today";
  if (gap === 1) return "Tomorrow";
  const t = new Date(`${date}T00:00:00`);
  if (Number.isNaN(t.getTime())) return date;
  const weekday = t.toLocaleDateString(undefined, { weekday: "short" });
  const monthDay = t.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${weekday} ${monthDay}`;
}

/**
 * The sentence behind a suggestion, for a tooltip or an accessibility hint:
 * "From “standup” in past tasks", "“urgent” in the title".
 */
export function explainSuggestion(
  suggestion: FacetSuggestion<unknown> & { rule?: DateRule }
): string {
  const words = `“${suggestion.because.join("”, “")}”`;
  if (suggestion.source === "wording") return `${words} in the title`;
  const rule = suggestion.rule ? `, ${describeDateRule(suggestion.rule)}` : "";
  return `From ${words} in past tasks${rule}`;
}
