"use client";

import { useLayoutEffect, useRef } from "react";

/** Space between the panel and its button. */
const GAP = 6;
/** Closest the panel gets to the window's edge. */
const MARGIN = 8;

/**
 * A popover placed against the window instead of inside its parent.
 *
 * The task editor is only as tall as its contents, and both the editor and its
 * scrolling body cut off whatever runs past them. A time list that hangs from
 * a button near the bottom of a short editor would be cut off or would make the
 * editor scroll. `position: fixed` escapes both.
 *
 * It hangs from its parent element, flips above it when there is no room below,
 * and stays inside the window. It remains a DOM child of that parent, so
 * click-outside handling on the parent still treats a click in here as inside.
 *
 * Only for use where no ancestor below the editor's overlay has a transform or
 * a filter. Those would become what `fixed` is measured from.
 */
function AnchoredPanel({
  align = "left",
  className = "",
  children,
  ...rest
}: {
  align?: "left" | "right";
} & React.ComponentProps<"div">) {
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const panel = ref.current;
    const anchor = panel?.parentElement;
    if (!panel || !anchor) return;

    const place = () => {
      const box = anchor.getBoundingClientRect();
      // Offset sizes, not the panel's rect: the opening animation scales it.
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const below = box.bottom + GAP;
      const above = box.top - GAP - height;
      const fitsBelow = below + height <= window.innerHeight - MARGIN;
      const top = fitsBelow || above < MARGIN
        ? Math.min(below, window.innerHeight - MARGIN - height)
        : above;
      const left = align === "right" ? box.right - width : box.left;
      panel.style.top = `${Math.max(MARGIN, top)}px`;
      panel.style.left = `${Math.max(
        MARGIN,
        Math.min(left, window.innerWidth - MARGIN - width)
      )}px`;
    };

    place();
    // Capture, because the editor's body is what scrolls and scroll events do
    // not bubble.
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    // "Specific time" opens a field inside the panel and makes it taller.
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(panel);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      observer?.disconnect();
    };
  }, [align]);

  return (
    <div
      ref={ref}
      className={`dd-pop-in fixed z-50 ${align === "right" ? "dd-pop-tr" : ""} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

/**
 * The box every picker in the editor opens in. It hangs inside its parent
 * unless `floating` is set, which places it against the window instead.
 */
export function PopoverPanel({
  floating = false,
  align = "left",
  className = "",
  children,
  ...rest
}: {
  floating?: boolean;
  align?: "left" | "right";
} & React.ComponentProps<"div">) {
  const box = `rounded-lg border border-neutral-200 bg-white shadow-[0_12px_24px_rgba(17,24,39,0.10),0_2px_6px_rgba(17,24,39,0.05)] dark:border-neutral-800 dark:bg-neutral-950 ${className}`;
  if (floating) {
    return (
      <AnchoredPanel align={align} className={box} {...rest}>
        {children}
      </AnchoredPanel>
    );
  }
  return (
    <div
      className={`dd-pop-in absolute top-full z-40 mt-2 ${
        align === "right" ? "dd-pop-tr right-0" : "left-0"
      } ${box}`}
      {...rest}
    >
      {children}
    </div>
  );
}
