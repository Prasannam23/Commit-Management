"use client";

import { useMemo, useRef, useState } from "react";
import { localDateString, validateSchedule } from "../lib/schedule.mjs";

const pad = (n) => String(n).padStart(2, "0");

export default function Home() {
  const inputRef = useRef(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState(null); // { id, projectName, fileCount, skipped, notes, commits }
  const [open, setOpen] = useState({});
  const [done, setDone] = useState(null);
  const [quick, setQuick] = useState({ date: "", time: "10:00", gap: 30 });

  // destination
  const [token, setToken] = useState("");
  const [mode, setMode] = useState("existing"); // "existing" | "new"
  const [repos, setRepos] = useState(null); // null = not loaded
  const [login, setLogin] = useState("");
  const [filter, setFilter] = useState("");
  const [repoFull, setRepoFull] = useState("");
  const [branch, setBranch] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [repoName, setRepoName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);

  const tzOffset = new Date().getTimezoneOffset();
  const today = localDateString(Date.now(), tzOffset);

  async function upload(file) {
    setError(""); setDone(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".zip")) { setError("Please drop a .zip of your project folder."); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("zip", file);
      const res = await fetch("/api/preview", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const now = new Date();
      data.commits = data.commits.map((c) => ({ ...c, date: today, time: `${pad(now.getHours())}:${pad(now.getMinutes())}` }));
      setPlan(data);
      setRepoName(data.projectName.replace(/[^A-Za-z0-9._-]/g, "-"));
      setQuick((q) => ({ ...q, date: today }));
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  async function loadRepos() {
    setError(""); setLoadingRepos(true);
    try {
      const res = await fetch("/api/repos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setRepos(data.repos); setLogin(data.login);
      if (data.repos.length === 0) setMode("new");
    } catch (e) { setError(e.message); }
    setLoadingRepos(false);
  }

  function setCommit(i, patch) {
    setPlan((p) => ({ ...p, commits: p.commits.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  }

  function quickFill() {
    if (!quick.date || !quick.time) return;
    let t = new Date(`${quick.date}T${quick.time}`).getTime();
    const gap = Math.max(1, Number(quick.gap) || 1) * 60000;
    setPlan((p) => ({
      ...p,
      commits: p.commits.map((c) => {
        const d = new Date(t);
        t += gap;
        return { ...c, date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
      }),
    }));
  }

  const scheduled = useMemo(
    () => plan?.commits.map((c) => ({ ...c, epochMs: c.date && c.time ? new Date(`${c.date}T${c.time}`).getTime() : NaN })) ?? [],
    [plan]
  );
  const problem = plan ? validateSchedule(scheduled, tzOffset) : null; // the "no date before today" check
  const destOk = mode === "new" ? !!repoName : !!repoFull;
  const canPush = plan && !problem && token && destOk && !busy;

  const shown = useMemo(() => {
    if (!repos) return [];
    const q = filter.trim().toLowerCase();
    return repos.filter((r) => !q || r.full_name.toLowerCase().includes(q)).slice(0, 200);
  }, [repos, filter]);

  async function push() {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: plan.id, mode, repoName, isPrivate, repoFull, branch, overwrite, token, tzOffset,
          commits: scheduled.map(({ message, files, epochMs }) => ({ message, files, epochMs })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setDone(data); setToken("");
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  function reset() { setPlan(null); setDone(null); setError(""); setOpen({}); setRepos(null); setRepoFull(""); }

  return (
    <main>
      <h1>Commit Studio</h1>
      <p className="sub">Drop your project zip. It builds a clean commit history in a sensible order: setup, dependencies, config, then code in the order it depends on. You choose every commit's date and time.</p>

      {!plan && (
        <div
          className={"drop" + (over ? " over" : "")}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files?.[0]); }}
        >
          {busy ? "Reading your project…" : <><b>Drop a .zip here</b> or click to choose one</>}
          <input ref={inputRef} type="file" accept=".zip" hidden onChange={(e) => upload(e.target.files?.[0])} />
        </div>
      )}
      {!plan && error && <p className="err">{error}</p>}

      {plan && !done && (
        <>
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div><b>{plan.projectName}</b> · {plan.fileCount} files · {plan.commits.length} commits{plan.skipped > 0 && <span className="hint"> ({plan.skipped} skipped: node_modules, .env, build output…)</span>}</div>
              <button className="ghost" onClick={reset}>Start over</button>
            </div>
            {plan.notes?.map((n) => <p className="hint" key={n}>{n}</p>)}
          </div>

          <div className="card">
            <div className="row">
              <div><label>Start date</label><input type="date" min={today} value={quick.date} onChange={(e) => setQuick({ ...quick, date: e.target.value })} /></div>
              <div><label>Start time</label><input type="time" value={quick.time} onChange={(e) => setQuick({ ...quick, time: e.target.value })} /></div>
              <div><label>Minutes between commits</label><input type="number" min="1" style={{ width: 90 }} value={quick.gap} onChange={(e) => setQuick({ ...quick, gap: e.target.value })} /></div>
              <button className="ghost" style={{ alignSelf: "flex-end" }} onClick={quickFill}>Quick fill</button>
            </div>
            <p className="hint">Optional shortcut. You can still change any single commit below. Dates can't be before today ({today}).</p>
          </div>

          <div className="card">
            {plan.commits.map((c, i) => (
              <div className="commit" key={i}>
                <span className="num">{i + 1}</span>
                <input className="msg" value={c.message} onChange={(e) => setCommit(i, { message: e.target.value })} />
                <input type="date" min={today} value={c.date} onChange={(e) => setCommit(i, { date: e.target.value })} />
                <input type="time" value={c.time} onChange={(e) => setCommit(i, { time: e.target.value })} />
                <div className="meta">
                  {c.files.length} file{c.files.length > 1 ? "s" : ""} ·{" "}
                  <button onClick={() => setOpen({ ...open, [i]: !open[i] })}>{open[i] ? "hide" : "show"} files</button>
                </div>
                {open[i] && <div className="files">{c.files.map((f) => <div key={f}>{f}</div>)}</div>}
              </div>
            ))}
            {problem && <p className="err">{problem}</p>}
          </div>

          <div className="card">
            <label>GitHub personal access token</label>
            <div className="row">
              <input className="grow" type="password" autoComplete="off" value={token} onChange={(e) => { setToken(e.target.value); setRepos(null); }} placeholder="ghp_… or github_pat_…" />
              <button className="ghost" disabled={!token || loadingRepos} onClick={loadRepos}>{loadingRepos ? "Loading…" : repos ? "Reload repos" : "Load my repos"}</button>
            </div>
            <p className="hint">Needs permission to write contents (classic token: "repo"). To create new repos it also needs permission to create repositories. Used once, never saved.</p>

            <div className="row" style={{ margin: "16px 0 8px" }}>
              <button className={mode === "existing" ? "" : "ghost"} onClick={() => setMode("existing")}>Push to an existing repo</button>
              <button className={mode === "new" ? "" : "ghost"} onClick={() => setMode("new")}>Create a new repo</button>
            </div>

            {mode === "existing" && (
              repos ? (
                <>
                  <div className="row">
                    <input className="grow" placeholder={`Search ${repos.length} repos${login ? " for " + login : ""}…`} value={filter} onChange={(e) => setFilter(e.target.value)} />
                    <input style={{ width: 170 }} placeholder="Branch (default)" value={branch} onChange={(e) => setBranch(e.target.value)} />
                  </div>
                  <select size={6} value={repoFull} onChange={(e) => setRepoFull(e.target.value)} className="repolist">
                    {shown.map((r) => (
                      <option key={r.full_name} value={r.full_name}>
                        {r.full_name}{r.private ? "  🔒" : ""}{r.fork ? "  (fork)" : ""}
                      </option>
                    ))}
                  </select>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, color: "var(--text)" }}>
                    <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} style={{ width: 16, height: 16 }} />
                    Overwrite files that already exist with different content
                  </label>
                  <p className="hint">New commits are added on top of the repo's history. Nothing is force-pushed. Files already in the repo with the same content are left alone; different ones are skipped unless you tick the box. Leave branch empty to use the repo's default branch; a new branch name is created from it.</p>
                </>
              ) : <p className="hint">Enter your token and press "Load my repos" to choose one.</p>
            )}

            {mode === "new" && (
              <div className="row">
                <div className="grow"><label>New repository name</label><input style={{ width: "100%" }} value={repoName} onChange={(e) => setRepoName(e.target.value)} /></div>
                <div><label>Visibility</label>
                  <select value={isPrivate ? "private" : "public"} onChange={(e) => setIsPrivate(e.target.value === "private")}>
                    <option value="public">Public</option>
                    <option value="private">Private</option>
                  </select>
                </div>
              </div>
            )}

            <div className="row" style={{ marginTop: 16 }}>
              <button disabled={!canPush} onClick={push}>{busy ? "Pushing…" : `Push ${plan.commits.length} commits`}</button>
            </div>
            {error && <p className="err">{error}</p>}
          </div>
        </>
      )}

      {done && (
        <div className="card">
          <p className="ok"><b>Done.</b> {done.count} commit{done.count > 1 ? "s" : ""} pushed to {done.repo} ({done.branch}).</p>
          <p><a href={done.url} target="_blank" rel="noreferrer">{done.url}</a></p>
          {done.skipped?.length > 0 && (
            <>
              <p className="hint">{done.skipped.length} file(s) already existed with different content and were left as they were:</p>
              <div className="files">{done.skipped.map((f) => <div key={f}>{f}</div>)}</div>
            </>
          )}
          <button className="ghost" style={{ marginTop: 12 }} onClick={reset}>Push another project</button>
        </div>
      )}
    </main>
  );
}
