"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

/**
 * Zen mode: the garden fills the window and nothing else is on screen.
 *
 * It is a native modal `<dialog>`. The browser then keeps focus inside it,
 * makes the page behind unreachable and draws it above every other layer. It
 * is rendered into `<body>` because the panel is hidden below the `xl` width:
 * a dialog inside it would vanish when the window shrinks, and still block the
 * page.
 *
 * The caption shows for a few seconds and then fades (`dd-zen-caption`). The
 * same words are always in the panel.
 */
export function GardenZen({
  slotRef,
  caption,
  onClose,
}: {
  /** Where the garden's canvas goes. The panel moves it here. */
  slotRef?: React.Ref<HTMLDivElement>;
  caption: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    // A modal dialog blocks clicks on the page but not the scroll wheel.
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      // Closing is what makes the page usable and returns focus. Removing the
      // element without it does not return focus.
      dialog.close();
      document.body.style.overflow = prev;
    };
  }, []);

  // The app's shortcuts (P, Q, ⌘K) listen on window and don't know a dialog is
  // open. P would hide the panel this came from, and the others would open
  // something behind the garden. This listener runs first and stops them. It
  // doesn't prevent the default, so Tab, Enter and the browser's own shortcuts
  // still work.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label="Your garden"
      // The browser can also close it, e.g. from a screen reader's dismiss
      // gesture. In development React mounts effects twice, and the close from
      // the first pass reports here after the dialog has opened again.
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
      className="dd-zen fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden overscroll-contain border-0 p-0"
      style={{ background: "#e8efe2" }}
    >
      <div ref={slotRef} className="absolute inset-0" />
      <button
        type="button"
        autoFocus
        onClick={onClose}
        aria-label="Close the garden"
        title="Back to your tasks (Esc)"
        className="absolute right-5 top-5 grid h-11 w-11 place-items-center rounded-full bg-white/70 text-[#1f2a1a] transition-colors hover:bg-white focus-visible:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3d6b31]"
      >
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5" aria-hidden>
          <path d="M5 5l10 10M15 5 5 15" strokeLinecap="round" />
        </svg>
      </button>
      <p className="dd-zen-caption pointer-events-none absolute inset-x-0 bottom-10 m-0 text-center">
        <span className="rounded-full bg-white/80 px-4 py-2 text-sm font-medium text-[#1f2a1a]">{caption}</span>
      </p>
    </dialog>,
    document.body
  );
}
