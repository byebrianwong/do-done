import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { buildGarden, gardenSeed } from "@do-done/shared";
import { GardenPanelView } from "./GardenPanel";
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
// snapshotted. The two below them have no canvas and keep the panel's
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

export const RevealTab: StoryObj<typeof GardenRevealTab> = {
  render: () => <GardenRevealTab onShow={() => {}} />,
};
