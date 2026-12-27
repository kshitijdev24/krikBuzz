import type { DeliveryInput } from './scoring.ts';
import type { ExtraType, WicketKind } from './schemas.ts';
import { MONSOON_XI, TIDAL_SURGE } from './teams.ts';

/**
 * Deterministic seeded PRNG (Mulberry32) so match scripts are reproducible
 * across loops, allowing commentary hash caching across cycles.
 */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MatchScriptMeta {
  index: number;
  name: string;
  seed: number;
  batFirstTeamId: string;
}

export const MATCH_SCRIPTS: MatchScriptMeta[] = [
  { index: 0, name: 'Deccan Evening Thriller', seed: 20260401, batFirstTeamId: MONSOON_XI.id },
  { index: 1, name: 'Coastal Surge Chase', seed: 20260512, batFirstTeamId: TIDAL_SURGE.id },
  { index: 2, name: 'Floodlight Classic', seed: 20260623, batFirstTeamId: MONSOON_XI.id },
];

export function getScriptForCycle(cycle: number): MatchScriptMeta {
  return MATCH_SCRIPTS[Math.abs(cycle - 1) % MATCH_SCRIPTS.length];
}

export function pickScriptDelivery(
  scriptSeed: number,
  innings: 1 | 2,
  deliveryIndexInInnings: number,
  overNumber: number,
  wicketsDown: number,
  bowlingFielders: string[],
): DeliveryInput {
  const rng = mulberry32(scriptSeed + innings * 10000 + deliveryIndexInInnings * 37);
  const r = rng();

  const fielderName = bowlingFielders[Math.floor(rng() * bowlingFielders.length)] ?? 'Mid-off';

  // Phase aggression: powerplay (1-6), middle (7-15), death (16-20)
  const isPowerplay = overNumber <= 6;
  const isDeath = overNumber >= 16;

  // Extras (~7% frequency: wides, noballs, byes, legbyes)
  if (r < 0.032) {
    const extraRuns = rng() < 0.14 ? 2 : 1;
    return { batRuns: 0, extraType: 'wide', extraRuns, wicket: false };
  }
  if (r < 0.044) {
    const batRuns = rng() < 0.35 ? 4 : rng() < 0.55 ? 1 : 0;
    return { batRuns, extraType: 'noball', extraRuns: 1, wicket: false };
  }
  if (r < 0.056) {
    const extraRuns = rng() < 0.3 ? 2 : 1;
    return { batRuns: 0, extraType: 'legbye', extraRuns, wicket: false };
  }
  if (r < 0.064) {
    const extraRuns = rng() < 0.25 ? 2 : 1;
    return { batRuns: 0, extraType: 'bye', extraRuns, wicket: false };
  }

  // Wicket probability tuned for exciting T20 totals (~155–188)
  const wicketThreshold =
    wicketsDown >= 8 ? 0.105 : isDeath ? 0.125 : isPowerplay ? 0.10 : 0.108;

  if (r < wicketThreshold) {
    const wkRoll = rng();
    let wicketKind: WicketKind = 'caught';
    if (wkRoll < 0.5) wicketKind = 'caught';
    else if (wkRoll < 0.7) wicketKind = 'bowled';
    else if (wkRoll < 0.83) wicketKind = 'lbw';
    else if (wkRoll < 0.94) wicketKind = 'runout';
    else wicketKind = 'stumped';

    const dismissedRole = wicketKind === 'runout' && rng() < 0.35 ? 'nonStriker' : 'striker';
    return {
      batRuns: 0,
      extraType: 'none' as ExtraType,
      extraRuns: 0,
      wicket: true,
      wicketKind,
      dismissedRole,
      fielderName,
    };
  }

  // Runs distribution
  const runRoll = rng();
  if (isDeath) {
    if (runRoll < 0.18) return { batRuns: 6, extraType: 'none', extraRuns: 0, wicket: false };
    if (runRoll < 0.40) return { batRuns: 4, extraType: 'none', extraRuns: 0, wicket: false };
    if (runRoll < 0.54) return { batRuns: 2, extraType: 'none', extraRuns: 0, wicket: false };
    if (runRoll < 0.80) return { batRuns: 1, extraType: 'none', extraRuns: 0, wicket: false };
    if (runRoll < 0.83) return { batRuns: 3, extraType: 'none', extraRuns: 0, wicket: false };
    return { batRuns: 0, extraType: 'none', extraRuns: 0, wicket: false };
  }

  if (isPowerplay) {
    if (runRoll < 0.10) return { batRuns: 6, extraType: 'none', extraRuns: 0, wicket: false };
    if (runRoll < 0.33) return { batRuns: 4, extraType: 'none', extraRuns: 0, wicket: false };
    if (runRoll < 0.44) return { batRuns: 2, extraType: 'none', extraRuns: 0, wicket: false };
    if (runRoll < 0.71) return { batRuns: 1, extraType: 'none', extraRuns: 0, wicket: false };
    return { batRuns: 0, extraType: 'none', extraRuns: 0, wicket: false };
  }

  // Middle overs
  if (runRoll < 0.08) return { batRuns: 6, extraType: 'none', extraRuns: 0, wicket: false };
  if (runRoll < 0.22) return { batRuns: 4, extraType: 'none', extraRuns: 0, wicket: false };
  if (runRoll < 0.34) return { batRuns: 2, extraType: 'none', extraRuns: 0, wicket: false };
  if (runRoll < 0.73) return { batRuns: 1, extraType: 'none', extraRuns: 0, wicket: false };
  if (runRoll < 0.76) return { batRuns: 3, extraType: 'none', extraRuns: 0, wicket: false };
  return { batRuns: 0, extraType: 'none', extraRuns: 0, wicket: false };
}
