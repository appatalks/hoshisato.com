// STARSEED sector-action engine — the ActRaiser "act mode", Star Trek form.
// Voxel side-scrolling platformer: the ground is a grid of destructible
// cells (grass / soil / rock / crystal / water). Phaser fire chips terrain,
// explosions crater it, and collision is only ever real solid cells — no
// artificial walls. Sato descends, runs, jumps and burns through each act's
// timed objective while threats press in.
import { World } from './world.js';
import { THREATS } from './sectors.js';

const CELL = { AIR: 0, GRASS: 1, SOIL: 2, ROCK: 3, CRYSTAL: 4, WATER: 5 };
const CELL_PX = 42;          // one voxel square in pixels — close view

// per-biome ground + sky palettes: each act has its own rock and light
const BIOMES = {
  beach:  { top: '#e8d9a0', soil: '#c9b078', rock: '#a08858', crys: '#7ef0d4', water: '#2e93b0', sky0: '#0a2c38', sky1: '#155f74', amb: '#ffd9a0' },
  forest: { top: '#3f8f4f', soil: '#5d4630', rock: '#4a3c30', crys: '#7ef0d4', water: '#1f7a8c', sky0: '#06231c', sky1: '#0e3a2c', amb: '#8ee08a' },
  ash:    { top: '#6a5a50', soil: '#4a3c34', rock: '#3a3028', crys: '#ff9a6a', water: '#5a6a72', sky0: '#20100c', sky1: '#3a2018', amb: '#ff9a6a' },
  mines:  { top: '#7a8494', soil: '#5a6270', rock: '#454d5c', crys: '#9ab8ff', water: '#3a6a7a', sky0: '#10141c', sky1: '#232a36', amb: '#9ab8ff' },
  reef:   { top: '#d9c9a0', soil: '#8a7a5a', rock: '#5a6a68', crys: '#7ef0d4', water: '#1f8ca0', sky0: '#062730', sky1: '#0d4752', amb: '#7ef0d4' },
  core:   { top: '#5a3a6a', soil: '#402a4c', rock: '#2e1e3a', crys: '#c96aff', water: '#4a2a6a', sky0: '#160a24', sky1: '#241645', amb: '#c96aff' }
};
const LEVEL_W = 150;
const LEVEL_H = 26;
const GRAV = 34;
const JUMP_V = 11.5;
const RUN_SPEED = 7;
const PHASER_RANGE = 9;
const PHASER_DMG = 13;
const PHASER_CD = 0.18;

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

export class SectorAction {
  constructor(game, sector) {
    this.game = game;
    this.sector = sector;
    this.world = new World(`${game.seedStr}-sector-${sector.seedSuffix}`);
    this.world.zonePalette = sector.palette || null;
    this.biome = BIOMES[sector.seedSuffix] || BIOMES.beach;
    this.time = 0;
    this.left = sector.duration;
    this.over = null;
    this.beams = [];
    this.particles = [];
    this.keys = new Set();
    this.face = 1;

    this._genVoxels();
    this.player = {
      x: 6.5, y: this.surfaceTop(6), vy: 0, onGround: true,
      hp: 120, maxHp: 120, fireCd: 0, hurtCd: 0, lastHurt: -99, walk: 0
    };
    this.camX = this.player.x;

    this.enemies = [];
    this.nextEnemyId = 1;
    this.waveTimer = 1.2;
    this.waveIndex = 0;
    this.loot = [];
    this.pods = [];
    this.buffs = { over: 0, swift: 0, shield: 0 };
    this.shards = 0;
    this.podTimer = 20;
    this.beamCd = 0;
    this.beamFx = 0;
    this.popFrom = null;
    this.popT = 0;

    this._setupObjective();

    game.renderer.combatDraw = (ctx) => this._draw(ctx);
    game.renderer.combatHud = () => this._syncHud();
  }

  // ---------- voxel generation ----------
  _genVoxels() {
    const rng = mulberry((this.world.data.seed ^ 0x51de) >>> 0);
    const grid = [];
    for (let x = 0; x < LEVEL_W; x++) grid.push(new Array(LEVEL_H).fill(CELL.AIR));

    // heightfield: steps, shelves, plateaus
    const heights = new Array(LEVEL_W).fill(8);
    let h = 8, plateau = 0;
    for (let x = 0; x < LEVEL_W; x++) {
      if (plateau > 0) { plateau--; heights[x] = h; continue; }
      if (rng() < 0.3) {
        h += rng() < 0.5 ? -1 : 1;
        if (rng() < 0.35) plateau = 2 + Math.floor(rng() * 4);
      }
      heights[x] = Math.max(4, Math.min(14, h));
    }
    // gaps: water channels (never walkable; destructible bed stays)
    this.gapCols = [];
    for (let x = 18; x < LEVEL_W - 20; x++) {
      if (rng() < 0.05 && this.gapCols.every(g => Math.abs(g[0] - x) > 7)) {
        const len = 2 + Math.floor(rng() * 3);
        for (let i = 0; i < len; i++) heights[x + i] = -1;
        this.gapCols.push([x, x + len - 1]);
        x += len;
      }
    }

    const crystalAct = ['forest', 'reef', 'core'].includes(this.sector.seedSuffix);
    for (let x = 0; x < LEVEL_W; x++) {
      const hgt = heights[x];
      for (let y = 0; y < LEVEL_H; y++) {
        if (hgt < 0) {
          // chasm: one rock row at the bottom, water above it, open air over
          grid[x][y] = y === 0 ? CELL.ROCK : (y <= 4 ? CELL.WATER : CELL.AIR);
          continue;
        }
        if (y >= hgt) continue;                       // above surface: air
        if (y >= hgt - 1) grid[x][y] = CELL.GRASS;
        else if (y >= hgt - 4) grid[x][y] = CELL.SOIL;
        else grid[x][y] = CELL.ROCK;
      }
    }
    // crystal pockets in the weird sectors
    if (crystalAct) {
      for (let i = 0; i < 26; i++) {
        const x = 6 + Math.floor(rng() * (LEVEL_W - 12));
        const y = 2 + Math.floor(rng() * 6);
        for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) {
          const gx = x + dx, gy = y + dy;
          if (gx < LEVEL_W && gy < LEVEL_H && grid[gx][gy] === CELL.ROCK) grid[gx][gy] = CELL.CRYSTAL;
        }
      }
    }
    // floating voxel islands
    this.platforms = [];
    for (let x = 14; x < LEVEL_W - 16; x++) {
      if (rng() < 0.05 && heights[x] > 0) {
        const len = 3 + Math.floor(rng() * 3);
        const py = Math.max(4, heights[x] + 4);
        this.platforms.push({ x0: x, x1: x + len - 1, y: py });
        for (let i = 0; i < len; i++) {
          if (grid[x + i] && grid[x + i][py] === CELL.AIR) {
            grid[x + i][py] = CELL.GRASS;
            if (grid[x + i][py + 1] === CELL.AIR) grid[x + i][py + 1] = CELL.SOIL;
          }
        }
        x += len;
      }
    }
    this.grid = grid;
    this.heights = heights;
  }

  cellAt(x, y) {
    const gx = Math.floor(x), gy = Math.floor(y);
    // NaN-safe: NaN comparisons are always false, so invert the guard
    if (!(gx >= 0 && gx < LEVEL_W && gy >= 0 && gy < LEVEL_H)) return CELL.AIR;
    return this.grid[gx][gy];
  }
  solid(x, y) {
    const c = this.cellAt(x, y);
    return c === CELL.GRASS || c === CELL.SOIL || c === CELL.ROCK || c === CELL.CRYSTAL;
  }
  setCell(x, y, c) {
    const gx = Math.floor(x), gy = Math.floor(y);
    if (gx < 0 || gx >= LEVEL_W || gy < 0 || gy >= LEVEL_H) return;
    this.grid[gx][gy] = c;
  }
  // top solid surface of a column (y in cell units), or -1 over water
  surfaceTop(x) {
    const gx = Math.max(0, Math.min(LEVEL_W - 1, Math.floor(x)));
    for (let y = LEVEL_H - 1; y >= 0; y--) {
      if (this.solid(gx, y)) return y + 1;
    }
    return -1;
  }
  groundAt(x) {
    const t = this.surfaceTop(x);
    return t < 0 ? -1 : t - 1;
  }

  // ---------- objective setup ----------
  _setupObjective() {
    const s = this.sector;
    this.objective = { type: s.objective, done: 0, need: 0, label: '' };
    if (s.objective === 'defend') {
      const bx = LEVEL_W - 18;
      this.beacon = { x: bx, y: this.surfaceTop(bx), hp: 160, maxHp: 160 };
      this.objective.label = 'Hold the beacon until the shuttle clears';
    } else if (s.objective === 'purge') {
      this.nests = [];
      const n = s.nests || 3;
      for (let i = 0; i < n; i++) {
        const x = 30 + Math.floor((i + 0.7) * (LEVEL_W - 60) / n);
        this.nests.push({ x, y: this.surfaceTop(x), hp: 70, maxHp: 70 });
      }
      this.objective.need = this.nests.length;
      this.objective.label = `Burn the threat nests (${this.objective.need})`;
    } else if (s.objective === 'hold') {
      this.objective.label = 'Hold the line until the valley is clear';
    } else if (s.objective === 'escort') {
      this.escorts = [];
      for (let i = 0; i < 2; i++) {
        const x = 4 + i * 1.5;
        this.escorts.push({ x, y: this.surfaceTop(x), hp: 90, maxHp: 90, alive: true, done: false });
      }
      this.exitX = LEVEL_W - 10;
      this.objective.need = this.escorts.length;
      this.objective.label = 'Walk the survivors to the extraction point';
    } else if (s.objective === 'build') {
      this.markers = [];
      for (let i = 0; i < 3; i++) {
        const x = 34 + i * 34;
        this.markers.push({ x, y: this.surfaceTop(x), progress: 0, raised: false });
      }
      this.objective.need = this.markers.length;
      this.objective.label = 'Raise storm beacons on the marked rocks';
    }
  }

  // ---------- simulation ----------
  update(dt) {
    if (this.over) return;
    this.time += dt;
    this.left = Math.max(0, this.left - dt);
    this.player.fireCd = Math.max(0, this.player.fireCd - dt);
    this.player.hurtCd = Math.max(0, this.player.hurtCd - dt);
    if (this.time - this.player.lastHurt > 4 && this.player.hp < this.player.maxHp) {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 3 * dt);
    }

    if (!isFinite(this.player.x) || !isFinite(this.player.y)) {
      this.player.x = 6.5; this.player.y = this.surfaceTop(6); this.player.vy = 0;
    }
    // hard safety net: if still buried after a moment, lift to the surface
    const topNow = this.surfaceTop(this.player.x);
    if (topNow > 0 && this.player.y < topNow - 0.6 && this.cellAt(this.player.x, this.player.y + 0.5) !== CELL.WATER) {
      this._sunkRun = (this._sunkRun || 0) + 1;
      if (this._sunkRun > 8) {
        this._pop(this.player.y);
        this.player.y = topNow; this.player.vy = 0;
        this._burst(this.player.x, topNow + 0.5, '#d8ecee');
      }
    } else {
      this._sunkRun = 0;
    }
    if (this.beamCd > 0) this.beamCd = Math.max(0, this.beamCd - dt);
    if (this.beamFx > 0) this.beamFx = Math.max(0, this.beamFx - dt);
    if (this.popT > 0) this.popT = Math.max(0, this.popT - dt);
    if (this.beamState) {
      // materialization freeze: physics paused, beam FX running
      this.beamState.t -= dt;
      if (this.beamState.t <= 0) {
        if (this.beamState.phase === 'out') {
          this.player.x = this.beamState.tx;
          this.player.y = this.surfaceTop(this.beamState.tx);
          this.player.vy = 0;
          this.player.hurtCd = Math.max(this.player.hurtCd, 0.5);
          this.beamFx = 0.5;
          this.beamState = { phase: 'in', t: 0.3 };
          this.game.audio.transporterIn();
        } else {
          this.beamState = null;
        }
      }
    } else {
      this._movePlayer(dt);
    }
    this._spawnWaves(dt);
    this._updateEnemies(dt);
    this._updateObjective(dt);
    this._updateFx(dt);

    const target = this.player.x + this.face * 5;
    this.camX += (target - this.camX) * Math.min(1, dt * 5);
    this.camX = Math.max(4, Math.min(LEVEL_W - 4, this.camX));

    if (this.left <= 0 && !this.over) {
      this._finish(this._objectiveComplete() ? 'win' : 'lose');
    }
  }

  _bodyBlocks(nx, ny) {
    // does an AABB (0.7 x 1.6) at nx,ny intersect a solid cell?
    for (const ox of [-0.3, 0, 0.3]) {
      for (const oy of [0.2, 0.9, 1.5]) {
        if (this.solid(nx + ox, ny + oy)) return true;
      }
    }
    return false;
  }

  _movePlayer(dt) {
    const k = this.keys;
    const p = this.player;
    let dx = 0;
    if (k.has('a') || k.has('arrowleft')) dx -= 1;
    if (k.has('d') || k.has('arrowright')) dx += 1;
    if (dx) {
      p.face = dx;
      const spd = RUN_SPEED * (this.buffs.swift > 0 ? 1.4 : 1);
      const nx = Math.max(1, Math.min(LEVEL_W - 1, p.x + dx * spd * dt));
      if (!this._bodyBlocks(nx, p.y)) {
        p.x = nx;
        if (p.onGround && Math.random() < dt * 6) this._dust(p.x, p.y);
      } else if (p.onGround) {
        // corner assist: hop onto a 1-cell ledge instead of sticking to it
        const t = this.surfaceTop(nx);
        if (t > p.y && t - p.y <= 1.05 && !this._bodyBlocks(nx, t + 0.02)) {
          this._pop(p.y);
          p.x = nx; p.y = t;
        }
      }
      p.walk += dt * 10;
    }
    const inWaterNow = this.cellAt(p.x, p.y + 0.5) === CELL.WATER || this.cellAt(p.x, p.y + 1.0) === CELL.WATER;
    const wantJump = k.has('w') || k.has('arrowup') || k.has(' ');
    if (inWaterNow) {
      // swim: buoyancy lifts toward the surface, jump strokes upward
      p.vy = Math.min(p.vy + 22 * dt, 3.5);
      if (wantJump) p.vy = 9;
      this.swimT = (this.swimT || 0) + dt;
      if (this.swimT > 5) { this.swimT = 3; this._hurtPlayer(4); }
      p.onGround = false;
      // climb out over a ledge at the chasm edge
      if (dx && p.onGround !== true) {
        const t = this.surfaceTop(p.x + p.face * 0.6);
        if (t > 0 && t - p.y <= 2.6 && !this._bodyBlocks(p.x + p.face * 0.6, t + 0.02)) {
          this._pop(p.y);
          p.x = p.x + p.face * 0.6; p.y = t; this.swimT = 0;
        }
      }
    } else {
      this.swimT = 0;
      if (wantJump && p.onGround) {
        p.vy = JUMP_V;
        p.onGround = false;
      }
    }
    // vertical: move then resolve against cells
    p.vy -= GRAV * dt;
    p.vy = Math.max(-30, p.vy);
    const ny = p.y + p.vy * dt;
    if (p.vy <= 0) {
      // falling: land on the highest solid cell under the body span.
      // Swept: also catch any solid row crossed between old and new y, so
      // no speed or seam can tunnel through a floor.
      let land = null;
      for (const ox of [-0.3, 0, 0.3]) {
        const bx = p.x + ox;
        const t = this.surfaceTop(bx);
        if (t > 0 && p.y >= t - 0.05 && ny < t) land = land === null ? t : Math.max(land, t);
        const hi = Math.floor(p.y), lo = Math.floor(ny);
        for (let cy = Math.max(0, lo); cy <= Math.min(LEVEL_H - 1, hi); cy++) {
          if (this.solid(bx, cy) && p.y >= cy + 1 - 0.05 && cy + 1 > (land || -99)) {
            if (ny < cy + 1) land = Math.max(land === null ? -99 : land, cy + 1);
          }
        }
      }
      if (land !== null) {
        if (p.vy < -9) { this._dust(p.x, land); this.game.audio.uiClick(); }
        p.y = land; p.vy = 0; p.onGround = true;
      } else {
        p.y = ny;
        p.onGround = false;
      }
    } else {
      // rising: head-bump against solids
      let blocked = false;
      for (const ox of [-0.3, 0, 0.3]) {
        if (this.solid(p.x + ox, ny + 1.6)) blocked = true;
      }
      if (blocked) p.vy = 0; else p.y = ny;
    }
    // void fallback (water is swimmable now, not a pit)
    if (p.y < -1) {
      this._hurtPlayer(6);
      let x = Math.max(1, Math.floor(p.x) - 1);
      while (x > 1 && this.surfaceTop(x) < 0) x--;
      p.x = x + 0.5; p.y = this.surfaceTop(x); p.vy = 0;
    }
  }

  fire() {
    if (this.over || this.player.fireCd > 0) return;
    const p = this.player;
    p.fireCd = PHASER_CD;
    if (this.buffs.over > 0) p.fireCd = PHASER_CD * 0.6;
    let dmg = PHASER_DMG * (this.buffs.over > 0 ? 2 : 1);
    let best = null, bestD = PHASER_RANGE;
    const consider = (e) => {
      const dx = (e.x - p.x) * p.face;
      if (dx < 0 || dx > PHASER_RANGE) return;
      const ey = e.y !== undefined ? e.y : this.surfaceTop(e.x);
      if (Math.abs(ey - p.y) > 2.2) return;
      if (dx < bestD) { best = e; bestD = dx; }
    };
    for (const e of this.enemies) if (e.hp > 0) consider(e);
    for (const n of this.nests || []) if (n.hp > 0) consider(n);
    const y1 = p.y + 0.9;
    if (best) {
      best.hp -= dmg;
      this.beams.push({ x1: p.x, y1, x2: best.x, y2: (best.y !== undefined ? best.y : this.surfaceTop(best.x)) + 0.8, life: 0.12, hit: true });
      this._burst(best.x, (best.y !== undefined ? best.y : this.surfaceTop(best.x)) + 0.6, '#ff9a6a');
      if (best.hp <= 0) this._onDown(best);
    } else {
      // chip the terrain: destructible voxels
      const tx = p.x + p.face * Math.min(PHASER_RANGE, 3.5);
      this.beams.push({ x1: p.x, y1, x2: tx, y2: y1, life: 0.1, hit: false });
      this._chip(tx, y1, 1);
    }
    this.game.audio.phaser();
  }

  // remove voxels in a radius (deterministic-ish, keeps the bed)
  _chip(cx, cy, radius) {
    const r = Math.ceil(radius);
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (dx * dx + dy * dy > radius * radius + 0.2) continue;
        const gx = Math.floor(cx) + dx, gy = Math.floor(cy) + dy;
        const c = this.cellAt(gx, gy);
        if (c === CELL.GRASS || c === CELL.SOIL || c === CELL.ROCK || c === CELL.CRYSTAL) {
          this.setCell(gx, gy, CELL.AIR);
          if (Math.random() < 0.3) {
            this.particles.push({
              x: gx + 0.5, y: gy + 0.5, vx: (Math.random() - 0.5) * 4, vy: Math.random() * 4,
              life: 0.6, age: 0, color: c === CELL.CRYSTAL ? '#7ef0d4' : c === CELL.GRASS ? '#7ec87e' : '#8a6a48'
            });
          }
        }
      }
    }
  }

  _onDown(e) {
    if (this.nests && this.nests.includes(e)) {
      this.objective.done++;
      this._chip(e.x, (e.y || this.surfaceTop(e.x)) + 1, 2.2);   // crater the nest
      this._burst(e.x, (e.y || 0) + 0.8, '#c96aff');
      this.game.audio.boom();
    } else {
      this._chip(e.x, (e.y || 0) + 1, 1.2);
      this._burst(e.x, (e.y || 0) + 0.8, '#7ef0d4');
      // loot drop
      if (Math.random() < 0.65) {
        const roll = Math.random();
        const type = roll < 0.5 ? 'ration' : roll < 0.8 ? 'shard' : 'crystal';
        this.loot.push({ x: e.x, y: this.surfaceTop(e.x) + 0.6, type, bob: Math.random() * 6 });
      }
    }
  }

  _collect(l) {
    if (l.type === 'ration') {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 18);
      this.game.audio.blessChime();
      this.game.ui.toast('Recovered a ration pack — +18 hull integrity.', 'ok');
    } else if (l.type === 'shard') {
      this.shards++;
      this.game.audio.uiSelect();
      this.game.ui.toast('Tritanium shard banked for the outpost.', 'ok');
    } else if (l.type === 'crystal') {
      this.buffs.over = 8;
      this.game.audio.eventStinger();
      this.game.ui.toast('⚡ Crystal overcharge — phaser doubled for 8s.', 'ok');
    } else if (l.type === 'pod') {
      const roll = Math.random();
      if (roll < 0.34) { this.buffs.shield = 40; this.game.ui.toast('🛡 Deflector field — absorbs 40 damage.', 'ok'); }
      else if (roll < 0.67) { this.buffs.over = 10; this.game.ui.toast('⚡ Overcharge — phaser doubled for 10s.', 'ok'); }
      else { this.buffs.swift = 10; this.game.ui.toast('⏩ Inertia dampers — run speed up for 10s.', 'ok'); }
      this.game.audio.eventStinger();
    }
    this._burst(l.x, l.y, '#e0b060');
  }

  // ease visual position up from an abrupt physics snap (no teleport-feel)
  _pop(fromY) {
    this.popFrom = fromY;
    this.popT = 0.18;
  }

  // Star Trek transporter: beam Sato to a targeted column within range
  beamToScreen(sx) {
    const R = this.game.renderer;
    const rect = R.canvas.getBoundingClientRect();
    const wx = this.camX + (sx - rect.left - R.vw / 2) / CELL_PX;
    this.beamTo(wx);
  }

  beamTo(tx) {
    const p = this.player;
    if (this.over || this.beamState || this.beamCd > 0) return;
    const dx = tx - p.x;
    if (Math.abs(dx) > 14) return;
    let gx = Math.max(1, Math.min(LEVEL_W - 1, Math.floor(tx)));
    if (this.surfaceTop(gx) < 0) {
      // find the nearest solid column within range
      let found = null;
      for (let r = 1; r <= 6; r++) {
        for (const dir of [1, -1]) {
          const c = gx + dir * r;
          if (c >= 1 && c < LEVEL_W && this.surfaceTop(c) > 0 && Math.abs(c - p.x) <= 14) { found = c; break; }
        }
        if (found !== null) break;
      }
      if (found === null) return;
      gx = found;
    }
    this.beamCd = 8;
    this.game.audio.transporterOut();
    this.beamState = { phase: 'out', t: 0.28, tx: gx + 0.5 };
  }

  _dust(x, y) {
    for (let i = 0; i < 3; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 0.6, y: y + 0.1,
        vx: (Math.random() - 0.5) * 2, vy: 0.6 + Math.random(),
        life: 0.35, age: 0, color: 'rgba(220,210,190,0.7)'
      });
    }
  }

  _burst(x, y, color) {
    for (let i = 0; i < 10; i++) {
      this.particles.push({
        x, y, vx: (Math.random() - 0.5) * 6, vy: Math.random() * 5,
        life: 0.5 + Math.random() * 0.4, age: 0, color
      });
    }
  }

  _spawnWaves(dt) {
    // supply pods fall from orbit now and then
    this.podTimer -= dt;
    if (this.podTimer <= 0) {
      this.podTimer = 24 + Math.random() * 10;
      const x = Math.max(3, Math.min(LEVEL_W - 3, this.player.x + (Math.random() - 0.5) * 18));
      const top = this.surfaceTop(x);
      if (top > 0) this.pods.push({ x, y: 22, top, opened: false });
    }
    for (const pod of this.pods) {
      if (pod.opened) continue;
      pod.y -= 6 * dt;
      if (pod.y <= pod.top) { pod.y = pod.top; pod.opened = true; this._burst(pod.x, pod.y + 0.5, '#d8ecee'); }
    }
    this.pods = this.pods.filter(p => !p.opened || p.y > -2);

    this.waveTimer -= dt;
    if (this.waveTimer > 0) return;
    const cap = 4 + Math.floor(this.waveIndex * 1.2);
    if (this.enemies.filter(e => e.hp > 0).length >= cap) { this.waveTimer = 3; return; }
    const count = 1 + Math.min(3, Math.floor(this.waveIndex / 2));
    for (let i = 0; i < count; i++) {
      const side = Math.random() < 0.7 ? -1 : 1;
      const x = Math.max(2, Math.min(LEVEL_W - 2, this.player.x + side * (16 + Math.random() * 6)));
      const top = this.surfaceTop(x);
      if (top < 0) continue;
      const base = THREATS[this.sector.threat];
      this.enemies.push({
        id: this.nextEnemyId++, x, y: top, hp: base.hp, maxHp: base.hp,
        speed: base.speed * 0.85,
        type: this.sector.threat, windup: 0, cd: 0, lunge: 0, face: -side
      });
    }
    this.waveIndex++;
    this.waveTimer = Math.max(5, 9 - this.waveIndex * 0.4);
  }

  _updateEnemies(dt) {
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const base = THREATS[e.type];
      const spd = e.speed || base.speed;
      e.cd = Math.max(0, e.cd - dt);
      let tx = this.player.x;
      e.beaconTarget = false;
      if (this.sector.objective === 'defend' && this.beacon.hp > 0) {
        const db = Math.abs(e.x - this.beacon.x);
        const dpl = Math.abs(e.x - this.player.x);
        if (db < 8 && dpl > 10) { tx = this.beacon.x; e.beaconTarget = true; }
      }
      const dx = tx - e.x;
      const d = Math.abs(dx) || 1;
      e.face = dx >= 0 ? 1 : -1;
      if (e.windup > 0) {
        e.windup -= dt;
        if (e.windup <= 0) e.lunge = 0.35;
        continue;
      }
      if (e.lunge > 0) {
        e.lunge -= dt;
        const nx = e.x + e.face * spd * 2.4 * dt;
        if (!this._bodyBlocks(nx, e.y)) e.x = nx;
      } else if (d > 0.9) {
        const nx = e.x + (dx / d) * spd * dt;
        if (!this._bodyBlocks(nx, e.y)) e.x = nx;
      } else if (e.cd <= 0) {
        e.windup = 0.45; e.cd = 1.4;
      }
      // gravity: enemies fall smoothly when the ground beneath is gone
      const top = this.surfaceTop(e.x);
      if (top > 0) {
        const d = top - e.y;
        if (Math.abs(d) > 0.05) e.y += d * Math.min(1, dt * 12);
      } else {
        e.y += (1 - e.y) * Math.min(1, dt * 8);
      }
      if (Math.abs(e.x - this.player.x) < 0.8 && Math.abs(e.y - this.player.y) < 1.3 && this.player.hurtCd <= 0) {
        this.player.hurtCd = 1.0;
        this._hurtPlayer(base.dmg);
      }
      if (this.beacon && e.beaconTarget && Math.abs(e.x - this.beacon.x) < 1.2 && e.cd <= 0.2) {
        this.beacon.hp -= base.dmg * 0.5;
        e.cd = 1.0;
      }
      for (const es of this.escorts || []) {
        if (!es.alive) continue;
        if (Math.abs(e.x - es.x) < 0.8 && e.cd <= 0.3) {
          es.hp -= base.dmg * 0.6; e.cd = 1.2;
          if (es.hp <= 0) { es.alive = false; this._burst(es.x, es.y + 0.6, '#d8ecee'); }
        }
      }
    }
    this.enemies = this.enemies.filter(e => e.hp > 0);
  }

  _hurtPlayer(dmg) {
    const p = this.player;
    const act = (this.game.world && this.game.world.progress && this.game.world.progress.act) || 1;
    let total = dmg * (0.7 + 0.1 * act);
    if (this.buffs.shield > 0) {
      const absorbed = Math.min(this.buffs.shield, total);
      this.buffs.shield -= absorbed;
      total -= absorbed;
      this._burst(p.x, p.y + 1, '#9ab8ff');
    }
    p.hp -= total;
    p.hurtCd = 1.0;
    p.lastHurt = this.time;
    this._burst(p.x, p.y + 0.8, '#f08a7e');
    this.game.audio.uiError();
    if (p.hp <= 0) this._finish('lose', 'Sato is down — the team extracts her.');
  }

  _updateObjective(dt) {
    const o = this.objective;
    const p = this.player;
    if (this.sector.objective === 'defend') {
      if (this.beacon.hp <= 0) this._finish('lose', 'The beacon falls. The shuttle clears without us.');
    } else if (this.sector.objective === 'purge') {
      if (o.done >= o.need) this._finish('win');
    } else if (this.sector.objective === 'escort') {
      for (const es of this.escorts) {
        if (!es.alive) continue;
        const dx = p.x - es.x;
        if (Math.abs(dx) > 1.2) {
          const nx = es.x + Math.sign(dx) * Math.min(Math.abs(dx) - 1.0, 6.5 * dt);
          if (!this._bodyBlocks(nx, es.y)) es.x = nx;
        }
        const top = this.surfaceTop(es.x);
        es.y = top > 0 ? top : es.y;
        if (Math.abs(es.x - this.exitX) < 2.5) es.done = true;
      }
      o.done = this.escorts.filter(e => e.done).length;
      if (o.done >= o.need) this._finish('win');
      else if (this.escorts.every(e => !e.alive)) this._finish('lose', 'The convoy is lost.');
    } else if (this.sector.objective === 'build') {
      for (const m of this.markers) {
        if (m.raised) continue;
        const near = Math.abs(p.x - m.x) < 1.6 && Math.abs(p.y - m.y) < 1.2;
        if (near && !this.keys.has('shift')) {
          m.progress += dt * 0.45;
          if (m.progress >= 1) {
            m.raised = true; o.done++;
            m.y = this.surfaceTop(m.x);
            this._burst(m.x, m.y + 1, '#7ef0d4');
            this.game.audio.blessChime();
          }
        }
      }
      if (o.done >= o.need) this._finish('win');
    }
  }

  _objectiveComplete() {
    const o = this.objective;
    if (o.type === 'defend') return this.beacon.hp > 0;
    if (o.type === 'hold') return true;
    if (o.type === 'purge') return o.done >= o.need;
    if (o.type === 'escort') return o.done >= o.need;
    if (o.type === 'build') return o.done >= o.need;
    return false;
  }

  _updateFx(dt) {
    for (const k of ['over', 'swift', 'shield']) {
      if (this.buffs[k] > 0 && k !== 'shield') this.buffs[k] = Math.max(0, this.buffs[k] - dt);
    }
    // loot: bob, magnet, collect
    const p = this.player;
    this.loot = this.loot.filter(l => {
      const dx = p.x - l.x;
      if (Math.abs(dx) < 2.2) l.x += Math.sign(dx) * Math.min(Math.abs(dx), 6 * dt);
      if (Math.abs(dx) < 0.8 && Math.abs(p.y - l.y) < 1.4) {
        this._collect(l);
        return false;
      }
      return true;
    });
    // pods open on touch
    for (const pod of this.pods) {
      if (pod.opened && !pod.taken && Math.abs(p.x - pod.x) < 1.2 && Math.abs(p.y - pod.y) < 1.6) {
        pod.taken = true;
        this._collect({ type: 'pod', x: pod.x, y: pod.y });
      }
    }
    this.pods = this.pods.filter(pod => !pod.taken);

    // ambient biome motes: spores, embers, mist, dust
    if (Math.random() < dt * 2.5) {
      const vw = this.game.renderer.vw / CELL_PX;
      this.particles.push({
        x: this.camX + (Math.random() - 0.5) * vw,
        y: 3 + Math.random() * 16,
        vx: (Math.random() - 0.5) * 0.6,
        vy: this.sector.seedSuffix === 'ash' ? 0.9 : 0.25,
        life: 3, age: 0, color: this.biome.amb, grav: 0
      });
    }
    for (const b of this.beams) b.life -= dt;
    this.beams = this.beams.filter(b => b.life > 0);
    for (const q of this.particles) {
      q.age += dt; q.x += q.vx * dt; q.y += q.vy * dt;
      if (q.grav !== 0) q.vy -= 9 * dt;
    }
    this.particles = this.particles.filter(q => q.age < q.life);
  }

  retreat() {
    if (!this.over) this._finish('abort', 'Sato recalls the away team.');
  }

  _finish(result, msg) {
    if (this.over) return;
    this.over = result;
    this.game.renderer.combatDraw = null;
    this.game.renderer.combatHud = null;
    this.game.onSectorResult(this.sector, result, msg, {
      timeUsed: Math.round(this.sector.duration - this.left),
      playerHp: Math.round(this.player.hp),
      shards: this.shards
    });
  }

  // ---------- voxel side-view rendering ----------
  _sx(x) { return (x - this.camX) * CELL_PX + this.game.renderer.vw / 2; }
  _sy(y) { return this.game.renderer.vh * 0.78 - y * CELL_PX; }

  _draw(ctx) {
    const R = this.game.renderer;
    ctx.save();
    ctx.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
    const W = R.vw, H = R.vh;
    const zp = this.world.zonePalette;
    const mix = (c, t, a) => {
      const [r, g, b] = [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
      const [tr, tg, tb] = [parseInt(t.slice(1, 3), 16), parseInt(t.slice(3, 5), 16), parseInt(t.slice(5, 7), 16)];
      return `rgb(${Math.round(r + (tr - r) * a)},${Math.round(g + (tg - g) * a)},${Math.round(b + (tb - b) * a)})`;
    };
    const tint = zp ? zp.mix : '#7ef0d4';
    const amt = zp ? zp.amt : 0;

    // sky (biome-tinted)
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, mix(this.biome.sky0, tint, amt * 0.5));
    sky.addColorStop(1, mix(this.biome.sky1, tint, amt * 0.3));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // stars
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (let i = 0; i < 90; i++) {
      const sx = ((i * 137.5) % (W + 40)) - (this.camX * CELL_PX * 0.15) % (W + 40);
      const x = ((sx % (W + 40)) + W + 40) % (W + 40) - 20;
      const y = (i * 71.3) % (H * 0.55);
      const tw = 1.2 + ((i * 7) % 10) / 12;
      ctx.fillRect(x, y, tw, tw);
    }

    // voxel clouds: stacked squares
    for (let i = 0; i < 4; i++) {
      const cx = ((i * 421 - this.camX * CELL_PX * 0.25) % (W + 300) + W + 300) % (W + 300) - 150;
      const cy = H * (0.16 + (i % 3) * 0.09) + Math.sin(this.time * 0.3 + i) * 3;
      ctx.fillStyle = 'rgba(210,235,245,0.16)';
      for (const [ox, oy] of [[0, 0], [24, 0], [48, 0], [24, -24], [72, 0], [96, 0], [48, -24], [-24, 0]]) {
        ctx.fillRect(Math.round(cx + ox), Math.round(cy + oy), 24, 24);
      }
      ctx.fillStyle = 'rgba(240,250,255,0.10)';
      for (const [ox, oy] of [[24, -24], [48, 0], [72, 0]]) {
        ctx.fillRect(Math.round(cx + ox), Math.round(cy + oy - 24), 24, 12);
      }
    }

    // horizon glow band above the terrain line
    const hg = ctx.createLinearGradient(0, H * 0.5, 0, H * 0.8);
    hg.addColorStop(0, 'rgba(0,0,0,0)');
    hg.addColorStop(1, this.biome.amb + '22');
    ctx.fillStyle = hg;
    ctx.fillRect(0, H * 0.5, W, H * 0.3);

    // distant voxel ridges
    for (const [par, colr] of [[0.3, mix('#082028', tint, amt * 0.4)], [0.5, mix('#0a2830', tint, amt * 0.6)]]) {
      ctx.fillStyle = colr;
      for (let x = 0; x <= W; x += CELL_PX) {
        const wx = this.camX * par + x / CELL_PX;
        const hh = Math.max(4, this.heights[Math.max(0, Math.min(LEVEL_W - 1, Math.floor(wx)))] || 6);
        const top = this._sy(hh * 0.7) + 60;
        ctx.fillRect(x, top, CELL_PX + 1, H - top);
      }
    }

    // ---- voxel cells ----
    const c0 = Math.max(0, Math.floor(this.camX - W / CELL_PX / 2 - 2));
    const c1 = Math.min(LEVEL_W - 1, Math.ceil(this.camX + W / CELL_PX / 2 + 2));
    for (let x = c0; x <= c1; x++) {
      for (let y = 0; y < LEVEL_H; y++) {
        const c = this.grid[x][y];
        if (c === CELL.AIR) continue;
        const sx = Math.round(this._sx(x)), sy = Math.round(this._sy(y + 1));
        const j = hash2(x, y);
        if (c === CELL.WATER) {
          const wave = Math.sin(this.time * 3 + x * 0.9) * 2;
          const isTop = this.cellAt(x, y - 1) !== CELL.WATER;
          const depth = Math.min(1, y / 6);
          ctx.fillStyle = mix(isTop ? this.biome.water : '#0d3d4c', tint, amt * 0.3);
          ctx.globalAlpha = 0.62 + depth * 0.25;
          ctx.fillRect(sx, sy + (isTop ? wave : 0), CELL_PX + 1, CELL_PX + 1);
          ctx.globalAlpha = 1;
          if (isTop) {
            // bright animated surface line so water never reads as floor
            ctx.strokeStyle = 'rgba(220,245,255,0.8)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let px = 0; px <= CELL_PX; px += 4) {
              const py = sy + wave + Math.sin(this.time * 4 + (sx + px) * 0.2) * 1.5;
              if (px === 0) ctx.moveTo(sx + px, py); else ctx.lineTo(sx + px, py);
            }
            ctx.stroke();
          }
          continue;
        }
        // base colour with deterministic jitter
        let base;
        if (c === CELL.GRASS) base = mix(this.biome.top, tint, amt * 0.6);
        else if (c === CELL.SOIL) base = mix(this.biome.soil, tint, amt * 0.6);
        else if (c === CELL.CRYSTAL) base = mix(this.biome.crys, tint, amt * 0.3);
        else base = mix(this.biome.rock, tint, amt * 0.5);
        const v = 0.88 + j * 0.24;
        const cw = CELL_PX + 1, ch = CELL_PX + 1;
        ctx.fillStyle = base;
        ctx.fillRect(sx, sy, cw, ch);
        // shade the cell toward its brightness multiplier + depth darkening
        ctx.fillStyle = `rgba(0,0,0,${(1 - v) * 0.4 + (1 - y / LEVEL_H) * 0.2})`;
        ctx.fillRect(sx, sy, cw, ch);
        // bevel: lit top/left edges, shadowed bottom/right — reads as a cube
        ctx.fillStyle = 'rgba(255,255,255,0.20)';
        ctx.fillRect(sx, sy, cw, 3);
        ctx.fillRect(sx, sy, 3, ch);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(sx, sy + ch - 3, cw, 3);
        ctx.fillRect(sx + cw - 3, sy, 3, ch);
        // 1px inner definition line so every square reads distinctly
        ctx.strokeStyle = 'rgba(0,0,0,0.20)';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx + 0.5, sy + 0.5, cw - 1, ch - 1);
        // ore speckles in deep rock
        if (c === CELL.ROCK && j > 0.82) {
          ctx.fillStyle = j > 0.94 ? 'rgba(126,240,212,0.5)' : 'rgba(224,176,96,0.45)';
          ctx.fillRect(sx + 5 + (j * 13 | 0) % 12, sy + 6 + (j * 29 | 0) % 10, 3, 3);
          ctx.fillRect(sx + 13 - (j * 7 | 0) % 8, sy + 14 - (j * 11 | 0) % 6, 2, 2);
        }
        // pebble / crack texture in soil and rock
        if ((c === CELL.SOIL || c === CELL.ROCK) && j < 0.55) {
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.fillRect(sx + 4 + (j * 53 | 0) % 20, sy + 6 + (j * 97 | 0) % 18, 4, 3);
          ctx.fillStyle = 'rgba(255,255,255,0.10)';
          ctx.fillRect(sx + 18 - (j * 31 | 0) % 12, sy + 20 - (j * 17 | 0) % 10, 3, 2);
        }
        // top-face highlight where exposed to air, plus soil shadow line
        if (this.cellAt(x, y + 1) === CELL.AIR) {
          ctx.fillStyle = c === CELL.GRASS
            ? `rgba(235,255,200,${0.4 + j * 0.25})`
            : `rgba(255,240,200,${0.14 + j * 0.12})`;
          ctx.fillRect(sx, sy + CELL_PX - 5, cw, 5);
          if (c === CELL.GRASS) {
            ctx.fillStyle = 'rgba(20,40,20,0.4)';
            ctx.fillRect(sx, sy + CELL_PX - 9, cw, 4);
          }
        }
        // side shading against exposed columns (voxel depth)
        if (this.cellAt(x - 1, y) === CELL.AIR) {
          ctx.fillStyle = 'rgba(0,0,0,0.22)';
          ctx.fillRect(sx, sy, 3, CELL_PX + 1);
        }
        if (this.cellAt(x + 1, y) === CELL.AIR) {
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(sx + CELL_PX - 2, sy, 3, CELL_PX + 1);
        }
        // crystal glow
        if (c === CELL.CRYSTAL) {
          ctx.fillStyle = `rgba(126,240,212,${0.25 + 0.15 * Math.sin(this.time * 2 + x)})`;
          ctx.fillRect(sx + 4, sy + 4, CELL_PX - 7, CELL_PX - 7);
        }
        // grass blades on exposed grass
        if (c === CELL.GRASS && this.cellAt(x, y + 1) === CELL.AIR) {
          ctx.strokeStyle = 'rgba(190,255,170,0.7)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sx + 6 + (x % 3), sy + CELL_PX);
          ctx.lineTo(sx + 6 + (x % 3), sy + CELL_PX - 5);
          ctx.stroke();
        }
      }
    }

    // objective entities
    const drawHp = (x, y, frac, color) => {
      ctx.fillStyle = 'rgba(8,24,27,0.8)';
      ctx.fillRect(x - 10, y, 20, 3.5);
      ctx.fillStyle = color;
      ctx.fillRect(x - 10, y, 20 * Math.max(0, frac), 3.5);
    };
    if (this.beacon) {
      const bx = this._sx(this.beacon.x), by = this._sy(this.beacon.y);
      ctx.strokeStyle = '#c6d3d8'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by - 34); ctx.stroke();
      ctx.fillStyle = this.beacon.hp > 0 ? '#7ef0d4' : '#f08a7e';
      ctx.beginPath(); ctx.arc(bx, by - 38, 5, 0, Math.PI * 2); ctx.fill();
      drawHp(bx, by - 50, this.beacon.hp / this.beacon.maxHp, '#7ef0d4');
    }
    for (const n of this.nests || []) {
      if (n.hp <= 0) continue;
      const nx = this._sx(n.x), ny = this._sy(n.y);
      ctx.fillStyle = '#8a4aa9';
      ctx.beginPath(); ctx.ellipse(nx, ny - 6, 12, 7, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#c96aff';
      ctx.beginPath(); ctx.arc(nx, ny - 9, 3, 0, Math.PI * 2); ctx.fill();
      drawHp(nx, ny - 22, n.hp / n.maxHp, '#c96aff');
    }
    for (const m of this.markers || []) {
      const mx = this._sx(m.x), my = this._sy(m.y);
      ctx.strokeStyle = m.raised ? '#7ef0d4' : '#e0b060';
      ctx.setLineDash(m.raised ? [] : [4, 3]);
      ctx.strokeRect(mx - 12, my - 20, 24, 20);
      ctx.setLineDash([]);
      if (m.raised) {
        ctx.beginPath(); ctx.moveTo(mx, my - 20); ctx.lineTo(mx, my - 36); ctx.stroke();
        ctx.fillStyle = '#7ef0d4';
        ctx.beginPath(); ctx.arc(mx, my - 38, 4, 0, Math.PI * 2); ctx.fill();
      } else if (m.progress > 0) {
        drawHp(mx, my - 28, m.progress, '#e0b060');
      }
    }
    if (this.exitX !== undefined) {
      const ex = this._sx(this.exitX), ey = this._sy(this.surfaceTop(this.exitX));
      ctx.strokeStyle = 'rgba(126,240,212,0.85)';
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(ex - 14, ey - 30, 28, 30);
      ctx.setLineDash([]);
    }
    for (const es of this.escorts || []) {
      if (!es.alive) continue;
      const sx = this._sx(es.x), sy = this._sy(es.y);
      ctx.fillStyle = '#d8ecee';
      ctx.beginPath(); ctx.arc(sx, sy - 8, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(sx - 3, sy - 6, 6, 7);
      drawHp(sx, sy - 18, es.hp / es.maxHp, '#7ef0d4');
    }

    // loot and supply pods
    const LOOT_COL = { ration: '#8ee08a', shard: '#e0b060', crystal: '#7ef0d4', pod: '#d8ecee' };
    for (const l of this.loot) {
      const lx = this._sx(l.x), ly = this._sy(l.y) + Math.sin(this.time * 3 + l.bob) * 4;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(this.time * 1.5);
      ctx.fillStyle = LOOT_COL[l.type] || '#d8ecee';
      ctx.fillRect(-8, -8, 16, 16);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-8, -8, 16, 16);
      ctx.restore();
    }
    for (const pod of this.pods) {
      if (pod.taken) continue;
      const px2 = this._sx(pod.x), py2 = this._sy(pod.y);
      ctx.fillStyle = pod.opened ? '#8fa3ad' : '#d8ecee';
      ctx.fillRect(px2 - 9, py2 - 12, 18, 14);
      ctx.strokeStyle = 'rgba(20,30,34,0.8)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px2 - 9, py2 - 12, 18, 14);
      ctx.fillStyle = '#e0b060';
      ctx.fillRect(px2 - 2, py2 - 12, 4, 14);
      if (!pod.opened) {
        ctx.strokeStyle = 'rgba(224,176,96,0.8)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(px2, py2 - 14); ctx.lineTo(px2, py2 - 40); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // enemies
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const base = THREATS[e.type];
      const sx = this._sx(e.x), sy = this._sy(e.y);
      const scale = (e.windup > 0 ? 1 + Math.sin(this.time * 30) * 0.16 : 1) * 1.4;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(e.face * scale, scale);
      ctx.fillStyle = base.color;
      ctx.beginPath();
      ctx.ellipse(0, -7, 8, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = base.glow;
      ctx.beginPath(); ctx.arc(4, -8, 2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = base.color; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-3, -1); ctx.lineTo(-4, 3);
      ctx.moveTo(3, -1); ctx.lineTo(4, 3);
      ctx.stroke();
      ctx.restore();
      if (e.windup > 0) {
        ctx.strokeStyle = 'rgba(255,180,110,0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(sx, sy - 7, 12, 0, Math.PI * 2); ctx.stroke();
      }
      if (e.hp < e.maxHp) drawHp(sx, sy - 22, e.hp / e.maxHp, base.glow);
    }

    // beams
    for (const b of this.beams) {
      const x1 = this._sx(b.x1), y1 = this._sy(b.y1);
      const x2 = this._sx(b.x2), y2 = this._sy(b.y2);
      ctx.strokeStyle = b.hit ? 'rgba(255,120,90,0.95)' : 'rgba(255,160,120,0.6)';
      ctx.lineWidth = b.hit ? 3 : 1.8;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    // particles
    for (const q of this.particles) {
      ctx.globalAlpha = Math.max(0, 1 - q.age / q.life);
      ctx.fillStyle = q.color;
      ctx.fillRect(this._sx(q.x), this._sy(q.y), 3, 3);
    }
    ctx.globalAlpha = 1;

    // Sato (side view) — pops ease from their snap origin
    const p = this.player;
    const easePop = this.popT > 0 && this.popFrom !== null
      ? this.popFrom + (p.y - this.popFrom) * (1 - this.popT / 0.18)
      : p.y;
    const px = this._sx(p.x), py = this._sy(easePop);
    const beamAlpha = this.beamState
      ? (this.beamState.phase === 'out' ? 0.3 : 0.75)
      : (this.beamFx > 0 ? 1 : 1);
    if (this.beamState) ctx.globalAlpha = beamAlpha;
    if (this.beamFx > 0 || this.beamState) {
      // transporter column: vertical light beam at Sato's position
      const a = this.beamState ? 0.5 : this.beamFx;
      const g2 = ctx.createLinearGradient(0, 0, 0, H);
      g2.addColorStop(0, `rgba(126,240,212,0)`);
      g2.addColorStop(0.5, `rgba(126,240,212,${0.25 * a})`);
      g2.addColorStop(1, `rgba(126,240,212,${0.05 * a})`);
      ctx.fillStyle = g2;
      ctx.fillRect(px - 14, 0, 28, py);
      ctx.fillStyle = `rgba(200,255,244,${0.5 * a})`;
      for (let i = 0; i < 6; i++) {
        const yy = py - ((this.time * 220 + i * 40) % Math.max(40, py));
        ctx.fillRect(px - 8 + (i % 3) * 7, yy, 3, 8);
      }
    }
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(p.face * 2.2, 2.2);
    const swing = Math.sin(p.walk) * (p.onGround ? 3 : 1);
    ctx.strokeStyle = '#20424a'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-1, -6); ctx.lineTo(-2 + swing, 0);
    ctx.moveTo(1, -6); ctx.lineTo(2 - swing, 0);
    ctx.stroke();
    // — Hoshi Sato: shoulder-length dark hair, Starfleet command tunic —
    const hairSway = Math.sin(p.walk * 0.5) * 0.8 + (p.onGround ? 0 : 1.2);
    // back hair mass
    ctx.fillStyle = '#191214';
    ctx.beginPath();
    ctx.moveTo(-4.6, -21);
    ctx.quadraticCurveTo(-6 - hairSway * 0.4, -14, -4.4 - hairSway * 0.5, -9);
    ctx.lineTo(-2.4, -10);
    ctx.lineTo(-2.4, -19);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(4.6, -21);
    ctx.quadraticCurveTo(6 - hairSway * 0.4, -14, 4.4 + hairSway * 0.3, -9.5);
    ctx.lineTo(2.4, -10);
    ctx.lineTo(2.4, -19);
    ctx.closePath(); ctx.fill();
    // tunic
    ctx.fillStyle = '#2a6a6f';
    ctx.fillRect(-4, -16, 8, 10);
    ctx.strokeStyle = 'rgba(8,14,16,0.9)';
    ctx.lineWidth = 1;
    ctx.strokeRect(-4, -16, 8, 10);
    // gold command stripe + insignia
    ctx.fillStyle = '#d9a04b';
    ctx.fillRect(-4, -16, 8, 2.2);
    ctx.fillRect(1.2, -13.5, 1.6, 3.2);
    // combadge
    ctx.fillStyle = '#c6d3d8';
    ctx.fillRect(-2.6, -14.6, 1.8, 1.8);
    // neck + face
    ctx.fillStyle = '#e8c9a8';
    ctx.fillRect(-1.2, -17.4, 2.4, 1.6);
    ctx.beginPath(); ctx.arc(0, -20, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(8,14,16,0.9)';
    ctx.beginPath(); ctx.arc(0, -20, 4, 0, Math.PI * 2); ctx.stroke();
    // fringe + side locks (the Sato silhouette)
    ctx.fillStyle = '#191214';
    ctx.beginPath(); ctx.arc(0, -20.6, 4.1, Math.PI * 1.05, Math.PI * 1.95); ctx.fill();
    ctx.fillRect(-4.4, -22, 1.8, 8.5);
    ctx.fillRect(2.6, -22, 1.8, 8.5);
    // phaser arm
    ctx.strokeStyle = '#c6d3d8'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(2, -12); ctx.lineTo(9, -12); ctx.stroke();
    ctx.restore();
    const frac = p.hp / p.maxHp;
    ctx.strokeStyle = frac > 0.5 ? 'rgba(126,240,212,0.9)' : 'rgba(240,110,110,0.9)';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(px, py - 22, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  _syncHud() {
    const el = document.getElementById('sector-hud');
    if (!el) return;
    const o = this.objective;
    const mins = Math.floor(this.left / 60), secs = Math.floor(this.left % 60);
    el.querySelector('.sector-objective').textContent =
      `${this.sector.icon} ${this.sector.name} — ${o.label} (${o.done}/${o.need || '—'})`;
    el.querySelector('.sector-timer').textContent =
      `${mins}:${String(secs).padStart(2, '0')}`;
    el.querySelector('.sector-hp').style.width = `${Math.max(0, this.player.hp)}%`;
    const buffs = [];
    if (this.buffs.over > 0) buffs.push(`⚡${Math.ceil(this.buffs.over)}s`);
    if (this.buffs.swift > 0) buffs.push(`⏩${Math.ceil(this.buffs.swift)}s`);
    if (this.buffs.shield > 0) buffs.push(`🛡${Math.ceil(this.buffs.shield)}`);
    if (this.shards > 0) buffs.push(`◆${this.shards}`);
    const hint = el.querySelector('.sector-hint');
    if (hint) {
      const beam = this.beamCd > 0 ? `T beam ${Math.ceil(this.beamCd)}s` : 'T beam ready';
      hint.textContent = `A/D run · W/↑/space jump · click/J fire · T transporter · R retreat — ${beam}${buffs.length ? ' · ' + buffs.join(' ') : ''}`;
    }
  }
}
