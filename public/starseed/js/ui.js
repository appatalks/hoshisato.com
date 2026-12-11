// DOM binding layer: panels, controls, charts, NPC inspector, chat, modals.
import { JOB_INFO } from './names.js';
import { BUILD_COSTS, BUILD_NAMES, SPEEDS } from './sim.js';
import { EVENTS } from './events.js';
import { moodLabel, satietyLabel, energyLabel, faithLabel, jobInfo, npcAge, topOpinions, opinionLabel } from './npc.js';
import { randomSeedString } from './rng.js';
import { SECTORS } from './sectors.js';
import { MISSIONS } from './story.js';
import * as save from './save.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor(game) {
    this.game = game;
    this.el = {};
    this._lastLogIndex = 0;
    this._peopleSig = '';
    this._panelTimer = 0;
    this._slowTimer = 0;
    this.chatLogs = new Map(); // npcId -> [{who:'npc'|'player'|'sys', text}]
    this._cacheElements();
    this._bindTopbar();
    this._bindRules();
    this._buildBuildGrid();
    this._bindGodButtons();
    this._buildEventGrid();
    this._bindTabs();
    this._bindNpcPanel();
    this._bindBuildingPanel();
    this._bindModals();
    window.addEventListener('beforeunload', () => {
      try { if (this.game.world) save.saveLocal(this.game); } catch (e) {}
    });
  }

  get world() { return this.game.world; }

  _cacheElements() {
    const ids = ['clock-stardate', 'clock-year', 'clock-time', 'clock-season',
      'btn-pause', 'btn-speed', 'influence-fill', 'influence-num',
      'seed-input', 'btn-newworld', 'btn-dice', 'btn-save', 'btn-load',
      'btn-export', 'btn-import', 'import-file', 'btn-settings', 'btn-help',
      'm-pop', 'm-food', 'm-wood', 'm-mood', 'm-faith', 'm-sick',
      'chart-pop', 'chart-food', 'chart-mood',
      'rule-events', 'rule-growth', 'rule-regrow', 'rule-autobuild',
      'build-grid', 'god-storm', 'god-fire', 'god-bounty', 'event-grid',
      'people-list', 'people-search', 'event-log', 'active-events',
      'npc-panel', 'npc-portrait', 'npc-name', 'npc-meta', 'btn-center-npc', 'btn-close-npc',
      'sb-mood', 'sb-satiety', 'sb-energy', 'sb-health', 'sb-faith',
      'sv-mood', 'sv-satiety', 'sv-energy', 'sv-health', 'sv-faith',
      'npc-detail', 'chat-log', 'chat-input', 'btn-chat-send', 'engine-badge',
      'building-panel', 'bld-icon', 'bld-name', 'bld-meta', 'bld-detail', 'btn-demolish',
      'toasts', 'paused-overlay',
      'modal-settings', 'set-sound', 'set-llm', 'set-endpoint', 'set-model', 'set-quality', 'btn-settings-close',
      'modal-help', 'btn-help-close',
      'boot-overlay', 'boot-msg', 'btn-boot'];
    for (const id of ids) this.el[id] = $(id);
  }

  // ---------- top bar ----------
  _bindTopbar() {
    const g = this.game;
    this.el['btn-pause'].addEventListener('click', () => {
      g.audio.uiClick();
      g.sim.togglePause();
      this._syncSpeedButtons();
    });
    this.el['btn-speed'].addEventListener('click', () => {
      g.audio.uiClick();
      g.sim.speedIndex = (g.sim.speedIndex + 1) % SPEEDS.length;
      g.sim.paused = false;
      this._syncSpeedButtons();
    });
    this.el['btn-newworld'].addEventListener('click', () => {
      const seed = this.el['seed-input'].value.trim() || randomSeedString();
      this.el['seed-input'].value = seed;
      g.audio.uiSelect();
      g.newWorld(seed);
      this.toast(`New world grown from seed "${seed}"`);
    });
    this.el['btn-dice'].addEventListener('click', () => {
      g.audio.uiClick();
      this.el['seed-input'].value = randomSeedString();
    });
    this.el['btn-save'].addEventListener('click', () => {
      const len = save.saveLocal(g);
      g.audio.uiSelect();
      this.toast(`World saved to browser (${(len / 1024).toFixed(0)} KB)`);
    });
    this.el['btn-load'].addEventListener('click', () => {
      const ok = save.loadLocal(g);
      g.audio.uiSelect();
      this.toast(ok ? 'World loaded.' : 'No saved world found.', ok ? 'ok' : 'warn');
      if (ok) this._lastLogIndex = 0;
    });
    this.el['btn-export'].addEventListener('click', () => { save.downloadSave(g); this.toast('Save file downloaded.'); });
    this.el['btn-import'].addEventListener('click', () => this.el['import-file'].click());
    this.el['import-file'].addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const obj = JSON.parse(await f.text());
        const ok = save.loadJSON(g, obj);
        this._lastLogIndex = 0;
        this.toast(ok ? `Loaded world "${obj.world.data.seedStr}".` : 'Import failed — bad file.', ok ? 'ok' : 'error');
      } catch (err) { this.toast('Import failed — bad file.', 'error'); }
      e.target.value = '';
    });
    this.el['seed-input'].addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.el['btn-newworld'].click();
      e.stopPropagation();
    });

    // sector actions / inspections / credits
    this.el['btn-sectors'] = $('btn-sectors');
    this.el['btn-sectors'].addEventListener('click', () => { this.game.audio.uiClick(); this.openSectors(); });
    $('btn-sectors-close').addEventListener('click', () => {
      $('modal-sectors').classList.add('hidden');
    });
    $('btn-inspect-close').addEventListener('click', () => {
      $('modal-inspect').classList.add('hidden');
    });
    $('btn-credits-skip').addEventListener('click', () => { this.game.audio.uiClick(); this.game.exitCredits(); });

    // collapsible right panel (persisted)
    const rp = $('right-panel');
    const applyCollapse = (on) => {
      rp.classList.toggle('collapsed', on);
      $('btn-expand-right').classList.toggle('hidden', !on);
      const s = save.loadSettings();
      s.collapseRight = on;
      save.saveSettings(s);
    };
    $('btn-collapse-right').addEventListener('click', () => { this.game.audio.uiClick(); applyCollapse(true); });
    $('btn-expand-right').addEventListener('click', () => { this.game.audio.uiClick(); applyCollapse(false); });
    if (save.loadSettings().collapseRight) applyCollapse(true);

    // render quality
    const qSel = $('set-quality');
    const applyQuality = (q) => {
      const scale = q === 'ultra' ? 1.5 : q === 'high' ? 1.25 : 1;
      this.game.renderer.qualityScale = scale;
      this.game.renderer._resize();
    };
    qSel.addEventListener('change', () => {
      const s = save.loadSettings();
      s.quality = qSel.value;
      save.saveSettings(s);
      applyQuality(qSel.value);
      this.toast(qSel.value === 'auto' ? 'Render quality: auto.' : `Render quality: ${qSel.value}.`);
    });
    this._applyQuality = applyQuality;
  }

  _syncSpeedButtons() {
    const g = this.game;
    this.el['btn-pause'].textContent = g.sim.paused ? '▶' : '⏸';
    const s = SPEEDS[g.sim.speedIndex];
    this.el['btn-speed'].textContent = g.sim.paused ? `${s}×` : `${s}×`;
    this.el['btn-speed'].classList.toggle('fast', s > 1);
    this.el['paused-overlay'].classList.toggle('hidden', !g.sim.paused);
  }

  // ---------- rules ----------
  _bindRules() {
    const map = { 'rule-events': 'events', 'rule-growth': 'growth', 'rule-regrow': 'regrow', 'rule-autobuild': 'autoBuild' };
    for (const [id, key] of Object.entries(map)) {
      this.el[id].addEventListener('change', (e) => {
        this.world.rules[key] = e.target.checked;
        this.game.audio.uiClick();
      });
    }
  }

  syncRules() {
    const r = this.world.rules;
    this.el['rule-events'].checked = r.events;
    this.el['rule-growth'].checked = r.growth;
    this.el['rule-regrow'].checked = r.regrow;
    this.el['rule-autobuild'].checked = r.autoBuild;
  }

  // ---------- build ----------
  _buildBuildGrid() {
    const grid = this.el['build-grid'];
    grid.innerHTML = '';
    const icons = { house: '🛖', farm: '🌿', hall: '🛰️', shrine: '📡', workshop: '🔧', road: '🛣️' };
    this.buildButtons = {};
    for (const type of Object.keys(BUILD_COSTS)) {
      const b = document.createElement('button');
      b.className = 'build-btn';
      b.innerHTML = `<span class="b-name">${icons[type]} ${BUILD_NAMES[type]}</span><span class="b-cost">${BUILD_COSTS[type]} tritanium</span>`;
      b.addEventListener('click', () => {
        this.game.audio.uiClick();
        this.game.setBuildMode(this.game.buildMode === type ? null : type);
      });
      grid.appendChild(b);
      this.buildButtons[type] = b;
    }
  }

  syncBuildMode() {
    for (const [type, btn] of Object.entries(this.buildButtons)) {
      btn.classList.toggle('active', this.game.buildMode === type);
    }
    this.el['god-bounty'].classList.toggle('active', this.game.bountyMode);
  }

  // ---------- command actions ----------
  _bindGodButtons() {
    const g = this.game;
    this.el['god-storm'].addEventListener('click', () => {
      const r = g.sim.playerCallStorm();
      this.toast(r.msg, r.ok ? 'ok' : 'warn');
      g.audio.uiClick();
    });
    this.el['god-fire'].addEventListener('click', () => {
      const r = g.sim.playerFire();
      this.toast(r.msg, r.ok ? 'ok' : 'warn');
      g.audio.uiClick();
    });
    this.el['god-bounty'].addEventListener('click', () => {
      g.audio.uiClick();
      g.setBountyMode(!g.bountyMode);
    });
  }

  _buildEventGrid() {
    const grid = this.el['event-grid'];
    grid.innerHTML = '';
    for (const def of Object.values(EVENTS)) {
      const b = document.createElement('button');
      b.className = 'event-btn';
      b.title = def.desc;
      b.innerHTML = `<span>${def.icon}</span><span>${def.name}</span>`;
      b.addEventListener('click', () => {
        const ok = this.game.sim.triggerEventById(def.id);
        this.toast(ok ? `${def.icon} ${def.name} unleashed.` : 'Could not invoke that event.', ok ? 'ok' : 'warn');
        this.game.audio.uiClick();
      });
      grid.appendChild(b);
    }
  }

  // ---------- tabs ----------
  _bindTabs() {
    document.querySelectorAll('.tab').forEach(tab => {
      tab.addEventListener('click', () => {
        this.game.audio.uiClick();
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-page').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        $('tab-' + tab.dataset.tab).classList.add('active');
      });
    });
    this.el['people-search'].addEventListener('input', () => { this._peopleSig = ''; });
  }

  // ---------- NPC panel ----------
  _bindNpcPanel() {
    const g = this.game;
    this.el['btn-close-npc'].addEventListener('click', () => { g.audio.uiClick(); g.select(null); });
    this.el['btn-center-npc'].addEventListener('click', () => {
      const n = g.selectedNpc;
      if (n) g.renderer.centerOn(n.x, n.y);
      g.audio.uiClick();
    });
    const send = () => this._sendChat();
    this.el['btn-chat-send'].addEventListener('click', send);
    this.el['chat-input'].addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') send();
    });
    document.querySelectorAll('.chip').forEach(ch => {
      ch.addEventListener('click', () => {
        this.el['chat-input'].value = ch.dataset.q;
        send();
      });
    });
  }

  async _sendChat() {
    const g = this.game;
    const npc = g.selectedNpc;
    const input = this.el['chat-input'];
    const text = input.value.trim();
    if (!text || !npc || this._chatBusy) return;
    input.value = '';
    this._chatBusy = true;

    let log = this.chatLogs.get(npc.id);
    if (!log) { log = []; this.chatLogs.set(npc.id, log); }
    log.push({ who: 'player', text });
    this._renderChat(npc, log);
    g.audio.uiChat();

    // typing indicator
    const typing = document.createElement('div');
    typing.className = 'chat-typing';
    typing.textContent = `${npc.name.split(' ')[0]} is thinking…`;
    this.el['chat-log'].appendChild(typing);
    this.el['chat-log'].scrollTop = this.el['chat-log'].scrollHeight;

    try {
      const res = await g.dialogue.chat(npc, text);
      typing.remove();
      log.push({ who: 'npc', text: res.reply });
      this.el['engine-badge'].textContent = res.source === 'llm' ? 'local LLM' : 'local engine';
      this.el['engine-badge'].classList.toggle('llm', res.source === 'llm');
      this._renderChat(npc, log);
      g.audio.uiChat();
      this.updateNpcPanel(true);
    } catch (e) {
      typing.remove();
      log.push({ who: 'sys', text: 'The words dissolve… the moment passes.' });
      this._renderChat(npc, log);
    }
    this._chatBusy = false;
  }

  _renderChat(npc, log) {
    const box = this.el['chat-log'];
    box.innerHTML = '';
    const sys = document.createElement('div');
    sys.className = 'chat-msg sys';
    sys.textContent = `Lt. Cmdr. Sato speaks with ${npc.name}, ${jobInfo(npc).name.toLowerCase()}.`;
    box.appendChild(sys);
    for (const m of log.slice(-40)) {
      const d = document.createElement('div');
      d.className = 'chat-msg ' + m.who;
      d.textContent = m.text;
      box.appendChild(d);
    }
    box.scrollTop = box.scrollHeight;
  }

  openNpcPanel(npc) {
    this.el['npc-panel'].classList.remove('hidden');
    this.el['building-panel'].classList.add('hidden');
    this.el['chat-log'].innerHTML = '';
    const log = this.chatLogs.get(npc.id);
    if (log && log.length) this._renderChat(npc, log);
    else {
      const sys = document.createElement('div');
      sys.className = 'chat-msg sys';
      sys.textContent = `Lt. Cmdr. Sato speaks with ${npc.name}, ${jobInfo(npc).name.toLowerCase()}. Try asking how they are.`;
      this.el['chat-log'].appendChild(sys);
    }
    this.updateNpcPanel(true);
  }

  closeNpcPanel() {
    this.el['npc-panel'].classList.add('hidden');
  }

  updateNpcPanel(force) {
    const g = this.game;
    const npc = g.selectedNpc;
    if (!npc || this.el['npc-panel'].classList.contains('hidden')) return;
    const w = this.world;
    const s = npc.stats;

    this.el['npc-portrait'].style.background =
      `linear-gradient(135deg, ${npc.appearance.cloth}, ${npc.appearance.skin})`;
    this.el['npc-portrait'].textContent = JOB_INFO[npc.job]?.icon || '🧍';
    this.el['npc-name'].textContent = npc.name;
    const age = npcAge(npc, w);
    this.el['npc-meta'].textContent =
      `${age} yrs · ${npc.sex === 'f' ? 'Her' : 'His'} ${jobInfo(npc).name}${npc.sick ? ' · 🤒 sick' : ''} · ${npc.task || 'idling'}`;

    this._setBar('sb-mood', 'sv-mood', s.mood, moodLabel(s.mood));
    this._setBar('sb-satiety', 'sv-satiety', s.satiety, satietyLabel(s.satiety));
    this._setBar('sb-energy', 'sb-energy', s.energy, energyLabel(s.energy));
    this._setBar('sb-health', 'sv-health', s.health, s.health > 60 ? 'healthy' : s.health > 30 ? 'weakened' : 'failing');
    this._setBar('sb-faith', 'sv-faith', s.faith, faithLabel(s.faith), true);

    // detail
    const home = npc.homeId ? w.buildingById(npc.homeId) : null;
    const partner = npc.partnerId ? w.npcs.find(o => o.id === npc.partnerId) : null;
    const rels = topOpinions(npc, w, 3);
    const mems = npc.memories.slice(0, 5);

    let html = `<h4>Personnel file</h4>`;
    html += `<div>${npc.traits.map(t => `<span class="trait-chip" title="${t.desc}">${t.name}</span>`).join('')}</div>`;
    html += `<div class="backstory">“${npc.backstory}”</div>`;
    html += `<h4>Assignment</h4><div>`;
    html += `Quarters: ${home ? 'a hab module in the colony' : 'unassigned'}<br>`;
    html += `Partner: ${partner ? partner.name : '—'}<br>`;
    html += `Fleet awareness: ${Math.round(s.awareness)}/100 · Social need: ${Math.round(s.social)}/100</div>`;
    if (rels.length) {
      html += `<h4>Relations</h4>`;
      for (const r of rels) {
        html += `<div class="rel-line"><span class="${r.v >= 0 ? 'rel-pos' : 'rel-neg'}">${opinionLabel(r.v)}</span> ${r.other.name} (${r.v > 0 ? '+' : ''}${Math.round(r.v)})</div>`;
      }
    }
    if (mems.length) {
      html += `<h4>Recent memories</h4>`;
      for (const m of mems) {
        html += `<div class="mem"><span class="mem-day">SD ${(41000 + (m.d % 360) * 7.35).toFixed(0)}</span> ${m.text}</div>`;
      }
    }
    html += `<h4>Commander's regard</h4>`;
    html += `<button class="pill-btn ghost" id="btn-bless-npc" style="margin-bottom:4px">✦ Word of thanks (15 Authority)</button>`;
    this.el['npc-detail'].innerHTML = html;
    $('btn-bless-npc')?.addEventListener('click', () => {
      const r = this.game.sim.playerBlessNpc(npc);
      this.toast(r.msg, r.ok ? 'ok' : 'warn');
      if (r.ok) { this.game.audio.blessChime(); this.updateNpcPanel(true); }
      else this.game.audio.uiError();
    });
  }

  _setBar(barId, valId, v, label, faith) {
    const bar = this.el[barId];
    if (!bar) return;
    bar.style.width = `${Math.round(v)}%`;
    bar.classList.toggle('low', v < 30);
    bar.classList.toggle('mid', v >= 30 && v < 55);
    this.el[valId].textContent = label;
  }

  // ---------- building panel ----------
  _bindBuildingPanel() {
    this.el['btn-demolish'].addEventListener('click', () => {
      const b = this.game.selectedBuilding;
      if (!b) return;
      const refund = Math.floor((BUILD_COSTS[b.type] || 10) * b.built * 0.5);
      this.world.stockpile.wood += refund;
      this.world.removeBuilding(b);
      this.game.selectedBuilding = null;
      this.game.renderer.selectedBuilding = null;
      this.el['building-panel'].classList.add('hidden');
      this.toast(`Decommissioned. Recovered ${refund} tritanium.`);
      this.game.audio.uiClick();
    });
  }

  openBuildingPanel(b) {
    this.el['building-panel'].classList.remove('hidden');
    this.el['npc-panel'].classList.add('hidden');
    const icons = { house: '🛖', farm: '🌿', hall: '🛰️', shrine: '📡', workshop: '🔧', road: '🛣️' };
    this.el['bld-icon'].textContent = icons[b.type] || '🏗️';
    this.el['bld-name'].textContent = BUILD_NAMES[b.type] || 'Structure';
    this.el['bld-meta'].textContent = b.built >= 1 ? 'complete' : `under construction — ${Math.round(b.built * 100)}%`;
    const w = this.world;
    let html = '';
    if (b.type === 'house') {
      const residents = w.npcs.filter(n => n.alive && n.homeId === b.id);
      html += `<h4>Residents</h4>` + (residents.length
        ? residents.map(n => `<div>${n.name} · ${n.age} · ${jobInfo(n).name}</div>`).join('')
        : '<div>Empty — someone could move in.</div>');
      html += `<h4>Capacity</h4><div>${residents.length} / 4 berths</div>`;
    } else if (b.type === 'farm' && b.crop) {
      html += `<h4>Crop</h4><div>Growth: ${Math.round(b.crop.growth * 100)}% ${b.crop.growth >= 1 ? '— ready to harvest!' : ''}</div>`;
      html += `<h4>Season</h4><div>${w.seasonName()} — growth rates follow the seasons.</div>`;
    } else if (b.type === 'hall') {
      html += `<div>Outpost Command. Festivals gather here; disputes are settled nearby. The Commander's word travels through this place.</div>`;
    } else if (b.type === 'shrine') {
      html += `<div>The subspace beacon. Comms officers tend the array; the colony's ties to the Federation run through it.</div>`;
    } else if (b.type === 'workshop') {
      html += `<div>Fabricators, spares, and clever fixes. Geologists gain +1 tritanium per extraction while this stands.</div>`;
    } else {
      html += `<div>Foundation marked out. Engineers will haul tritanium and raise it.</div>`;
    }
    this.el['bld-detail'].innerHTML = html;
  }

  // ---------- modals ----------
  _bindModals() {
    const g = this.game;
    this.el['btn-settings'].addEventListener('click', () => {
      g.audio.uiClick();
      this.el['set-llm'].checked = g.dialogue.settings.llmEnabled;
      this.el['set-endpoint'].value = g.dialogue.settings.endpoint;
      this.el['set-model'].value = g.dialogue.settings.model;
      this.el['set-sound'].checked = g.audio.enabled;
      this.el['modal-settings'].classList.remove('hidden');
    });
    this.el['btn-settings-close'].addEventListener('click', () => {
      g.dialogue.settings.llmEnabled = this.el['set-llm'].checked;
      g.dialogue.settings.endpoint = this.el['set-endpoint'].value.trim() || g.dialogue.settings.endpoint;
      g.dialogue.settings.model = this.el['set-model'].value.trim() || g.dialogue.settings.model;
      g.audio.setEnabled(this.el['set-sound'].checked);
      save.saveSettings({
        llmEnabled: g.dialogue.settings.llmEnabled,
        endpoint: g.dialogue.settings.endpoint,
        model: g.dialogue.settings.model,
        sound: g.audio.enabled
      });
      this.el['modal-settings'].classList.add('hidden');
      g.audio.uiClick();
    });
    this.el['btn-help'].addEventListener('click', () => {
      g.audio.uiClick();
      this.el['modal-help'].classList.remove('hidden');
    });
    this.el['btn-help-close'].addEventListener('click', () => {
      this.el['modal-help'].classList.add('hidden');
      g.audio.uiClick();
    });
    for (const id of ['modal-settings', 'modal-help']) {
      this.el[id].addEventListener('click', (e) => {
        if (e.target === this.el[id]) this.el[id].classList.add('hidden');
      });
    }
  }

  applySettings(s) {
    if (!s) return;
    const d = this.game.dialogue;
    if (s.llmEnabled !== undefined) d.settings.llmEnabled = s.llmEnabled;
    if (s.endpoint) d.settings.endpoint = s.endpoint;
    if (s.model) d.settings.model = s.model;
    if (s.sound !== undefined) {
      this.el['set-sound'].checked = s.sound;
      // audio enabled state applies on unlock
      d._soundPref = s.sound;
    }
    if (s.quality) {
      this.el['set-quality'].value = s.quality;
      if (this._applyQuality) this._applyQuality(s.quality);
    }
  }

  // ---------- world change ----------
  onWorldChanged() {
    this.el['seed-input'].value = this.world.data.seedStr;
    this._lastLogIndex = 0;
    this._peopleSig = '';
    this.el['event-log'].innerHTML = '';
    this.chatLogs.clear();
    this.closeNpcPanel();
    this.el['building-panel'].classList.add('hidden');
    this.syncRules();
    this._syncSpeedButtons();
    this._syncSectorButton();
  }

  // ---------- colony welfare & charter mission ----------
  _renderWelfare() {
    const w = this.world;
    if (!w) return;
    const trends = document.getElementById('welfare-trends');
    const needs = document.getElementById('welfare-needs');
    const mission = document.getElementById('welfare-mission');
    if (!trends || !needs) return;

    // charter mission tracker
    if (mission) {
      const p = w.progress;
      const cur = p && MISSIONS.find(m => !p.missions.includes(m.id));
      mission.innerHTML = cur
        ? `<div class="wm-title">◆ Charter mission — ${cur.title}</div>` +
          cur.goals.map(g => {
            const done = g.check(this.game);
            return `<div class="wm-goal${done ? ' done' : ''}">${done ? '✔' : '○'} ${g.label}</div>`;
          }).join('')
        : '<div class="wm-title">◆ Charter complete</div>';
    }

    // 5-day trends from the daily history
    const hist = w.history || [];
    const now = hist[hist.length - 1];
    const past = hist[Math.max(0, hist.length - 6)];
    const moodOf = h => h ? (h.mood !== undefined ? h.mood : w.metrics.avgMood) : 0;
    const rows = [
      ['👥', 'Population', now && past ? (now.pop || 0) - (past.pop || 0) : 0],
      ['🌾', 'Rations', now && past ? Math.round((now.food || 0) - (past.food || 0)) : 0],
      ['🙂', 'Morale', now && past ? Math.round(moodOf(now) - moodOf(past)) : 0]
    ];
    trends.innerHTML = rows.map(([ic, label, d]) => {
      const cls = d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
      const arrow = d > 0 ? '▲' : d < 0 ? '▼' : '—';
      return `<div class="welfare-trend"><span>${ic}</span><span class="wt-label">${label}</span>` +
        `<span class="wt-delta ${cls}">${arrow} ${d > 0 ? '+' + d : d}</span></div>`;
    }).join('');

    // areas needing help
    const alive = w.npcs.filter(n => n.alive);
    const hungry = alive.filter(n => n.stats.satiety < 30);
    const sick = alive.filter(n => n.sick);
    const sad = alive.filter(n => n.stats.mood < 35);
    const homeless = alive.filter(n => !n.homeId);
    const days = w.stockpile.food / Math.max(1, alive.length * 0.35);
    const flags = [];
    if (hungry.length) flags.push(['🍽️', 'Hungry', hungry.length, hungry[0]]);
    if (sick.length) flags.push(['🤒', 'Sick — medics tending', sick.length, sick[0]]);
    if (sad.length) flags.push(['🌧️', 'Low morale', sad.length, sad[0]]);
    if (homeless.length) flags.push(['🛖', 'Without shelter', homeless.length, homeless[0]]);
    if (days < 10) flags.push(['⚠️', `Rations under ${Math.max(1, Math.floor(days))} days`, null, null]);
    needs.innerHTML = flags.length
      ? flags.map(([ic, label, count], i) =>
          `<div class="welfare-need" data-i="${i}"><span>${ic}</span><span>${label}</span>` +
          (count != null ? `<span class="wn-count">${count}</span>` : '') + `</div>`).join('')
      : '<div class="welfare-ok">✔ The colony is stable. No outstanding needs.</div>';
    needs.querySelectorAll('.welfare-need').forEach((el, i) => {
      el.addEventListener('click', () => {
        const t = flags[i] && flags[i][3];
        if (t) { this.game.renderer.centerOn(t.x, t.y); this.game.select(t); }
      });
    });
  }

  // ---------- sector actions & inspections ----------
  _syncSectorButton() {
    const btn = this.el['btn-sectors'];
    if (!btn || !this.world?.progress) return;
    const p = this.world.progress;
    const next = SECTORS[p.cleared.length];
    btn.textContent = p.ended ? '▼ Record' : next ? `▼ ${next.icon} ${next.name}` : '▼ Record';
  }

  openSectors() {
    const p = this.world.progress;
    const modal = document.getElementById('modal-sectors');
    const list = modal.querySelector('.sector-list');
    list.innerHTML = '';
    const nextIdx = p.cleared.length;
    SECTORS.forEach((s, i) => {
      const unlocked = !p.ended && i <= nextIdx;
      const done = p.cleared.includes(s.id);
      const row = document.createElement('div');
      row.className = 'sector-row' + (done ? ' done' : '') + (unlocked ? '' : ' locked');
      row.innerHTML =
        `<div class="sector-row-head"><span class="sector-row-icon">${s.icon}</span>` +
        `<span class="sector-row-name">Act ${s.act} — ${s.name}</span>` +
        (done ? '<span class="sector-row-state ok">secured</span>' :
         unlocked ? '' : '<span class="sector-row-state">locked</span>') +
        `</div><div class="sector-row-sub">${s.subtitle}</div>` +
        `<div class="sector-row-desc">${s.desc}</div>`;
      if (unlocked && !done) {
        const btn = document.createElement('button');
        btn.className = 'pill-btn';
        btn.textContent = '▼ Descend';
        btn.addEventListener('click', () => this.game.enterSector(s));
        row.appendChild(btn);
      }
      list.appendChild(row);
    });
    modal.querySelector('.sector-deadline').textContent =
      p.ended ? 'The charter is closed.' :
      `Next Federation inspection: day ${p.inspectDay} — act ${p.act}`;
    modal.classList.remove('hidden');
  }

  showInspection(data, onDone) {
    const modal = document.getElementById('modal-inspect');
    modal.querySelector('.inspect-score').textContent = `${data.score} / ${data.threshold}`;
    modal.querySelector('.inspect-detail').textContent =
      `Population ${data.pop}; morale and faith folded in. ` +
      (data.pass ? 'The inspector signs without comment.' :
       data.lapse ? 'Second failure. The charter lapses.' :
       'Charter probation: six days to remedy before a third review.');
    modal.classList.remove('hidden');
    const btn = modal.querySelector('.inspect-close');
    btn.textContent = data.lapse ? 'See the record' : 'File report';
    const close = () => {
      modal.classList.add('hidden');
      btn.removeEventListener('click', close);
      if (onDone) onDone();
    };
    btn.addEventListener('click', close);
  }

  // ---------- toasts ----------
  toast(msg, cls = 'ok') {
    const t = document.createElement('div');
    t.className = 'toast' + (cls !== 'ok' ? ' ' + cls : '');
    t.textContent = msg;
    this.el['toasts'].appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 450); }, 3200);
    while (this.el['toasts'].children.length > 4) this.el['toasts'].firstChild.remove();
  }

  // ---------- per-frame tick ----------
  tick(dt) {
    const w = this.world;
    if (!w) return;

    // clock (cheap, every frame)
    const hh = String(w.metrics.hour).padStart(2, '0');
    const mm = String(Math.floor(w.metrics.minute)).padStart(2, '0');
    const sd = (41000 + (w.metrics.day % 360) * 7.35 + w.metrics.hour * 0.306).toFixed(1);
    this.el['clock-stardate'].textContent = `SD ${sd}`;
    this.el['clock-year'].textContent = `Year ${w.yearOf()}`;
    this.el['clock-time'].textContent = `${hh}:${mm}`;
    this.el['clock-season'].textContent = w.seasonName();
    this.el['influence-fill'].style.width = `${Math.round(w.influence)}%`;
    this.el['influence-num'].textContent = Math.floor(w.influence);

    this._panelTimer -= dt;
    if (this._panelTimer <= 0) {
      this._panelTimer = 0.35;
      this._updateMetrics();
      this.updateNpcPanel(false);
      this._updateActiveEvents();
      this._syncSpeedButtons();
      this._renderWelfare();
      const sb = this.game.selectedBuilding;
      if (sb && !this.el['building-panel'].classList.contains('hidden')) {
        this.el['bld-meta'].textContent = sb.built >= 1 ? 'complete' : `under construction — ${Math.round(sb.built * 100)}%`;
      }
    }

    this._slowTimer -= dt;
    if (this._slowTimer <= 0) {
      this._slowTimer = 1.2;
      this._updatePeopleList();
      this._updateLog();
    }
  }

  _updateMetrics() {
    const w = this.world;
    const alive = w.npcs.filter(n => n.alive);
    const set = (id, v, cls) => {
      const el = this.el[id];
      el.textContent = v;
      el.className = 'metric-value' + (cls ? ' ' + cls : '');
    };
    set('m-pop', alive.length, alive.length > 40 ? 'good' : '');
    set('m-food', Math.floor(w.stockpile.food), w.stockpile.food < 10 ? 'bad' : w.stockpile.food < 25 ? 'warn' : 'good');
    set('m-wood', Math.floor(w.stockpile.wood), '');
    set('m-mood', Math.round(w.metrics.avgMood), w.metrics.avgMood < 35 ? 'bad' : w.metrics.avgMood < 50 ? 'warn' : 'good');
    set('m-faith', Math.round(w.metrics.faith), '');
    set('m-sick', alive.filter(n => n.sick).length, alive.some(n => n.sick) ? 'warn' : '');
    this._drawChart(this.el['chart-pop'], w.history.map(h => h.pop), '#7ef0d4');
    this._drawChart(this.el['chart-food'], w.history.map(h => h.food), '#ffcf7e');
    this._drawChart(this.el['chart-mood'], w.history.map(h => h.mood), '#9df0a8', w.history.map(h => h.faith), '#c9a8f0');
  }

  _drawChart(canvas, data, color, data2, color2) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (data.length < 2) {
      ctx.fillStyle = 'rgba(143,176,179,0.5)';
      ctx.font = '10px sans-serif';
      ctx.fillText('gathering history…', 6, H / 2 + 3);
      return;
    }
    const series = data2 ? [[data, color], [data2, color2]] : [[data, color]];
    const all = series.flatMap(s => s[0]);
    const min = Math.min(...all), max = Math.max(...all);
    const span = Math.max(1, max - min);
    for (const [vals, col] of series) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      vals.forEach((v, i) => {
        const x = (i / (vals.length - 1)) * (W - 8) + 4;
        const y = H - 5 - ((v - min) / span) * (H - 12);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  }

  _updatePeopleList() {
    const w = this.world;
    const q = this.el['people-search'].value.trim().toLowerCase();
    const alive = w.npcs.filter(n => n.alive)
      .filter(n => !q || n.name.toLowerCase().includes(q) || (JOB_INFO[n.job]?.name || '').toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
    const sig = alive.map(n => n.id).join(',') + '|' + q + '|' + (this.game.selectedNpc?.id || 0);
    if (sig === this._peopleSig) return;
    this._peopleSig = sig;

    const list = this.el['people-list'];
    list.innerHTML = '';
    for (const n of alive) {
      const row = document.createElement('div');
      row.className = 'person-row' + (this.game.selectedNpc === n ? ' selected' : '');
      const jc = JOB_INFO[n.job]?.color || '#7fa3a8';
      const moodCol = n.stats.mood > 60 ? '#9df0a8' : n.stats.mood > 40 ? '#ffcf7e' : '#ff9d8a';
      row.innerHTML = `
        <div class="person-dot" style="background:${jc}33;border:1px solid ${jc}">${JOB_INFO[n.job]?.icon || '🧍'}</div>
        <div class="person-info">
          <div class="person-name">${n.name}${n.sick ? ' 🤒' : ''}${n.partnerId ? ' 💞' : ''}</div>
          <div class="person-sub">${n.age} · ${JOB_INFO[n.job]?.name || 'Colonist'} · ${n.task || 'idling'}</div>
        </div>
        <div class="mood-pip" style="background:${moodCol}" title="mood ${Math.round(n.stats.mood)}"></div>`;
      row.addEventListener('click', () => {
        this.game.audio.uiSelect();
        this.game.select(n);
        this.game.renderer.centerOn(n.x, n.y);
      });
      list.appendChild(row);
    }
  }

  _updateActiveEvents() {
    const w = this.world;
    const box = this.el['active-events'];
    const sig = w.activeEvents.map(e => e.id + e.endsDay).join(',');
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = '';
    for (const e of w.activeEvents) {
      const chip = document.createElement('div');
      chip.className = 'active-event-chip';
      chip.innerHTML = `<span>${e.icon}</span><span>${e.name}</span><span style="margin-left:auto;font-size:10px;color:var(--text-dim)">until day ${e.endsDay}</span>`;
      box.appendChild(chip);
    }
  }

  _updateLog() {
    const w = this.world;
    if (w.log.length < this._lastLogIndex) this._lastLogIndex = 0;
    const box = this.el['event-log'];
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    for (let i = this._lastLogIndex; i < w.log.length; i++) {
      const l = w.log[i];
      const div = document.createElement('div');
      div.className = 'log-entry ' + (l.cls || 'info');
      div.innerHTML = `<span class="log-day">SD ${(41000 + (l.day % 360) * 7.35 + l.hour * 0.306).toFixed(1)}</span> ${l.text}`;
      box.appendChild(div);
    }
    this._lastLogIndex = w.log.length;
    while (box.children.length > 160) box.firstChild.remove();
    if (nearBottom) box.scrollTop = box.scrollHeight;
  }
}