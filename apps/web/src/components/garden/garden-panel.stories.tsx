import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { buildGarden, gardenSeed } from "@do-done/shared";
import { GardenPanelHeader, GardenPanelView } from "./GardenPanel";
import { GardenZen } from "./GardenZen";
import { GardenRevealTab } from "./GardenRevealTab";

const TODAY = "2026-12-06";
const SEED = gardenSeed("d0d0d0d0-0000-4000-8000-000000000000");

/** `count` days worked in a row, ending `endsDaysAgo` days before TODAY. */
function days(count: number, endsDaysAgo = 0): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    out.push(new Date(Date.UTC(2026, 11, 6 - endsDaysAgo - i)).toISOString().slice(0, 10));
  }
  return out;
}

const garden = (list: string[]) => buildGarden({ days: list, today: TODAY, seed: SEED });

const meta: Meta<typeof GardenPanelView> = {
  title: "Garden/GardenPanel",
  component: GardenPanelView,
  args: { today: TODAY, onHide: () => {} },
  parameters: { layout: "centered" },
  decorators: [
    (Story) => (
      <div style={{ width: 320, height: 560 }} className="border-l border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950">
        <Story />
      </div>
    ),
  ],
};
export default meta;
type Story = StoryObj<typeof GardenPanelView>;

// WebGL output differs by GPU and driver, so the 3D stories are not
// snapshotted. The ones below them have no canvas and keep the panel's
// layout under Chromatic.
const live = { chromatic: { disableSnapshot: true } };

export const NotStarted: Story = { args: { state: garden([]) }, parameters: live };
export const FirstDay: Story = { args: { state: garden(days(1)) }, parameters: live };
export const TwoMonths: Story = { args: { state: garden(days(60)) }, parameters: live };
export const OneYear: Story = { args: { state: garden(days(365)) }, parameters: live };
export const Drooping: Story = { args: { state: garden(days(60, 7)) }, parameters: live };
export const Asleep: Story = { args: { state: garden(days(60, 30)) }, parameters: live };
export const ComingBack: Story = { args: { state: garden([...days(60, 30), TODAY]) }, parameters: live };

export const Loading: Story = { args: { state: null } };
export const CouldNotLoad: Story = { args: { state: null, failed: true } };

// The Expand button only shows with a garden to expand, which means WebGL. The
// title bar alone gives Chromatic the button without the canvas.
export const TitleBar: StoryObj<typeof GardenPanelHeader> = {
  render: () => <GardenPanelHeader onExpand={() => {}} onHide={() => {}} />,
};

/** Zen mode with the real garden. Click Expand, or let the play function do it. */
export const Zen: Story = {
  args: { state: garden(days(60)) },
  parameters: live,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLButtonElement>('button[aria-label="Expand the garden"]')?.click();
  },
};

/**
 * What zen mode puts over the garden, without the garden. Chromatic stops
 * animations on their last frame, so the caption has faded and only the close
 * button is left.
 */
export const ZenControls: StoryObj<typeof GardenZen> = {
  render: () => <GardenZen caption="60 days worked" onClose={() => {}} />,
  parameters: { layout: "fullscreen" },
};

export const RevealTab: StoryObj<typeof GardenRevealTab> = {
  render: () => <GardenRevealTab onShow={() => {}} />,
};
