/**
 * The mobile app's colour tokens, in a light and a dark table.
 *
 * Screens never write a hex value. They read a token by what it is for
 * (`text`, `surface`, `border`) through `useColors()` or `makeStyles()` in
 * `lib/use-theme.ts`, and the token resolves to the table for the system
 * colour scheme.
 *
 * This file is plain data and plain functions, with no React Native import, so
 * the node suite can check the contrast ratios below and the widgets can share
 * the colour lift.
 *
 * The light table is the palette the app was already drawn in (Tailwind gray
 * and indigo). The dark table is built around the dark home-screen widget card,
 * `#191b22`, so a phone in dark mode shows the same surface in the app and on
 * the home screen.
 */

export type Scheme = 'light' | 'dark';

export interface AppColors {
  scheme: Scheme;

  // ── Grounds ────────────────────────────────────────────────────────────
  /** The screen behind a list. Light: gray-100. Section headers sit on it. */
  background: string;
  /** Rows, cards and text fields. Light: white. */
  surface: string;
  /** A pressed row, an alternate band, a field's resting fill. Light: gray-50. */
  surfaceMuted: string;
  /** Sheets, popovers and menus, which sit above a surface. Light: white. */
  surfaceRaised: string;
  /** A chip or control fill on a surface. Light: gray-100. */
  fill: string;
  /** A heavier fill: count pills, skeleton bars, a pressed chip. Light: gray-200. */
  fillStrong: string;

  // ── Lines ──────────────────────────────────────────────────────────────
  /** Dividers and card edges. Light: gray-200. */
  border: string;
  /** Field outlines, an unticked ring, a grabber. Light: gray-300. */
  borderStrong: string;

  // ── Text, strongest to faintest ────────────────────────────────────────
  /** Titles and body. Light: gray-900. */
  text: string;
  /** Secondary body text and labels. Light: gray-700. */
  textSecondary: string;
  /** Muted text that sits on a fill rather than a surface. Light: gray-600. */
  textTertiary: string;
  /** Sublines and captions. Must clear 4.5:1 on surface. Light: gray-500. */
  textMuted: string;
  /**
   * Placeholders, done titles, decorative icons. Not for text someone has to
   * read: it sits around 2.5:1 in light and 3.7:1 in dark. Light: gray-400.
   */
  textFaint: string;

  // ── Accent ─────────────────────────────────────────────────────────────
  /** Accent as text or an icon on a surface. */
  accent: string;
  /** Accent as a fill behind `onAccent` text: buttons, a ticked box. */
  accentFill: string;
  /** `accentFill` while pressed. */
  accentFillPressed: string;
  /** Text and icons drawn on `accentFill`, `dangerFill` or `successFill`. */
  onAccent: string;
  /** A selected chip or row. Light: indigo-50. */
  accentSoft: string;
  /** The edge of a selected chip. Light: indigo-200. */
  accentBorder: string;
  /** Accent text on `accentSoft`. Light: indigo-700. */
  accentText: string;
  /**
   * A soft accent that still reads as a control at small sizes, or a chip held
   * down while its popover is open. Light: indigo-100.
   */
  accentSoftStrong: string;

  // ── States ─────────────────────────────────────────────────────────────
  danger: string;
  /** Danger text on `dangerSoft`. */
  dangerStrong: string;
  dangerSoft: string;
  /** A pill or button on a `dangerSoft` card, one step redder. Light: red-100. */
  dangerSoftStrong: string;
  dangerBorder: string;
  /** A destructive button or swipe tile, behind `onAccent`. */
  dangerFill: string;
  warning: string;
  /** Warning text on `warningSoft`. */
  warningStrong: string;
  warningSoft: string;
  warningBorder: string;
  /** The Focus star and other amber marks that are icons, not text. */
  star: string;
  success: string;
  /** A done swipe tile, behind `onAccent`. */
  successFill: string;
  /** Recurrence text, the one cyan mark. Light: cyan-700. */
  info: string;

  // ── Other ──────────────────────────────────────────────────────────────
  /** The ring for a task with no project. Chosen, not a missing value. */
  noProjectRing: string;
  /** The dim behind a sheet or modal, with its alpha built in. */
  scrim: string;
  /**
   * The same dim as an opaque colour, for a backdrop whose opacity is animated.
   * Using `scrim` there would multiply two alphas.
   */
  backdrop: string;
  /** `shadowColor`. Shadows barely show on dark, which is expected. */
  shadow: string;
}

export const LIGHT_COLORS: AppColors = {
  scheme: 'light',

  background: '#f3f4f6',
  surface: '#ffffff',
  surfaceMuted: '#f9fafb',
  surfaceRaised: '#ffffff',
  fill: '#f3f4f6',
  fillStrong: '#e5e7eb',

  border: '#e5e7eb',
  borderStrong: '#d1d5db',

  text: '#111827',
  textSecondary: '#374151',
  textTertiary: '#4b5563',
  textMuted: '#6b7280',
  textFaint: '#9ca3af',

  accent: '#6366f1',
  accentFill: '#6366f1',
  accentFillPressed: '#4f46e5',
  onAccent: '#ffffff',
  accentSoft: '#eef2ff',
  accentBorder: '#c7d2fe',
  accentText: '#4338ca',
  accentSoftStrong: '#e0e7ff',

  danger: '#dc2626',
  dangerStrong: '#b91c1c',
  dangerSoft: '#fef2f2',
  dangerSoftStrong: '#fee2e2',
  dangerBorder: '#fecaca',
  dangerFill: '#dc2626',
  warning: '#b45309',
  warningStrong: '#92400e',
  warningSoft: '#fffbeb',
  warningBorder: '#fde68a',
  star: '#f59e0b',
  success: '#16a34a',
  successFill: '#16a34a',
  info: '#0e7490',

  noProjectRing: '#94a3b8',
  scrim: 'rgba(17,24,39,0.4)',
  backdrop: '#111827',
  shadow: '#000000',
};

export const DARK_COLORS: AppColors = {
  scheme: 'dark',

  // Never pure black: rows need a ground darker than themselves, and an
  // AMOLED screen would turn #000 into a hole around them.
  background: '#0f1115',
  // The dark widget card. A row is lighter than the screen behind it, the same
  // order as in light, where white rows sit on gray-100.
  surface: '#191b22',
  // Lighter than both `surface` and `surfaceRaised`, so a field fill still
  // shows on a sheet.
  surfaceMuted: '#282b34',
  surfaceRaised: '#20232b',
  fill: '#272b34',
  fillStrong: '#313541',

  border: '#2a2e37',
  borderStrong: '#3b404b',

  text: '#e8eaef',
  textSecondary: '#c9cdd6',
  textTertiary: '#adb2bd',
  textMuted: '#9399a6',
  textFaint: '#6f7584',

  // indigo-500 is 3.4:1 on the dark surface, so accent text is lifted. A fill
  // keeps indigo-500, because white text on the lifted colour is only 3.3:1.
  accent: '#8b8ef9',
  accentFill: '#6366f1',
  accentFillPressed: '#4f46e5',
  onAccent: '#ffffff',
  accentSoft: '#262a4d',
  accentBorder: '#3d4280',
  accentText: '#b4bdfc',
  accentSoftStrong: '#2f3463',

  danger: '#f87171',
  dangerStrong: '#fca5a5',
  dangerSoft: '#3a1d22',
  dangerSoftStrong: '#4f262c',
  dangerBorder: '#5c2a30',
  dangerFill: '#dc2626',
  warning: '#fbbf24',
  warningStrong: '#fcd34d',
  warningSoft: '#33280f',
  warningBorder: '#5a4512',
  star: '#fbbf24',
  success: '#4ade80',
  successFill: '#16a34a',
  info: '#67e8f9',

  noProjectRing: '#7c8493',
  scrim: 'rgba(0,0,0,0.6)',
  backdrop: '#000000',
  shadow: '#000000',
};

export function colorsFor(scheme: Scheme): AppColors {
  return scheme === 'dark' ? DARK_COLORS : LIGHT_COLORS;
}

/**
 * How far a chosen colour (a project's, an aisle's, a priority's) is mixed
 * toward white on a dark surface. Enough to clear `#191b22`; small enough that
 * it is still the colour the user picked.
 */
export const DARK_LIFT = 0.28;

/**
 * A chosen colour as this scheme draws it.
 *
 * The hue is never replaced. Someone who picked green for Home has to find
 * green in both schemes, so dark mixes the same colour toward white rather than
 * swapping in a palette value. Light returns the colour unchanged.
 *
 * Only `#rrggbb` is lifted. Anything else (an `rgba()`, a named colour, a
 * malformed value) is returned as it came, so a caller never loses a colour it
 * had; pass a fallback through `?? colors.noProjectRing` for a missing one.
 */
export function liftColor(color: string, scheme: Scheme): string {
  if (scheme === 'light') return color;
  return liftTowardWhite(color, DARK_LIFT) ?? color;
}

/** Mixes `#rrggbb` toward white by `amount` (0–1). Null for anything else. */
export function liftTowardWhite(color: string, amount: number): string | null {
  const rgb = parseHex(color);
  if (!rgb) return null;
  return toHex(rgb.map((c) => c + (255 - c) * amount) as Rgb);
}

type Rgb = [number, number, number];

export function parseHex(value: string): Rgb | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(value.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

export function toHex(rgb: Rgb): string {
  return (
    '#' +
    rgb
      .map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/** WCAG relative luminance of `#rrggbb`. */
export function luminance(color: string): number {
  const rgb = parseHex(color);
  if (!rgb) throw new Error(`not a #rrggbb colour: ${color}`);
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two `#rrggbb` colours. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
