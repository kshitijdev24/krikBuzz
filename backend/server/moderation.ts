import type { LlmProvider, ModerationVerdict } from './llm.ts';

// Local deterministic blocklist covering English, Hinglish (Latin), and Hindi (Devanagari).
// Kept concise, focused on clear abuse, harassment, slurs, and spam.
const ENGLISH_PATTERNS: RegExp[] = [
  /\b(?:fuck|fucker|fucking|motherfucker|shit|bullshit|bastard|bitch|asshole|dickhead|cunt|slut|whore|rape|kill\s+yourself|kys)\b/i,
  /\b(?:f\W*u\W*c\W*k|b\W*i\W*t\W*c\W*h|a\W*s\W*s\W*h\W*o\W*l\W*e)\b/i,
  /\b(?:free\s+bet|guaranteed\s+fix|match\s+fixing\s+tips|telegram\s+channel\s+tips|whatsapp\s+betting)\b/i,
];

const HINGLISH_PATTERNS: RegExp[] = [
  /\b(?:bc|mc|bkl|mkc|bhenchod|behenchod|madarchod|chutiya|chutiye|harami|haramzada|kamina|kamine|gandu|lauda|loda|lund|bhosdike|bsdk|randi|saale\s+kutte|suar\s+ki\s+aulad|gaand)\b/i,
  /\b(?:b\W*h\W*e\W*n\W*c\W*h\W*o\W*d|m\W*a\W*d\W*a\W*r\W*c\W*h\W*o\W*d|c\W*h\W*u\W*t\W*i\W*y\W*a|b\W*h\W*o\W*s\W*d\W*i\W*k\W*e)\b/i,
];

const DEVANAGARI_TERMS: string[] = [
  'मादरचोद',
  'भेनचोद',
  'बहनचोद',
  'चूतिया',
  'चूतिये',
  'भोसड़ीके',
  'भोसडीके',
  'हरामी',
  'हरामजादा',
  'कमीना',
  'गांडू',
  'गांड',
  'लौड़ा',
  'रंडी',
  'सुअर की औलाद',
];

function normalizeForModeration(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // strip zero-width obfuscation chars
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/\s+/g, ' ')
    .trim();
}

export function runLocalModerationFilter(text: string): ModerationVerdict {
  const normalized = normalizeForModeration(text);
  const rawLower = text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '');

  for (const term of DEVANAGARI_TERMS) {
    if (rawLower.includes(term)) {
      return {
        allowed: false,
        reason: 'Message blocked: please keep chat respectful and free of abusive language.',
      };
    }
  }

  for (const re of ENGLISH_PATTERNS) {
    if (re.test(normalized) || re.test(rawLower)) {
      return {
        allowed: false,
        reason: 'Message blocked: please keep chat respectful and free of abusive or spam content.',
      };
    }
  }

  for (const re of HINGLISH_PATTERNS) {
    if (re.test(normalized) || re.test(rawLower)) {
      return {
        allowed: false,
        reason: 'Message blocked: please keep chat respectful and free of abusive language.',
      };
    }
  }

  return { allowed: true };
}

export async function moderateChatMessage(
  text: string,
  llm: LlmProvider,
): Promise<{ allowed: boolean; reason?: string; layer: 'local' | 'llm' | 'llm_fallback' }> {
  // Layer 1: fast local filter (English, Hinglish, Devanagari)
  const local = runLocalModerationFilter(text);
  if (!local.allowed) {
    return { allowed: false, reason: local.reason, layer: 'local' };
  }

  // Layer 2: LLM classifier with strict JSON reply and short timeout
  if (llm.isLive || llm.name === 'fake') {
    try {
      const verdict = await llm.classifyModeration(text);
      if (!verdict.allowed) {
        return {
          allowed: false,
          reason:
            verdict.reason && verdict.reason.length <= 140
              ? `Message blocked: ${verdict.reason}`
              : 'Message blocked by chat moderation.',
          layer: 'llm',
        };
      }
      return { allowed: true, layer: 'llm' };
    } catch (err) {
      console.warn('[moderation] LLM unavailable, relying on local filter:', (err as Error).message);
      return { allowed: true, layer: 'llm_fallback' };
    }
  }

  return { allowed: true, layer: 'local' };
}
