// STARSEED story missions: a sequential charter campaign.
// Each mission carries a brief (shown as a cutscene), verifiable goals,
// a debrief line and an Authority reward. Completion is checked by the
// game loop; progress lives in world.progress.missions.
export const MISSIONS = [
  {
    id: 'first-light',
    title: 'First Light',
    brief: [
      'The colony ship is gone. What remains is a charter, twenty-two souls,',
      'and one voice they trust: yours, Commander.',
      'Grow them to twenty-four. Give them food that outlives the season.'
    ],
    goals: [
      { label: 'Grow the colony to 24 colonists', check: g => g.world.npcs.filter(n => n.alive).length >= 24 },
      { label: 'Raise 2 hydroponics bays', check: g => g.world.buildings.filter(b => b.type === 'farm' && b.built >= 1).length >= 2 }
    ],
    debrief: 'Twenty-four voices, and the bays hold green through winter. The charter begins as paper; it ends as people.',
    reward: 15
  },
  {
    id: 'open-roads',
    title: 'Open Roads',
    brief: [
      'A colony that cannot move is a colony that cannot survive.',
      'Pave the ground between homes and work. Raise a beacon,',
      'so the Federation — and whatever watches — can find us.'
    ],
    goals: [
      { label: 'Pave 6 road tiles', check: g => g.world.buildings.filter(b => b.type === 'road' && b.built >= 1).length >= 6 },
      { label: 'Raise a subspace beacon', check: g => g.world.buildings.some(b => b.type === 'shrine' && b.built >= 1) }
    ],
    debrief: 'Roads underfoot, a beacon in the sky. The outpost is no longer a camp — it is a place.',
    reward: 15
  },
  {
    id: 'stand-watch',
    title: 'Stand Watch',
    brief: [
      'Raider skiffs ride the morning thermals over Hero Beach.',
      'Descend, Commander. Hold the beacon until the shuttle clears.',
      'They will remember who stood on the sand.'
    ],
    goals: [
      { label: 'Complete the Hero Beach sector action', check: g => g.world.progress.cleared.includes('beach') }
    ],
    debrief: 'The shuttle cleared under your beacon. The colonists talk of the sand and the light and your name.',
    reward: 20
  },
  {
    id: 'groves',
    title: 'Voices of the Groves',
    brief: [
      'The crystal forests sing at night — and something answers.',
      'Void-Drifters nest in the groves. Purge them.',
      'The colony’s faith, and food, depend on the light staying clean.'
    ],
    goals: [
      { label: 'Complete the Crystal Forests sector action', check: g => g.world.progress.cleared.includes('forest') }
    ],
    debrief: 'The groves sing clean again. Faith rises; the seers say the anomaly remembers your face.',
    reward: 20
  },
  {
    id: 'charter',
    title: 'The Charter',
    brief: [
      'Federation inspectors will come by stardate’s end.',
      'Population, morale, faith — they score all of it.',
      'Pass, and the charter holds. Fail twice, and it lapses.'
    ],
    goals: [
      { label: 'Pass a Federation inspection', check: g => (g.world.progress.passes || 0) >= 1 }
    ],
    debrief: 'The inspector signs without comment — the highest praise Starfleet knows.',
    reward: 25
  },
  {
    id: 'rift',
    title: 'Close the Rift',
    brief: [
      'The anomaly breathes at the heart of the core.',
      'Every node you burn closes a little of it.',
      'After this, Commander — there is no coming back from verdicts.'
    ],
    goals: [
      { label: 'Complete the Anomaly Core sector action', check: g => g.world.progress.cleared.includes('core') }
    ],
    debrief: 'The rift closes behind you like an eye. The charter holds — or it does not. Either way: you held it.',
    reward: 40
  }
];

export function missionById(id) {
  return MISSIONS.find(m => m.id === id) || null;
}
