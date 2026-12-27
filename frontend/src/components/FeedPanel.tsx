import { useEffect, useRef, useState } from 'react';
import type { BallRecord, InningsSummaryRecord } from '@backend/shared/schemas.ts';
import { BallToken } from './BallToken.tsx';

interface FeedPanelProps {
  balls: BallRecord[];
  summaries: InningsSummaryRecord[];
  loading: boolean;
}

export function FeedPanel({ balls, summaries, loading }: FeedPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [unseenCount, setUnseenCount] = useState(0);
  const [isScrolledDown, setIsScrolledDown] = useState(false);
  const prevLenRef = useRef(balls.length);

  // Track whether fan has scrolled down so we never yank them on new deliveries
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onScroll = () => {
      const scrolled = el.scrollTop > 120;
      setIsScrolledDown(scrolled);
      if (!scrolled) setUnseenCount(0);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const added = balls.length - prevLenRef.current;
    prevLenRef.current = balls.length;
    if (added > 0 && isScrolledDown) {
      setUnseenCount((c) => c + added);
    }
  }, [balls.length, isScrolledDown]);

  const jumpToLatest = () => {
    containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    setUnseenCount(0);
  };

  if (loading) {
    return (
      <div className="space-y-0 divide-y divide-[var(--kb-rule)]" aria-busy="true">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex items-start gap-3 px-4 py-3 animate-pulse">
            <div className="h-4 w-9 rounded-[4px] bg-[var(--kb-surface-alt)]" />
            <div className="h-7 w-7 rounded-full bg-[var(--kb-surface-alt)]" />
            <div className="flex-1 space-y-1.5">
              <div className="h-3.5 w-3/4 rounded-[4px] bg-[var(--kb-surface-alt)]" />
              <div className="h-3 w-1/3 rounded-[4px] bg-[var(--kb-surface-alt)]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="px-4 py-12 text-center text-sm text-[var(--kb-muted)]">
        No balls yet. Toss in a moment.
      </div>
    );
  }

  // Reverse chronological order (latest ball at top)
  const ordered = [...balls].reverse();

  return (
    <div className="relative flex flex-col min-h-0 flex-1">
      {unseenCount > 0 && (
        <div className="sticky top-2 z-10 flex justify-center px-4 pointer-events-none">
          <button
            type="button"
            onClick={jumpToLatest}
            className="pointer-events-auto inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[var(--kb-pitch)] px-4 py-1.5 text-xs font-semibold text-[var(--kb-pitch-ink)] shadow-md hover:bg-[var(--kb-pitch-hover)] transition-colors tabular-nums"
          >
            {unseenCount} new ball{unseenCount === 1 ? '' : 's'}
          </button>
        </div>
      )}

      <div ref={containerRef} className="flex-1 overflow-y-auto">
        {summaries.length > 0 && (
          <div className="border-b border-[var(--kb-rule)] bg-[var(--kb-surface-alt)] px-4 py-3 space-y-2">
            {[...summaries].reverse().map((s) => (
              <div key={`${s.cycle}-${s.innings}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-display text-lg font-bold tracking-tight text-[var(--kb-ink)] m-0">
                    Innings {s.innings} Summary · {s.teamCode}
                  </h3>
                  <span className="text-[11px] text-[var(--kb-muted)]">
                    {s.generatedBy === 'llm' ? 'Written recap' : 'Scorebook recap'}
                  </span>
                </div>
                <p className="mt-1 text-[13px] leading-relaxed text-[var(--kb-ink)]">{s.text}</p>
                {s.highlights.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 text-[12px] text-[var(--kb-muted)] list-disc pl-4">
                    {s.highlights.map((h, idx) => (
                      <li key={idx}>{h}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="divide-y divide-[var(--kb-rule)]">
          {ordered.map((ball, idx) => {
            const nextBall = ordered[idx + 1];
            const showCycleBreak = nextBall && nextBall.cycle !== ball.cycle;
            const showInningsBreak =
              nextBall && nextBall.cycle === ball.cycle && nextBall.innings !== ball.innings;

            return (
              <div key={`${ball.matchId}-${ball.seq}`}>
                <div
                  className={`flex items-start gap-3 px-4 py-2.5 text-[14px] leading-snug ${
                    ball.wicket
                      ? 'bg-[var(--kb-wicket-soft)]/55'
                      : ball.batRuns === 6
                        ? 'bg-[var(--kb-six-soft)]/45'
                        : ''
                  }`}
                >
                  <span className="w-9 shrink-0 pt-1 text-[12px] font-semibold text-[var(--kb-muted)] tabular-nums">
                    {ball.displayOver}
                  </span>
                  <div className="pt-0.5 shrink-0">
                    <BallToken token={ball.token} size="sm" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="m-0 text-[13.5px] leading-[1.42] text-[var(--kb-ink)]">
                      {ball.commentary}
                    </p>
                    <p className="m-0 mt-0.5 text-[11px] text-[var(--kb-muted)] tabular-nums">
                      {ball.bowlerName} to {ball.batterName}
                      <span aria-hidden="true"> · </span>
                      {ball.state.battingTeamCode} {ball.state.runs}/{ball.state.wickets}
                      {ball.commentarySource === 'cache' && (
                        <>
                          <span aria-hidden="true"> · </span>
                          cached line
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {showInningsBreak && (
                  <div className="border-y border-[var(--kb-rule)] bg-[var(--kb-surface-alt)] px-4 py-2 text-xs font-semibold text-[var(--kb-muted)]">
                    End of innings 1 · Target {ball.state.target}
                  </div>
                )}

                {showCycleBreak && (
                  <div className="border-y border-[var(--kb-rule)] bg-[var(--kb-surface-alt)] px-4 py-2 text-xs font-semibold text-[var(--kb-muted)]">
                    New match cycle started (Cycle {ball.cycle})
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
