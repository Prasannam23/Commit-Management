export const runtime = "nodejs";

// Lists the repositories this token can push to (most recently pushed first).
export async function POST(req) {
  try {
    const { token } = await req.json();
    if (!token || typeof token !== "string") return Response.json({ error: "Enter your GitHub token first." }, { status: 400 });

    const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "commit-studio" };
    const me = await fetch("https://api.github.com/user", { headers });
    if (!me.ok) return Response.json({ error: "GitHub rejected the token. Check it and try again." }, { status: 401 });
    const user = await me.json();

    const repos = [];
    for (let page = 1; page <= 3; page++) {
      const res = await fetch(
        `https://api.github.com/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member&page=${page}`,
        { headers }
      );
      if (!res.ok) break;
      const batch = await res.json();
      for (const r of batch) {
        if (r.archived || !r.permissions?.push) continue;
        repos.push({ full_name: r.full_name, private: r.private, default_branch: r.default_branch, pushed_at: r.pushed_at, fork: r.fork });
      }
      if (batch.length < 100) break;
    }
    return Response.json({ login: user.login, repos });
  } catch (err) {
    return Response.json({ error: "Could not reach GitHub: " + err.message }, { status: 500 });
  }
}
