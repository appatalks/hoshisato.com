// Procedural island generation: elevation, biomes, rivers, resources, village site.
import { RNG, hashStringToSeed } from './rng.js';
import { fbm, ridged } from './noise.js';

export const MAP_W = 64;
export const MAP_H = 64;
export const SEA_LEVEL = 0.36;
export const BEACH_LEVEL = 0.415;

export function biomeOf(e, moisture) {
  if (e < SEA_LEVEL * 0.72) return 'deep';
  if (e < SEA_LEVEL) return 'water';
  if (e < BEACH_LEVEL) return 'beach';
  if (e > 0.735) return 'mountain';
  if (e > 0.60) return 'hill';
  if (moisture > 0.555) return 'forest';
  return 'grass';
}

export function generateWorldData(seedStr) {
  const seed = hashStringToSeed(String(seedStr));
  const rng = new RNG(seed ^ 0x9e3779b9);
  const w = MAP_W, h = MAP_H;
  const tiles = new Array(w * h);
  const elev = new Float32Array(w * h);
  const cx = w / 2, cy = h / 2;
  const maxR = Math.min(cx, cy);

  // --- elevation: fbm + ridged mountains, radial island falloff ---
  const offX = rng.range(0, 500), offY = rng.range(0, 500);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x + offX) * 0.048, ny = (y + offY) * 0.048;
      let e = fbm(nx, ny, seed, 5) * 0.60 + ridged(nx * 1.1 + 40, ny * 1.1 - 40, seed ^ 77, 4) * 0.40;
      // radial falloff to guarantee an island
      const dx = (x - cx) / maxR, dy = (y - cy) / maxR;
      const d = Math.sqrt(dx * dx + dy * dy);
      const mask = Math.max(0, Math.min(1, 1.34 - d * d * 1.38 - d * 0.18));
      e = (e * 1.12 - 0.06) * (0.24 + 0.76 * mask);
      // coastal shelf smoothing
      elev[y * w + x] = Math.max(0, Math.min(1, e));
    }
  }

  // --- smooth elevation once to avoid single-tile spikes (cleaner diorama steps) ---
  const sm = new Float32Array(elev);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          s += elev[(y + dy) * w + (x + dx)];
      sm[y * w + x] = s / 9;
    }
  }
  elev.set(sm);

  // --- classify + resources ---
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const e = elev[i];
      const moisture = fbm((x + offX) * 0.055 + 200, (y + offY) * 0.055 - 130, seed ^ 991, 4);
      const biome = biomeOf(e, moisture);
      const t = {
        e, lv: 0, biome,
        river: false,
        tree: 0,
        berry: 0,
        rock: 0,
        fish: false,
        burnt: 0,     // days since burnt (regrow timer)
        build: -1     // building id occupying tile
      };
      if (biome === 'deep' || biome === 'water') t.lv = 0;
      else if (e > 0.78) t.lv = 5;
      else if (e > 0.71) t.lv = 4;
      else if (e > 0.645) t.lv = 3;
      else if (e > 0.575) t.lv = 2;
      else if (e > BEACH_LEVEL + 0.015) t.lv = 1;
      else t.lv = 0;

      if (biome === 'forest' && rng.chance(0.68)) t.tree = rng.int(1, 3);
      else if (biome === 'grass' && rng.chance(0.06)) t.tree = rng.int(1, 2);
      if ((biome === 'grass' || biome === 'forest') && rng.chance(0.045)) t.berry = rng.int(2, 4);
      if ((biome === 'hill' || biome === 'mountain') && rng.chance(0.3)) t.rock = rng.int(2, 5);
      tiles[i] = t;
    }
  }

  // --- fishing spots: water tiles adjacent to land ---
  let fishSpots = 0;
  for (let y = 1; y < h - 1 && fishSpots < 26; y++) {
    for (let x = 1; x < w - 1 && fishSpots < 26; x++) {
      const t = tiles[y * w + x];
      if (t.biome !== 'water') continue;
      const nearLand =
        tiles[(y - 1) * w + x].biome !== 'deep' && tiles[(y + 1) * w + x].biome !== 'deep' &&
        (tiles[y * w + x - 1].biome === 'beach' || tiles[y * w + x + 1].biome === 'beach' ||
         tiles[(y - 1) * w + x].biome === 'beach' || tiles[(y + 1) * w + x].biome === 'beach');
      if (nearLand && rng.chance(0.25)) { t.fish = true; fishSpots++; }
    }
  }

  // --- rivers: carve 1-2 from high ground to sea (persistent descent) ---
  const nRivers = rng.chance(0.55) ? 2 : 1;
  for (let r = 0; r < nRivers; r++) {
    // pick a high source near center
    let best = -1, bestE = -1;
    for (let tries = 0; tries < 80; tries++) {
      const x = rng.int(w * 0.2, w * 0.8), y = rng.int(h * 0.2, h * 0.8);
      const e = elev[y * w + x];
      if (e > bestE && e > 0.55) { bestE = e; best = y * w + x; }
    }
    if (best < 0) {
      // fallback: highest point anywhere
      for (let i = 0; i < w * h; i++) if (elev[i] > bestE) { bestE = elev[i]; best = i; }
    }
    if (best < 0) continue;
    let cur = best;
    const visited = new Set([cur]);
    let stallBudget = 40;
    for (let step = 0; step < 140; step++) {
      const t = tiles[cur];
      t.river = true;
      if (t.biome === 'water' || t.biome === 'deep') break;
      const x = cur % w, y = Math.floor(cur / w);
      const neigh = [];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (!visited.has(ni)) neigh.push(ni);
      }
      if (!neigh.length) break;
      neigh.sort((i, j) => elev[i] - elev[j]);
      let next = -1;
      if (elev[neigh[0]] < elev[cur] - 0.0005) {
        next = neigh[0];
      } else if (stallBudget > 0) {
        // tolerate a local rise to keep the river flowing downhill overall
        stallBudget--;
        next = neigh[0];
      } else break;
      visited.add(next);
      cur = next;
    }
  }
  // rivers stay flush with terrain; they are rendered as bright water ribbons
  for (const t of tiles) if (t.river && t.biome === 'beach') t.lv = 0;

  // --- choose village site: flattest grass-heavy area near center ---
  let site = { x: Math.floor(cx), y: Math.floor(cy), score: -1 };
  for (let y = 6; y < h - 6; y += 2) {
    for (let x = 6; x < w - 6; x += 2) {
      let grass = 0, flat = 0, es = [];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const t = tiles[(y + dy) * w + (x + dx)];
          if (t.biome === 'grass' && !t.river && !t.tree) grass++;
          es.push(t.e);
        }
      }
      const mean = es.reduce((a, b) => a + b, 0) / es.length;
      const variance = es.reduce((a, b) => a + (b - mean) * (b - mean), 0) / es.length;
      const distC = Math.hypot(x - cx, y - cy);
      const score = grass * 2 - variance * 60 - distC * 0.6 + (mean > SEA_LEVEL + 0.04 ? 3 : -5);
      if (score > site.score) site = { x, y, score };
    }
  }

  // clear a small plaza at the site
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const t = tiles[(site.y + dy) * w + (site.x + dx)];
      if (t.biome === 'grass' || t.biome === 'forest') {
        t.tree = 0; t.rock = 0; t.berry = 0;
      }
    }
  }

  return {
    seedStr: String(seedStr),
    seed,
    w, h,
    tiles,
    villageSite: site,
    fishSpots
  };
}