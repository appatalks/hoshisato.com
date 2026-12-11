// World state container + grid helpers.
import { generateWorldData } from './worldgen.js';

export const DAY_LENGTH = 60;   // days per year
export const SEASON_LENGTH = 15;

export class World {
  constructor(seedStr) {
    const data = generateWorldData(seedStr);
    this.data = data;
    this.w = data.w;
    this.h = data.h;
    this.tiles = data.tiles;
    this.villageSite = data.villageSite;

    this.buildings = [];
    this.nextBuildingId = 1;
    this.nextNpcId = 1;
    this.npcs = [];

    this.stockpile = { food: 34, wood: 26 };
    this.metrics = {
      day: 1, hour: 8, minute: 0,
      faith: 18,
      avgMood: 55,
      births: 0, deaths: 0
    };
    this.history = [];          // daily snapshots for charts
    this.log = [];              // event feed (newest last)
    this.activeEvents = [];     // {id, name, endsDay}
    this.rules = { events: true, growth: true, regrow: true, autoBuild: true, chat: true };
    this.influence = 55;
    this.fires = [];            // {x, y, untilHour(global)}
    this.storm = false;
    this.festival = false;
    this.blightNext = false;
    this.terrainVersion = 0;    // bumped when renderer should rebake terrain
    this.globalHour = 8;        // absolute hour counter (day*24+hour)
  }

  idx(x, y) { return y * this.w + x; }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  tileAt(x, y) { return this.inBounds(x, y) ? this.tiles[this.idx(x, y)] : null; }

  isWater(t) { return t && (t.biome === 'water' || t.biome === 'deep'); }

  isWalkable(x, y) {
    const t = this.tileAt(x, y);
    if (!t) return false;
    if (t.biome === 'deep') return false;
    if (t.biome === 'water' && !t.river && !t.fish) {
      // plain water impassable; river shallows and fishing spots standable
      if (!t.river) return false;
    }
    if (t.biome === 'mountain') return false;
    if (t.build >= 0) {
      const b = this.buildingById(t.build);
      if (b && (b.type === 'farm' || b.type === 'hall' || b.type === 'shrine' || b.type === 'workshop')) return false;
      // houses are enterable (npcs stand on them / sleep inside)
    }
    return true;
  }

  isBuildable(x, y) {
    const t = this.tileAt(x, y);
    if (!t) return false;
    if (t.biome !== 'grass' && t.biome !== 'beach') return false;
    if (t.river || t.build >= 0 || t.berry > 0) return false;
    if (t.biome === 'grass' && t.tree > 0) return false; // must be clear (chop first or use grass)
    return true;
  }

  buildingById(id) { return this.buildings.find(b => b.id === id) || null; }
  buildingsOfType(type) { return this.buildings.filter(b => b.type === type && b.built >= 1); }
  buildingAt(x, y) { const t = this.tileAt(x, y); return t && t.build >= 0 ? this.buildingById(t.build) : null; }

  addBuilding(type, x, y, built = 1) {
    const b = {
      id: this.nextBuildingId++,
      type, x, y, built,
      residents: [],
      crop: type === 'farm' ? { growth: 0 } : null,
      hp: 100
    };
    this.buildings.push(b);
    const t = this.tileAt(x, y);
    if (t) { t.build = b.id; t.tree = 0; t.berry = 0; }
    this.terrainVersion++;
    return b;
  }

  removeBuilding(b) {
    const t = this.tileAt(b.x, b.y);
    if (t && t.build === b.id) t.build = -1;
    this.buildings = this.buildings.filter(x => x !== b);
    for (const n of this.npcs) {
      if (n.homeId === b.id) n.homeId = null;
      if (n.rt && n.rt.workTarget === b.id) { n.rt.workTarget = null; }
    }
    this.terrainVersion++;
  }

  housingCapacity() {
    let cap = 0;
    for (const b of this.buildings) if (b.type === 'house' && b.built >= 1) cap += 4;
    return cap;
  }

  housingFree() {
    let used = 0;
    for (const n of this.npcs) if (n.alive && n.homeId) used++;
    return this.housingCapacity() - used;
  }

  nearestBuildingOfType(type, x, y, builtOnly = true) {
    let best = null, bd = Infinity;
    for (const b of this.buildings) {
      if (b.type !== type) continue;
      if (builtOnly && b.built < 1) continue;
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  nearestWalkable(x, y, maxR = 8) {
    x = Math.round(x); y = Math.round(y);
    if (this.isWalkable(x, y)) return { x, y };
    for (let r = 1; r <= maxR; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (this.isWalkable(x + dx, y + dy)) return { x: x + dx, y: y + dy };
        }
      }
    }
    return null;
  }

  randomWalkableNear(x, y, radius, rng) {
    for (let tries = 0; tries < 40; tries++) {
      const nx = Math.round(x + rng.range(-radius, radius));
      const ny = Math.round(y + rng.range(-radius, radius));
      if (this.isWalkable(nx, ny)) return { x: nx, y: ny };
    }
    return this.nearestWalkable(x, y, 12);
  }

  season() {
    const d = (this.metrics.day - 1) % DAY_LENGTH;
    return Math.floor(d / SEASON_LENGTH); // 0 spring 1 summer 2 autumn 3 winter
  }

  seasonName() { return ['Spring', 'Summer', 'Autumn', 'Winter'][this.season()]; }

  yearOf() { return Math.floor((this.metrics.day - 1) / DAY_LENGTH) + 1; }

  addLog(text, cls = 'info') {
    this.log.push({ day: this.metrics.day, hour: this.metrics.hour, text, cls });
    if (this.log.length > 220) this.log.splice(0, this.log.length - 220);
  }

  pushHistory() {
    const alive = this.npcs.filter(n => n.alive);
    const moods = alive.map(n => n.stats.mood);
    this.metrics.avgMood = moods.length ? moods.reduce((a, b) => a + b, 0) / moods.length : 0;
    this.history.push({
      day: this.metrics.day,
      pop: alive.length,
      food: Math.round(this.stockpile.food),
      wood: Math.round(this.stockpile.wood),
      mood: Math.round(this.metrics.avgMood),
      faith: Math.round(this.metrics.faith),
      sick: alive.filter(n => n.sick).length
    });
    if (this.history.length > 240) this.history.splice(0, this.history.length - 240);
  }
}

export { generateWorldData };