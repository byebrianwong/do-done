import { StyleSheet, useColorScheme } from 'react-native';

import { colorsFor, liftColor, type AppColors, type Scheme } from './theme';

export type { AppColors, Scheme } from './theme';

/**
 * The system colour scheme, as `'light'` or `'dark'`.
 *
 * React Native's own hook returns null or `'unspecified'` before the system
 * answers, and both read as light, which is what the app drew before it had a
 * dark mode.
 */
export function useScheme(): Scheme {
  return useColorScheme() === 'dark' ? 'dark' : 'light';
}

/** The colour table for the current scheme. The two tables are constants. */
export function useColors(): AppColors {
  return colorsFor(useScheme());
}

/** A chosen colour (a project's, an aisle's) lifted for the current scheme. */
export function useLift(): (color: string) => string {
  const scheme = useScheme();
  return scheme === 'dark' ? liftDark : identity;
}

const liftDark = (color: string) => liftColor(color, 'dark');
const identity = (color: string) => color;

/**
 * A themed `StyleSheet`, built once per scheme.
 *
 * ```ts
 * const useStyles = makeStyles((c) => ({
 *   row: { backgroundColor: c.surface },
 * }));
 *
 * function Row() {
 *   const styles = useStyles();
 * }
 * ```
 *
 * The factory runs at most twice for the life of the app, once for each
 * scheme, so a hot row such as `TaskItem` reads a cached object on every
 * render and never builds styles. Each caller subscribes to the scheme through
 * `useColorScheme`, so a scheme change re-renders the components that draw
 * colour once, and nothing re-renders for any other reason.
 *
 * `useStyles.for(scheme)` reads the same cache outside a component, for code
 * that already knows the scheme.
 */
export function makeStyles<T extends StyleSheet.NamedStyles<T>>(
  factory: (c: AppColors) => T
): {
  (): T;
  for: (scheme: Scheme) => T;
} {
  const cache: Partial<Record<Scheme, T>> = {};
  const get = (scheme: Scheme): T => {
    let styles = cache[scheme];
    if (!styles) {
      styles = StyleSheet.create(factory(colorsFor(scheme)));
      cache[scheme] = styles;
    }
    return styles;
  };
  const useStyles = () => get(useScheme());
  useStyles.for = get;
  return useStyles;
}
