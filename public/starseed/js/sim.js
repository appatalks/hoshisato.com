// Simulation core: time, NPC needs, task AI (plans + pathing), economy,
// life events, world events, fire, and player command actions.
import { RNG } from './rng.js';
import { findPath } from './pathfind.js';
import { createNPC, clamp, addMemory, hasTrait, npcAge } from './npc.js';
import { EVENTS, pickEvent } from './events.js';
import { DAY_LENGTH } from './world.js';

const MIN_PER_REAL_SEC = 12;    // 1x speed: 12 game-minutes per real second (day ≈ 2 min)
export const SPEEDS = [1, 2, 4];

export const BUILD_COSTS = { house: 14, farm: 8, hall: 24, shrine: 12, workshop: 16, road: 3 };
export const BUILD_NAMES = { house: 'Hab Module', farm: 'Hydroponics Bay', hall: 'Outpost Command', shrine: 'Subspace Beacon', workshop: 'Fabrication Shop', road: 'Paved Road' };

export class Simulation {
  constructor(game) {
    this.game = game;
    this.world = game.world;
    this.rng = new RNG(this.world.data.seed ^ 0x51ab7c31);
    this.speedIndex = 0;        // index into SPEEDS
    this.paused = true;
    this._convosThisHour = 0;
  }

  get speed() { return this.paused ? 0 : SPEEDS[this.speedIndex]; }

  setSpeed(i) { this.speedIndex = clamp(i, 0, SPEEDS.length - 1); this.paused = false; }
  togglePause() { this.paused = !this.paused; return this.paused; }

  // ---------------- main loop ----------------
  update(dtReal) {
    if (this.paused) return;
    const mins = dtReal * this.speed * MIN_PER_REAL_SEC;
    this._advance(mins);
    this._moveNPCs(dtReal);
  }

  _advance(mins) {
    const w = this.world;
    w.metrics.minute += mins;
    w.globalHour += mins / 60;
    let guard = 0;
    while (w.metrics.minute >= 60 && guard++ < 500) {
      w.metrics.minute -= 60;
      w.metrics.hour++;
      w.globalHour++;
      this._onHour();
      if (w.metrics.hour >= 24) {
        w.metrics.hour = 0;
        w.metrics.day++;
        this._onDay();
      }
    }
  }

  _onHour() {
    const w = this.world;
    this._convosThisHour = 0;
    // influence regen
    w.influence = clamp(w.influence + 0.9, 0, 100);

    for (const n of w.npcs) {
      if (!n.alive) continue;
      this._hourNeeds(n);
      this._hourCooldowns(n);

      // progress work/rest timers
      if (n.rt.waitHours > 0) {
        n.rt.waitHours--;
        if (n.rt.waitHours <= 0 && n.rt.workAction) {
          const a = n.rt.workAction;
          n.rt.workAction = null;
          if (a.type === 'tend') this._doTend(n, a.arg);
          else if (a.type === 'fish') this._doFish(n);
          else if (a.type === 'chop') this._doChop(n);
          else if (a.type === 'build') this._doBuild(n, a.arg);
          else if (a.type === 'seer') this._doSeerWork(n, a.arg);
        }
      }

      // replan when the current plan is exhausted
      if (!n.rt.plan || n.rt.plan.idx >= n.rt.plan.steps.length) {
        this._replan(n);
      }
    }

    // fire spread & burnout
    if (w.fires.length) this._tickFires();

    // active event end check
    for (const ev of w.activeEvents.slice()) {
      if (w.metrics.day > ev.endsDay) this._endEvent(ev);
    }
  }

  _hourNeeds(n) {
    const s = n.stats;
    const working = n.rt.plan && n.rt.plan.steps[n.rt.plan.idx] &&
      n.rt.plan.steps[n.rt.plan.idx].type === 'work';
    s.satiety = clamp(s.satiety - (working ? 1.35 : 0.85), 0, 100);
    const night = this.world.metrics.hour >= 22 || this.world.metrics.hour < 6;
    if (night && n.rt.sleeping) s.energy = clamp(s.energy + 7, 0, 100);
    else s.energy = clamp(s.energy - (working ? 1.6 : 0.7), 0, 100);
    s.social = clamp(s.social - 0.5, 0, 100);
    if (n.sick) {
      s.energy = clamp(s.energy - 1.2, 0, 100);
      s.health = clamp(s.health - 0.8, 0, 100);
    } else if (s.satiety > 50) {
      s.health = clamp(s.health + 0.5, 0, 100);
    }
    // mood drifts to baseline
    const base = 52 + this._traitValue(n, 'moodBase');
    let target = base;
    if (s.satiety < 25) target -= 18;
    if (s.energy < 20) target -= 10;
    if (n.sick) target -= 16;
    if (this.world.storm) target -= 6;
    if (this.world.stockpile.food < 5) target -= 10;
    s.mood = clamp(s.mood + (target - s.mood) * 0.06, 0, 100);
    s.faith = clamp(s.faith - 0.03, 0, 100);
    // awareness slowly fades toward 10
    s.awareness = clamp(s.awareness - 0.05, 5, 100);
  }

  _hourCooldowns(n) {
    for (const k of ['talkCd', 'convoCd', 'forageCd']) {
      if (n.rt[k] > 0) n.rt[k]--;
    }
  }

  _traitValue(npc, key) {
    // sum of trait modifiers for a stat key
    let sum = 0;
    for (const t of npc.traits) {
      const info = TRAIT_LOOKUP[t.id];
      if (info && info[key] !== undefined) sum += info[key];
    }
    return sum;
  }

  _onDay() {
    const w = this.world;
    const alive = w.npcs.filter(n => n.alive);

    // --- food consumption (1 portion per NPC per day) ---
    for (const n of alive) {
      if (w.stockpile.food >= 1) {
        w.stockpile.food -= 1;
        n.rt.fedToday = true;
      } else {
        n.rt.fedToday = false;
        n.stats.health = clamp(n.stats.health - 7, 0, 100);
        n.stats.satiety = clamp(n.stats.satiety - 10, 0, 100);
        if (this.rng.chance(0.3)) {
          addMemory(w, n, 'concern', 'Another night with an empty tray. Hunger is a constant companion on this rock.', 3, 'hungry-night');
        }
      }
    }
    if (w.stockpile.food <= 0.5) {
      if (this.rng.chance(0.5)) {
        w.addLog('The ration stores run low. Hunger moves through the colony.', 'warn');
        this.rememberAll('concern', 'Rations are dangerously low. The replicators may not keep us fed.', 3, 'granary');
      }
    }

    // --- granary spoilage ---
    if (w.stockpile.food > 0) {
      w.stockpile.food = Math.max(0, w.stockpile.food * 0.975 - 0.5);
    }

    // --- farm growth ---
    const seasonMul = [1.0, 0.9, 0.55, 0.18][w.season()];
    for (const b of w.buildings) {
      if (b.type === 'farm' && b.built >= 1 && b.crop) {
        let g = b.crop.growth + 0.055 * seasonMul * (w.storm ? 0.4 : 1);
        b.crop.growth = clamp(g, 0, 1);
      }
    }

    // --- disease progression ---
    for (const n of alive) {
      if (!n.sick) continue;
      n.sickDays++;
      const healChance = 0.22 + (this._seerActive() ? 0.15 : 0);
      if (n.sickDays > 1 && this.rng.chance(healChance)) {
        n.sick = false; n.sickDays = 0;
        addMemory(w, n, 'life', 'The fever finally broke. I owe the medic my thanks.', 3);
      } else if (n.sickDays > 3 && this.rng.chance(0.10) && n.stats.health < 45) {
        this._killNPC(n, 'the fever');
      }
    }

    // --- aging & mortality ---
    const yearRollover = (w.metrics.day % DAY_LENGTH) === 0;
    for (const n of alive.slice()) {
      if (!n.alive) continue;
      n.age = npcAge(n, w);
      if (yearRollover && n.age >= 64) {
        const p = clamp((n.age - 62) * 0.045, 0, 0.6);
        if (this.rng.chance(p)) { this._killNPC(n, 'old age'); continue; }
      }
      if (n.stats.health <= 0.1) { this._killNPC(n, 'hardship'); continue; }
      // coming of age
      if (n.age === 16 && n.job === 'child') {
        n.job = 'worker';
        addMemory(w, n, 'life', 'I came of age. It is time to take up real work.', 4);
        this.assignJob(n);
      }
    }

    // --- births ---
    if (w.rules.growth) this._tickBirths(alive);

    // --- regrowth ---
    if (w.rules.regrow) this._tickRegrowth();

    // --- memory decay ---
    for (const n of w.npcs) {
      for (const m of n.memories) if (m.type !== 'life') m.w -= 0.06;
      n.memories = n.memories.filter(m => m.w > 0.4 || m.type === 'life' || m.w > -2);
    }

    // --- partner formation ---
    this._tickRomance(alive);

    // --- events ---
    for (const ev of w.activeEvents) {
      const def = EVENTS[ev.id];
      if (def.onDay) def.onDay(this);
    }
    if (w.rules.events && w.activeEvents.length < 2 && this.rng.chance(0.10)) {
      const e = pickEvent(this.rng, w);
      if (e) this._startEvent(e);
    }

    // --- auto build pressure ---
    if (w.rules.autoBuild) this._considerAutoBuild();

    // --- reassign unemployed jobs ---
    this._balanceJobs();

    w.metrics.faith = clamp(w.metrics.faith, 0, 100);
    w.pushHistory();
  }

  _seerActive() {
    return this.world.npcs.some(n => n.alive && n.job === 'seer' && !n.sick);
  }

  // ---------------- NPC planning ----------------
  _replan(n) {
    if (!n.alive || n.age < 3) return;
    const w = this.world;
    const s = n.stats;
    const hour = w.metrics.hour;
    const home = n.homeId ? w.buildingById(n.homeId) : null;

    n.rt.plan = { steps: [], idx: 0 };
    n.rt.sleeping = false;
    n.rt.workTarget = null;

    // flee fire
    const fire = this._nearFire(n.x, n.y, 7);
    if (fire) {
      const away = w.nearestWalkable(n.x + (n.x - fire.x) * 3, n.y + (n.y - fire.y) * 3, 10);
      if (away) { this._goto(n, away.x, away.y, 'flee'); n.task = 'Fleeing the fire'; return; }
    }

    // sleeping hours
    const bedTime = hour >= 22 || hour < 5;
    if (bedTime || s.energy < 18) {
      const dest = home ? { x: home.x, y: home.y } : (w.nearestWalkable(n.x, n.y) || { x: n.x | 0, y: n.y | 0 });
      this._goto(n, dest.x, dest.y, 'sleep');
      n.task = home ? 'Going home to sleep' : 'Finding a place to rest';
      return;
    }

    // festival: gather at hall
    if (w.festival) {
      const hall = w.nearestBuildingOfType('hall', n.x, n.y) || w.nearestBuildingOfType('shrine', n.x, n.y);
      if (hall) {
        const spot = w.randomWalkableNear(hall.x, hall.y, 3, this.rng) || { x: hall.x, y: hall.y + 1 };
        this._goto(n, spot.x, spot.y, 'festive');
        n.task = 'Heading to the festival';
        return;
      }
    }

    // storm: stay home unless critical
    if (w.storm && !(s.satiety < 20 || s.energy > 60)) {
      const dest = home ? { x: home.x, y: home.y } : { x: n.x | 0, y: n.y | 0 };
      this._goto(n, dest.x, dest.y, 'shelter');
      n.task = 'Sheltering from the storm';
      return;
    }

    // eat
    if (s.satiety < 34) {
      if (this._planEat(n, home)) return;
    }

    // work hours
    if (hour >= 7 && hour <= 18 && !n.sick) {
      if (this._planWork(n)) return;
    }

    // socialize
    if (s.social < 38 || w.festival) {
      if (this._planSocial(n)) return;
    }

    // idle wander near village / home
    const anchor = home || { x: w.villageSite.x, y: w.villageSite.y };
    const spot = w.randomWalkableNear(anchor.x, anchor.y, 6, this.rng);
    if (spot) {
      this._goto(n, spot.x, spot.y, 'wander');
      n.task = n.job === 'seer' ? 'Monitoring subspace static' : 'Wandering';
    } else {
      n.task = 'Resting';
      n.rt.idle = true;
    }
  }

  _planEat(n, home) {
    const w = this.world;
    // 1) eat at home if food available
    if (home && w.stockpile.food >= 1) {
      this._goto(n, home.x, home.y, 'eat-home');
      n.task = 'Going home to eat';
      return true;
    }
    // 2) harvest a mature farm
    const farm = this._findMatureFarm(n);
    if (farm) {
      const spot = w.nearestWalkable(farm.x + 1, farm.y) || w.nearestWalkable(farm.x, farm.y + 1);
      if (spot) { this._goto(n, spot.x, spot.y, 'harvest', farm.id); n.task = 'Harvesting crops'; return true; }
    }
    // 3) desperate: prefer the water over distant berries
    const desperate = n.stats.satiety < 22;
    // 4) forage *nearby* berries (bounded radius — no cross-island treks)
    const berryTile = this._findBerryTile(n, false, desperate ? 8 : 14);
    if (berryTile && !(desperate && this.rng.chance(0.5))) {
      this._goto(n, berryTile.x, berryTile.y, 'forage');
      n.task = 'Foraging for provisions';
      return true;
    }
    // 5) fish
    const fishSpot = this._findFishSpot(n);
    if (fishSpot) {
      this._goto(n, fishSpot.x, fishSpot.y, 'fish');
      n.task = desperate ? 'Seeking the shoals' : 'Trying the shoals';
      return true;
    }
    // 6) far berries as last resort
    const farBerry = this._findBerryTile(n, false, 99);
    if (farBerry) {
      this._goto(n, farBerry.x, farBerry.y, 'forage');
      n.task = 'Foraging for provisions';
      return true;
    }
    // 7) eat scraps at home anyway
    if (home) { this._goto(n, home.x, home.y, 'eat-home'); n.task = 'Going home, hungry'; return true; }
    return false;
  }

  _planWork(n) {
    const w = this.world;
    switch (n.job) {
      case 'farmer': {
        const farm = this._myFarm(n) || this._findFreeFarm(n);
        if (farm) {
          const spot = w.nearestWalkable(farm.x + 1, farm.y) || w.nearestWalkable(farm.x, farm.y + 1);
          if (spot) {
            n.rt.workTarget = farm.id;
            if (farm.crop && farm.crop.growth >= 1) { this._goto(n, spot.x, spot.y, 'harvest', farm.id); n.task = 'Harvesting the field'; }
            else { this._goto(n, spot.x, spot.y, 'tend', farm.id); n.task = 'Tending the hydroponics bay'; }
            return true;
          }
        }
        break;
      }
      case 'lumber': {
        const tree = this._findTreeTile(n);
        if (tree) { this._goto(n, tree.x, tree.y, 'chop'); n.task = 'Extracting tritanium'; return true; }
        break;
      }
      case 'fisher': {
        // when the granary is flush, fishers rest, help, or wander instead
        const flush = w.stockpile.food > 80 && n.stats.satiety > 55 && this.rng.chance(0.75);
        if (!flush) {
          const spot = this._findFishSpot(n);
          if (spot) { this._goto(n, spot.x, spot.y, 'fish'); n.task = 'Sampling the shallows'; return true; }
        }
        break;
      }
      case 'builder': case 'builder2': {
        const site = w.buildings.find(b => b.built < 1);
        if (site) {
          const spot = w.nearestWalkable(site.x + 1, site.y) || w.nearestWalkable(site.x, site.y + 1);
          if (spot) { n.rt.workTarget = site.id; this._goto(n, spot.x, spot.y, 'build', site.id); n.task = 'Building'; return true; }
        }
        break;
      }
      case 'seer': {
        const shrine = w.nearestBuildingOfType('shrine', n.x, n.y) || w.nearestBuildingOfType('hall', n.x, n.y);
        if (shrine) {
          const spot = w.nearestWalkable(shrine.x + 1, shrine.y) || w.nearestWalkable(shrine.x, shrine.y + 1);
          if (spot) { this._goto(n, spot.x, spot.y, 'seer-work', shrine.id); n.task = 'Monitoring subspace channels'; return true; }
        }
        break;
      }
      case 'elder': {
        // visit the sick sometimes
        const sick = w.npcs.find(o => o.alive && o !== n && o.sick);
        if (sick && this.rng.chance(0.6)) {
          const home = sick.homeId ? w.buildingById(sick.homeId) : null;
          if (home) { this._goto(n, home.x, home.y + 1, 'visit', sick.id); n.task = `Visiting ${sick.name.split(' ')[0]}`; return true; }
        }
        break;
      }
      default: break;
    }
    // worker / fallback: help build if any site, else forage, else wander
    const site = w.buildings.find(b => b.built < 1);
    if (site && this.rng.chance(0.6)) {
      const spot = w.nearestWalkable(site.x + 1, site.y);
      if (spot) { n.rt.workTarget = site.id; this._goto(n, spot.x, spot.y, 'build', site.id); n.task = 'Helping with construction'; return true; }
    }
    const berry = this._findBerryTile(n, false, 10);
    if (berry && this.rng.chance(0.5)) { this._goto(n, berry.x, berry.y, 'forage'); n.task = 'Scanning for edible flora'; return true; }
    return false;
  }

  _planSocial(n) {
    const w = this.world;
    // find a candidate: someone nearby with non-negative opinion, or a stranger to meet
    let best = null, bestScore = -Infinity;
    for (const o of w.npcs) {
      if (!o.alive || o === n || o.age < 3) continue;
      if (o.rt.plan && o.rt.plan.steps[o.rt.plan.idx] && ['sleep', 'shelter', 'work'].includes(o.rt.plan.steps[o.rt.plan.idx].type)) continue;
      const op = n.opinions[o.id] ?? 0;
      const d = Math.hypot(o.x - n.x, o.y - n.y);
      const score = op * 0.5 - d * 2 + (w.festival ? 20 : 0);
      if (score > bestScore) { bestScore = score; best = o; }
    }
    if (best) {
      const spot = w.nearestWalkable(best.x, best.y, 4);
      if (spot) {
        n.rt.meetId = best.id;
        this._goto(n, spot.x, spot.y, 'meet');
        n.task = w.festival ? 'Looking for friends at the festival' : `Seeking out ${best.name.split(' ')[0]}`;
        return true;
      }
    }
    return false;
  }

  _goto(n, x, y, action, arg = null) {
    const path = findPath(this.world, n.x, n.y, x + 0.5, y + 0.5);
    n.rt.plan.steps.push({ type: path === null ? 'wait' : 'goto', x, y, action, arg, path: path || [] });
    if (path === null) {
      // teleport-snap fallback if unreachable (rare island edges)
      n.x = x + 0.5; n.y = y + 0.5;
    }
  }

  // ---------------- movement & arrival (real-time) ----------------
  _moveNPCs(dt) {
    const w = this.world;
    for (const n of w.npcs) {
      if (!n.alive) continue;
      const plan = n.rt.plan;
      if (!plan || plan.idx >= plan.steps.length) continue;
      const step = plan.steps[plan.idx];

      if (step.type === 'goto') {
        if (!n.rt.path || n.rt.pathDone) {
          n.rt.path = step.path;
          n.rt.pathDone = false;
        }
        const bUnder = this.world.buildingAt(Math.floor(n.x), Math.floor(n.y));
        const roadMul = bUnder && bUnder.type === 'road' ? 1.5 : 1;   // paved roads quicken steps
        const speed = (n.age < 16 ? 1.6 : 1.15) * (n.sick ? 0.55 : 1) * (n.stats.energy < 20 ? 0.7 : 1) * roadMul;
        let remaining = speed * dt;
        n.rt.moving = true;
        while (remaining > 0 && n.rt.path && n.rt.path.length) {
          const wp = n.rt.path[0];
          const dx = wp.x + 0.5 - n.x, dy = wp.y + 0.5 - n.y;
          const d = Math.hypot(dx, dy);
          if (d <= remaining) {
            n.x = wp.x + 0.5; n.y = wp.y + 0.5;
            n.rt.path.shift();
            remaining -= d;
            if (!n.rt.path.length) { n.rt.pathDone = true; this._onStepDone(n, step); }
          } else {
            n.x += (dx / d) * remaining;
            n.y += (dy / d) * remaining;
            remaining = 0;
          }
        }
        if (!n.rt.path || !n.rt.path.length) { n.rt.pathDone = true; this._onStepDone(n, step); }
      } else {
        n.rt.moving = false;
        this._onStepDone(n, step); // work/wait steps resolve via timers set on entry
      }
      // advance past completed steps
      if (step.done) plan.idx++;
    }
  }

  _onStepDone(n, step) {
    const w = this.world;
    if (step.done) return;
    switch (step.action) {
      case 'sleep':
        n.rt.sleeping = true;
        n.rt.waitHours = (w.metrics.hour >= 22) ? (30 - w.metrics.hour) : (6 - w.metrics.hour || 6);
        step.done = true;
        n.task = 'Sleeping';
        break;
      case 'shelter':
        n.rt.sleeping = false;
        n.rt.waitHours = Math.round(this.rng.range(2, 5));
        step.done = true;
        n.task = 'Sheltering from the storm';
        break;
      case 'eat-home': this._doEatHome(n); step.done = true; break;
      case 'harvest': this._doHarvest(n, step.arg); step.done = true; break;
      case 'tend':
        n.rt.waitHours = 3; n.rt.workAction = { type: 'tend', arg: step.arg };
        step.done = true; n.task = 'Tending the hydroponics bay';
        break;
      case 'forage': this._doForage(n); step.done = true; break;
      case 'fish':
        if (w.storm) { n.task = 'The shoals are too rough'; n.rt.replanIn = 2; step.done = true; break; }
        n.rt.waitHours = 3; n.rt.workAction = { type: 'fish' };
        step.done = true; n.task = 'Sampling the shallows';
        break;
      case 'chop':
        n.rt.waitHours = 2; n.rt.workAction = { type: 'chop' };
        step.done = true; n.task = 'Extracting tritanium';
        break;
      case 'build':
        n.rt.waitHours = 3; n.rt.workAction = { type: 'build', arg: step.arg };
        step.done = true; n.task = 'Building';
        break;
      case 'seer-work':
        n.rt.waitHours = 4; n.rt.workAction = { type: 'seer', arg: step.arg };
        step.done = true; n.task = 'Monitoring subspace channels';
        break;
      case 'visit': this._doVisit(n, step.arg); step.done = true; break;
      case 'meet': this._tryMeet(n, step.arg); step.done = true; break;
      case 'festive':
        n.rt.waitHours = this.rng.range(2, 6);
        step.done = true; n.task = 'Enjoying the festival';
        break;
      case 'flee':
        n.rt.waitHours = 2; step.done = true; n.task = 'Catching my breath';
        break;
      case 'wander':
        n.rt.waitHours = this.rng.range(1, 3); step.done = true;
        break;
      default:
        step.done = true;
        break;
    }
    if (step.type === 'wait') { n.rt.waitHours = 2; step.done = true; }
  }

  // ---------------- actions ----------------
  _doEatHome(n) {
    const w = this.world;
    if (w.stockpile.food >= 1) {
      w.stockpile.food -= 1;
      n.stats.satiety = clamp(n.stats.satiety + this.rng.range(38, 55), 0, 100);
      n.task = 'Eating';
      if (w.stockpile.food < 4 && this.rng.chance(0.25)) {
        addMemory(w, n, 'concern', 'Meals are getting thinner. The ration stores worry me.', 2, 'thin-meals');
      }
    } else {
      n.stats.satiety = clamp(n.stats.satiety + 8, 0, 100);
      n.task = 'Picking at scraps';
    }
    n.rt.waitHours = 1;
    n.stats.mood = clamp(n.stats.mood + 2, 0, 100);
  }

  _doHarvest(n, farmId) {
    const w = this.world;
    const farm = w.buildingById(farmId);
    if (!farm || !farm.crop || farm.crop.growth < 1) { n.task = 'The field is not ready'; return; }
    let yield_ = 12 + (hasTrait(n, 'quick') ? 3 : 0);
    if (w.blightNext) { yield_ = Math.round(yield_ * 0.25); w.blightNext = false; w.addLog('The contaminated hydroponics yield almost nothing.', 'warn'); }
    w.stockpile.food += yield_;
    farm.crop.growth = 0;
    n.stats.satiety = clamp(n.stats.satiety + 12, 0, 100);
    n.task = 'Harvesting';
    addMemory(w, n, 'event', `Pulled a good harvest from the fields — about ${yield_} portions.`, 2);
    this.game.fx?.('harvest', farm.x, farm.y);
  }

  _doForage(n) {
    const w = this.world;
    const x = Math.floor(n.x), y = Math.floor(n.y);
    const t = w.tileAt(x, y);
    let spot = (t && t.berry > 0) ? { x, y, t } : this._findBerryTile(n, true);
    if (!spot) { n.task = 'Finding nothing to forage'; n.rt.workTarget = null; return; }
    const gain = spot.t.berry;
    spot.t.berry = 0;
    w.stockpile.food += gain * 1.6;
    n.stats.satiety = clamp(n.stats.satiety + gain * 7, 0, 100);
    n.task = 'Foraging';
    w.terrainVersion++;
    this.game.fx?.('forage', spot.x, spot.y);
  }

  _doTend(n, farmId) {
    const w = this.world;
    const farm = w.buildingById(farmId);
    if (!farm || !farm.crop) return;
    farm.crop.growth = clamp(farm.crop.growth + this.rng.range(0.10, 0.2), 0, 1);
    n.stats.satiety = clamp(n.stats.satiety - 2, 0, 100);
    n.task = 'Tending the hydroponics bay';
    if (this.rng.chance(0.1)) addMemory(w, n, 'event', 'Recalibrated the hydroponics bay. The crop answers care with patience.', 1);
    this.game.fx?.('tend', farm.x, farm.y);
  }

  _doFish(n) {
    const w = this.world;
    const gain = this.rng.range(2.5, 4.5) * (hasTrait(n, 'quick') ? 1.25 : 1);
    w.stockpile.food += gain;
    n.stats.satiety = clamp(n.stats.satiety + 20, 0, 100);
    n.task = 'Fishing';
    if (this.rng.chance(0.15)) addMemory(w, n, 'event', 'A good day on the water. The shallows gave up their silver.', 2);
    this.game.fx?.('fish', Math.round(n.x), Math.round(n.y));
  }

  _doChop(n) {
    const w = this.world;
    const tile = this._findTreeTile(n, true);
    if (!tile) { n.task = 'No trees nearby'; return; }
    tile.tree = 0;
    let gain = 3 + (hasTrait(n, 'strong') ? 1 : 0);
    if (w.buildingsOfType('workshop').length) gain += 1;
    w.stockpile.wood += gain;
    n.task = 'Extracting tritanium';
    w.terrainVersion++;
    this.game.fx?.('chop', tile.x, tile.y);
    if (this.rng.chance(0.08)) addMemory(w, n, 'event', 'Pulled a crystal-wood core rich in tritanium. It will make good plating.', 2);
  }

  _doBuild(n, buildingId) {
    const w = this.world;
    const b = w.buildingById(buildingId);
    if (!b || b.built >= 1) return;
    const cost = Math.max(1, Math.round((BUILD_COSTS[b.type] || 10) / 3));
    if (w.stockpile.wood < cost) {
      n.task = 'Waiting for tritanium';
      return;
    }
    w.stockpile.wood -= cost;
    b.built = clamp(b.built + 0.34 * (hasTrait(n, 'quick') ? 1.25 : 1), 0, 1);
    n.task = 'Building';
    this.game.fx?.('build', b.x, b.y);
    if (b.built >= 1) {
      w.addLog(`${BUILD_NAMES[b.type] || 'Structure'} completed.`, 'good');
      this.rememberAllNear(b.x, b.y, 8, 'event', `The new ${BUILD_NAMES[b.type]?.toLowerCase() || 'building'} is finished.`, 2);
      if (b.type === 'shrine') w.metrics.faith += 8;
      if (b.type === 'hall') w.metrics.faith += 4;
    }
  }

  _doSeerWork(n, buildingId) {
    const w = this.world;
    w.metrics.faith = clamp(w.metrics.faith + 2, 0, 100);
    n.stats.faith = clamp(n.stats.faith + 4, 0, 100);
    n.stats.awareness = clamp(n.stats.awareness + 2, 0, 100);
    this.rememberAllNear(n.x, n.y, 6, 'event', 'The comms officer logged strange readings — patterns inside the static.', 1);
    if (this.rng.chance(0.3)) {
      addMemory(w, n, 'event', 'The signal is clearer now. Someone out there is answering.', 3);
    }
    this.game.fx?.('faith', Math.round(n.x), Math.round(n.y));
  }

  _doVisit(n, sickId) {
    const w = this.world;
    const sick = w.npcs.find(o => o.id === sickId);
    if (!sick || !sick.alive) return;
    n.task = 'Visiting the sick';
    sick.stats.mood = clamp(sick.stats.mood + 10, 0, 100);
    if (sick.sick && this.rng.chance(0.35)) {
      sick.sick = false; sick.sickDays = 0;
      addMemory(w, sick, 'life', `${n.name} sat by my bed and coaxed the fever out of me.`, 4);
      w.addLog(`${n.name.split(' ')[0]} has helped ${sick.name.split(' ')[0]} recover.`, 'good');
    }
    addMemory(w, n, 'social', `Sat with ${sick.name}, who is laid low. Small kindnesses matter.`, 2);
  }

  _tryMeet(n) {
    const w = this.world;
    const otherId = n.rt.meetId;
    n.rt.meetId = null;
    const o = w.npcs.find(x => x.id === otherId);
    if (!o || !o.alive) return;
    const d = Math.hypot(o.x - n.x, o.y - n.y);
    if (d > 2.2) return; // missed each other
    this._converse(n, o);
  }

  _converse(a, b) {
    const w = this.world;
    if ((a.rt.convoCd || 0) > 0 || (b.rt.convoCd || 0) > 0) return;
    if (this._convosThisHour > 6) return;
    this._convosThisHour++;
    a.rt.convoCd = w.festival ? 6 : 24;
    b.rt.convoCd = w.festival ? 6 : 24;

    const compat = this.rng.chance(0.72);
    const delta = compat ? this.rng.int(4, 10) : -this.rng.int(3, 8);
    this.opinionShift(a, b, delta);
    this.opinionShift(b, a, delta + this.rng.int(-2, 2));

    a.stats.social = clamp(a.stats.social + 18, 0, 100);
    b.stats.social = clamp(b.stats.social + 18, 0, 100);
    a.stats.mood = clamp(a.stats.mood + (compat ? 5 : -3), 0, 100);
    b.stats.mood = clamp(b.stats.mood + (compat ? 5 : -3), 0, 100);
    a.stats.awareness = clamp(a.stats.awareness + 1, 0, 100);
    b.stats.awareness = clamp(b.stats.awareness + 1, 0, 100);

    const an = a.name.split(' ')[0], bn = b.name.split(' ')[0];
    if (compat) {
      addMemory(w, a, 'social', `A good talk with ${b.name}. We laughed about the weather and the harvest.`, 2);
      addMemory(w, b, 'social', `A good talk with ${a.name}. Time moves too quickly in good company.`, 2);
    } else {
      addMemory(w, a, 'social', `A sour exchange with ${b.name}. We part unsettled.`, 2);
      addMemory(w, b, 'social', `Words with ${a.name} left a bad taste.`, 2);
    }
    if (this.rng.chance(0.25)) {
      const topics = [
        `${an} and ${bn} compare sensor logs.`,
        `${bn} asks ${an} about life aboard the old ships.`,
        `${an} complains about the rations; ${bn} listens.`,
        `Laughter drifts from where ${an} and ${bn} are talking.`
      ];
      w.addLog(this.rng.pick(topics), 'chat');
    }
    this.game.fx?.('talk', Math.round(a.x), Math.round(a.y));
  }

  // ---------------- helpers: find resources ----------------
  _nearFire(x, y, r) {
    for (const f of this.world.fires) {
      if (Math.hypot(f.x - x, f.y - y) < r) return f;
    }
    return null;
  }

  _findMatureFarm(n) {
    return this.world.buildings.find(b => b.type === 'farm' && b.built >= 1 && b.crop && b.crop.growth >= 1);
  }

  _myFarm(n) {
    if (!n.rt.workTarget) return null;
    const b = this.world.buildingById(n.rt.workTarget);
    return b && b.type === 'farm' ? b : null;
  }

  _findFreeFarm(n) {
    return this.world.buildings.find(b => b.type === 'farm' && b.built >= 1 && (!b.crop || b.crop.growth < 1));
  }

  _findTreeTile(n, adjacentOnly = false) {
    const w = this.world;
    let best = null, bd = Infinity;
    for (let y = 0; y < w.h; y++) {
      for (let x = 0; x < w.w; x++) {
        const t = w.tiles[y * w.w + x];
        if (t.tree <= 0 || t.build >= 0) continue;
        const d = Math.hypot(x - n.x, y - n.y);
        if (adjacentOnly && d > 1.6) continue;
        if (d < bd) { bd = d; best = { x, y, t }; }
      }
    }
    return best;
  }

  _findBerryTile(n, adjacentOnly = false, maxDist = Infinity) {
    const w = this.world;
    let best = null, bd = Infinity;
    for (let y = 0; y < w.h; y++) {
      for (let x = 0; x < w.w; x++) {
        const t = w.tiles[y * w.w + x];
        if (t.berry <= 0) continue;
        const d = Math.hypot(x - n.x, y - n.y);
        if (adjacentOnly && d > 1.6) continue;
        if (d > maxDist) continue;
        if (d < bd) { bd = d; best = { x, y, t }; }
      }
    }
    return best;
  }

  pickRandomBerryTile() {
    const opts = this.world.tiles.filter(t => t.berry > 0);
    return opts.length ? this.rng.pick(opts) : null;
  }

  _findFishSpot(n) {
    const w = this.world;
    let best = null, bd = Infinity;
    for (let y = 0; y < w.h; y++) {
      for (let x = 0; x < w.w; x++) {
        const t = w.tiles[y * w.w + x];
        if (!t.fish) continue;
        const d = Math.hypot(x - n.x, y - n.y);
        if (d < bd) { bd = d; best = { x, y, t }; }
      }
    }
    return best;
  }

  // ---------------- life events ----------------
  _killNPC(n, cause) {
    const w = this.world;
    n.alive = false;
    w.metrics.deaths++;
    w.addLog(`${n.name} has died of ${cause}.`, 'death');
    // free home
    if (n.homeId) {
      const h = w.buildingById(n.homeId);
      if (h) h.residents = h.residents.filter(id => id !== n.id);
    }
    // mourners
    for (const o of w.npcs) {
      if (!o.alive || o === n) continue;
      const op = o.opinions[n.id] ?? 0;
      const close = op > 30 || o.partnerId === n.id || o.homeId === n.homeId;
      if (close) {
        o.stats.mood = clamp(o.stats.mood - this.rng.range(8, 16), 0, 100);
        addMemory(w, o, 'life', `${n.name} is gone — taken by ${cause}. The colony is smaller now.`, 5);
      }
    }
    // partner cleanup
    for (const o of w.npcs) if (o.partnerId === n.id) o.partnerId = null;
    this.game.fx?.('death', Math.round(n.x), Math.round(n.y));
  }

  _tickBirths(alive) {
    const w = this.world;
    if (w.npcs.filter(n => n.alive).length >= 60) return;
    if (w.housingFree() <= 0) return;
    for (const n of alive) {
      if (n.age < 18 || n.age > 44 || n.job === 'child') continue;
      if (!n.partnerId) continue;
      const p = w.npcs.find(o => o.id === n.partnerId);
      if (!p || !p.alive || p.age < 18) continue;
      if (n.rt.birthCd > 0) continue;
      if (w.stockpile.food < 22) continue;
      if (this.rng.chance(0.10)) {
        const baby = createNPC(w, this.rng, { age: 0, job: 'child', bornDay: w.metrics.day });
        baby.homeId = n.homeId;
        baby.x = n.x; baby.y = n.y;
        const spot = w.nearestWalkable(n.x, n.y, 4);
        if (spot) { baby.x = spot.x + 0.5; baby.y = spot.y + 0.5; }
        baby.backstory = `Born on the planet in ${w.seasonName().toLowerCase()} of year ${w.yearOf()}, to ${n.name} and ${p.name}. The colony gathered to welcome ${baby.name}.`;
        w.npcs.push(baby);
        if (n.homeId) { const h = w.buildingById(n.homeId); if (h) h.residents.push(baby.id); }
        n.rt.birthCd = 14; p.rt.birthCd = 14;
        w.metrics.births++;
        w.stockpile.food -= 3;
        w.addLog(`A child is born to ${n.name} and ${p.name}. They name the baby ${baby.name}.`, 'good');
        addMemory(w, n, 'life', `${baby.name} was born. I hold ${baby.name.split(' ')[0]} and feel the future in my arms.`, 5);
        addMemory(w, p, 'life', `${baby.name} was born. I hold ${baby.name.split(' ')[0]} and feel the future in my arms.`, 5);
        this.rememberAllNear(baby.x, baby.y, 6, 'social', `A child was born — ${baby.name}.`, 2);
        this.game.fx?.('birth', baby.x, baby.y);
      }
    }
    for (const n of alive) if (n.rt.birthCd > 0) n.rt.birthCd--;
  }

  _tickRomance(alive) {
    const w = this.world;
    for (const n of alive) {
      if (n.partnerId || n.age < 18) continue;
      let best = null, bestOp = 65;
      for (const [oid, v] of Object.entries(n.opinions)) {
        const o = w.npcs.find(x => x.id === +oid);
        if (!o || !o.alive || o.age < 18 || o.partnerId) continue;
        if (v > bestOp) { bestOp = v; best = o; }
      }
      if (best && best.opinions[n.id] > 65) {
        n.partnerId = best.id;
        best.partnerId = n.id;
        addMemory(w, n, 'life', `${best.name} and I have become something more than friends. My chest feels wide open.`, 5);
        addMemory(w, best, 'life', `${n.name} and I have become something more than friends. My chest feels wide open.`, 5);
        w.addLog(`${n.name} and ${best.name} are courting.`, 'good');
      }
    }
  }

  _tickRegrowth() {
    const w = this.world;
    // every day: some berries return, burnt tiles recover, rare saplings
    let changed = false;
    for (const t of w.tiles) {
      if (t.berry > 0 && t.berry < 4 && this.rng.chance(0.25)) { t.berry++; changed = true; }
      if (t.burnt > 0) {
        t.burnt++;
        if (t.burnt > 18 && this.rng.chance(0.1)) { t.burnt = 0; t.tree = 1; changed = true; }
      }
      if ((t.biome === 'forest' || t.biome === 'grass') && t.tree === 0 && t.build < 0 && this.rng.chance(0.012)) { t.tree = 1; changed = true; }
    }
    if (changed) w.terrainVersion++;
  }

  _tickFires() {
    const w = this.world;
    const now = w.globalHour;
    for (const f of w.fires.slice()) {
      if (now > f.until) {
        w.fires = w.fires.filter(x => x !== f);
        const t = w.tileAt(f.x, f.y);
        if (t) { t.burnt = 1; t.tree = 0; }
        w.terrainVersion++;
        continue;
      }
      // spread
      if (this.rng.chance(0.4)) {
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        const [dx, dy] = this.rng.pick(dirs);
        const t = w.tileAt(f.x + dx, f.y + dy);
        if (t && (t.tree > 0 || t.biome === 'grass' || t.biome === 'forest') && t.build < 0 && !w.fires.some(o => o.x === f.x + dx && o.y === f.y + dy)) {
          w.fires.push({ x: f.x + dx, y: f.y + dy, until: now + this.rng.range(2, 5) });
          w.terrainVersion++;
        }
      }
    }
  }

  startFire() {
    const w = this.world;
    const candidates = [];
    for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
      const t = w.tiles[y * w.w + x];
      if ((t.biome === 'grass' || t.biome === 'forest' || t.biome === 'beach') && t.build < 0 && !t.river) candidates.push({ x, y });
    }
    if (!candidates.length) return false;
    const spot = this.rng.pick(candidates);
    w.fires.push({ x: spot.x, y: spot.y, until: w.globalHour + this.rng.range(3, 6) });
    return true;
  }

  // ---------------- jobs ----------------
  assignJob(n) {
    const w = this.world;
    if (n.age < 16) { n.job = 'child'; return; }
    const counts = {};
    for (const o of w.npcs) if (o.alive) counts[o.job] = (counts[o.job] || 0) + 1;
    const farms = w.buildingsOfType('farm').length;
    const houses = w.housingCapacity();
    const want = {
      farmer: Math.max(2, farms * 2),
      lumber: 4,
      fisher: w.data.fishSpots > 6 ? 3 : 1,
      builder: w.buildings.some(b => b.built < 1) ? 3 : 2,
      seer: 1 + (w.metrics.faith > 50 ? 1 : 0),
      elder: Math.max(1, Math.floor(w.npcs.filter(o => o.alive && o.age > 55).length * 0.5))
    };
    const deficits = Object.entries(want)
      .map(([job, need]) => ({ job, deficit: need - (counts[job] || 0) }))
      .filter(e => e.deficit > 0)
      .sort((a, b) => b.deficit - a.deficit);
    n.job = deficits.length ? deficits[0].job : 'worker';
    if (n.age > 62) n.job = 'elder';
  }

  _balanceJobs() {
    for (const n of this.world.npcs) {
      if (!n.alive || n.job === 'child' || n.age < 16) continue;
      // occasionally reassign stuck/underused roles
      if (n.job === 'farmer' && this.world.buildingsOfType('farm').length === 0) this.assignJob(n);
      if (n.job === 'builder' && n.job === 'builder' && !this.world.buildings.some(b => b.built < 1) && this.rng.chance(0.3)) {
        // builders keep as standby; fine
      }
    }
  }

  _considerAutoBuild() {
    const w = this.world;
    if (w.buildings.some(b => b.built < 1)) return; // already building
    const pop = w.npcs.filter(n => n.alive).length;
    if (w.housingFree() < 2 && w.stockpile.wood >= BUILD_COSTS.house + 6) {
      const spot = this._findBuildSpot();
      if (spot) {
        w.addBuilding('house', spot.x, spot.y, 0);
        w.addLog(`The colony plans a new hab module near the commons.`, 'info');
        return;
      }
    }
    if (w.buildingsOfType('farm').length < Math.ceil(pop / 8) && w.stockpile.wood >= BUILD_COSTS.farm + 8) {
      const spot = this._findBuildSpot(3);
      if (spot) w.addBuilding('farm', spot.x, spot.y, 0);
    }
  }

  _findBuildSpot(minDistFromBuildings = 2) {
    const w = this.world;
    const site = w.villageSite;
    for (let tries = 0; tries < 80; tries++) {
      const x = site.x + this.rng.int(-9, 9);
      const y = site.y + this.rng.int(-9, 9);
      if (!w.isBuildable(x, y)) continue;
      let ok = true;
      for (const b of w.buildings) {
        if (Math.max(Math.abs(b.x - x), Math.abs(b.y - y)) < minDistFromBuildings) { ok = false; break; }
      }
      if (ok) return { x, y };
    }
    return null;
  }

  // ---------------- events orchestration ----------------
  _startEvent(def) {
    const w = this.world;
    const endsDay = def.duration > 0 ? w.metrics.day + def.duration : w.metrics.day;
    const entry = { id: def.id, name: def.name, icon: def.icon, endsDay };
    w.activeEvents.push(entry);
    if (def.onStart) def.onStart(this);
    this.game.onEventStarted?.(entry);
    if (def.duration === 0) this._endEvent(entry);
  }

  _endEvent(entry) {
    const w = this.world;
    w.activeEvents = w.activeEvents.filter(e => e !== entry);
    const def = EVENTS[entry.id];
    if (def && def.onEnd) def.onEnd(this);
  }

  triggerEventById(id) {
    const def = EVENTS[id];
    if (!def) return false;
    this._startEvent(def);
    return true;
  }

  rememberAll(type, text, w = 2, key = null) {
    for (const n of this.world.npcs) {
      if (n.alive && n.age >= 10) this.addMemory(n, type, text, w, key);
    }
  }

  rememberAllNear(x, y, r, type, text, w = 2) {
    for (const n of this.world.npcs) {
      if (n.alive && Math.hypot(n.x - x, n.y - y) < r) this.addMemory(n, type, text, w);
    }
  }

  addMemory(npc, type, text, w = 2, key = null) {
    addMemory(this.world, npc, type, text, w, key);
  }

  opinionShift(npc, other, delta) {
    const cur = npc.opinions[other.id] ?? 0;
    npc.opinions[other.id] = clamp(cur + delta, -100, 100);
  }

  spawnMigrants(count) {
    const w = this.world;
    const names = [];
    // find a beach landing spot
    let landing = null;
    for (let tries = 0; tries < 200; tries++) {
      const x = this.rng.int(2, w.w - 3), y = this.rng.int(2, w.h - 3);
      const t = w.tileAt(x, y);
      if (t && t.biome === 'beach' && w.isWalkable(x, y)) { landing = { x, y }; break; }
    }
    if (!landing) landing = w.nearestWalkable(w.villageSite.x + 8, w.villageSite.y + 8, 14) || { x: w.villageSite.x, y: w.villageSite.y };
    for (let i = 0; i < count; i++) {
      const npc = createNPC(w, this.rng, { age: this.rng.int(18, 45) });
      npc.x = landing.x + 0.5; npc.y = landing.y + 0.5;
      npc.stats.mood = this.rng.range(35, 60);
      // give them a home if free
      const freeHouse = w.buildings.find(b => b.type === 'house' && b.built >= 1 && b.residents.length < 4 && !w.npcs.some(n => n.alive && n.homeId === b.id));
      if (freeHouse) { npc.homeId = freeHouse.id; freeHouse.residents.push(npc.id); }
      w.npcs.push(npc);
      this.addMemory(npc, 'life', `I came down in the last colony shuttle, seeking ground that would keep me.`, 4);
      names.push(npc.name.split(' ')[0]);
      this.assignJob(npc);
    }
    return names;
  }

  // ---------------- player command actions ----------------
  playerBuild(type, x, y) {
    const w = this.world;
    if (!BUILD_COSTS[type]) return { ok: false, msg: 'Unknown structure.' };
    if (!w.isBuildable(x, y)) return { ok: false, msg: 'Cannot build there.' };
    if (w.stockpile.wood < BUILD_COSTS[type]) return { ok: false, msg: `Needs ${BUILD_COSTS[type]} tritanium — the store holds ${Math.floor(w.stockpile.wood)}.` };
    const b = w.addBuilding(type, x, y, 0);
    if (type === 'road') b.built = 1;   // paving is a day's work, not a season
    w.addLog(`Lt. Cmdr. Sato marks out ground for a ${BUILD_NAMES[type]}. Engineers will tend it.`, 'good');
    this.rememberAllNear(x, y, 10, 'player', `Commander Sato marked out ground for a ${BUILD_NAMES[type].toLowerCase()}. The engineers will build it.`, 3);
    return { ok: true, msg: `${BUILD_NAMES[type]} foundation marked.`, building: b };
  }

  playerBlessNpc(npc) {
    const w = this.world;
    if (w.influence < 15) return { ok: false, msg: 'Not enough Command Authority (needs 15).' };
    w.influence -= 15;
    npc.stats.mood = clamp(npc.stats.mood + 18, 0, 100);
    npc.stats.health = clamp(npc.stats.health + 10, 0, 100);
    if (npc.sick && this.rng.chance(0.6)) { npc.sick = false; npc.sickDays = 0; }
    this.addMemory(npc, 'player', 'Commander Sato put a hand on my shoulder and asked after me by name. That matters more than I can say.', 4);
    this.game.fx?.('bless', Math.round(npc.x), Math.round(npc.y));
    return { ok: true, msg: `${npc.name.split(' ')[0]} straightens at the Commander\'s regard.` };
  }

  playerSpawnResources(x, y) {
    const w = this.world;
    if (w.influence < 12) return { ok: false, msg: 'Not enough Command Authority (needs 12).' };
    let done = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const t = w.tileAt(x + dx, y + dy);
        if (!t) continue;
        if ((t.biome === 'grass' || t.biome === 'forest') && t.build < 0) {
          if (this.rng.chance(0.5)) { t.tree = Math.min(3, (t.tree || 0) + 2); done++; }
          else if (t.tree > 0) { t.berry = Math.min(4, t.berry + 2); done++; }
        }
      }
    }
    if (!done) return { ok: false, msg: 'Nothing grew there — try grass or forest.' };
    w.influence -= 12;
    w.terrainVersion++;
    this.rememberAllNear(x, y, 8, 'player', 'A supply pod came down exactly where the Commander marked it. Starfleet logistics never ceases to amaze.', 3);
    this.game.fx?.('bless', x, y);
    return { ok: true, msg: 'Supply pod deployed — provisions and seedlings.' };
  }

  playerFire() {
    const w = this.world;
    if (w.influence < 20) return { ok: false, msg: 'Not enough Command Authority (needs 20).' };
    if (!this.startFire()) return { ok: false, msg: 'Nowhere dry to burn.' };
    w.influence -= 20;
    this.rememberAll('player', 'A controlled burn, authorized from on high. The drones set the grass alight on signal.', 3);
    this.game.fx?.('bless', ...(() => { const f = w.fires[w.fires.length - 1]; return [f.x, f.y]; })());
    return { ok: true, msg: 'Controlled burn authorized.' };
  }

  playerCallStorm() {
    const w = this.world;
    if (w.influence < 25) return { ok: false, msg: 'Not enough Command Authority (needs 25).' };
    if (w.storm) return { ok: false, msg: 'An ion storm is already overhead.' };
    w.influence -= 25;
    this._startEvent(EVENTS.storm);
    this.rememberAll('player', 'The Commander signaled the survey probe. The ionosphere answered with thunder.', 3);
    return { ok: true, msg: 'The ionosphere crackles at the Commander\'s signal.' };
  }
}

// local copy of trait lookup to avoid circular imports
import { TRAITS } from './names.js';
const TRAIT_LOOKUP = Object.fromEntries(TRAITS.map(t => [t.id, t]));