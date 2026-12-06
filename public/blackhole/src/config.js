// VOXEL SINGULARITY — central simulation configuration & shared constants.
// All physics values are in "sim units" (1 unit ≈ 1 voxel-block side) and are
// scientifically *inspired* approximations, not exact relativistic values.

export const S = {
  // Black hole properties
  mass: 4.0,          // sim-solar masses (arbitrary units)
  spin: 0.5,          // 0..1 (approximate frame dragging)
  lens: 1.0,          // gravitational lensing strength 0..2
  accretion: 1.0,     // accretion rate 0..2 (disk brightness / jet power)
  temp: 0.55,         // disk temperature 0..1 (color distribution)
  tidal: 1.0,         // tidal force multiplier 0..3
  speed: 1.0,         // simulation time multiplier 0..10

  // Spawning
  spawnDist: 45,      // distance of spawned planets from the singularity
  spawnVel: 1.0,      // initial velocity as a fraction of circular velocity
  planetSize: 4,      // planet radius in blocks

  // Toggles
  showDisk: true,
  showLens: true,
  showTrails: true,
  showAsteroids: true,
  showStars: true,
  showJets: true,
  tidalDestruction: true,
  showOrbits: false,
  bloom: true,        // dynamic lighting + bloom
  gravity: true,
  debug: false,

  paused: false,
  graphics: 'high',   // 'low' | 'medium' | 'high'
  cameraMode: 'fly',  // 'fly' | 'orbit' | 'cinematic' | 'follow'
};

// Event-horizon (Schwarzschild) radius in sim units. Approximation: linear in mass.
export function rsOf(mass) { return 1.5 * mass; }
// Gravitational parameter GM in sim units. Chosen so that circular orbits look right.
export function gmOf(mass) { return 60 * mass; }

export const QUALITY = {
  low: {
    pixelRatio: 0.75, diskCount: 3000, debrisCap: 1200, starCount: 2500,
    bloomStrength: 0.45, beltSize: 220, maxBodies: 8,
  },
  medium: {
    pixelRatio: 1.0, diskCount: 8000, debrisCap: 3000, starCount: 4500,
    bloomStrength: 0.65, beltSize: 380, maxBodies: 14,
  },
  high: {
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2), diskCount: 15000,
    debrisCap: 6000, starCount: 7000, bloomStrength: 0.85, beltSize: 550,
    maxBodies: 24,
  },
};

export function Q() { return QUALITY[S.graphics]; }

// Presets: partial configs applied to S (and re-synced to the UI).
export const PRESETS = {
  'Stellar Black Hole': {
    mass: 1.5, spin: 0.4, lens: 1.2, accretion: 1.2, temp: 0.75, tidal: 2.5, speed: 1,
    showDisk: true, showJets: true, tidalDestruction: true, showTrails: true,
  },
  'Supermassive Black Hole': {
    mass: 12, spin: 0.85, lens: 1.6, accretion: 1.5, temp: 0.35, tidal: 0.8, speed: 1,
    showDisk: true, showJets: true, tidalDestruction: true, showTrails: true, showOrbits: true,
  },
  'Quiet Singularity': {
    mass: 4, spin: 0.2, lens: 0.8, accretion: 0.15, temp: 0.5, tidal: 1.0, speed: 1,
    showDisk: true, showJets: false, tidalDestruction: false, showTrails: false, showOrbits: false,
  },
  'Cosmic Catastrophe': {
    mass: 6, spin: 0.9, lens: 1.8, accretion: 2.0, temp: 0.65, tidal: 3.0, speed: 2,
    showDisk: true, showJets: true, tidalDestruction: true, showTrails: true, showOrbits: true,
    // extra action: spawn chaos (handled by main.js)
    _catastrophe: true,
  },
  'Custom Laboratory': {
    mass: 4, spin: 0.5, lens: 1.0, accretion: 1.0, temp: 0.55, tidal: 1.0, speed: 1,
    showDisk: true, showJets: true, tidalDestruction: true, showTrails: true,
    showOrbits: false, gravity: true,
  },
};

export function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  for (const k of Object.keys(p)) {
    if (k === '_catastrophe') continue;
    if (k in S) S[k] = p[k];
  }
  return p;
}