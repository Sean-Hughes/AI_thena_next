export function TypingIndicator({ withThoughtTrail = false }: { withThoughtTrail?: boolean } = {}) {
  return (
    <div className="mb-8 flex w-full justify-start">
      <div className={`relative flex h-[52px] items-center gap-1.5 rounded-2xl border border-[var(--rule)] bg-[rgba(255,255,255,0.7)] px-5 py-4 shadow-sm ${withThoughtTrail ? "" : "rounded-tl-sm"}`}>
        <span className="h-2 w-2 rounded-full bg-[var(--teal)] animate-[bounce_1.4s_infinite_ease-in-out_both] [animation-delay:-0.32s]" />
        <span className="h-2 w-2 rounded-full bg-[var(--olive)] animate-[bounce_1.4s_infinite_ease-in-out_both] [animation-delay:-0.16s]" />
        <span className="h-2 w-2 rounded-full bg-[var(--rose)] animate-[bounce_1.4s_infinite_ease-in-out_both]" />
        {withThoughtTrail ? <>
          <span aria-hidden="true" className="pointer-events-none absolute -left-3 top-[23px] h-2 w-2 rounded-full border border-[var(--rule)] bg-white" />
          <span aria-hidden="true" className="pointer-events-none absolute -left-[21px] top-[30px] h-1 w-1 rounded-full border border-[var(--rule)] bg-white" />
        </> : null}
      </div>
    </div>
  );
}
