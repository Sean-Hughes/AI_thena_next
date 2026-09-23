"use client";

import { useEffect, useState } from "react";

type CohortData = {
  assignment: string;
  total: number;
  shown: number;
  truncated: boolean;
  counts: { checkIn: number; monitor: number; continue: number; finalShared: number };
  skills: Array<{ label: string; processAssessable: number; processAtOrAbove3: number; finalAssessable: number; finalAtOrAbove3: number; notYetObserved: number }>;
  rows: Array<{
    id: string;
    label: string;
    fixture: boolean;
    stage: string;
    attention: "check_in" | "monitor" | "continue";
    recommendedAction: string;
    messages: number;
    drafts: number;
    hasFinal: boolean;
    finalReviewReady: boolean;
    skills: Array<{ label: string; processStatus: string; processScore: number | null; finalStatus: string | null; finalScore: number | null }>;
    lastCheckIn: { action: string; at: string } | null;
  }>;
};

const attentionText = { check_in: "Check in", monitor: "Watch next attempt", continue: "Can continue" };

export function CohortView() {
  const [data, setData] = useState<CohortData | null>(null);
  const [examples, setExamples] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setExamples(new URL(window.location.href).searchParams.get("examples") === "1"); }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void fetch(`/api/demo/workspace/cohort?examples=${examples ? "1" : "0"}`, { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Cohort data could not be loaded.");
        return result as CohortData;
      })
      .then((result) => { if (active) setData(result); })
      .catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : "Cohort data could not be loaded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [examples]);

  return <main className="min-h-screen bg-[#f5f3ee] px-4 py-8 text-[#242421] sm:px-6 lg:px-10">
    <div className="mx-auto max-w-[1160px]">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-black/10 pb-6">
        <div><p className="text-xs font-bold uppercase tracking-[0.14em] text-[#155f64]">Owner workspace · cohort view</p><h1 className="mt-2 font-serif text-4xl">Who needs what next?</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-[#66665f]">See where students are, which skills they have had a chance to show, and where a check-in could help.</p></div>
        <a href="/demo/workspace" className="rounded-full bg-white px-5 py-3 text-xs font-bold ring-1 ring-black/10">Back to saved runs</a>
      </header>
      <label className="mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-xs"><input type="checkbox" checked={examples} onChange={(event) => setExamples(event.target.checked)} /> Include prepared examples</label>
      {loading ? <p className="mt-8 text-sm" role="status">Loading cohort progress...</p> : null}
      {error ? <p className="mt-8 rounded-xl bg-amber-50 p-5 text-sm text-amber-900" role="alert">{error}</p> : null}
      {data && !loading ? <>
        <p className="mt-6 text-xs text-[#66665f]">{data.assignment} · {data.total} run{data.total === 1 ? "" : "s"}{data.truncated ? ` (showing the first ${data.shown})` : ""}. This is a demo cohort, not a roster or gradebook.</p>
        <section className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Cohort at a glance">
          {[["May need a check-in", data.counts.checkIn], ["Watch next attempt", data.counts.monitor], ["Can continue", data.counts.continue], ["Final work shared", data.counts.finalShared]].map(([label, value]) => <article key={label} className="rounded-2xl bg-white p-5 ring-1 ring-black/7"><p className="text-xs font-bold text-[#62665f]">{label}</p><p className="mt-2 font-serif text-4xl">{value}</p></article>)}
        </section>
        <section className="mt-7 rounded-[24px] bg-white p-6 ring-1 ring-black/7">
          <h2 className="font-serif text-2xl">Skills across this group</h2><p className="mt-2 text-xs leading-5 text-[#66665f]">Process evidence and final work are shown separately. Only students with relevant evidence are included in each denominator. “Not yet observed” is not a low score.</p>
          <div className="mt-5 grid gap-3 md:grid-cols-2">{data.skills.map((skill) => <article key={skill.label} className="rounded-xl bg-[#f5f7f5] p-4 text-xs"><h3 className="font-bold text-[#075dcc]">{skill.label}</h3><p className="mt-2"><strong>Learning process:</strong> {skill.processAssessable > 0 ? `${skill.processAtOrAbove3} of ${skill.processAssessable} at 3/4 or above.` : "No process evidence can be scored yet."}</p><p className="mt-1"><strong>Final work:</strong> {skill.finalAssessable > 0 ? `${skill.finalAtOrAbove3} of ${skill.finalAssessable} at 3/4 or above.` : "No reviewed final-work evidence yet."}</p><p className="mt-2 text-[#66665f]">{skill.notYetObserved} not yet observed in either view.</p></article>)}</div>
        </section>
        <section className="mt-7 rounded-[24px] bg-white p-6 ring-1 ring-black/7"><h2 className="font-serif text-2xl">Students and next moves</h2><p className="mt-2 text-xs text-[#66665f]">Open any run to inspect the evidence before deciding what to do.</p>
          <div className="mt-5 space-y-3">{data.rows.map((row) => <article key={row.id} className="rounded-2xl border border-black/8 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{row.label}{row.fixture ? <span className="ml-2 text-[10px] text-[#77613a]">Prepared example</span> : null}</h3><p className="mt-1 text-xs text-[#66665f]">{row.stage} · {row.messages} {row.messages === 1 ? "message" : "messages"} · {row.drafts} {row.drafts === 1 ? "draft" : "drafts"} · {row.hasFinal ? row.finalReviewReady ? "Final review ready" : "Final review pending" : "No final version"}</p></div><span className={`rounded-full px-3 py-1.5 text-xs font-bold ${row.attention === "check_in" ? "bg-amber-100 text-amber-900" : row.attention === "monitor" ? "bg-[#f2eee2] text-[#725b34]" : "bg-[#e5f3ef] text-[#155f64]"}`}>{row.hasFinal && !row.finalReviewReady ? "Final review pending" : attentionText[row.attention]}</span></div>
            <p className="mt-3 text-xs leading-5"><strong>Suggested next move:</strong> {row.recommendedAction}</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">{row.skills.map((skill) => <div key={skill.label} className="rounded-md bg-[#f5f7f5] px-3 py-2 text-[11px]"><span className="font-bold text-[#075dcc]">{skill.label}</span><p className="mt-1">Process: {skill.processScore === null ? "not observed" : `${skill.processScore}/4`}</p><p>Final: {skill.finalScore === null ? row.hasFinal && !row.finalReviewReady ? "review pending" : "not observed" : `${skill.finalScore}/4`}</p></div>)}</div>
            {row.lastCheckIn ? <p className="mt-3 text-[11px] text-[#66665f]">Instructor recorded: {row.lastCheckIn.action.replaceAll("_", " ")} on {new Date(row.lastCheckIn.at).toLocaleString()}</p> : null}
            <a href={`/demo?view=instructor&inspect=${encodeURIComponent(row.id)}`} className="mt-4 inline-block text-xs font-bold text-[#155f64] underline underline-offset-4">Inspect student evidence →</a>
          </article>)}</div>
          {data.rows.length === 0 ? <p className="mt-5 text-sm text-[#66665f]">No runs in this group yet. Start a learner run or include prepared examples.</p> : null}
        </section>
      </> : null}
    </div>
  </main>;
}
