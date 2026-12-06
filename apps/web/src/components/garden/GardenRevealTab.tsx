"use client";

// The slim tab that brings the garden back after it's been hidden.
//
// Purely presentational: positioning (fixed to the right edge, vertically
// centred) and the xl-only gate live on the wrapper in AppShell, matching how
// the panel itself is mounted.
export function GardenRevealTab({ onShow }: { onShow: () => void }) {
  return (
    <button
      type="button"
      onClick={onShow}
      aria-label="Show the garden"
      title="Show the garden (P)"
      className="flex flex-col items-center gap-1.5 rounded-l-2xl border border-r-0 border-[#cfe0bf] bg-[#eef5e6] px-2 py-3 text-[#3d6b31] shadow-md transition-[filter] hover:brightness-95 dark:border-[#2e4429] dark:bg-[#1b2618] dark:text-[#a9d39a]"
    >
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden>
        <path d="M10 18c-.4 0-.7-.3-.7-.7v-5.1C6.4 12 4 9.7 4 6.6V5.9c0-.4.3-.7.7-.7 2.4 0 4.4 1.4 5.3 3.4.9-2 2.9-3.4 5.3-3.4.4 0 .7.3.7.7v.7c0 3.1-2.4 5.4-5.3 5.6v5.1c0 .4-.3.7-.7.7z" />
      </svg>
      <span className="text-[10px] font-bold tracking-wide" style={{ writingMode: "vertical-rl" }}>
        Garden
      </span>
    </button>
  );
}
