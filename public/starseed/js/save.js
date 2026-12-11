// Save / load: full world serialization (tiles, buildings, NPCs with memories,
// metrics, history, rules) to localStorage or JSON file.
import { World } from './world.js';
import { serializeNPC, reviveNPC } from './npc.js';

const SAVE_KEY = 'worldseed.save.v1';
const SETTINGS_KEY = 'worldseed.settings.v1';

export function serializeGame(game) {
  const w = game.world;
  return {
    format: 'worldseed-1',
    savedAt: Date.now(),
    world: {
      data: {
        seedStr: w.data.seedStr,
        seed: w.data.seed,
        w: w.w, h: w.h,
        tiles: w.tiles.map(t => ({
          e: +t.e.toFixed(4), lv: t.lv, biome: t.biome,
          river: t.river, tree: t.tree, berry: t.berry, rock: t.rock,
          fish: t.fish, burnt: t.burnt, build: t.build
        })),
        villageSite: w.villageSite,
        fishSpots: w.data.fishSpots
      },
      buildings: w.buildings,
      nextBuildingId: w.nextBuildingId,
      nextNpcId: w.nextNpcId,
      npcs: w.npcs.filter(n => n.alive).map(n => {
        const s = serializeNPC(n);
        s.memories = s.memories.slice(0, 16);
        s._chat = (s._chat || []).slice(-6);
        return s;
      }),
      deadNames: w.npcs.filter(n => !n.alive).map(n => n.name),
      stockpile: w.stockpile,
      metrics: w.metrics,
      history: w.history,
      log: w.log.slice(-120),
      activeEvents: w.activeEvents,
      rules: w.rules,
      influence: w.influence,
      fires: w.fires,
      storm: w.storm,
      festival: w.festival,
      blightNext: w.blightNext,
      globalHour: w.globalHour,
      progress: w.progress || null,
      speedIndex: game.sim.speedIndex,
      paused: true
    }
  };
}

export function saveLocal(game) {
  const json = JSON.stringify(serializeGame(game));
  localStorage.setItem(SAVE_KEY, json);
  return json.length;
}

export function hasLocalSave() {
  return !!localStorage.getItem(SAVE_KEY);
}

export function localSaveInfo() {
  const raw = localStorage.getItem(SAVE_KEY);
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    return {
      seed: j.world.data.seedStr,
      day: j.world.metrics.day,
      pop: j.world.npcs.length,
      savedAt: j.savedAt
    };
  } catch (e) { return null; }
}

export function loadLocal(game) {
  const raw = localStorage.getItem(SAVE_KEY);
  if (!raw) return false;
  return loadJSON(game, JSON.parse(raw));
}

export function downloadSave(game) {
  const json = JSON.stringify(serializeGame(game), null, 1);
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `worldseed-${game.world.data.seedStr}-day${game.world.metrics.day}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function loadJSON(game, obj) {
  try {
    if (!obj || obj.format !== 'worldseed-1') return false;
    const wd = obj.world;
    const world = new World(wd.data.seedStr);
    // replace generated data with the saved one
    world.data = wd.data;
    world.tiles = wd.data.tiles;
    world.w = wd.data.w; world.h = wd.data.h;
    world.villageSite = wd.data.villageSite;
    world.buildings = wd.buildings || [];
    world.nextBuildingId = wd.nextBuildingId || 1;
    world.nextNpcId = wd.nextNpcId || 1;
    world.npcs = (wd.npcs || []).map(reviveNPC);
    world.deadNames = new Set(wd.deadNames || []);
    world.stockpile = wd.stockpile;
    world.metrics = wd.metrics;
    world.history = wd.history || [];
    world.log = wd.log || [];
    world.activeEvents = wd.activeEvents || [];
    world.rules = Object.assign(world.rules, wd.rules || {});
    world.influence = wd.influence ?? 50;
    world.fires = wd.fires || [];
    world.storm = !!wd.storm;
    world.festival = !!wd.festival;
    world.blightNext = !!wd.blightNext;
    world.globalHour = wd.globalHour ?? 8;
    game.adoptWorld(world);
    if (game.sim && wd.speedIndex !== undefined) game.sim.speedIndex = wd.speedIndex;
    return true;
  } catch (e) {
    console.error('load failed', e);
    return false;
  }
}

export function saveSettings(obj) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(obj));
}
export function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; }
  catch (e) { return {}; }
}