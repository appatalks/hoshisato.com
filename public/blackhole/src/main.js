// VOXEL SINGULARITY — main application entry point.
// Assembles renderer, scene, post-processing (bloom + screen-space lensing),
// UI, camera, black hole, environment and the body/physics systems.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { S, Q, rsOf, gmOf, applyPreset } from './config.js';
import { createEnvironment } from './environment.js';
import { createBlackHole } from './blackhole.js';
import { createBodySystem } from './bodies.js';
import { createCameraController } from './camera.js';
import { buildUI } from './ui.js';

const notice = document.getElementById('notice');
const noticeText = document.getElementById('notice-text');
function fatal(msg) {
  noticeText.textContent = msg;
  notice.style.display = 'flex';
}

// ---------------- Renderer ----------------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas: document.getElementById('app-canvas'),
    antialias: false,
    powerPreference: 'high-performance',
  });
} catch (e) {
  fatal('WebGL could not be initialized: ' + e.message);
  throw e;
}
if (!renderer.capabilities.isWebGL2) {
  fatal('This experience requires WebGL2. Please use an up-to-date browser.');
}
renderer.setPixelRatio(Q().pixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

// ---------------- Scene / camera / lights ----------------
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 6500);
camera.position.set(0, 26, 95);
camera.lookAt(0, 0, 0);

scene.add(new THREE.AmbientLight(0x334455, 1.1));
const sun = new THREE.DirectionalLight(0xbfd4ff, 0.9);
sun.position.set(300, 500, 200);
scene.add(sun);
// warm glow from the accretion disk, lights nearby voxel objects dynamically
const bhLight = new THREE.PointLight(0xff9540, 3000, 0, 2);
scene.add(bhLight);

// ---------------- Systems ----------------
const env = createEnvironment(scene);
const bh = createBlackHole(scene);
const bodies = createBodySystem(scene);

let selected = null;

const camCtrl = createCameraController(camera, renderer.domElement, {
  onKeyPause: () => { S.paused = !S.paused; ui.syncAll(); },
  onModeChange: () => ui.syncAll(),
});

// ---------------- Post-processing ----------------
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  Q().bloomStrength, 0.5, 0.75
);
composer.addPass(bloomPass);

// Screen-space gravitational lensing approximation:
// bends the rendered image around the black hole's projected position,
// darkens the shadow disk and adds a photon-ring highlight.
// (A full relativistic ray-trace would be far too expensive per-frame.)
const lensPass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uRadius: { value: 0.05 },
    uAspect: { value: window.innerWidth / window.innerHeight },
    uStrength: { value: 1.0 },
    uOn: { value: 1.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uCenter;
    uniform float uRadius, uAspect, uStrength, uOn;
    varying vec2 vUv;
    void main(){
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      if (uOn > 0.5) {
        vec2 d = vUv - uCenter;
        d.x *= uAspect;
        float r = length(d);
        float R = max(uRadius, 1e-4);
        if (r > 1e-4) {
          // deflection falls off ~1/r^2 (weak-field lensing flavor)
          float bend = uStrength * 1.15 * (R * R) / (r * r + 0.18 * R * R);
          bend = min(bend, r * 0.85);
          vec2 dir = d / r;
          vec2 off = vec2(dir.x / uAspect, dir.y) * bend;
          col = texture2D(tDiffuse, vUv - off).rgb;
        }
        // event-horizon shadow
        float shadow = smoothstep(R * 0.96, R * 1.18, r);
        col *= shadow;
        // photon-ring highlight
        float ring = exp(-pow((r - R * 1.22) / (R * 0.09 + 1e-4), 2.0));
        col += vec3(1.0, 0.9, 0.68) * ring * 0.3 * min(uStrength, 1.5);
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
});
composer.addPass(lensPass);
composer.addPass(new OutputPass());

// ---------------- UI ----------------
const ui = buildUI({
  onToggle: (key) => {
    if (key === 'showStars') env.setStarsVisible(S.showStars);
  },
  spawnPlanet: () => {
    const b = bodies.spawnPlanet();
    if (!b) ui.toast('Body limit reached (' + Q().maxBodies + ') — lower graphics or wait for destruction');
    else ui.toast(b.name + ' spawned at ' + S.spawnDist.toFixed(0) + ' u, v = ' + S.spawnVel.toFixed(2) + ' x vcirc');
  },
  spawnProbe: () => {
    const b = bodies.spawnProbe();
    if (!b) ui.toast('Body limit reached (' + Q().maxBodies + ')');
    else ui.toast(b.name + ' launched toward the singularity');
  },
  spawnBelt: () => {
    bodies.spawnBelt();
    ui.toast('Asteroid field deployed');
  },
  closeApproach: () => {
    const b = bodies.closeApproach();
    if (!b) ui.toast('Body limit reached (' + Q().maxBodies + ')');
    else ui.toast('⚠ Close-approach experiment: ' + b.name + ' on an infall trajectory');
  },
  focusSelected: () => {
    if (!selected || selected.dead) { ui.toast('No body selected — click a planet first'); return; }
    camCtrl.focusBody(selected);
    ui.toast('Camera following ' + selected.name);
  },
  resetCamera: () => { camCtrl.reset(); ui.syncAll(); ui.toast('Camera reset'); },
  setCameraMode: (m) => camCtrl.setMode(m),
  resetSim: () => {
    bodies.clearAll();
    selected = null;
    simTime = 0;
    spawnInitialScene();
    ui.toast('Simulation reset');
  },
  applyPreset: (name) => {
    const p = applyPreset(name);
    ui.syncAll();
    ui.toast('Preset: ' + name);
    if (p && p._catastrophe) {
      bodies.spawnPlanet({ dist: rsOf(S.mass) * 9, velFactor: 0.55, size: 4 });
      bodies.spawnPlanet({ dist: rsOf(S.mass) * 14, velFactor: 0.8, size: 5 });
      bodies.closeApproach();
      bodies.spawnBelt(6, 9);
    }
  },
  setGraphics: (level) => {
    S.graphics = level;
    const q = Q();
    renderer.setPixelRatio(q.pixelRatio);
    onResize();
    bloomPass.strength = q.bloomStrength;
    bh.rebuild();
    bh.setPixelScale(window.innerHeight);
    bodies.setGraphics();
    env.rebuild();
    ui.syncAll();
    ui.toast('Graphics: ' + level.toUpperCase());
  },
});

// ---------------- Picking / selection ----------------
const mouseNDC = new THREE.Vector2();
window.addEventListener('mousemove', (e) => {
  mouseNDC.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
});
renderer.domElement.addEventListener('click', (e) => {
  // in fly mode the first click only captures the mouse; after that, pick at screen center
  const locked = document.pointerLockElement === renderer.domElement;
  if (S.cameraMode === 'fly' && !locked) return;
  const nx = locked ? 0 : mouseNDC.x;
  const ny = locked ? 0 : mouseNDC.y;
  const hit = bodies.pick(nx, ny, camera);
  if (hit) {
    selected = hit;
    camCtrl.followBody = hit;
    ui.toast('Selected: ' + hit.name);
  }
});

// ---------------- Initial scene ----------------
let simTime = 0;
function spawnInitialScene() {
  bodies.spawnBelt(8, 11);
  bodies.spawnPlanet({ dist: 45, velFactor: 1.0, size: 4 });
  bodies.spawnPlanet({ dist: 110, velFactor: 1.0, size: 5 });
}
spawnInitialScene();

// ---------------- Resize ----------------
function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  lensPass.uniforms.uAspect.value = w / h;
  bh.setPixelScale(h);
}
window.addEventListener('resize', onResize);
onResize();

// ---------------- Lensing uniform update ----------------
const _bhCam = new THREE.Vector3();
const _proj = new THREE.Vector3();
function updateLens() {
  _bhCam.set(0, 0, 0).applyMatrix4(camera.matrixWorldInverse);
  const behind = _bhCam.z > -0.05;
  const on = S.showLens && !behind;
  lensPass.uniforms.uOn.value = on ? 1 : 0;
  lensPass.uniforms.uStrength.value = S.lens;
  if (!on) return;
  const dist = Math.max(camera.position.length(), 0.001);
  _proj.set(0, 0, 0).project(camera);
  lensPass.uniforms.uCenter.value.set(_proj.x * 0.5 + 0.5, _proj.y * 0.5 + 0.5);
  // angular radius of the horizon in screen-height units
  const angR = Math.atan2(rsOf(S.mass), dist);
  const uvR = angR / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));
  lensPass.uniforms.uRadius.value = Math.min(uvR, 3.0);
}

// ---------------- HUD ----------------
let fps = 60, hudTimer = 0;
function updateHUD(dt) {
  fps += ((dt > 0 ? 1 / dt : 60) - fps) * 0.06;
  hudTimer -= dt;
  if (hudTimer > 0) return;
  hudTimer = 0.25;
  const st = bodies.stats();
  const rs = rsOf(S.mass);
  ui.updateHUD({
    mass: S.mass,
    rs,
    camDist: camera.position.length(),
    speed: S.speed,
    objects: st.bodies,
    debris: st.debris,
    fps,
    selected: (selected && !selected.dead) ? {
      name: selected.name,
      vel: selected.vel.length(),
      distToHorizon: selected.pos.length() - rs,
    } : null,
  });
}

// ---------------- Main loop ----------------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05); // bounded step
  last = now;

  const simDt = S.paused ? 0 : dt * S.speed;
  simTime += simDt;

  camCtrl.update(dt);
  bh.update(dt, camera, simTime);
  bodies.update(simDt, dt);

  // dynamic lighting: disk glow scales with accretion rate & mass
  bhLight.intensity = S.bloom ? 3200 * Math.max(S.accretion, 0.15) * (S.mass / 4) : 800;
  bloomPass.enabled = S.bloom;

  updateLens();
  composer.render();
  updateHUD(dt);
}
requestAnimationFrame(frame);

// Expose for debugging from the console
window.VOXEL = { S, scene, camera, renderer, bodies, bh, env, camCtrl, lensPass, composer };