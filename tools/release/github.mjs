/**
 * A caller for this repository's REST API, from the variables GitHub Actions
 * sets. Returns null for a 404 and throws for any other failure.
 */
export function githubApi(env = process.env) {
  const base = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}`;
  return async function api(path, body) {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
      body: body && JSON.stringify(body),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
    return response.json();
  };
}
