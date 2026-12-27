import { useState } from 'react';
import type {
  LeaderboardEntry,
  MatchStateSnapshot,
  PredictionBucket,
  PredictionRecord,
  UserPublic,
} from '@backend/shared/schemas.ts';
import { getPredictableTarget } from '@backend/shared/scoring.ts';
import { ApiError } from '../api.ts';

interface PredictPanelProps {
  state: MatchStateSnapshot;
  user: UserPublic | null;
  predictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  meRow: LeaderboardEntry | null;
  onSubmit: (innings: 1 | 2, over: number, bucket: PredictionBucket) => Promise<void>;
  onOpenAuth: () => void;
}

const BUCKETS: { value: PredictionBucket; label: string; hint: string }[] = [
  { value: '0-5', label: '0–5', hint: 'Quiet over' },
  { value: '6-10', label: '6–10', hint: 'Steady over' },
  { value: '11+', label: '11+', hint: 'Big over' },
];

export function PredictPanel({
  state,
  user,
  predictions,
  leaderboard,
  meRow,
  onSubmit,
  onOpenAuth,
}: PredictPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const openSlot = getPredictableTarget(state);
  const existingForOpen = openSlot
    ? predictions.find((p) => p.innings === openSlot.innings && p.over === openSlot.over)
    : null;

  const handlePick = async (bucket: PredictionBucket) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!openSlot || existingForOpen || submitting) return;

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await onSubmit(openSlot.innings, openSlot.over, bucket);
      setSuccess(`Locked ${bucket} runs for innings ${openSlot.innings}, over ${openSlot.over}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save pick. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const meOutsideTop =
    meRow && !leaderboard.some((entry) => entry.userId === meRow.userId);

  return (
    <div className="px-4 py-3 space-y-4">
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-display text-lg font-bold tracking-tight text-[var(--kb-ink)] m-0">
            Predict the next over
          </h3>
          {openSlot && (
            <span className="text-[12px] font-medium text-[var(--kb-muted)] tabular-nums">
              Inns {openSlot.innings} · Over {openSlot.over}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-[12px] text-[var(--kb-muted)]">
          10 pts exact bucket · 3 pts adjacent · locks on first ball of the over.
        </p>

        {state.currentOverStarted && (
          <p className="mt-1.5 text-[12px] font-medium text-[var(--kb-muted)]">
            Picks closed for over {state.currentOverNumber}.
          </p>
        )}

        {!openSlot ? (
          <div className="mt-3 border-t border-[var(--kb-rule)] pt-3 text-sm text-[var(--kb-muted)]">
            No over open for predictions right now. Next cycle starts immediately.
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {BUCKETS.map((b) => {
              const isChosen = existingForOpen?.bucket === b.value;
              const disabled = Boolean(existingForOpen) || submitting;
              return (
                <button
                  key={b.value}
                  type="button"
                  disabled={disabled}
                  onClick={() => void handlePick(b.value)}
                  className={`min-h-[58px] rounded-[4px] border px-2 py-2.5 text-center transition-colors flex flex-col items-center justify-center ${
                    isChosen
                      ? 'border-[var(--kb-pitch)] bg-[var(--kb-pitch)] text-[var(--kb-pitch-ink)]'
                      : disabled
                        ? 'border-[var(--kb-rule)] bg-[var(--kb-surface-alt)] text-[var(--kb-muted)] cursor-not-allowed'
                        : 'border-[var(--kb-rule)] bg-[var(--kb-surface)] text-[var(--kb-ink)] hover:border-[var(--kb-pitch)] hover:bg-[var(--kb-pitch-soft)]'
                  }`}
                >
                  <span className="font-display text-[22px] leading-none font-bold tabular-nums">
                    {b.label}
                  </span>
                  <span
                    className={`mt-1 text-[11px] leading-none ${
                      isChosen ? 'text-[var(--kb-pitch-ink)]/90' : 'text-[var(--kb-muted)]'
                    }`}
                  >
                    {isChosen ? 'Your pick' : b.hint}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {!user && openSlot && (
          <p className="mt-2 text-[12px] text-[var(--kb-muted)]">
            <button
              type="button"
              onClick={onOpenAuth}
              className="font-semibold text-[var(--kb-pitch)] underline underline-offset-2"
            >
              Sign in
            </button>{' '}
            to lock in picks and climb the leaderboard.
          </p>
        )}

        {error && (
          <p role="alert" className="mt-2 text-[12.5px] font-medium text-[var(--kb-wicket)]">
            {error}
          </p>
        )}
        {success && (
          <p className="mt-2 text-[12.5px] font-medium text-[var(--kb-pitch)]">
            {success}
          </p>
        )}
      </div>

      {/* My recent picks */}
      {user && predictions.length > 0 && (
        <div className="border-t border-[var(--kb-rule)] pt-3">
          <h4 className="font-display text-sm font-bold text-[var(--kb-ink)] mb-1.5 m-0">
            Your picks this cycle
          </h4>
          <div className="divide-y divide-[var(--kb-rule)] text-[12.5px] tabular-nums">
            {predictions.slice(0, 6).map((p) => (
              <div key={p.id} className="flex items-center justify-between py-1.5 gap-2">
                <span className="text-[var(--kb-ink)]">
                  I{p.innings} Ov {p.over} · <strong>{p.bucket}</strong>
                </span>
                <span
                  className={
                    p.status === 'pending'
                      ? 'text-[var(--kb-muted)]'
                      : p.status === 'void'
                        ? 'text-[var(--kb-muted)]'
                        : (p.points ?? 0) === 10
                          ? 'font-semibold text-[var(--kb-pitch)]'
                          : (p.points ?? 0) === 3
                            ? 'font-semibold text-[var(--kb-six)]'
                            : 'text-[var(--kb-muted)]'
                  }
                >
                  {p.status === 'pending'
                    ? 'Pending'
                    : p.status === 'void'
                      ? 'Void (0 pts)'
                      : `${p.actualRuns} runs · +${p.points} pts`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Leaderboard */}
      <div className="border-t border-[var(--kb-rule)] pt-3">
        <div className="flex items-baseline justify-between mb-1.5">
          <h4 className="font-display text-base font-bold text-[var(--kb-ink)] m-0">
            Leaderboard
          </h4>
          <span className="text-[11px] text-[var(--kb-muted)] tabular-nums">
            Cycle {state.cycle} · Top 20
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="py-3 text-[12.5px] text-[var(--kb-muted)]">
            No predictions scored yet in this cycle.
          </p>
        ) : (
          <table className="w-full border-collapse text-left text-[12.5px] tabular-nums">
            <thead>
              <tr className="border-b border-[var(--kb-rule)] text-[11px] text-[var(--kb-muted)]">
                <th scope="col" className="py-1 pr-2 font-medium">#</th>
                <th scope="col" className="py-1 px-1 font-medium">Fan</th>
                <th scope="col" className="py-1 px-1 text-right font-medium">Exact</th>
                <th scope="col" className="py-1 pl-2 text-right font-medium">Pts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--kb-rule)]">
              {leaderboard.map((row) => {
                const isMe = user && row.userId === user.id;
                return (
                  <tr key={row.userId} className={isMe ? 'bg-[var(--kb-pitch-soft)]/60 font-semibold' : ''}>
                    <td className="py-1.5 pr-2 text-[var(--kb-muted)]">{row.rank}</td>
                    <td className="py-1.5 px-1 text-[var(--kb-ink)] truncate max-w-[140px]">
                      {row.name}
                      {isMe ? ' (you)' : ''}
                    </td>
                    <td className="py-1.5 px-1 text-right text-[var(--kb-muted)]">{row.correctPicks}</td>
                    <td className="py-1.5 pl-2 text-right font-semibold text-[var(--kb-ink)]">{row.points}</td>
                  </tr>
                );
              })}
              {meOutsideTop && meRow && (
                <tr className="border-t-2 border-[var(--kb-rule)] bg-[var(--kb-pitch-soft)]/60 font-semibold">
                  <td className="py-1.5 pr-2 text-[var(--kb-muted)]">{meRow.rank}</td>
                  <td className="py-1.5 px-1 text-[var(--kb-ink)]">{meRow.name} (you)</td>
                  <td className="py-1.5 px-1 text-right text-[var(--kb-muted)]">{meRow.correctPicks}</td>
                  <td className="py-1.5 pl-2 text-right text-[var(--kb-ink)]">{meRow.points}</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
