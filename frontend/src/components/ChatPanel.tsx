import { useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import type { ChatMessage, UserPublic } from '@backend/shared/schemas.ts';
import { ApiError } from '../api.ts';

interface ChatPanelProps {
  messages: ChatMessage[];
  user: UserPublic | null;
  onSend: (text: string) => Promise<void>;
  onOpenAuth: () => void;
}

export function ChatPanel({ messages, user, onSend, onOpenAuth }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    try {
      await onSend(trimmed);
      setText('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Message could not be sent.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col min-h-[260px] flex-1">
      <div className="flex items-baseline justify-between px-4 py-2.5 border-b border-[var(--kb-rule)]">
        <h3 className="font-display text-lg font-bold tracking-tight text-[var(--kb-ink)] m-0">
          Fan chat
        </h3>
        <span className="text-[11px] text-[var(--kb-muted)]">5 msgs / 10s · Moderated</span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 divide-y divide-[var(--kb-rule)] max-h-[360px]">
        {messages.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-[var(--kb-muted)]">
            No messages yet. Start the discussion.
          </p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="py-2">
              <div className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="font-semibold text-[var(--kb-ink)]">
                  {m.userName}
                  {m.userRole === 'admin' && (
                    <span className="ml-1.5 text-[var(--kb-pitch)] font-medium">Referee</span>
                  )}
                </span>
                <span className="text-[var(--kb-muted)] tabular-nums">
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <p className="m-0 mt-0.5 text-[13px] leading-snug text-[var(--kb-ink)] break-words">
                {m.text}
              </p>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="border-t border-[var(--kb-rule)] px-4 py-2.5 space-y-1.5 bg-[var(--kb-surface)]">
        {error && (
          <p role="alert" className="m-0 text-[12px] font-medium text-[var(--kb-wicket)]">
            {error}
          </p>
        )}
        {user ? (
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={280}
              placeholder="Say something about the match…"
              aria-label="Chat message"
              className="min-h-[44px] flex-1 rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-paper)] px-3 text-[13.5px] text-[var(--kb-ink)] placeholder:text-[var(--kb-muted)]"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send message"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[4px] bg-[var(--kb-pitch)] px-3 text-[var(--kb-pitch-ink)] hover:bg-[var(--kb-pitch-hover)] disabled:opacity-45 transition-colors"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="min-h-[44px] w-full rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-paper)] text-[13px] font-semibold text-[var(--kb-pitch)] hover:bg-[var(--kb-pitch-soft)] transition-colors"
          >
            Sign in to join fan chat
          </button>
        )}
      </form>
    </div>
  );
}
