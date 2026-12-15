/** How much one press changes the view. */
const STEP = 1.5;

const BUTTON =
  "grid h-9 w-9 place-items-center text-[#1f2a1a] transition-colors hover:bg-white focus-visible:bg-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#3d6b31] aria-disabled:cursor-default aria-disabled:text-[#1f2a1a]/35 aria-disabled:hover:bg-transparent";

/**
 * Zoom in and out, for anyone without a wheel or a trackpad, and for the
 * keyboard.
 *
 * A button at its limit is marked `aria-disabled` rather than `disabled`. A
 * disabled button drops keyboard focus, so pressing Enter until the limit would
 * leave the focus nowhere.
 */
export function GardenZoomButtons({
  canZoomIn,
  canZoomOut,
  quiet = false,
  onZoom,
}: {
  canZoomIn: boolean;
  canZoomOut: boolean;
  /** Show them only while the garden is zoomed, pointed at or focused. The panel is small. */
  quiet?: boolean;
  onZoom: (factor: number) => void;
}) {
  const hidden = quiet && !canZoomOut;
  return (
    <div
      className={`absolute bottom-3 right-3 flex flex-col divide-y divide-[#1f2a1a]/10 overflow-hidden rounded-full bg-white/70 transition-opacity ${
        hidden ? "opacity-0 focus-within:opacity-100 group-hover/garden:opacity-100" : ""
      }`}
    >
      <button type="button" aria-label="Zoom in" title="Zoom in" aria-disabled={!canZoomIn} onClick={() => canZoomIn && onZoom(STEP)} className={BUTTON}>
        <Glyph d="M10 5v10M5 10h10" />
      </button>
      <button type="button" aria-label="Zoom out" title="Zoom out" aria-disabled={!canZoomOut} onClick={() => canZoomOut && onZoom(1 / STEP)} className={BUTTON}>
        <Glyph d="M5 10h10" />
      </button>
    </div>
  );
}

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4" aria-hidden>
      <path d={d} strokeLinecap="round" />
    </svg>
  );
}
