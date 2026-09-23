"use client";

import { useCallback, useEffect, useState } from "react";
import { DEMO_STATE_KEY } from "@/lib/demo/browser-state";
import { DEMO_OPENING_MESSAGE } from "@/lib/demo/demo-opening";

type RunSummary = {
  id: string;
  label: string;
  learnerName: string;
  selectedSystem: string | null;
  latestContribution: string | null;
  isFixture: boolean;
  ownerRun: boolean;
  pinned: boolean;
  startedAt: string;
  lastActivityAt: string;
  contributionCount: number;
  workVersionCount: number;
  hasUnsavedReviewDraft: boolean;
};

type SavedRun = {
  studentSessionId: string;
  messages: Array<{ id: string; role: "user" | "assistant"; content: string }>;
  draft: { content: string; question: string };
  isFixture: boolean;
  selectedSystem: string | null;
  supportMode: "adaptive" | "independent";
  supportRung: number;
  transferStart: number | null;
};

async function responseJson<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The demo workspace could not complete that action.");
  return data as T;
}

function openRun(run: SavedRun, capabilityToken: string, view: "learner" | "instructor") {
  window.sessionStorage.setItem(DEMO_STATE_KEY, JSON.stringify({
    studentSessionId: run.studentSessionId,
    capabilityToken,
    messages: run.messages.length ? run.messages : [
      { id: `opening-${run.studentSessionId}`, role: "assistant", content: DEMO_OPENING_MESSAGE },
    ],
    workDraft: run.draft.content,
    workQuestion: run.draft.question,
    selectedSystem: run.selectedSystem,
    supportMode: run.supportMode,
    supportLevel: run.supportRung,
    transferStart: run.transferStart,
    isSampleRun: run.isFixture,
  }));
  window.location.assign(`/demo?view=${view}`);
}

export function DemoWorkspace() {
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [configured, setConfigured] = useState(true);
  const [passcode, setPasscode] = useState("");
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [mine, setMine] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [shareLinks, setShareLinks] = useState<Record<string, string>>({});

  const loadRuns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({ page: String(page) });
      if (search.trim()) query.set("search", search.trim());
      if (mine) query.set("mine", "1");
      const data = await responseJson<{ runs: RunSummary[]; total: number }>(
        await fetch(`/api/demo/workspace/runs?${query}`, { cache: "no-store" })
      );
      setRuns(data.runs);
      setTotal(data.total);
      setLabels(Object.fromEntries(data.runs.map((run) => [run.id, run.label])));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Runs could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [page, search, mine]);

  useEffect(() => {
    void fetch("/api/demo/workspace/auth", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: { authorized: boolean; configured: boolean }) => {
        setAuthorized(data.authorized);
        setConfigured(data.configured);
      })
      .catch(() => { setAuthorized(false); setError("The workspace could not connect."); });
  }, []);

  useEffect(() => {
    if (authorized) void loadRuns();
  }, [authorized, loadRuns]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPage(0);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("login");
    setError(null);
    try {
      await responseJson(await fetch("/api/demo/workspace/auth", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      }));
      setPasscode("");
      setAuthorized(true);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Could not open workspace.");
    } finally {
      setBusy(null);
    }
  }

  async function createRun(fixture: boolean) {
    setBusy(fixture ? "example" : "new");
    setError(null);
    try {
      const data = await responseJson<{
        studentSessionId: string;
        capabilityToken: string;
        messages: SavedRun["messages"];
        selectedSystem: string | null;
        supportMode: SavedRun["supportMode"];
        supportRung: number;
      }>(await fetch("/api/demo/start", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerRun: true, fixture: fixture ? "instructor-snapshot" : undefined }),
      }));
      openRun({
        studentSessionId: data.studentSessionId,
        messages: data.messages,
        draft: { content: "", question: "" },
        isFixture: fixture,
        selectedSystem: data.selectedSystem,
        supportMode: data.supportMode,
        supportRung: data.supportRung,
        transferStart: fixture ? 9 : null,
      }, data.capabilityToken, fixture ? "instructor" : "learner");
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Run could not be created.");
      setBusy(null);
    }
  }

  async function createPreparedCohort() {
    setBusy("cohort");
    setError(null);
    try {
      for (const fixture of ["cohort-early", "cohort-stuck", "cohort-advancing"]) {
        await responseJson(await fetch("/api/demo/start", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ownerRun: true, fixture }),
        }));
      }
      window.location.assign("/demo/workspace/cohort?examples=1");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The prepared cohort could not be created.");
      setBusy(null);
    }
  }

  async function updateRun(id: string, action: "label" | "pin", value: string | boolean) {
    setBusy(id);
    setError(null);
    try {
      await responseJson(await fetch(`/api/demo/workspace/runs/${encodeURIComponent(id)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "label" ? { action, label: value } : { action, pinned: value }),
      }));
      await loadRuns();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Run could not be updated.");
    } finally {
      setBusy(null);
    }
  }

  async function resumeRun(run: RunSummary) {
    if (!run.ownerRun && !window.confirm("This will move editing access for this demo run to your browser. The original learner tab may stop working. Continue?")) return;
    setBusy(run.id);
    setError(null);
    try {
      const data = await responseJson<{ run: SavedRun; capabilityToken: string }>(
        await fetch(`/api/demo/workspace/runs/${encodeURIComponent(run.id)}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "resume", takeOver: !run.ownerRun }),
        })
      );
      openRun(data.run, data.capabilityToken, "learner");
    } catch (resumeError) {
      setError(resumeError instanceof Error ? resumeError.message : "Run could not be resumed.");
      setBusy(null);
    }
  }

  async function shareRun(id: string) {
    setBusy(id);
    setError(null);
    try {
      const data = await responseJson<{ url: string }>(await fetch(`/api/demo/workspace/runs/${encodeURIComponent(id)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "share" }),
      }));
      setShareLinks((current) => ({ ...current, [id]: data.url }));
    } catch (shareError) {
      setError(shareError instanceof Error ? shareError.message : "A colleague link could not be created.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#f5f3ee] px-4 py-8 text-[#242421] sm:px-6 lg:px-10">
      <div className="mx-auto max-w-[1160px]">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-black/10 pb-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#155f64]">Owner tools · separate from the colleague demo</p>
            <h1 className="mt-2 font-serif text-4xl tracking-[-0.035em]">Demo workspace</h1>
          </div>
          <div className="flex flex-wrap gap-2"><a href="/demo/workspace/cohort" className="rounded-full bg-[#155f64] px-5 py-3 text-sm font-semibold text-white">View cohort progress</a><a href="/demo" className="rounded-full border border-black/10 bg-white px-5 py-3 text-sm font-semibold hover:bg-[#edf6f4]">Open colleague demo</a></div>
        </header>

        {authorized === null ? <p className="mt-12 text-sm text-[#62625c]">Opening the workspace...</p> : null}
        {authorized === false ? (
          <section className="mt-10 max-w-lg rounded-[26px] bg-white p-7 shadow-sm ring-1 ring-black/7">
            <h2 className="font-serif text-2xl">Your demo workspace</h2>
            <p className="mt-3 text-sm leading-6 text-[#62625c]">Your colleagues use the ordinary demo link. This separate space lets you find and revisit test runs.</p>
            {configured ? (
              <form onSubmit={(event) => void signIn(event)} className="mt-6 flex flex-col gap-3">
                <label htmlFor="demo-workspace-passcode" className="text-sm font-semibold">Workspace passcode</label>
                <input id="demo-workspace-passcode" type="password" autoComplete="current-password" value={passcode} onChange={(event) => setPasscode(event.target.value)} className="rounded-xl border border-black/15 px-4 py-3 outline-[#155f64]" />
                <button disabled={busy === "login"} className="rounded-full bg-[#242a29] px-6 py-3 text-sm font-semibold text-white disabled:opacity-50">Open workspace</button>
              </form>
            ) : <p className="mt-5 text-sm text-[#a34c24]">Set DEMO_WORKSPACE_PASSCODE on the server to enable this space.</p>}
          </section>
        ) : null}

        {authorized ? (
          <>
            <section className="mt-8 grid gap-4 rounded-[26px] bg-[#242a29] p-7 text-white sm:grid-cols-[1fr_auto] sm:items-center">
              <div>
                <h2 className="font-serif text-2xl">Start or replay</h2>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-white/65">These owner runs stay in the database, so you can resume them here after a new build. Colleagues always start from the clean demo.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy !== null} onClick={() => void createRun(false)} className="rounded-full bg-white px-5 py-3 text-xs font-bold text-[#242a29] disabled:opacity-50">New empty run</button>
                <button type="button" disabled={busy !== null} onClick={() => void createRun(true)} className="rounded-full border border-white/30 px-5 py-3 text-xs font-bold disabled:opacity-50">Load prepared example</button>
                <button type="button" disabled={busy !== null} onClick={() => void createPreparedCohort()} className="rounded-full border border-white/30 px-5 py-3 text-xs font-bold disabled:opacity-50">{busy === "cohort" ? "Preparing cohort..." : "Add three cohort examples"}</button>
              </div>
            </section>

            <section className="mt-10">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#155f64]">Saved test activity</p><h2 className="mt-2 font-serif text-3xl">Find a run</h2></div>
                <button type="button" onClick={() => void loadRuns()} className="text-xs font-bold text-[#155f64] underline">Refresh list</button>
              </div>
              <div className="mt-5 flex flex-wrap gap-3">
                <input aria-label="Search runs" placeholder="Search a topic, label, learner, or run ID" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} className="min-w-[240px] flex-1 rounded-xl border border-black/12 bg-white px-4 py-3 text-sm outline-[#155f64]" />
                <label className="inline-flex items-center gap-2 rounded-xl bg-white px-4 text-sm"><input type="checkbox" checked={mine} onChange={(event) => { setMine(event.target.checked); setPage(0); }} /> My runs only</label>
              </div>
              <p className="mt-3 text-xs text-[#777770]">{loading ? "Loading..." : `${total} run${total === 1 ? "" : "s"} found`}. Opening someone else&apos;s run here is read-only.</p>
              <div className="mt-5 space-y-3">
                {runs.map((run) => (
                  <article key={run.id} className="rounded-[22px] bg-white p-5 ring-1 ring-black/7 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold">{run.label}</h3>
                          {run.isFixture ? <span className="rounded-full bg-[#e8f4f2] px-2 py-1 text-[10px] font-bold text-[#155f64]">Prepared example</span> : null}
                          {run.ownerRun ? <span className="rounded-full bg-[#f3eee1] px-2 py-1 text-[10px] font-bold text-[#77613a]">My run</span> : null}
                          {run.pinned ? <span className="text-xs text-[#a57930]">Pinned</span> : null}
                        </div>
                        <p className="mt-2 text-xs leading-5 text-[#777770]">{run.learnerName} · Last activity {new Date(run.lastActivityAt).toLocaleString()} · {run.contributionCount} student messages · {run.workVersionCount} reviewed draft versions{run.hasUnsavedReviewDraft ? " · work in progress saved" : ""}</p>
                        {run.selectedSystem ? <p className="mt-2 text-xs font-semibold text-[#155f64]">System: {run.selectedSystem}</p> : null}
                        {run.latestContribution ? <p className="mt-2 max-w-2xl truncate text-xs text-[#62625c]">Latest student message: {run.latestContribution}</p> : null}
                        <p className="mt-1 font-mono text-[10px] text-[#999990]">{run.id}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <a href={`/demo?view=instructor&inspect=${encodeURIComponent(run.id)}`} className="rounded-full bg-[#242a29] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#155f64]">View instructor snapshot</a>
                        <button type="button" disabled={busy !== null} onClick={() => void resumeRun(run)} className="rounded-full border border-[#155f64]/30 px-4 py-2.5 text-xs font-bold text-[#155f64] disabled:opacity-50">{run.ownerRun ? "Resume as learner" : "Take over to continue"}</button>
                      </div>
                    </div>
                    <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-black/7 pt-4">
                      <input aria-label={`Label for ${run.learnerName}`} value={labels[run.id] ?? run.label} onChange={(event) => setLabels((current) => ({ ...current, [run.id]: event.target.value }))} maxLength={80} className="min-w-[180px] flex-1 rounded-lg border border-black/12 px-3 py-2 text-xs outline-[#155f64]" />
                      <button type="button" disabled={busy !== null || labels[run.id] === run.label} onClick={() => void updateRun(run.id, "label", labels[run.id])} className="rounded-full px-3 py-2 text-xs font-bold text-[#155f64] disabled:opacity-40">Save label</button>
                      <button type="button" disabled={busy !== null} onClick={() => void updateRun(run.id, "pin", !run.pinned)} className="rounded-full px-3 py-2 text-xs font-bold text-[#155f64] disabled:opacity-40">{run.pinned ? "Unpin" : "Pin"}</button>
                      <button type="button" disabled={busy !== null} onClick={() => void shareRun(run.id)} className="rounded-full border border-[#155f64]/25 px-3 py-2 text-xs font-bold text-[#155f64] disabled:opacity-40">Create colleague link</button>
                    </div>
                    {shareLinks[run.id] ? <div className="mt-3 rounded-xl bg-[#edf6f4] p-3 text-xs leading-5 text-[#315c55]"><p className="font-bold">Read-only colleague link</p><p className="mt-1 break-all">{shareLinks[run.id]}</p><div className="mt-2 flex flex-wrap gap-3"><button type="button" onClick={() => void navigator.clipboard.writeText(shareLinks[run.id])} className="font-bold underline underline-offset-2">Copy link</button><a href={shareLinks[run.id]} className="font-bold underline underline-offset-2">Open link</a></div></div> : null}
                  </article>
                ))}
                {!loading && runs.length === 0 ? <p className="rounded-xl bg-white p-6 text-sm text-[#62625c]">No runs match this search yet.</p> : null}
              </div>
              <div className="mt-5 flex items-center justify-between text-xs text-[#62625c]">
                <button type="button" disabled={page === 0} onClick={() => setPage((current) => current - 1)} className="font-bold text-[#155f64] disabled:opacity-35">← Newer</button>
                <span>Page {page + 1}</span>
                <button type="button" disabled={(page + 1) * 50 >= total} onClick={() => setPage((current) => current + 1)} className="font-bold text-[#155f64] disabled:opacity-35">Older →</button>
              </div>
            </section>
            <button type="button" onClick={() => void fetch("/api/demo/workspace/auth", { method: "DELETE" }).then(() => setAuthorized(false))} className="mt-12 text-xs text-[#777770] underline">Close workspace</button>
          </>
        ) : null}
        {error ? <p role="alert" className="mt-5 rounded-xl bg-[#fff1e9] p-4 text-sm text-[#9a451f]">{error}</p> : null}
      </div>
    </main>
  );
}
