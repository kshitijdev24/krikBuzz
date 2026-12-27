interface BallTokenProps {
  token: string;
  size?: 'sm' | 'md';
  empty?: boolean;
}

export function classifyToken(token: string): 'wicket' | 'six' | 'four' | 'extra' | 'dot' | 'run' {
  if (token.startsWith('W')) return 'wicket';
  if (token === '6') return 'six';
  if (token === '4') return 'four';
  if (token.includes('wd') || token.includes('nb') || token.includes('lb') || token.includes('b')) {
    return 'extra';
  }
  if (token === '0') return 'dot';
  return 'run';
}

export function BallToken({ token, size = 'md', empty = false }: BallTokenProps) {
  const dim = size === 'sm' ? 'h-7 w-7 text-[11px]' : 'h-8 min-w-8 px-1.5 text-[12px]';

  if (empty) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex ${dim} items-center justify-center rounded-full border border-dashed border-[var(--kb-rule)] text-[var(--kb-muted)]`}
      />
    );
  }

  const kind = classifyToken(token);
  const label =
    kind === 'wicket'
      ? `Wicket (${token})`
      : kind === 'six'
        ? 'Six runs'
        : kind === 'four'
          ? 'Four runs'
          : kind === 'dot'
            ? 'Dot ball'
            : `${token}`;

  const styles: Record<typeof kind, string> = {
    wicket: 'bg-[var(--kb-wicket)] text-white border-[var(--kb-wicket)] font-semibold',
    six: 'bg-[var(--kb-six)] text-white border-[var(--kb-six)] font-semibold',
    four: 'bg-[var(--kb-four)] text-white border-[var(--kb-four)] font-semibold',
    extra: 'bg-[var(--kb-extra-soft)] text-[var(--kb-extra)] border-[var(--kb-rule)] font-medium',
    dot: 'bg-[var(--kb-surface-alt)] text-[var(--kb-muted)] border-[var(--kb-rule)] font-medium',
    run: 'bg-[var(--kb-surface)] text-[var(--kb-ink)] border-[var(--kb-rule)] font-semibold',
  };

  return (
    <span
      title={label}
      aria-label={label}
      className={`inline-flex ${dim} shrink-0 items-center justify-center rounded-full border leading-none tabular-nums ${styles[kind]}`}
    >
      {token}
    </span>
  );
}
