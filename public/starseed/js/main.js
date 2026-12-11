// WORLDSEED main application: orchestration, input handling, game loop.
import { World } from './world.js';
import { Simulation, BUILD_NAMES, BUILD_COSTS } from './sim.js';
import { Renderer } from './render.js';
import { AudioSys } from './audio.js';
import { DialogueEngine } from './dialogue.js';
import { UI } from './ui.js';
import { createNPC, addMemory } from './npc.js';
import { RNG, randomSeedString } from './rng.js';
import { loadSettings, hasLocalSave, localSaveInfo, saveLocal } from './save.js';
import { SECTORS, INSPECTION_DAYS } from './sectors.js';
import { SectorAction } from './combat.js';
import { MISSIONS } from './story.js';
import { Cutscene } from './cutscene.js';

class Game {
  constructor() {
    this.audio = new AudioSys();
    this.dialogue = new DialogueEngine(this);
    this.renderer = null;
    this.ui = null;
    this.selectedNpc = null;
    this.selectedBuilding = null;
    this.buildMode = null;
    this.bountyMode = null; // true = bounty targeting; false = off
    this.mode = 'outpost';   // 'outpost' | 'sector' | 'credits'
    this.sectors = SECTORS;
    this.combat = null;
    this._autosaveTimer = 0;

    const canvas = document.getElementById('world-canvas');
    this.renderer = new Renderer(canvas);
    this.ui = new UI(this);

    const settings = loadSettings();
    this.ui.applySettings(settings);

    this._bindCanvas(canvas);
    this._bindKeyboard();

    // boot: load last save or grow a fresh world
    const bootMsg = document.getElementById('boot-msg');
    const btnBoot = document.getElementById('btn-boot');
    if (hasLocalSave()) {
      const info = localSaveInfo();
      bootMsg.textContent = `Colony log recovered — sector "${info?.seed}", stardate day ${info?.day}.`;
      btnBoot.classList.remove('hidden');
      btnBoot.textContent = 'Resume saved world';
      btnBoot.addEventListener('click', () => this._boot(true), { once: true });
    } else {
      const seed = randomSeedString();
      this.newWorld(seed);
      bootMsg.textContent = `Sector "${seed}" — an uncharted world takes shape.`;
      btnBoot.classList.remove('hidden');
      btnBoot.addEventListener('click', () => this._boot(false), { once: true });
    }

    this._lastTs = performance.now();
    requestAnimationFrame((t) => this._loop(t));
  }

  async _boot(loadSave) {
    this.audio.unlock();
    const s = loadSettings();
    if (s.sound !== undefined) this.audio.setEnabled(s.sound);
    if (loadSave) {
      const m = await import('./save.js');
      const ok = m.loadLocal(this);
      if (!ok) this.newWorld(randomSeedString());
    } else if (!this.world) {
      this.newWorld(randomSeedString());
    }
    document.getElementById('boot-overlay').classList.add('gone');
    setTimeout(() => document.getElementById('boot-overlay').remove(), 700);
    this.booted = true;
    if (!loadSave) {
      this.ui.toast('The colony is quiet. Press ▶ to begin — or ask a colonist how they are, Commander.', 'ok');
    } else {
      this.ui.toast('Welcome back to the outpost, Commander.', 'ok');
    }
  }

  adoptWorld(world) {
    this.world = world;
    this.sim = new Simulation(this);
    this.renderer.setWorld(world);
    this.selectedNpc = null;
    this.selectedBuilding = null;
    this.buildMode = null;
    this.renderer.buildGhost = null;
    if (!world.progress) {
      world.progress = {
        act: 1, cleared: [], fails: 0,
        inspectDay: INSPECTION_DAYS[0], verdict: null, ended: null,
        missions: [], passes: 0, lastBrief: null, prologue: false
      };
    }
    this.mode = 'outpost';
    this.combat = null;
    this.ui.onWorldChanged();
  }

  // ---------- sector actions (act mode) ----------
  enterSector(sector) {
    if (this.mode !== 'outpost') return;
    if (this.cutscene && !this.cutscene.finished) this.cutscene.finish();
    this.mode = 'sector';
    this.combat = new SectorAction(this, sector);
    document.getElementById('sector-hud').classList.remove('hidden');
    document.getElementById('modal-sectors').classList.add('hidden');
    document.body.classList.add('in-sector');
    this.ui.toast(`${sector.icon} ${sector.name} — ${sector.subtitle}`, 'ok');
    this.audio.eventStinger();
  }

  exitToOutpost() {
    this.mode = 'outpost';
    this.combat = null;
    this.renderer.combatDraw = null;
    this.renderer.combatHud = null;
    this.renderer.setWorld(this.world);
    document.getElementById('sector-hud').classList.add('hidden');
    document.body.classList.remove('in-sector');
    this.ui.onWorldChanged();
  }

  onSectorResult(sector, result, msg, stats) {
    const w = this.world;
    const p = w.progress;
    if (result === 'win') {
      const shardBonus = (stats && stats.shards ? stats.shards : 0) * 2;
      w.influence = Math.min(100, w.influence + 12 + shardBonus);
      w.stockpile.food += 10;
      if (shardBonus) w.addLog(`Tritanium shards recovered: +${shardBonus} Authority.`, 'good');
      w.metrics.avgMood = Math.min(100, w.metrics.avgMood + 6);
      w.addLog(`Sector action complete: ${sector.name}. ${msg || ''}`.trim(), 'good');
      p.cleared.push(sector.id);
      const witness = w.npcs.find(n => n.alive && n.age >= 18);
      if (witness) addMemory(w, witness, 'life', `Sato held ${sector.name} while we fought. I will not forget her face.`, 4);
      this.ui.toast(`✔ ${sector.name} secured.`, 'ok');
    } else if (result === 'lose') {
      w.metrics.avgMood = Math.max(0, w.metrics.avgMood - 8);
      w.influence = Math.max(0, w.influence - 6);
      const hurt = w.npcs.find(n => n.alive && n.stats.satiety > 0);
      if (hurt) hurt.stats.sick = Math.max(hurt.stats.sick, 1);
      w.addLog(`Sector action failed at ${sector.name}. ${msg || ''}`.trim(), 'warn');
      this.ui.toast(`✘ ${sector.name} lost — ${msg || 'the team extracts.'}`, 'warn');
    } else {
      w.addLog(`Away team recalled from ${sector.name}.`, 'info');
    }
    this.exitToOutpost();
    if (result === 'win' && sector.id === 'core' && !p.ended) this.enterCredits('triumph');
  }

  // ---------- story missions & cutscenes ----------
  playCutscene(title, lines, onDone) {
    if (this._skipCutscenes) { if (onDone) onDone(); return; }
    this.cutscene = new Cutscene(this, { title, lines, onDone });
  }

  _checkStory() {
    if (!this.booted) return;
    if (this.cutscene && !this.cutscene.finished) return;   // one cutscene at a time
    const p = this.world && this.world.progress;
    if (!p || p.ended) return;
    if (!p.prologue) {
      p.prologue = true;
      this.playCutscene('The Charter', [
        'Starfleet lost contact with the colony ship nine months ago.',
        'What washed ashore here is not a rescue — it is a beginning.',
        'You are Lt. Cmdr. Hoshi Sato. The colonists call you the Commander.',
        'Follow the charter. They are counting on you.'
      ]);
      return;
    }
    const cur = MISSIONS.find(m => !p.missions.includes(m.id));
    if (!cur) return;
    if (p.lastBrief !== cur.id) {
      p.lastBrief = cur.id;
      this.playCutscene(cur.title, cur.brief);
      return;   // completion is checked once the brief has been read
    }
    if (cur.goals.every(g => g.check(this))) {
      p.missions.push(cur.id);
      this.world.influence = Math.min(100, this.world.influence + cur.reward);
      this.world.addLog(`Mission complete — ${cur.title}. +${cur.reward} Authority.`, 'good');
      this.ui.toast(`✔ Mission complete — ${cur.title}`, 'ok');
      this.playCutscene(`${cur.title} — complete`, [cur.debrief]);
    }
  }

  // ---------- federation inspections ----------
  _checkInspection() {
    const p = this.world.progress;
    if (!p || p.ended || p.verdict) return;
    if (this.world.metrics.day >= p.inspectDay) this._runInspection();
  }

  _runInspection() {
    const w = this.world, p = w.progress;
    const pop = w.npcs.filter(n => n.alive).length;
    const score = Math.round(
      Math.min(40, (pop / 24) * 40) +
      Math.min(30, (w.metrics.avgMood / 100) * 30) +
      Math.min(30, (w.metrics.faith / 100) * 30)
    );
    const threshold = 46 + p.act * 3;
    const pass = score >= threshold;
    const data = { score, threshold, pass, pop, act: p.act };
    if (pass) {
      p.passes = (p.passes || 0) + 1;
      p.act = Math.min(SECTORS.length, p.act + 1);
      p.inspectDay = INSPECTION_DAYS[Math.min(p.act - 1, INSPECTION_DAYS.length - 1)];
      p.verdict = null;
      w.influence = Math.min(100, w.influence + 8);
      this.ui.showInspection(data);
      w.addLog(`Federation inspection passed (${score}). Charter renewed.`, 'good');
    } else if (p.fails >= 1) {
      p.ended = 'lapse';
      p.verdict = null;
      data.lapse = true;
      this.ui.showInspection(data, () => this.enterCredits('lapse'));
      w.addLog(`Charter lapses after a second failed inspection.`, 'warn');
    } else {
      p.fails++;
      p.inspectDay = w.metrics.day + 6;
      p.verdict = null;
      w.influence = Math.max(0, w.influence - 8);
      data.probation = true;
      this.ui.showInspection(data);
      w.addLog(`Inspection failed (${score}). Charter probation — six days to remedy.`, 'warn');
    }
  }

  // ---------- ending credits ----------
  enterCredits(kind) {
    const p = this.world && this.world.progress;
    if (p && !p.ended) p.ended = kind;
    const lines = kind === 'lapse'
      ? ['The inspector closes the file without anger.',
         'Paper fails before people do. The beacons still turn.',
         'Somebody has to keep the lights on anyway, Commander.']
      : ['Six acts. One voice. A colony that learned to stand.',
         'The verdict is signed, filed, and remembered.',
         'Thank you for holding the line, Commander.'];
    this.playCutscene('The Verdict', lines, () => this._showCredits(kind));
  }

  _showCredits(kind) {
    this.mode = 'credits';
    const el = document.getElementById('credits-overlay');
    el.querySelector('.credits-kind').textContent =
      kind === 'lapse' ? 'THE CHARTER LAPSES' : 'THE CHARTER HOLDS';
    el.querySelector('.credits-body').textContent =
      kind === 'lapse'
        ? 'The Federation closes the file. The outpost endures anyway — people are not paper. Somewhere, a beacon still turns.'
        : 'Six sectors, one voice, and a colony that learned to stand on its own. Lt. Cmdr. Hoshi Sato signs the final report.';
    el.classList.remove('hidden');
    this.audio.creditsSting();
  }

  exitCredits() {
    document.getElementById('credits-overlay').classList.add('hidden');
    this.mode = 'outpost';
  }

  newWorld(seedStr) {
    const world = new World(seedStr);
    this._seedVillage(world);
    this.adoptWorld(world);
  }

  _seedVillage(world) {
    const site = world.villageSite;
    const rng = new RNG(world.data.seed ^ 0xbeef1234);

    // founding structures
    const houseSpots = [];
    for (let i = 0; i < 40 && houseSpots.length < 3; i++) {
      const x = site.x + rng.int(-7, 7), y = site.y + rng.int(-7, 7);
      if (world.isBuildable(x, y) && houseSpots.every(s => Math.hypot(s.x - x, s.y - y) > 3)) houseSpots.push({ x, y });
    }
    const houses = houseSpots.map(s => world.addBuilding('house', s.x, s.y, 1));

    // hall on the site if possible
    let hallSpot = world.nearestWalkable(site.x, site.y, 4);
    if (hallSpot && world.isBuildable(hallSpot.x, hallSpot.y)) {
      world.addBuilding('hall', hallSpot.x, hallSpot.y, 1);
    }

    // two farms
    let farmsPlaced = 0;
    for (let i = 0; i < 60 && farmsPlaced < 2; i++) {
      const x = site.x + rng.int(-9, 9), y = site.y + rng.int(-9, 9);
      if (world.isBuildable(x, y) && !world.buildings.some(b => Math.max(Math.abs(b.x - x), Math.abs(b.y - y)) < 3)) {
        const f = world.addBuilding('farm', x, y, 1);
        f.crop.growth = rng.range(0.15, 0.5);
        farmsPlaced++;
      }
    }

    // founding population
    const jobPlan = ['farmer', 'farmer', 'farmer', 'farmer', 'farmer', 'farmer',
      'lumber', 'lumber', 'lumber', 'lumber',
      'fisher', 'fisher', 'fisher',
      'builder', 'builder',
      'seer', 'elder', 'elder',
      'worker', 'worker', 'worker', 'worker'];
    const usedNames = new Set();
    const spawned = [];
    for (const job of jobPlan) {
      const age = job === 'elder' || job === 'seer' ? rng.int(52, 71) : job === 'worker' ? rng.int(17, 40) : rng.int(19, 55);
      const npc = createNPC(world, rng, { job, age, usedNames });
      const spot = world.randomWalkableNear(site.x, site.y, 7, rng) || { x: site.x, y: site.y };
      npc.x = spot.x + 0.5; npc.y = spot.y + 0.5;
      const freeHouse = houses.find(h => h.residents.length < 4 && !spawned.some(n => n.homeId === h.id));
      if (freeHouse) { npc.homeId = freeHouse.id; freeHouse.residents.push(npc.id); }
      addMemory(world, npc, 'life', 'Lt. Cmdr. Hoshi Sato held the charter together when the colony ship flew on without us. We build anyway. That is the whole story.', 3);
      world.npcs.push(npc);
      spawned.push(npc);
    }

    // seed a few relationships: two couples + village-wide goodwill
    const adults = spawned.filter(n => n.age >= 18 && n.age < 55);
    for (let c = 0; c < 2 && adults.length >= 4; c++) {
      const a = adults.splice(rng.int(0, adults.length - 1), 1)[0];
      const b = adults.splice(rng.int(0, adults.length - 1), 1)[0];
      if (!a || !b) break;
      a.partnerId = b.id; b.partnerId = a.id;
      a.opinions[b.id] = rng.int(72, 90);
      b.opinions[a.id] = rng.int(72, 90);
      if (a.homeId) b.homeId = a.homeId;
      addMemory(world, a, 'life', `${b.name} and I chose each other under the beacon light.`, 5);
      addMemory(world, b, 'life', `${a.name} and I chose each other under the beacon light.`, 5);
    }
    for (const n of spawned) {
      for (const o of spawned) {
        if (o !== n) n.opinions[o.id] = rng.int(5, 45);
      }
    }

    world.addLog(`Outpost established — ${spawned.length} colonists take root under Lt. Cmdr. Hoshi Sato.`, 'good');
    world.pushHistory();
    world.stockpile.food = 40;
    world.stockpile.wood = 30;
  }

  // ---------- selection & modes ----------
  select(npc) {
    this.selectedNpc = npc;
    this.selectedBuilding = null;
    this.renderer.selected = npc;
    if (npc) {
      this.ui.openNpcPanel(npc);
      this.audio.uiSelect();
    } else {
      this.ui.closeNpcPanel();
    }
  }

  selectBuilding(b) {
    this.selectedBuilding = b;
    this.selectedNpc = null;
    this.renderer.selected = null;
    this.renderer.selectedBuilding = b;
    if (b) this.ui.openBuildingPanel(b);
    else document.getElementById('building-panel').classList.add('hidden');
  }

  setBuildMode(type) {
    this.buildMode = type;
    this.bountyMode = false;
    this.renderer.buildGhost = type ? { type, x: -1, y: -1, valid: false } : null;
    document.getElementById('world-canvas').classList.toggle('building', !!type);
    this.ui.syncBuildMode();
  }

  setBountyMode(on) {
    this.buildMode = null;
    this.renderer.buildGhost = null;
    this.bountyMode = !!on;
    document.getElementById('world-canvas').classList.toggle('building', this.bountyMode);
    this.ui.syncBuildMode();
  }

  fx(type, x, y) {
    this.renderer.addEffect(type, x, y);
  }

  onEventStarted(entry) {
    this.audio.eventStinger();
    this.ui.toast(`${entry.icon} ${entry.name}`, 'ok');
  }

  // ---------- input ----------
  _bindCanvas(canvas) {
    let down = null;
    let dragging = false;

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      down = { x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY };
      dragging = false;
      canvas.setPointerCapture(e.pointerId);
      this.audio.unlock();
      if (this.mode === 'sector' && this.combat) { this.combat.fire(); }
    });

    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      this.mouseScreenX = e.clientX;

      if (down) {
        const dx = e.clientX - down.cx, dy = e.clientY - down.cy;
        if (!dragging && Math.hypot(dx, dy) > 5) {
          dragging = true;
          canvas.classList.add('dragging');
        }
        if (dragging) {
          this.renderer.panBy(e.clientX - down.cx, e.clientY - down.cy);
          down.cx = e.clientX; down.cy = e.clientY;
        }
        return;
      }

      // sector mode: aim the phaser at the cursor
      if (this.mode === 'sector' && this.combat) {
        const wpt = this.renderer.screenToWorld(mx, my);
        this.combat.aim = { x: wpt.x - this.combat.player.x, y: wpt.y - this.combat.player.y };
      }

      // hover state
      const npc = this.renderer.pickNPC(mx, my);
      this.renderer.hoverNpc = npc;
      if (this.buildMode) {
        const tile = this.renderer.pickTile(mx, my);
        this.renderer.hover = tile;
        if (tile) {
          this.renderer.buildGhost.x = tile.x;
          this.renderer.buildGhost.y = tile.y;
          this.renderer.buildGhost.valid = this.world.isBuildable(tile.x, tile.y);
        }
        canvas.style.cursor = 'crosshair';
      } else {
        this.renderer.hover = npc ? null : this.renderer.pickTile(mx, my);
        canvas.style.cursor = npc ? 'pointer' : 'grab';
      }
    });

    canvas.addEventListener('pointerup', (e) => {
      canvas.classList.remove('dragging');
      if (!down) return;
      const wasDragging = dragging;
      down = null; dragging = false;
      if (wasDragging) return;

      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;

      // build placement
      if (this.buildMode) {
        const tile = this.renderer.pickTile(mx, my);
        if (tile) {
          const r = this.sim.playerBuild(this.buildMode, tile.x, tile.y);
          this.ui.toast(r.msg, r.ok ? 'ok' : 'warn');
          if (r.ok) this.audio.build(); else this.audio.uiError();
          if (!e.shiftKey) this.setBuildMode(null);
        }
        return;
      }

      // bounty placement
      if (this.bountyMode) {
        const tile = this.renderer.pickTile(mx, my);
        if (tile) {
          const r = this.sim.playerSpawnResources(tile.x, tile.y);
          this.ui.toast(r.msg, r.ok ? 'ok' : 'warn');
          if (r.ok) this.audio.blessChime(); else this.audio.uiError();
          this.setBountyMode(false);
        }
        return;
      }

      // sector mode: tap to fire the phaser
      if (this.mode === 'sector' && this.combat) { this.combat.fire(); return; }

      // selection
      const npc = this.renderer.pickNPC(mx, my);
      if (npc) { this.select(npc); return; }
      const b = this.renderer.pickBuilding(mx, my);
      if (b) { this.selectBuilding(b); this.audio.uiSelect(); return; }
      this.select(null);
      this.selectBuilding(null);
    });

    canvas.addEventListener('pointerleave', () => {
      this.renderer.hoverNpc = null;
      this.renderer.hover = null;
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      this.renderer.zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY > 0 ? 0.88 : 1.14);
    }, { passive: false });

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.buildMode) this.setBuildMode(null);
      else if (this.bountyMode) this.setBountyMode(false);
      else this.select(null);
    });
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (this.mode === 'sector' && this.combat) {
        const k = e.key.toLowerCase();
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
          e.preventDefault();
          this.combat.keys.add(k);
          return;
        }
        if (k === 'j' || k === 'f') { this.combat.fire(); return; }
        if (k === 't') { this.combat.beamToScreen(this.mouseScreenX ?? window.innerWidth / 2); return; }
        if (k === 'r' || e.key === 'Escape') { this.combat.retreat(); return; }
      }
      if (e.key === ' ') {
        e.preventDefault();
        this.sim.togglePause();
        this.ui._syncSpeedButtons();
        this.audio.uiClick();
      } else if (e.key === '1' || e.key === '2' || e.key === '3') {
        this.sim.speedIndex = +e.key - 1;
        this.sim.paused = false;
        this.ui._syncSpeedButtons();
      } else if (e.key === 'Escape') {
        this.setBuildMode(null);
        this.setBountyMode(false);
        this.select(null);
        this.selectBuilding(null);
        document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
      } else if (e.key === 'h' || e.key === 'H' || e.key === '?') {
        document.getElementById('modal-help').classList.toggle('hidden');
      }
    });

    window.addEventListener('keyup', (e) => {
      if (this.combat) this.combat.keys.delete(e.key.toLowerCase());
    });
  }

  // ---------- main loop ----------
  _loop(ts) {
    const dt = Math.min(0.1, (ts - this._lastTs) / 1000);
    this._lastTs = ts;
    try {
      if (this.mode === 'sector' && this.combat) {
        this.combat.update(dt);
        this.renderer.frame(ts, dt);
      } else if (this.mode === 'outpost' && this.sim && this.world) {
        this.sim.update(dt);
        this.renderer.frame(ts, dt);
        this.ui.tick(dt);
        this._checkInspection();
        this._checkStory();

        // autosave every 90s
        this._autosaveTimer += dt;
        if (this._autosaveTimer > 90) {
          this._autosaveTimer = 0;
          try { saveLocal(this); } catch (err) {}
        }
      }
    } catch (err) {
      console.error(err);
    }
    requestAnimationFrame((t) => this._loop(t));
  }
}

// start (guarded against double-instantiation)
if (typeof document !== 'undefined' && !window.__worldseed) {
  const boot = () => {
    if (!window.__worldseed) window.__worldseed = new Game();
  };
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
}

export { Game };