import { clockFill } from "@do-done/shared";

/** Radius of the wedge's stroke. Half of it wide, so the stroke fills the face. */
const WEDGE_R = 3;
const WEDGE_LENGTH = 2 * Math.PI * WEDGE_R;

/**
 * A small clock face filled as far as the hour hand would move in this time.
 *
 * See `clockFill` for why it is a 12-hour face rather than an even sixth per
 * size. Decorative: the size's name is always printed beside it.
 */
export function ClockFill({
  minutes,
  size = 18,
  className = "",
}: {
  minutes: number | null;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 18 18"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      className={`shrink-0 ${className}`}
    >
      <circle cx="9" cy="9" r="8" strokeWidth="1.5" />
      {/* A circle's stroke starts at 3 o'clock, so it is turned back to 12. */}
      <circle
        cx="9"
        cy="9"
        r={WEDGE_R}
        strokeWidth={WEDGE_R * 2}
        strokeDasharray={`${clockFill(minutes) * WEDGE_LENGTH} ${WEDGE_LENGTH}`}
        transform="rotate(-90 9 9)"
      />
    </svg>
  );
}
