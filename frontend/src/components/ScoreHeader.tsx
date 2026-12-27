import type { MatchStateSnapshot } from '@backend/shared/schemas.ts';
import { BallToken } from './BallToken.tsx';

export type MomentFlash = 'wicket' | 'six' | 'four' | null;

interface ScoreHeaderProps {
  state: MatchStateSnapshot;
  flash: MomentFlash;
  connectionState: 'connecting' | 'live' | 'reconnecting' | 'offline';
  caughtUpCount: number | null;
}

export function ScoreHeader({
  state,
  flash,
  connectionState,
  caughtUpCount,
}: ScoreHeaderProps) {
  const flashClass =
    flash === 'wicket'
      ? 'kb-flash-wicket'
      : flash === 'six'
        ? 'kb-flash-six'
        : flash === 'four'
          ? 'kb-flash-four'
          : '';

  const overLabel =
    state.currentOverBalls.length === 0
      ? `Over ${state.currentOverNumber}`
      : state.currentOverStarted
        ? `Over ${state.currentOverNumber}`
        : `Over ${Math.max(1, state.currentOverNumber - 1)}`;

  const legalCountInStrip = state.currentOverBalls.filter(
    (t) => !t.includes('wd') && !t.includes('nb'),
  ).length;
  const emptySlots = Math.max(0, 6 - legalCountInStrip);

  const chaseText =
    state.target !== null
      ? state.status === 'complete'
        ? state.resultText
        : `Target ${state.target} · Need ${state.runsNeeded} off ${state.ballsRemaining} · RRR ${(state.requiredRate ?? 0).toFixed(2)}`
      : state.status === 'innings_break'
        ? `Innings break · ${state.battingTeamCode} set ${state.runs + 1}`
        : `1st innings · ${state.bowlingTeamCode} bowling`;

  return (
    <section
      aria-label="Live score"
      className={`border-b border-[var(--kb-rule)] bg-[var(--kb-surface)] transition-colors ${flashClass}`}
    >
      <div className="mx-auto max-w-[1360px] px-4 py-2.5 lg:px-6 lg:py-3">
        {/* Top compact meta row */}
        <div className="flex items-center justify-between gap-3 text-[12px] text-[var(--kb-muted)]">
          <div className="flex items-center gap-2 min-w-0 truncate">
            <span className="font-semibold text-[var(--kb-ink)] whitespace-nowrap">
              {state.battingTeamCode} v {state.bowlingTeamCode}
            </span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">T20</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap tabular-nums">Cycle {state.cycle}</span>
            {state.paused && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[var(--kb-six)] whitespace-nowrap">Paused</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {caughtUpCount !== null && caughtUpCount > 0 && (
              <span className="text-[11px] font-medium text-[var(--kb-pitch)] whitespace-nowrap tabular-nums">
                Caught up, {caughtUpCount} ball{caughtUpCount === 1 ? '' : 's'}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap">
              <span
                aria-hidden="true"
                className={`inline-block h-2 w-2 rounded-full ${
                  connectionState === 'live'
                    ? 'bg-[var(--kb-pitch)]'
                    : connectionState === 'reconnecting'
                      ? 'bg-[var(--kb-six)]'
                      : 'bg-[var(--kb-wicket)]'
                }`}
              />
              <span
                className={
                  connectionState === 'live'
                    ? 'text-[var(--kb-pitch)]'
                    : connectionState === 'reconnecting'
                      ? 'text-[var(--kb-six)]'
                      : 'text-[var(--kb-wicket)]'
                }
              >
                {connectionState === 'live'
                  ? 'LIVE'
                  : connectionState === 'reconnecting'
                    ? 'Reconnecting…'
                    : connectionState === 'connecting'
                      ? 'Connecting'
                      : 'Offline'}
              </span>
            </span>
          </div>
        </div>

        {/* Hero Score + Rates + Batters/Bowler responsive row */}
        <div className="mt-1 flex flex-col gap-1.5 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
          <div className="flex items-baseline justify-between gap-4 lg:justify-start lg:gap-6">
            <div className="flex items-baseline gap-2.5">
              <span className="font-display text-[22px] font-semibold tracking-tight text-[var(--kb-muted)] lg:text-[28px]">
                {state.battingTeamCode}
              </span>
              <span className="font-display text-[44px] leading-[0.92] font-bold tracking-tight text-[var(--kb-ink)] tabular-nums lg:text-[54px]">
                {state.runs}/{state.wickets}
              </span>
            </div>
            <div className="flex items-baseline gap-2 text-[14px] text-[var(--kb-muted)] lg:text-[16px]">
              <span className="font-display text-[24px] font-semibold leading-none text-[var(--kb-ink)] tabular-nums lg:text-[28px]">
                {state.overs}
              </span>
              <span>ov</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-[var(--kb-muted)] lg:pb-1 lg:text-[13px]">
            <span className="tabular-nums">
              CRR <strong className="font-semibold text-[var(--kb-ink)]">{state.runRate.toFixed(2)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{chaseText}</span>
            {state.firstInningsSummary && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {state.firstInningsSummary.teamCode} {state.firstInningsSummary.runs}/{state.firstInningsSummary.wickets}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Crease & Bowler line */}
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--kb-rule)] pt-1.5 text-[12px] text-[var(--kb-ink)] lg:text-[13px]">
          <div className="flex items-center gap-3 min-w-0 truncate tabular-nums">
            <span className="whitespace-nowrap">
              <span className="font-semibold">{state.striker.name.split(' ')[0]}*</span>{' '}
              <span className="font-medium">{state.striker.runs}</span>
              <span className="text-[var(--kb-muted)]">({state.striker.balls})</span>
            </span>
            <span className="text-[var(--kb-muted)] whitespace-nowrap">
              {state.nonStriker.name.split(' ')[0]} {state.nonStriker.runs}({state.nonStriker.balls})
            </span>
          </div>
          <div className="text-[var(--kb-muted)] whitespace-nowrap tabular-nums">
            <span className="font-medium text-[var(--kb-ink)]">{state.bowler.name.split(' ')[0]}</span>{' '}
            {state.bowler.wickets}/{state.bowler.runs} ({state.bowler.overs})
          </div>
        </div>

        {/* Signature Over Strip */}
        <div className="mt-1.5 flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <span className="shrink-0 text-[11px] font-semibold text-[var(--kb-muted)] tabular-nums">
            {overLabel}:
          </span>
          <div className="flex items-center gap-1.5">
            {state.currentOverBalls.map((tok, i) => (
              <BallToken key={`${overLabel}-${i}-${tok}`} token={tok} size="sm" />
            ))}
            {Array.from({ length: emptySlots }).map((_, i) => (
              <BallToken key={`empty-${i}`} token="" size="sm" empty />
            ))}
          </div>
          {flash === 'wicket' && (
            <span className="ml-auto shrink-0 font-display text-[15px] font-bold tracking-wide text-[var(--kb-wicket)]">
              WICKET
            </span>
          )}
          {flash === 'six' && (
            <span className="ml-auto shrink-0 font-display text-[15px] font-bold tracking-wide text-[var(--kb-six)]">
              SIX
            </span>
          )}
          {flash === 'four' && (
            <span className="ml-auto shrink-0 font-display text-[15px] font-bold tracking-wide text-[var(--kb-four)]">
              FOUR
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
