import { useEffect, useState, type FormEvent } from 'react';
import { Mic, MicOff, X } from 'lucide-react';
import type { AskResponse } from '@backend/shared/schemas.ts';
import { ApiError } from '../api.ts';

interface AskSheetProps {
  open: boolean;
  onClose: () => void;
  onAsk: (question: string) => Promise<AskResponse>;
}

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'Who is the best bowler?',
  'What is the current run rate?',
  'How many fours and sixes?',
  'What happened in the last over?',
  'What is the current partnership?',
];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export function AskSheet({ open, onClose, onAsk }: AskSheetProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<{ q: string; res: AskResponse }[]>([]);
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    setVoiceSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submitQuestion = async (raw: string) => {
    const q = raw.trim();
    if (!q || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await onAsk(q);
      setHistory((prev) => [{ q, res }, ...prev].slice(0, 6));
      setQuestion('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not check match stats.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const startVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setListening(true);
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setQuestion(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 lg:items-center lg:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ask-sheet-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[540px] max-h-[82vh] flex flex-col rounded-t-[8px] lg:rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--kb-rule)] px-4 py-3">
          <div>
            <h2 id="ask-sheet-title" className="font-display text-xl font-bold text-[var(--kb-ink)] m-0 leading-none">
              Ask the match
            </h2>
            <p className="m-0 mt-1 text-[12px] text-[var(--kb-muted)]">
              Verified stats from the live scorebook only.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Ask the match"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[4px] text-[var(--kb-muted)] hover:bg-[var(--kb-surface-alt)] hover:text-[var(--kb-ink)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_QUESTIONS.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => void submitQuestion(sample)}
                disabled={loading}
                className="min-h-[34px] rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-paper)] px-2.5 py-1 text-[12px] text-[var(--kb-ink)] hover:border-[var(--kb-pitch)] hover:bg-[var(--kb-pitch-soft)] transition-colors"
              >
                {sample}
              </button>
            ))}
          </div>

          {error && (
            <p role="alert" className="m-0 text-[12.5px] font-medium text-[var(--kb-wicket)]">
              {error}
            </p>
          )}

          <div className="divide-y divide-[var(--kb-rule)]">
            {history.map((item, idx) => (
              <div key={idx} className="py-2.5 space-y-1">
                <p className="m-0 text-[12px] font-medium text-[var(--kb-muted)]">
                  Q: {item.q}
                </p>
                <p
                  className={`m-0 text-[13.5px] leading-snug ${
                    item.res.refused ? 'text-[var(--kb-muted)]' : 'text-[var(--kb-ink)] font-medium'
                  }`}
                >
                  {item.res.answer}
                </p>
                <p className="m-0 text-[11px] text-[var(--kb-muted)]">
                  {item.res.refused ? 'Out of scope' : `Verified stat · ${item.res.intent.replace('_', ' ')}`}
                </p>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="border-t border-[var(--kb-rule)] p-3 flex items-center gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={240}
            placeholder="Ask score, top scorer, bowler figures…"
            aria-label="Ask a question about the live match"
            className="min-h-[44px] flex-1 rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-paper)] px-3 text-[13.5px] text-[var(--kb-ink)] placeholder:text-[var(--kb-muted)]"
          />
          {voiceSupported && (
            <button
              type="button"
              onClick={startVoice}
              aria-label={listening ? 'Listening' : 'Speak question'}
              className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[4px] border transition-colors ${
                listening
                  ? 'border-[var(--kb-wicket)] bg-[var(--kb-wicket-soft)] text-[var(--kb-wicket)]'
                  : 'border-[var(--kb-rule)] bg-[var(--kb-paper)] text-[var(--kb-muted)] hover:text-[var(--kb-ink)]'
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
            </button>
          )}
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="min-h-[44px] rounded-[4px] bg-[var(--kb-pitch)] px-4 text-[13px] font-semibold text-[var(--kb-pitch-ink)] hover:bg-[var(--kb-pitch-hover)] disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            {loading ? 'Checking…' : 'Ask'}
          </button>
        </form>
      </div>
    </div>
  );
}
