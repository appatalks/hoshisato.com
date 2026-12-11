// NPC creation, identity, serialization, and state-label helpers.
import { FIRST_NAMES, SURNAMES, TRAITS, makeBackstory, JOB_INFO } from './names.js';
import { RNG } from './rng.js';

export const SKIN_TONES = ['#e8b88a', '#d29b6b', '#b07a4f', '#8c5a38', '#f0c9a0', '#6e452a'];
export const HAIR_COLORS = ['#2c2117', '#4a3220', '#7a5230', '#a8794a', '#c9c9c9', '#8a8a8a', '#5a3a52', '#31465f'];
// Starfleet division-inspired uniform palette (command gold, sciences blue, operations red, med/gray)
export const CLOTH_COLORS = ['#c9a84b', '#4b7dc9', '#c96a4b', '#5faf6a', '#5f8c81', '#75628c', '#8fa0a8', '#96604b', '#4f6a8c', '#b0526a'];

export function makeName(rng, used) {
  for (let i = 0; i < 200; i++) {
    const n = `${rng.pick(FIRST_NAMES)} ${rng.pick(SURNAMES)}`;
    if (!used.has(n)) { used.add(n); return n; }
  }
  const n = `${rng.pick(FIRST_NAMES)}-${rng.int(2, 99)}`;
  used.add(n);
  return n;
}

export function pickTraits(rng, count = 2) {
  const pool = rng.shuffle(TRAITS);
  return pool.slice(0, count).map(t => ({ id: t.id, name: t.name, desc: t.desc }));
}

export function traitMod(npc, id, key) {
  const t = TRAITS.find(t => t.id === id);
  return t ? t[key] : 1;
}

export function hasTrait(npc, id) { return npc.traits.some(t => t.id === id); }

export function createNPC(world, rng, opts = {}) {
  const used = opts.usedNames || new Set(world.npcs.map(n => n.name));
  const sex = rng.chance(0.5) ? 'f' : 'm';
  const age = opts.age !== undefined ? opts.age : rng.int(18, 62);
  const npc = {
    id: world.nextNpcId++,
    name: opts.name || makeName(rng, used),
    sex,
    age,
    bornDay: opts.bornDay !== undefined ? opts.bornDay : -(age * 60) + world.metrics.day,
    job: opts.job || 'worker',
    traits: opts.traits || pickTraits(rng),
    appearance: {
      skin: rng.pick(SKIN_TONES),
      hair: rng.pick(HAIR_COLORS),
      cloth: rng.pick(CLOTH_COLORS)
    },
    homeId: null,
    partnerId: null,
    x: opts.x ?? (world.villageSite.x + 0.5),
    y: opts.y ?? (world.villageSite.y + 0.5),
    alive: true,
    sick: false,
    sickDays: 0,
    stats: {
      satiety: rng.range(55, 90),     // 0 starving .. 100 fed
      energy: rng.range(55, 95),
      social: rng.range(35, 75),
      health: rng.range(70, 100),
      mood: rng.range(45, 70),
      faith: rng.range(10, 55),
      awareness: rng.range(8, 35)
    },
    opinions: {},                     // npcId -> -100..100
    memories: [],                     // {d, type, text, w, key?}
    backstory: opts.backstory || makeBackstory(rng),
    birthplace: opts.birthplace || null,
    _chat: [],                        // recent LLM conversation turns (not persisted deeply)
    _chatTopic: null,
    task: 'Settling in',
    rt: {}                            // runtime-only (path, plan, cooldowns)
  };
  const base = TRAITS.filter(t => npc.traits.some(nt => nt.id === t.id))
    .reduce((a, t) => a + t.moodBase, 0);
  npc.stats.mood = clamp(npc.stats.mood + base, 5, 95);
  return npc;
}

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

export function npcAge(npc, world) {
  return Math.max(0, Math.floor((world.metrics.day - npc.bornDay) / 60));
}

export function jobInfo(npc) { return JOB_INFO[npc.job] || JOB_INFO.worker; }

export function moodLabel(m) {
  if (m < 15) return 'desperate';
  if (m < 30) return 'troubled';
  if (m < 45) return 'uneasy';
  if (m < 58) return 'okay';
  if (m < 72) return 'content';
  if (m < 85) return 'happy';
  return 'exhilarated';
}

export function satietyLabel(s) {
  if (s < 12) return 'starving';
  if (s < 28) return 'very hungry';
  if (s < 45) return 'hungry';
  if (s < 65) return 'peckish but fine';
  if (s < 85) return 'well fed';
  return 'fully fed';
}

export function energyLabel(e) {
  if (e < 15) return 'exhausted';
  if (e < 35) return 'tired';
  if (e < 60) return 'steady';
  return 'energetic';
}

export function faithLabel(f) {
  if (f < 20) return 'cut adrift';
  if (f < 45) return 'hopeful';
  if (f < 70) return 'connected';
  return 'Starfleet loyal';
}

export function awarenessLabel(a) {
  if (a < 20) return 'tunnel-visioned';
  if (a < 45) return 'informed';
  if (a < 70) return 'well-informed';
  return 'fleet-aware';
}

export function addMemory(world, npc, type, text, w = 2, key = null) {
  // dedupe: same key replaced
  if (key) {
    const ex = npc.memories.find(m => m.key === key);
    if (ex) { ex.d = world.metrics.day; ex.text = text; ex.w = Math.max(ex.w, w); return; }
  }
  npc.memories.push({ d: world.metrics.day, type, text, w, key });
  npc.memories.sort((a, b) => (b.d - a.d) || (b.w - a.w));
  if (npc.memories.length > 30) npc.memories.length = 30;
}

export function topOpinions(npc, world, n = 3) {
  const entries = Object.entries(npc.opinions)
    .map(([id, v]) => ({ other: world.npcs.find(x => x.id === +id), v }))
    .filter(e => e.other && e.other.alive);
  entries.sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  return entries.slice(0, n);
}

export function opinionLabel(v) {
  if (v <= -60) return 'resents';
  if (v <= -25) return 'dislikes';
  if (v < 25) return 'neutral toward';
  if (v < 60) return 'likes';
  if (v < 85) return 'cares for';
  return 'adored';
}

export function serializeNPC(npc) {
  const { rt, _chat, ...rest } = npc;
  return JSON.parse(JSON.stringify(rest));
}

export function reviveNPC(data) {
  data.rt = data.rt || {};
  data._chat = data._chat || [];
  data._chatTopic = null;
  return data;
}