import { useState } from 'react';
import type { InningsScorecard } from '@backend/shared/schemas.ts';
import { OverChart } from './OverChart.tsx';

interface ScorecardPanelProps {
  scorecards: InningsScorecard[];
  loading: boolean;
  lastUpdatedAt: string | null;
  offline: boolean;
}

export function ScorecardPanel({
  scorecards,
  loading,
  lastUpdatedAt,
  offline,
}: ScorecardPanelProps) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(1);

  if (loading) {
    return (
      <div className="p-4 space-y-3 animate-pulse" aria-busy="true">
        <div className="h-8 w-44 rounded-[4px] bg-[var(--kb-surface-alt)]" />
        <div className="h-48 w-full rounded-[4px] bg-[var(--kb-surface-alt)]" />
        <div className="h-36 w-full rounded-[4px] bg-[var(--kb-surface-alt)]" />
      </div>
    );
  }

  if (scorecards.length === 0) {
    return (
      <div className="px-4 py-12 text-center text-sm text-[var(--kb-muted)]">
        Scorecard updates after the first delivery.
      </div>
    );
  }

  const active =
    scorecards.find((s) => s.innings === selectedInnings) ??
    scorecards[scorecards.length - 1];

  return (
    <div className="px-4 py-3 space-y-4">
      {offline && lastUpdatedAt && (
        <div className="border-b border-[var(--kb-rule)] pb-2 text-xs text-[var(--kb-six)]">
          Showing saved scorecard · last updated at {new Date(lastUpdatedAt).toLocaleTimeString()}
        </div>
      )}

      {/* Innings switcher */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--kb-rule)] pb-2">
        <div className="flex items-center gap-1" role="tablist" aria-label="Innings">
          {scorecards.map((sc) => {
            const isSelected = sc.innings === active.innings;
            return (
              <button
                key={sc.innings}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedInnings(sc.innings)}
                className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-[4px] transition-colors whitespace-nowrap tabular-nums ${
                  isSelected
                    ? 'bg-[var(--kb-pitch)] text-[var(--kb-pitch-ink)]'
                    : 'text-[var(--kb-muted)] hover:bg-[var(--kb-surface-alt)] hover:text-[var(--kb-ink)]'
                }`}
              >
                {sc.teamCode} {sc.runs}/{sc.wickets} ({sc.overs})
              </button>
            );
          })}
        </div>
      </div>

      {/* Batting Table */}
      <div className="overflow-x-auto">
        <h3 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)] mb-1.5 m-0">
          Batting · {active.teamName}
        </h3>
        <table className="w-full border-collapse text-left text-[12.5px] tabular-nums">
          <thead>
            <tr className="border-b border-[var(--kb-rule)] text-[11px] text-[var(--kb-muted)]">
              <th scope="col" className="py-1.5 pr-2 font-medium">Batter</th>
              <th scope="col" className="py-1.5 px-1.5 text-right font-medium">R</th>
              <th scope="col" className="py-1.5 px-1.5 text-right font-medium">B</th>
              <th scope="col" className="py-1.5 px-1.5 text-right font-medium">4s</th>
              <th scope="col" className="py-1.5 px-1.5 text-right font-medium">6s</th>
              <th scope="col" className="py-1.5 pl-1.5 text-right font-medium">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--kb-rule)]">
            {active.batting.map((row) => (
              <tr key={row.id} className={row.onStrike ? 'bg-[var(--kb-pitch-soft)]/50' : ''}>
                <td className="py-1.5 pr-2 align-top">
                  <div className="font-medium text-[var(--kb-ink)] whitespace-nowrap">
                    {row.name}
                    {row.onStrike ? '*' : ''}
                  </div>
                  <div className="text-[11px] text-[var(--kb-muted)]">{row.dismissal}</div>
                </td>
                <td className="py-1.5 px-1.5 text-right font-semibold text-[var(--kb-ink)] align-top">
                  {row.runs}
                </td>
                <td className="py-1.5 px-1.5 text-right text-[var(--kb-muted)] align-top">
                  {row.balls}
                </td>
                <td className="py-1.5 px-1.5 text-right text-[var(--kb-muted)] align-top">
                  {row.fours}
                </td>
                <td className="py-1.5 px-1.5 text-right text-[var(--kb-muted)] align-top">
                  {row.sixes}
                </td>
                <td className="py-1.5 pl-1.5 text-right text-[var(--kb-muted)] align-top">
                  {row.strikeRate.toFixed(1)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex items-center justify-between border-t border-[var(--kb-rule)] py-1.5 text-[12px] text-[var(--kb-muted)] tabular-nums">
          <span>Extras</span>
          <span>
            <strong className="font-semibold text-[var(--kb-ink)]">{active.extras.total}</strong>{' '}
            (wd {active.extras.wides}, nb {active.extras.noBalls}, b {active.extras.byes}, lb {active.extras.legByes})
          </span>
        </div>
        <div className="flex items-center justify-between border-t border-[var(--kb-rule)] py-1.5 text-[12.5px] font-semibold text-[var(--kb-ink)] tabular-nums">
          <span>Total ({active.overs} ov)</span>
          <span>
            {active.runs}/{active.wickets}
          </span>
        </div>
      </div>

      {/* Bowling Table */}
      <div className="overflow-x-auto">
        <h3 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)] mb-1.5 m-0">
          Bowling
        </h3>
        <table className="w-full border-collapse text-left text-[12.5px] tabular-nums">
          <thead>
            <tr className="border-b border-[var(--kb-rule)] text-[11px] text-[var(--kb-muted)]">
              <th scope="col" className="py-1.5 pr-2 font-medium">Bowler</th>
              <th scope="col" className="py-1.5 px-1.5 text-right font-medium">O</th>
              <th scope="col" className="py-1.5 px-1.5 text-right font-medium">M</th>
              <th scope="col" className="py-1.5 px-1.5 text-right font-medium">R</th>
              <th scope="col" className="py-1.5 px-1.5 text-right font-medium">W</th>
              <th scope="col" className="py-1.5 pl-1.5 text-right font-medium">Eco</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--kb-rule)]">
            {active.bowling.map((row) => (
              <tr key={row.id}>
                <td className="py-1.5 pr-2 font-medium text-[var(--kb-ink)] whitespace-nowrap">
                  {row.name}
                </td>
                <td className="py-1.5 px-1.5 text-right text-[var(--kb-muted)]">{row.overs}</td>
                <td className="py-1.5 px-1.5 text-right text-[var(--kb-muted)]">{row.maidens}</td>
                <td className="py-1.5 px-1.5 text-right text-[var(--kb-muted)]">{row.runs}</td>
                <td className="py-1.5 px-1.5 text-right font-semibold text-[var(--kb-ink)]">
                  {row.wickets}
                </td>
                <td className="py-1.5 pl-1.5 text-right text-[var(--kb-muted)]">
                  {row.economy.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Over-by-over SVG Chart */}
      <div className="border-t border-[var(--kb-rule)] pt-3">
        <OverChart overs={active.overSummaries} teamCode={active.teamCode} />
      </div>

      {/* Fall of wickets */}
      {active.fallOfWickets.length > 0 && (
        <div className="border-t border-[var(--kb-rule)] pt-2.5">
          <h3 className="font-display text-sm font-bold text-[var(--kb-ink)] mb-1 m-0">
            Fall of wickets
          </h3>
          <p className="m-0 text-[12px] leading-relaxed text-[var(--kb-muted)] tabular-nums">
            {active.fallOfWickets
              .map(
                (f) =>
                  `${f.wicketNumber}-${f.score} (${f.batterName.split(' ').pop()}, ${f.over})`,
              )
              .join(' · ')}
          </p>
        </div>
      )}
    </div>
  );
}
