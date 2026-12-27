import type { OverSummary } from '@backend/shared/schemas.ts';

interface OverChartProps {
  overs: OverSummary[];
  teamCode: string;
}

export function OverChart({ overs, teamCode }: OverChartProps) {
  if (overs.length === 0) {
    return (
      <div className="py-6 text-center text-sm text-[var(--kb-muted)]">
        Over chart fills in after the first over.
      </div>
    );
  }

  const maxRuns = Math.max(12, ...overs.map((o) => o.runs));
  const totalSlots = Math.max(overs.length, 6);
  const width = 420;
  const height = 148;
  const padLeft = 26;
  const padRight = 8;
  const padTop = 18;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / totalSlots;
  const barW = Math.max(8, Math.min(24, slotW - 5));

  const ticks = [0, Math.round(maxRuns / 2), maxRuns];

  return (
    <figure className="m-0">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <figcaption className="text-xs font-medium text-[var(--kb-muted)]">
          Runs per over · {teamCode}
        </figcaption>
        <div className="flex items-center gap-3 text-[11px] text-[var(--kb-muted)]">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-[2px] bg-[var(--kb-pitch)]" aria-hidden="true" />
            Runs
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--kb-wicket)]" aria-hidden="true" />
            Wicket
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`Runs per over bar chart for ${teamCode}`}
      >
        {ticks.map((t) => {
          const y = padTop + plotH - (t / maxRuns) * plotH;
          return (
            <g key={t}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="var(--kb-rule)"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="var(--kb-muted)"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {t}
              </text>
            </g>
          );
        })}

        {overs.map((ov, i) => {
          const x = padLeft + i * slotW + (slotW - barW) / 2;
          const h = Math.max(2, (ov.runs / maxRuns) * plotH);
          const y = padTop + plotH - h;
          const hasWicket = ov.wickets > 0;
          const barFill = ov.runs >= 12 ? 'var(--kb-six)' : 'var(--kb-pitch)';

          return (
            <g key={ov.over}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={h}
                rx="2"
                fill={barFill}
              >
                <title>
                  Over {ov.over}: {ov.runs} runs{ov.wickets ? `, ${ov.wickets} wicket${ov.wickets > 1 ? 's' : ''}` : ''}
                </title>
              </rect>

              {hasWicket &&
                Array.from({ length: Math.min(3, ov.wickets) }).map((_, wi) => (
                  <circle
                    key={wi}
                    cx={x + barW / 2}
                    cy={Math.max(6, y - 6 - wi * 7)}
                    r="3"
                    fill="var(--kb-wicket)"
                  />
                ))}

              {(overs.length <= 12 || ov.over % 2 === 1 || ov.over === overs.length) && (
                <text
                  x={x + barW / 2}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--kb-muted)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {ov.over}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
