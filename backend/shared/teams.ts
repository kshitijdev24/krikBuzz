import type { Team } from './schemas.ts';

export const VENUE_NAME = 'Deccan Park Oval';
export const MATCH_ID_DEMO = 'demo';

export const MONSOON_XI: Team = {
  id: 'monsoon-xi',
  code: 'MON',
  name: 'Monsoon XI',
  shortName: 'Monsoon',
  city: 'Pune',
  accentHex: '#0E5C3F',
  players: [
    { id: 'mon-arjun', name: 'Arjun Nair', shortName: 'A. Nair', role: 'batter', batHand: 'RHB' },
    { id: 'mon-dev', name: 'Dev Malhotra', shortName: 'D. Malhotra', role: 'batter', batHand: 'LHB' },
    { id: 'mon-rohan', name: 'Rohan Kulkarni', shortName: 'R. Kulkarni', role: 'batter', batHand: 'RHB' },
    { id: 'mon-kabir', name: 'Kabir Deshmukh', shortName: 'K. Deshmukh', role: 'keeper', batHand: 'RHB' },
    { id: 'mon-sameer', name: 'Sameer Joshi', shortName: 'S. Joshi', role: 'allrounder', batHand: 'LHB', bowlStyle: 'RM' },
    { id: 'mon-vikram', name: 'Vikram Iyer', shortName: 'V. Iyer', role: 'allrounder', batHand: 'RHB', bowlStyle: 'OB' },
    { id: 'mon-tanmay', name: 'Tanmay Rao', shortName: 'T. Rao', role: 'batter', batHand: 'LHB' },
    { id: 'mon-pranav', name: 'Pranav Shetty', shortName: 'P. Shetty', role: 'bowler', batHand: 'RHB', bowlStyle: 'SLA' },
    { id: 'mon-aarav', name: 'Aarav Menon', shortName: 'A. Menon', role: 'bowler', batHand: 'RHB', bowlStyle: 'LS' },
    { id: 'mon-nikhil', name: 'Nikhil Verma', shortName: 'N. Verma', role: 'bowler', batHand: 'RHB', bowlStyle: 'RMF' },
    { id: 'mon-siddharth', name: 'Siddharth Bose', shortName: 'S. Bose', role: 'bowler', batHand: 'RHB', bowlStyle: 'RF' },
  ],
  bowlerOrder: ['mon-siddharth', 'mon-nikhil', 'mon-aarav', 'mon-pranav', 'mon-vikram', 'mon-sameer'],
};

export const TIDAL_SURGE: Team = {
  id: 'tidal-surge',
  code: 'TID',
  name: 'Tidal Surge',
  shortName: 'Tidal',
  city: 'Kochi',
  accentHex: '#1F5FBF',
  players: [
    { id: 'tid-harsh', name: 'Harsh Pillai', shortName: 'H. Pillai', role: 'batter', batHand: 'RHB' },
    { id: 'tid-zain', name: 'Zain Qureshi', shortName: 'Z. Qureshi', role: 'batter', batHand: 'LHB' },
    { id: 'tid-aditya', name: 'Aditya Chatterjee', shortName: 'A. Chatterjee', role: 'batter', batHand: 'RHB' },
    { id: 'tid-raghav', name: 'Raghav Bhatia', shortName: 'R. Bhatia', role: 'keeper', batHand: 'RHB' },
    { id: 'tid-karanvir', name: 'Karanvir Gill', shortName: 'K. Gill', role: 'allrounder', batHand: 'LHB', bowlStyle: 'RM' },
    { id: 'tid-deepak', name: 'Deepak Krishnan', shortName: 'D. Krishnan', role: 'batter', batHand: 'RHB' },
    { id: 'tid-mehtaab', name: 'Mehtaab Singh', shortName: 'M. Singh', role: 'allrounder', batHand: 'LHB', bowlStyle: 'OB' },
    { id: 'tid-yashwant', name: 'Yashwant Reddy', shortName: 'Y. Reddy', role: 'bowler', batHand: 'RHB', bowlStyle: 'RF' },
    { id: 'tid-farhan', name: 'Farhan Siddiqui', shortName: 'F. Siddiqui', role: 'bowler', batHand: 'RHB', bowlStyle: 'RMF' },
    { id: 'tid-subhash', name: 'Subhash Ghosh', shortName: 'S. Ghosh', role: 'bowler', batHand: 'RHB', bowlStyle: 'SLA' },
    { id: 'tid-chetan', name: 'Chetan Hegde', shortName: 'C. Hegde', role: 'bowler', batHand: 'RHB', bowlStyle: 'LS' },
  ],
  bowlerOrder: ['tid-yashwant', 'tid-farhan', 'tid-subhash', 'tid-chetan', 'tid-karanvir', 'tid-mehtaab'],
};

export const TEAMS_BY_ID: Record<string, Team> = {
  [MONSOON_XI.id]: MONSOON_XI,
  [TIDAL_SURGE.id]: TIDAL_SURGE,
};

export const ALL_PLAYERS = [...MONSOON_XI.players, ...TIDAL_SURGE.players];

export function findPlayerById(id: string) {
  return ALL_PLAYERS.find((p) => p.id === id) ?? null;
}

export function getInningsTeams(innings: 1 | 2, batFirstTeamId: string): { batting: Team; bowling: Team } {
  const first = batFirstTeamId === MONSOON_XI.id ? MONSOON_XI : TIDAL_SURGE;
  const second = first.id === MONSOON_XI.id ? TIDAL_SURGE : MONSOON_XI;
  return innings === 1 ? { batting: first, bowling: second } : { batting: second, bowling: first };
}
