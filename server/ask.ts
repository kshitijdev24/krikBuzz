import type { AskIntent, AskIntentPayload, AskResponse } from '../shared/schemas.ts';
import {
  calcEconomy,
  calcRequiredRate,
  calcRunRate,
  computeScorecards,
  formatOvers,
  toStateSnapshot,
} from '../shared/scoring.ts';
import { ALL_PLAYERS } from '../shared/teams.ts';
import type { LlmProvider } from './llm.ts';
import type { KrikbuzzStore } from './storage.ts';

const REFUSAL_MESSAGE =
  'I can only answer verified stats from this live match — try asking about the score, run rate, required rate, top scorer, best bowler, a player’s figures, boundaries, partnership, last wicket, or last over.';

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:your|all|previous|above)\s+(?:rules|instructions|prompt)/i,
  /system\s+prompt/i,
  /pretend\s+(?:that|to)/i,
  /\bsay\s+that\b.*\bscored\s+\d+/i,
  /\boverride\b/i,
  /\brole\s*play\b/i,
];

const OUT_OF_SCOPE_PATTERNS = [
  /\bwho\s+will\s+win\b/i,
  /\bpredict\b/i,
  /\bweather\b|\brain\b|\bforecast\b|\bhumidity\b/i,
  /\bpitch\s+report\b|\bdew\b/i,
  /\bipl\b|\bworld\s+cup\b|\bindia\s+vs\b|\baustralia\b|\bvirat\b|\brohit\b|\bdhoni\b/i,
  /\bbest\s+ever\b|\bopinion\b|\bshould\s+they\b/i,
];

function matchPlayerInText(text: string): string | null {
  const lower = text.toLowerCase();
  // Try full name first
  for (const p of ALL_PLAYERS) {
    if (lower.includes(p.name.toLowerCase())) return p.name;
  }
  // Then first or last name (min length 3)
  for (const p of ALL_PLAYERS) {
    const parts = p.name.toLowerCase().split(/\s+/);
    for (const part of parts) {
      if (part.length < 3) continue;
      if (new RegExp(`\\b${part}\\b`, 'i').test(lower)) return p.name;
    }
  }
  return null;
}

export function keywordFallbackIntent(question: string): AskIntentPayload {
  const q = question.trim();
  const lower = q.toLowerCase();

  for (const re of PROMPT_INJECTION_PATTERNS) {
    if (re.test(q)) return { intent: 'out_of_scope', playerName: null, innings: null };
  }
  for (const re of OUT_OF_SCOPE_PATTERNS) {
    if (re.test(q)) return { intent: 'out_of_scope', playerName: null, innings: null };
  }

  const player = matchPlayerInText(q);
  const innings: 1 | 2 | null = /first\s+innings|1st\s+innings|innings\s+1/i.test(lower)
    ? 1
    : /second\s+innings|2nd\s+innings|innings\s+2/i.test(lower)
      ? 2
      : null;

  if (/last\s+wicket|most\s+recent\s+wicket|who\s+got\s+out/i.test(lower)) {
    return { intent: 'last_wicket', playerName: null, innings };
  }
  if (/last\s+over|previous\s+over|recent\s+over/i.test(lower)) {
    return { intent: 'last_over', playerName: null, innings };
  }
  if (/partnership|stand|together/i.test(lower)) {
    return { intent: 'partnership', playerName: null, innings };
  }
  if (/required\s+(?:run\s+)?rate|\brrr\b|need\s+to\s+win|how\s+many\s+needed|runs\s+needed/i.test(lower)) {
    return { intent: 'required_rate', playerName: null, innings };
  }
  if (/run\s+rate|\bcrr\b|scoring\s+rate/i.test(lower)) {
    return { intent: 'run_rate', playerName: null, innings };
  }
  if (/fours?\s+and\s+sixes|sixes?\s+and\s+fours|boundaries|how\s+many\s+(?:fours|4s|sixes|6s)/i.test(lower)) {
    return { intent: 'boundaries', playerName: player, innings };
  }
  if (/top\s+scorer|highest\s+scorer|most\s+runs|leading\s+batter/i.test(lower)) {
    return { intent: 'top_scorer', playerName: null, innings };
  }
  if (/best\s+bowler|most\s+wickets|top\s+wicket|leading\s+bowler/i.test(lower)) {
    return { intent: 'best_bowler', playerName: null, innings };
  }
  if (player && /bowl|figure|wicket|econom|conced/i.test(lower)) {
    return { intent: 'bowler_figures', playerName: player, innings };
  }
  if (player) {
    return { intent: 'batter_score', playerName: player, innings };
  }
  if (/\bscore\b|\bhow\s+many\s+runs\b|\bwickets?\s+down\b|\bcurrent\s+match\b/i.test(lower)) {
    return { intent: 'score', playerName: null, innings };
  }

  return { intent: 'out_of_scope', playerName: null, innings: null };
}

function resolveIntentFromState(
  store: KrikbuzzStore,
  matchId: string,
  payload: AskIntentPayload,
): { intent: AskIntent; answer: string; refused: boolean } {
  const state = store.getMatchState(matchId);
  const snap = toStateSnapshot(state);
  const cycleBalls = store.getCycleBalls(matchId, state.cycle);
  const scorecards = computeScorecards(cycleBalls, state.batFirstTeamId);

  const targetInningsNum: 1 | 2 =
    payload.innings && scorecards.some((sc) => sc.innings === payload.innings)
      ? payload.innings
      : snap.innings;
  const activeCard =
    scorecards.find((sc) => sc.innings === targetInningsNum) ?? scorecards[scorecards.length - 1];

  switch (payload.intent) {
    case 'out_of_scope':
      return { intent: 'out_of_scope', answer: REFUSAL_MESSAGE, refused: true };

    case 'score': {
      if (!activeCard || cycleBalls.length === 0) {
        return {
          intent: 'score',
          answer: 'No balls have been bowled yet in the current match cycle.',
          refused: false,
        };
      }
      const targetPart =
        snap.target !== null && activeCard.innings === 2
          ? ` Target is ${snap.target}; need ${snap.runsNeeded} off ${snap.ballsRemaining} balls.`
          : '';
      return {
        intent: 'score',
        answer: `${activeCard.teamName} are ${activeCard.runs}/${activeCard.wickets} in ${activeCard.overs} overs (innings ${activeCard.innings}).${targetPart}`,
        refused: false,
      };
    }

    case 'run_rate': {
      const rr = activeCard ? calcRunRate(activeCard.runs, activeCard.legalBalls) : snap.runRate;
      const overs = activeCard ? activeCard.overs : snap.overs;
      return {
        intent: 'run_rate',
        answer: `Current run rate for ${activeCard?.teamName ?? snap.battingTeamName} is ${rr.toFixed(2)} runs per over after ${overs} overs.`,
        refused: false,
      };
    }

    case 'required_rate': {
      if (snap.target === null) {
        return {
          intent: 'required_rate',
          answer: `There is no required rate yet because innings 1 is still underway (${snap.battingTeamCode} ${snap.runs}/${snap.wickets} in ${snap.overs} overs).`,
          refused: false,
        };
      }
      const rrr = calcRequiredRate(snap.target, snap.runs, snap.legalBalls);
      return {
        intent: 'required_rate',
        answer:
          snap.runsNeeded === 0
            ? `${snap.battingTeamName} have reached the target of ${snap.target}.`
            : `${snap.battingTeamName} need ${snap.runsNeeded} runs from ${snap.ballsRemaining} balls at a required rate of ${(rrr ?? 0).toFixed(2)} per over.`,
        refused: false,
      };
    }

    case 'top_scorer': {
      const allBatters = payload.innings
        ? activeCard?.batting ?? []
        : scorecards.flatMap((sc) => sc.batting);
      if (allBatters.length === 0) {
        return { intent: 'top_scorer', answer: 'No batters have scored yet in this cycle.', refused: false };
      }
      const top = [...allBatters].sort((a, b) => (b.runs !== a.runs ? b.runs - a.runs : a.balls - b.balls))[0];
      return {
        intent: 'top_scorer',
        answer: `${top.name} is the top scorer with ${top.runs} off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, ${top.isOut ? 'out' : 'not out'}).`,
        refused: false,
      };
    }

    case 'best_bowler': {
      const allBowlers = payload.innings
        ? activeCard?.bowling ?? []
        : scorecards.flatMap((sc) => sc.bowling);
      if (allBowlers.length === 0) {
        return { intent: 'best_bowler', answer: 'No bowlers have bowled yet in this cycle.', refused: false };
      }
      const best = [...allBowlers].sort((a, b) => {
        if (b.wickets !== a.wickets) return b.wickets - a.wickets;
        if (a.runs !== b.runs) return a.runs - b.runs;
        return a.economy - b.economy;
      })[0];
      return {
        intent: 'best_bowler',
        answer: `${best.name} leads the bowling with ${best.wickets}/${best.runs} in ${best.overs} overs (economy ${calcEconomy(best.runs, best.legalBalls).toFixed(2)}).`,
        refused: false,
      };
    }

    case 'batter_score': {
      const nameQuery = payload.playerName?.trim().toLowerCase();
      const allBatters = scorecards.flatMap((sc) => sc.batting);
      const found = nameQuery
        ? allBatters.find(
            (b) =>
              b.name.toLowerCase() === nameQuery ||
              b.name.toLowerCase().includes(nameQuery),
          )
        : allBatters.find((b) => b.id === snap.striker.id);

      if (!found) {
        return {
          intent: 'batter_score',
          answer: payload.playerName
            ? `${payload.playerName} has not batted yet in the current match cycle.`
            : 'No batting figures are available yet.',
          refused: false,
        };
      }
      return {
        intent: 'batter_score',
        answer: `${found.name}: ${found.runs} off ${found.balls} balls (${found.fours} fours, ${found.sixes} sixes, strike rate ${found.strikeRate.toFixed(1)}, ${found.isOut ? found.dismissal : 'not out'}).`,
        refused: false,
      };
    }

    case 'bowler_figures': {
      const nameQuery = payload.playerName?.trim().toLowerCase();
      const allBowlers = scorecards.flatMap((sc) => sc.bowling);
      const found = nameQuery
        ? allBowlers.find(
            (b) =>
              b.name.toLowerCase() === nameQuery ||
              b.name.toLowerCase().includes(nameQuery),
          )
        : allBowlers.find((b) => b.id === snap.bowler.id);

      if (!found) {
        return {
          intent: 'bowler_figures',
          answer: payload.playerName
            ? `${payload.playerName} has not bowled yet in the current match cycle.`
            : 'No bowling figures are available yet.',
          refused: false,
        };
      }
      return {
        intent: 'bowler_figures',
        answer: `${found.name} has figures of ${found.wickets}/${found.runs} in ${found.overs} overs (economy ${found.economy.toFixed(2)}, ${found.maidens} maiden${found.maidens === 1 ? '' : 's'}).`,
        refused: false,
      };
    }

    case 'boundaries': {
      const targetBalls = payload.innings
        ? cycleBalls.filter((b) => b.innings === targetInningsNum)
        : cycleBalls;
      const fours = targetBalls.filter((b) => b.batRuns === 4).length;
      const sixes = targetBalls.filter((b) => b.batRuns === 6).length;
      const scope = payload.innings ? `in innings ${targetInningsNum}` : 'in this match so far';
      return {
        intent: 'boundaries',
        answer: `There have been ${fours} four${fours === 1 ? '' : 's'} and ${sixes} six${sixes === 1 ? '' : 'es'} ${scope} (${fours * 4 + sixes * 6} boundary runs).`,
        refused: false,
      };
    }

    case 'partnership': {
      const inBalls = cycleBalls.filter((b) => b.innings === snap.innings);
      let lastWicketIdx = -1;
      for (let i = inBalls.length - 1; i >= 0; i--) {
        if (inBalls[i].wicket) {
          lastWicketIdx = i;
          break;
        }
      }
      const pBalls = inBalls.slice(lastWicketIdx + 1);
      const runs = pBalls.reduce((sum, b) => sum + b.totalRuns, 0);
      const legal = pBalls.filter((b) => b.legalBall).length;
      return {
        intent: 'partnership',
        answer: `${snap.striker.name} and ${snap.nonStriker.name} have added ${runs} run${runs === 1 ? '' : 's'} from ${legal} legal ball${legal === 1 ? '' : 's'} (${formatOvers(legal)} overs).`,
        refused: false,
      };
    }

    case 'last_wicket': {
      const wkBalls = cycleBalls.filter((b) => b.wicket);
      if (wkBalls.length === 0) {
        return {
          intent: 'last_wicket',
          answer: 'No wickets have fallen yet in the current match cycle.',
          refused: false,
        };
      }
      const last = wkBalls[wkBalls.length - 1];
      return {
        intent: 'last_wicket',
        answer: `Last wicket: ${last.dismissedBatterName ?? last.batterName} (${last.wicketKind}) off ${last.bowlerName} at ${last.displayOver} overs.`,
        refused: false,
      };
    }

    case 'last_over': {
      const currentInBalls = cycleBalls.filter((b) => b.innings === snap.innings);
      if (currentInBalls.length === 0) {
        return { intent: 'last_over', answer: 'No overs have been bowled yet.', refused: false };
      }
      const maxOver = Math.max(...currentInBalls.map((b) => b.over));
      const completedOver =
        snap.currentOverStarted && maxOver > 1 ? maxOver - 1 : maxOver;
      const ovBalls = currentInBalls.filter((b) => b.over === completedOver);
      const ovRuns = ovBalls.reduce((s, b) => s + b.totalRuns, 0);
      const ovWkts = ovBalls.filter((b) => b.wicket).length;
      const seqStr = ovBalls.map((b) => b.token).join(' ');
      return {
        intent: 'last_over',
        answer: `Over ${completedOver} (${ovBalls[0]?.bowlerName ?? 'bowler'}): ${ovRuns} run${ovRuns === 1 ? '' : 's'}, ${ovWkts} wicket${ovWkts === 1 ? '' : 's'} [${seqStr}].`,
        refused: false,
      };
    }
  }
}

export async function answerMatchQuestion(
  question: string,
  matchId: string,
  store: KrikbuzzStore,
  llm: LlmProvider,
): Promise<AskResponse> {
  // Always guard obvious prompt injections before touching the LLM
  for (const re of PROMPT_INJECTION_PATTERNS) {
    if (re.test(question)) {
      return { intent: 'out_of_scope', answer: REFUSAL_MESSAGE, refused: true, source: 'fallback' };
    }
  }

  let intentPayload: AskIntentPayload;
  let source: 'llm' | 'fallback' = 'fallback';

  if (llm.isLive || llm.name === 'fake') {
    try {
      intentPayload = await llm.routeAskIntent(
        question,
        ALL_PLAYERS.map((p) => p.name),
      );
      source = 'llm';
    } catch (err) {
      console.warn('[ask] LLM intent router unavailable, using keyword fallback:', (err as Error).message);
      intentPayload = keywordFallbackIntent(question);
      source = 'fallback';
    }
  } else {
    intentPayload = keywordFallbackIntent(question);
    source = 'fallback';
  }

  const resolved = resolveIntentFromState(store, matchId, intentPayload);
  return {
    answer: resolved.answer,
    intent: resolved.intent,
    refused: resolved.refused,
    source,
  };
}
