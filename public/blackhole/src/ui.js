// Futuristic observatory UI: collapsible control panel + scientific HUD.
// Every control is bound directly to the live simulation config (S).
import { S, PRESETS, Q, rsOf } from './config.js';

const SLIDERS = [
  // [key, label, min, max, step, format]
  ['mass',       'Black Hole Mass',        0.5, 20,  0.1,  v => v.toFixed(1) + ' M-sim'],
  ['spin',       'Black Hole Spin',        0,   1,   0.01, v => (v * 100).toFixed(0) + ' %'],
  ['lens',       'Gravitational Lensing',  0,   2,   0.05, v => v.toFixed(2) + ' ×'],
  ['accretion',  'Accretion Rate',         0,   2,   0.05, v => v.toFixed(2) + ' ×'],
  ['temp',       'Disk Temperature',       0,   1,   0.01, v => (v * 100).toFixed(0) + ' %'],
  ['tidal',      'Tidal Force Multiplier', 0,   3,   0.05, v => v.toFixed(2) + ' ×'],
  ['speed',      'Simulation Speed',       0,   10,  0.1,  v => v.toFixed(1) + ' ×'],
  ['spawnDist',  'Spawn Distance',         10,  300, 1,    v => v.toFixed(0) + ' u'],
  ['spawnVel',   'Orbital Velocity',       0,   2,   0.01, v => v.toFixed(2) + ' x vcirc'],
  ['planetSize', 'Planet Size (blocks)',   2,   10,  1,    v => v.toFixed(0) + ' R'],
];

const TOGGLES = [
  ['showDisk',         'Accretion Disk'],
  ['showLens',         'Gravitational Lensing'],
  ['showTrails',       'Voxel Particle Trails'],
  ['showAsteroids',    'Asteroid Fields'],
  ['showStars',        'Background Stars'],
  ['showJets',         'Relativistic Jets'],
  ['tidalDestruction', 'Tidal Destruction'],
  ['showOrbits',       'Orbital Path Lines'],
  ['bloom',            'Dynamic Light & Bloom'],
  ['gravity',          'Gravity Affecting Objects'],
  ['debug',            'Physics Debug Overlay'],
];

function el(tag, cls, parent) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (parent) parent.appendChild(e);
  return e;
}

function section(parent, title) {
  const s = el('div', 'sect', parent);
  el('h2', null, s).textContent = title;
  return s;
}

export function buildUI(api) {
  const root = document.getElementById('panel-scroll');
  const sliderEls = {}, toggleEls = {}, camSelect = { ref: null };
  const gfxBtns = [];

  // ---------- Black hole properties ----------
  const secBH = section(root, '◈ SINGULARITY PARAMETERS');
  for (const [key, label, min, max, step, fmt] of SLIDERS) {
    const c = el('div', 'ctl', secBH);
    const lab = el('label', null, c);
    el('span', null, lab).textContent = label;
    const val = el('span', 'val', lab);
    const inp = el('input', null, c);
    inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step;
    inp.addEventListener('input', () => {
      S[key] = parseFloat(inp.value);
      refreshSlider(key);
    });
    sliderEls[key] = { inp, val, fmt };
  }

  function refreshSlider(key) {
    const { inp, val, fmt } = sliderEls[key];
    inp.value = S[key];
    val.textContent = fmt(S[key]);
    const pct = ((S[key] - parseFloat(inp.min)) / (parseFloat(inp.max) - parseFloat(inp.min))) * 100;
    inp.style.setProperty('--fill', pct.toFixed(1) + '%');
  }

  // ---------- Environment toggles ----------
  const secEnv = section(root, '◈ ENVIRONMENT');
  for (const [key, label] of TOGGLES) {
    const t = el('div', 'tgl', secEnv);
    el('span', null, t).textContent = label;
    const sw = el('label', 'switch', t);
    const inp = el('input', null, sw);
    inp.type = 'checkbox';
    el('span', 'track', sw);
    inp.checked = S[key];
    inp.addEventListener('change', () => { S[key] = inp.checked; api.onToggle?.(key); });
    toggleEls[key] = inp;
  }

  // ---------- Experiments ----------
  const secExp = section(root, '◈ EXPERIMENT PLAYGROUND');
  const btn = (parent, label, fn, amber) => {
    const b = el('button', 'btn' + (amber ? ' amber' : ''), parent);
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  };
  let r1 = el('div', 'btn-row', secExp);
  btn(r1, 'SPAWN PLANET', () => api.spawnPlanet());
  btn(r1, 'SPAWN PROBE', () => api.spawnProbe());
  let r2 = el('div', 'btn-row', secExp);
  btn(r2, 'ASTEROID FIELD', () => api.spawnBelt());
  btn(r2, 'FOCUS SELECTED', () => api.focusSelected());
  let r3 = el('div', 'btn-row', secExp);
  btn(r3, '⚠ CLOSE-APPROACH EXPERIMENT', () => api.closeApproach(), true);

  // ---------- Simulation controls ----------
  const secSim = section(root, '◈ SIMULATION');
  let rs4 = el('div', 'btn-row', secSim);
  const pauseBtn = btn(rs4, '⏸ PAUSE', () => { S.paused = !S.paused; syncPause(); });
  function syncPause() { pauseBtn.textContent = S.paused ? '▶ RESUME' : '⏸ PAUSE'; pauseBtn.classList.toggle('active', S.paused); }
  btn(rs4, 'RESET SIM', () => api.resetSim());
  let rs5 = el('div', 'btn-row', secSim);
  btn(rs5, 'RESET CAMERA', () => api.resetCamera());
  const camSelWrap = el('div', 'ctl', secSim);
  el('label', null, camSelWrap).textContent = 'Camera Mode';
  const sel = el('select', null, camSelWrap);
  for (const [v, l] of [['fly', 'Free Flight (WASD)'], ['orbit', 'Orbit — Singularity'], ['cinematic', 'Cinematic'], ['follow', 'Follow Selected']]) {
    const o = el('option', null, sel); o.value = v; o.textContent = l;
  }
  sel.value = S.cameraMode;
  sel.addEventListener('change', () => api.setCameraMode(sel.value));
  camSelect.ref = sel;

  // ---------- Presets ----------
  const secPre = section(root, '◈ PRESETS');
  const preWrap = el('div', 'btn-row', secPre);
  for (const name of Object.keys(PRESETS)) {
    btn(preWrap, name, () => api.applyPreset(name));
  }

  // ---------- Graphics ----------
  const secGfx = section(root, '◈ GRAPHICS');
  const gfxWrap = el('div', 'btn-row', secGfx);
  for (const level of ['low', 'medium', 'high']) {
    const b = btn(gfxWrap, level.toUpperCase(), () => api.setGraphics(level));
    gfxBtns.push([level, b]);
  }
  const note = el('div', null, secGfx);
  note.style.cssText = 'font-size:10px;color:var(--text-dim);line-height:1.5;';
  note.innerHTML = 'Mass is in arbitrary "sim-solar" units; physics is a Newtonian approximation (see README). Click a planet or probe to select it, then FOCUS SELECTED to chase it.';

  function syncAll() {
    for (const key of Object.keys(sliderEls)) refreshSlider(key);
    for (const key of Object.keys(toggleEls)) toggleEls[key].checked = S[key];
    camSelect.ref.value = S.cameraMode;
    for (const [level, b] of gfxBtns) b.classList.toggle('active', S.graphics === level);
    syncPause();
  }
  syncAll();

  // ---------- collapse ----------
  const panel = document.getElementById('panel');
  document.getElementById('panel-toggle').addEventListener('click', () => {
    panel.classList.toggle('collapsed');
  });

  // ---------- toast ----------
  let toastTimer = null;
  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) {
      t = el('div', null, document.body);
      t.id = 'toast';
      t.style.cssText = 'position:fixed;bottom:52px;left:50%;transform:translateX(-50%);z-index:50;' +
        'background:var(--panel-bg);border:1px solid var(--amber);color:var(--amber);' +
        'padding:7px 16px;border-radius:4px;font:12px "Courier New",monospace;pointer-events:none;' +
        'transition:opacity .4s;';
    }
    t.textContent = msg;
    t.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.style.opacity = '0'; }, 2200);
  }

  // ---------- HUD ----------
  const hudRows = document.getElementById('hud-rows');
  const hudDefs = [
    ['mass',    'BH MASS'],
    ['rs',      'HORIZON R'],
    ['camd',    'CAM DISTANCE'],
    ['tmult',   'TIME FACTOR'],
    ['objects', 'OBJECTS'],
    ['debris',  'DEBRIS'],
    ['fps',     'FPS'],
  ];
  const hudEls = {};
  for (const [k, label] of hudDefs) {
    const row = el('div', 'row', hudRows);
    el('span', 'k', row).textContent = label;
    hudEls[k] = el('span', 'v', row);
  }
  const selBlock = el('div', 'sel', hudRows);
  const selTitle = el('div', 'k', selBlock);
  selTitle.style.color = 'var(--amber)';
  selTitle.textContent = 'SELECTED: —';
  const selVel = el('div', 'row', selBlock);
  el('span', 'k', selVel).textContent = 'VELOCITY';
  hudEls.selVel = el('span', 'v', selVel);
  const selDist = el('div', 'row', selBlock);
  el('span', 'k', selDist).textContent = 'DIST. TO HORIZON';
  hudEls.selDist = el('span', 'v', selDist);

  function updateHUD(data) {
    hudEls.mass.textContent = data.mass.toFixed(1) + ' M-sim';
    hudEls.rs.textContent = data.rs.toFixed(1) + ' u';
    hudEls.camd.textContent = data.camDist.toFixed(0) + ' u';
    hudEls.tmult.textContent = (S.paused ? 'PAUSED' : data.speed.toFixed(1) + ' ×');
    hudEls.objects.textContent = data.objects;
    hudEls.debris.textContent = data.debris + ' / ' + Q().debrisCap;
    hudEls.fps.textContent = data.fps.toFixed(0);
    if (data.selected) {
      selTitle.textContent = 'SELECTED: ' + data.selected.name;
      hudEls.selVel.textContent = data.selected.vel.toFixed(1) + ' u/s';
      hudEls.selDist.textContent = Math.max(0, data.selected.distToHorizon).toFixed(1) + ' u';
    } else {
      selTitle.textContent = 'SELECTED: — (click a body)';
      hudEls.selVel.textContent = '—';
      hudEls.selDist.textContent = '—';
    }
  }

  return { syncAll, updateHUD, toast };
}