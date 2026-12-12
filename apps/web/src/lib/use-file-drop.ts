"use client";

import { useRef, useState } from "react";

/** A drag of files from outside the page, not of text or a task row. */
function carriesFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes("Files");
}

/**
 * Let an element take dropped files, and say while some are over it.
 *
 * Anything else being dragged is left alone, so dragging text into the title
 * still works.
 */
export function useFileDrop(onFiles: (files: File[]) => void): {
  active: boolean;
  handlers: Pick<
    React.DOMAttributes<HTMLElement>,
    "onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop"
  >;
} {
  const [active, setActive] = useState(false);
  // Entering a child fires dragleave on the parent. Counting the two is what
  // tells leaving the element apart from moving around inside it.
  const depth = useRef(0);

  return {
    active,
    handlers: {
      onDragEnter: (e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        depth.current += 1;
        setActive(true);
      },
      onDragOver: (e) => {
        // Without this the browser opens the dropped file instead.
        if (carriesFiles(e)) e.preventDefault();
      },
      onDragLeave: (e) => {
        if (!carriesFiles(e)) return;
        depth.current -= 1;
        if (depth.current <= 0) setActive(false);
      },
      onDrop: (e) => {
        depth.current = 0;
        setActive(false);
        if (!carriesFiles(e)) return;
        e.preventDefault();
        onFiles(Array.from(e.dataTransfer.files));
      },
    },
  };
}
