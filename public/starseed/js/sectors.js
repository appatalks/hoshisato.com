// STARSEED sector definitions — the five charter acts + anomaly epilogue.
// Each sector is one ActRaiser-style "act stage": a seeded zone, a threat,
// and a timed objective with win/lose wired back to outpost metrics.
export const SECTORS = [
  {
    id: 'beach', act: 1, name: 'Hero Beach', icon: '🏖️',
    subtitle: 'Defend the landing zone',
    objective: 'defend', seedSuffix: 'beach', radius: 13,
    props: ['driftwood', 'rock'],
    palette: { mix: '#ffd9a0', amt: 0.16 },
    threat: 'raider', duration: 120,
    desc: 'Raider skiffs sweep the landing bar at dawn. Hold the beacon while the colony shuttle clears atmosphere.'
  },
  {
    id: 'forest', act: 2, name: 'Crystal Forests', icon: '💠',
    subtitle: 'Purge the drifter nests',
    objective: 'purge', seedSuffix: 'forest', radius: 13,
    props: ['shard', 'rock'],
    palette: { mix: '#0e3a2c', amt: 0.30 },
    threat: 'drifter', nests: 3, duration: 180,
    desc: 'Void-Drifters bleed from the anomaly into the groves and nest in the crystal. Burn the nests before the light goes out.'
  },
  {
    id: 'ash', act: 3, name: 'Ashlands & Deltas', icon: '🌋',
    subtitle: 'Hold the firebreak',
    objective: 'hold', seedSuffix: 'ash', radius: 13,
    props: ['deadtree', 'rock'],
    palette: { mix: '#5a3626', amt: 0.40 },
    threat: 'beast', duration: 150,
    desc: 'Fire season drives the herds across the break. Hold the line while the valley farmers evacuate upstream.'
  },
  {
    id: 'mines', act: 4, name: 'Highland Mines', icon: '⛏️',
    subtitle: 'Escort the convoy',
    objective: 'escort', seedSuffix: 'mines', radius: 14,
    props: ['rock', 'driftwood'],
    palette: { mix: '#474d57', amt: 0.35 },
    threat: 'raider', duration: 170,
    desc: 'Ore convoys crawl the highland roads under raider observation. Walk them to the shaft mouth — every survivor counts.'
  },
  {
    id: 'reef', act: 5, name: 'Shallows & Reef Isles', icon: '🌊',
    subtitle: 'Raise the beacon chain',
    objective: 'build', seedSuffix: 'reef', radius: 14,
    props: ['coral', 'rock'],
    palette: { mix: '#0d4752', amt: 0.30 },
    threat: 'reef', duration: 180,
    desc: 'Storm season floods the channel isles. Raise three storm beacons on the marked rocks before the surge takes them.'
  },
  {
    id: 'core', act: 6, name: 'The Anomaly Core', icon: '🌌',
    subtitle: 'Close the rift',
    objective: 'purge', seedSuffix: 'core', radius: 12,
    props: ['riftshard', 'shard'],
    palette: { mix: '#241645', amt: 0.45 },
    threat: 'core', nests: 4, duration: 240,
    desc: 'The rift breathes at the heart of the anomaly. Close every node. The charter verdict — and the colony’s future — waits on this.'
  }
];

// Federation inspection deadlines (world day) per act index.
export const INSPECTION_DAYS = [14, 26, 38, 50, 62, 76];

export function sectorById(id) {
  return SECTORS.find(s => s.id === id) || null;
}

// Threat archetypes: distinct silhouettes, speeds, hp, damage, colours.
export const THREATS = {
  raider:  { name: 'Raider',        hp: 26,  speed: 2.6, dmg: 9,  color: '#c96a4a', glow: '#ff9a6a', ranged: true },
  drifter: { name: 'Void-Drifter',  hp: 34,  speed: 2.0, dmg: 12, color: '#7a5fc9', glow: '#b79cff', ranged: false },
  beast:   { name: 'Ash Herd Beast',hp: 46,  speed: 2.9, dmg: 14, color: '#8a6a4a', glow: '#ffb46a', ranged: false },
  reef:    { name: 'Reef Predator', hp: 30,  speed: 2.3, dmg: 11, color: '#3a8a8f', glow: '#7ae8e0', ranged: false },
  core:    { name: 'Rift Node',     hp: 60,  speed: 1.4, dmg: 16, color: '#4a4a8f', glow: '#9a9aff', ranged: true }
};
