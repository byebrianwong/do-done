import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@do-done/api-client";
import { GardenApi } from "@do-done/api-client";
import {
  CHERRY_STAGE_NAMES,
  SPECIES,
  buildGarden,
  countPlants,
  gardenSeed,
} from "@do-done/shared";
import type { Clock } from "../clock.js";

/**
 * The garden, read-only.
 *
 * The garden grows from days on which the user finished a task. Agents can
 * look at it, so they can mention it, but nothing here can change it: an agent
 * finishing tasks to grow someone's garden would defeat the point.
 */
export function registerGardenTools(
  server: McpServer,
  supabase: SupabaseClient,
  userId: string,
  clock: Clock
) {
  const garden = new GardenApi(supabase, userId);

  server.tool(
    "get_garden",
    "Read the user's DoDone garden. It grows one step for each day on which the user finished at least one task, " +
      "and wilts slowly after 5 or more days without one (it never dies; finishing a task brings it back). " +
      "Returns days worked, what is growing, and whether it is wilting. Read-only.",
    {},
    async () => {
      const [{ data: days, error }, today] = await Promise.all([garden.days(), clock.now()]);
      if (error) {
        return { content: [{ type: "text" as const, text: `Garden unavailable: ${error.message}` }] };
      }
      const g = buildGarden({ days, today: today.todayISO, seed: gardenSeed(userId) });
      return { content: [{ type: "text" as const, text: describeGarden(g) }] };
    }
  );
}

export function describeGarden(g: ReturnType<typeof buildGarden>): string {
  if (g.daysWorked === 0) {
    return "The garden hasn't been started. It begins with a cherry seed on the first day the user finishes a task.";
  }
  const lines = [
    `Days worked: ${g.daysWorked} (last on ${g.lastWorked}).`,
    `Cherry tree: ${CHERRY_STAGE_NAMES[g.cherryStage]}.`,
  ];
  const counts = countPlants(g);
  if (counts.length) {
    lines.push(
      "Growing: " + counts.map((c) => `${c.count} ${c.count === 1 ? c.species : SPECIES[c.species].plural}`).join(", ") + "."
    );
  }
  lines.push(`Cleared ground: about ${Math.round(g.clearing.rx * 2)} by ${Math.round(g.clearing.rz * 2)} tiles.`);
  const wilt = ["not wilting", "drooping", "closed up", "asleep"][g.wiltLevel];
  if (g.recovering) {
    lines.push(`Recovering: it was ${wilt} and is halfway back. One more day with a finished task restores it.`);
  } else if (g.wiltLevel > 0) {
    lines.push(`It is ${wilt} after ${g.daysAway} days without a finished task. Finishing one brings it halfway back.`);
  } else {
    lines.push("It is healthy.");
  }
  return lines.join("\n");
}
