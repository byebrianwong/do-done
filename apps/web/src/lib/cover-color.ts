import { hexToRgb } from "@do-done/shared";

/**
 * The task editor's banner colours, worked out from the project's colour.
 *
 * The project name, the size and the icon buttons are white text straight on
 * the banner, so the banner has to be dark enough to read them on. A project
 * can be amber or lime, where white is about 2:1, so its colour is mixed toward
 * black until white text passes. An already dark colour keeps its own shade.
 */

/** WCAG AA for small text. The size reading on the banner is 13px. */
const MIN_CONTRAST = 4.5;

type Rgb = [number, number, number];

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast of white text on this colour. */
export function contrastWithWhite(rgb: Rgb): number {
  return 1.05 / (luminance(rgb) + 0.05);
}

function darken(rgb: Rgb, amount: number): Rgb {
  return rgb.map((c) => Math.round(c * (1 - amount))) as Rgb;
}

/** The project's colour, darkened only as far as white text needs. */
export function coverBase(hex: string, fallback: string): Rgb {
  const rgb = hexToRgb(hex) ?? hexToRgb(fallback) ?? [0, 0, 0];
  let amount = 0;
  while (contrastWithWhite(darken(rgb, amount)) < MIN_CONTRAST && amount < 1) {
    amount += 0.02;
  }
  return darken(rgb, amount);
}

/** The banner: the base colour fading to a deeper shade of itself. */
export function coverGradient(hex: string, fallback: string): string {
  const base = coverBase(hex, fallback);
  const deep = darken(base, 0.34);
  return `linear-gradient(115deg, rgb(${base.join(" ")}), rgb(${deep.join(" ")}))`;
}
