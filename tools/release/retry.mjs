/** Run `attempt` up to three times, so one dropped connection is not a failed release. */
export async function retry(attempt, { tries = 3, waitMs = Number(process.env.RETRY_WAIT_MS ?? 10_000) } = {}) {
  for (let n = 1; ; n++) {
    try {
      return await attempt();
    } catch (error) {
      if (n === tries) throw error;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}
