// Celestial body system: voxel planets, test probes, tidal debris, asteroid
// belts, motion trails, orbit prediction and the Newtonian physics integrator.
//
// Physics notes (approximations, clearly documented):
//  - Gravity uses Newtonian inverse-square attraction with leapfrog integration
//    (kick-drift-kick) and bounded sub-steps for stability. No relativistic
//    corrections are applied to trajectories.
//  - Tidal shredding uses the Newtonian tidal acceleration ~ 2*GM*R/r^3 across
//    a body of radius R; blocks are shed one-by-one from the black-hole-facing
//    side, so debris naturally streams into spiral infall.
//  - Asteroid belts use analytic circular Kepler orbits (no N-body coupling).
import * as THREE from 'three';
import { S, Q, rsOf, gmOf } from './config.js';
import { makeVoxelTexture } from './textures.js';

const VOX = new THREE.BoxGeometry(1, 1, 1);
const TRAIL_LEN = 180;
const ORBIT_PTS = 240;

const BIOMES = {
  rock:  { name: 'Rocky',  colors: [[0.55,0.5,0.45],[0.45,0.42,0.4],[0.6,0.52,0.42],[0.38,0.36,0.35]] },
  grass: { name: 'Verdant', colors: [[0.3,0.75,0.3],[0.24,0.6,0.28],[0.42,0.8,0.34],[0.5,0.42,0.3]] },
  ice:   { name: 'Ice',    colors: [[0.8,0.9,1.0],[0.65,0.8,0.95],[0.9,0.95,1.0],[0.5,0.65,0.85]] },
  lava:  { name: 'Lava',   colors: [[1.0,0.45,0.1],[1.0,0.65,0.15],[0.85,0.25,0.08],[0.35,0.3,0.3]] },
};

export function createBodySystem(scene) {
  // ---------- shared resources ----------
  const voxelTex = makeVoxelTexture();
  const voxelMat = new THREE.MeshLambertMaterial({ map: voxelTex, emissive: 0x181818 });
  const beltMat  = new THREE.MeshLambertMaterial({ map: voxelTex, emissive: 0x101010, color: 0x9a8f80 });

  const bodies = [];   // planets & probes
  const debris = [];   // { p:Vector3, v:Vector3, size, color:THREE.Color }
  const belts = [];    // { mesh, items:[{r,th,omega,y,q,scale}] }

  let debrisCap = Q().debrisCap;
  let debrisMesh = null;
  let nameCounter = { planet: 0, probe: 0 };

  // debug overlay (velocity / gravity vectors)
  const DEBUG_SEGS = 512;
  const dbgGeo = new THREE.BufferGeometry();
  dbgGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DEBUG_SEGS * 6), 3));
  dbgGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(DEBUG_SEGS * 6), 3));
  const dbgLines = new THREE.LineSegments(dbgGeo, new THREE.LineBasicMaterial({ vertexColors: true }));
  dbgLines.frustumCulled = false;
  dbgLines.visible = false;
  scene.add(dbgLines);

  // horizon wireframe for physics debug
  const rsWire = new THREE.Mesh(
    new THREE.SphereGeometry(1, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xff3355, wireframe: true, transparent: true, opacity: 0.35 })
  );
  rsWire.visible = false;
  scene.add(rsWire);

  // ---------- debris instanced mesh ----------
  function buildDebrisMesh() {
    if (debrisMesh) { scene.remove(debrisMesh); debrisMesh.dispose(); }
    debrisMesh = new THREE.InstancedMesh(VOX, voxelMat, debrisCap);
    debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    debrisMesh.count = 0;
    debrisMesh.frustumCulled = false;
    // initialize instance colors so the attribute exists
    const c = new THREE.Color(1, 1, 1);
    for (let i = 0; i < debrisCap; i++) debrisMesh.setColorAt(i, c);
    scene.add(debrisMesh);
  }
  buildDebrisMesh();

  // ---------- voxel planet / probe construction ----------
  function shellBlocks(R) {
    const list = [];
    const RI = Math.max(Math.ceil(R), 1);           // integer grid bounds
    const Ri = Math.max(R - 1.4, 0);
    const Ri2 = Ri * Ri, Ro2 = (R + 0.45) * (R + 0.45);
    for (let x = -RI; x <= RI; x++) for (let y = -RI; y <= RI; y++) for (let z = -RI; z <= RI; z++) {
      const d2 = x * x + y * y + z * z;
      if (d2 <= Ro2 && d2 >= Ri2) list.push(x, y, z);
    }
    return list; // flat triplets
  }

  function biomeColor(biome, x, y, z) {
    const pal = biome.colors;
    const c = pal[(Math.abs(x * 7 + y * 13 + z * 29)) % pal.length];
    const n = 0.85 + Math.random() * 0.3;
    return new THREE.Color(c[0] * n, c[1] * n, c[2] * n);
  }

  function buildBlockMesh(triplets, biome, scale = 0.96) {
    const n = triplets.length / 3;
    const mesh = new THREE.InstancedMesh(VOX, voxelMat, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const x = triplets[i * 3], y = triplets[i * 3 + 1], z = triplets[i * 3 + 2];
      m.makeScale(scale, scale, scale).setPosition(x, y, z);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, biomeColor(biome, x, y, z));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  function makeBody(kind, pos, vel, R, biome) {
    const triplets = shellBlocks(R);
    const mesh = buildBlockMesh(triplets, biome);
    mesh.position.copy(pos);
    scene.add(mesh);
    const body = {
      kind, mesh, pos: pos.clone(), vel: vel.clone(), R,
      triplets, alive: new Uint8Array(triplets.length / 3).fill(1), aliveCount: triplets.length / 3,
      spin: (Math.random() - 0.5) * 0.4,
      name: `${biome.name} ${kind === 'probe' ? 'Probe' : 'Planet'}-${++nameCounter[kind]}`,
      dead: false, stress: 0,
      trail: makeTrail(kind === 'planet' ? 0x35e0e8 : 0xffb347),
      orbit: makeOrbitLine(kind === 'planet' ? 0x2a8f96 : 0x9a6f2a),
      orbitTimer: Math.random() * 0.3,
    };
    mesh.userData.body = body;
    bodies.push(body);
    return body;
  }

  // ---------- trails ----------
  function makeTrail(color) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_LEN * 3), 3));
    geo.setDrawRange(0, 0);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    line.frustumCulled = false;
    scene.add(line);
    return { line, count: 0, tick: 0 };
  }
  function pushTrail(t, p) {
    const arr = t.line.geometry.attributes.position.array;
    if (t.count < TRAIL_LEN) {
      const i = t.count * 3;
      arr[i] = p.x; arr[i + 1] = p.y; arr[i + 2] = p.z;
      t.count++;
    } else {
      arr.copyWithin(0, 3);
      const i = (TRAIL_LEN - 1) * 3;
      arr[i] = p.x; arr[i + 1] = p.y; arr[i + 2] = p.z;
    }
    t.line.geometry.attributes.position.needsUpdate = true;
    t.line.geometry.setDrawRange(0, t.count);
  }
  function clearTrail(t) { t.count = 0; t.line.geometry.setDrawRange(0, 0); }

  // ---------- orbit prediction lines ----------
  function makeOrbitLine(color) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ORBIT_PTS * 3), 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color, transparent: true, opacity: 0.5, depthWrite: false,
    }));
    line.frustumCulled = false;
    line.visible = false;
    scene.add(line);
    return line;
  }

  function predictOrbit(body) {
    const gm = gmOf(S.mass), rs = rsOf(S.mass);
    const p = _v1.copy(body.pos);
    const v = _v2.copy(body.vel);
    const arr = body.orbit.geometry.attributes.position.array;
    let n = 0;
    const dt = 0.1;
    for (let i = 0; i < ORBIT_PTS; i++) {
      const r = p.length();
      if (r < rs * 1.02) break;
      arr[n * 3] = p.x; arr[n * 3 + 1] = p.y; arr[n * 3 + 2] = p.z; n++;
      // adaptive step: faster near the hole
      const h = Math.min(Math.max(dt * Math.pow(r / 20, 1.2), 0.008), 0.4);
      _v3.copy(p).multiplyScalar(-gm / (r * r * r + 1e-6));
      v.addScaledVector(_v3, h * 0.5);
      p.addScaledVector(v, h);
      _v3.copy(p).multiplyScalar(-gm / (Math.max(p.length(), 1e-3) ** 3 + 1e-6));
      v.addScaledVector(_v3, h * 0.5);
    }
    body.orbit.geometry.attributes.position.needsUpdate = true;
    body.orbit.geometry.setDrawRange(0, n);
  }

  // ---------- spawning ----------
  function orbitalVelocity(pos, velFactor) {
    const r = pos.length();
    const gm = gmOf(S.mass);
    const vc = Math.sqrt(gm / Math.max(r, 1e-3));
    // tangent in the XZ plane, perpendicular to radius
    const t = _v1.set(-pos.z, 0, pos.x).normalize().multiplyScalar(vc * velFactor);
    // slight inclination for visual variety
    t.y += (Math.random() - 0.5) * vc * 0.06;
    return t.clone();
  }

  function spawnPos(dist) {
    const a = Math.random() * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a) * dist, (Math.random() - 0.5) * dist * 0.12, Math.sin(a) * dist);
  }

  function spawnPlanet(overrides = {}) {
    if (bodies.length >= Q().maxBodies) return null;
    const dist = overrides.dist ?? S.spawnDist;
    const velFactor = overrides.velFactor ?? S.spawnVel;
    const size = overrides.size ?? S.planetSize;
    const biomeKeys = Object.keys(BIOMES);
    const biome = BIOMES[biomeKeys[(Math.random() * biomeKeys.length) | 0]];
    const pos = overrides.pos || spawnPos(Math.max(dist, rsOf(S.mass) * 2));
    const vel = orbitalVelocity(pos, velFactor);
    return makeBody('planet', pos, vel, size, biome);
  }

  function spawnProbe(overrides = {}) {
    if (bodies.length >= Q().maxBodies) return null;
    const dist = overrides.dist ?? S.spawnDist;
    const pos = overrides.pos || spawnPos(dist);
    // aim at the black hole with a small impact parameter
    const gm = gmOf(S.mass);
    const r = pos.length();
    const v = Math.sqrt(gm / r) * (0.5 + Math.random() * 0.5);
    const tangent = _v1.set(-pos.z, 0, pos.x).normalize();
    const toBH = _v2.copy(pos).normalize();
    const vel = tangent.multiplyScalar(v * 0.4).addScaledVector(toBH, -v).clone();
    const biome = BIOMES.rock;
    return makeBody('probe', pos, vel, 1.6, biome);
  }

  function spawnBelt(rMinFrac = 8, rMaxFrac = 11) {
    const rs = rsOf(S.mass);
    const count = Q().beltSize;
    const mesh = new THREE.InstancedMesh(VOX, beltMat, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const items = [];
    const q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < count; i++) {
      const r = rs * (rMinFrac + Math.random() * (rMaxFrac - rMinFrac));
      q.setFromEuler(e.set(Math.random() * 3, Math.random() * 3, Math.random() * 3));
      items.push({
        r, th: Math.random() * Math.PI * 2,
        y: (Math.random() - 0.5) * rs * 0.5,
        scale: 0.3 + Math.random() * 0.9,
        m: new THREE.Matrix4().makeRotationFromQuaternion(q),
      });
    }
    mesh.frustumCulled = false;
    scene.add(mesh);
    const belt = { mesh, items };
    belts.push(belt);
    return belt;
  }

  // Periapsis distance of an orbit with tangential speed f*vc at r0 (closed form).
  function periapsis(r0, f, gm) {
    const v = f * Math.sqrt(gm / r0);
    const E = v * v / 2 - gm / r0;
    if (E >= 0) return Infinity;
    const L = r0 * v;
    const e = Math.sqrt(Math.max(0, 1 + 2 * E * L * L / (gm * gm)));
    const a = -gm / (2 * E);
    return a * (1 - e);
  }

  function closeApproach() {
    // Tune the orbit so periapsis lands at the tidal (Roche) radius, between
    // the horizon and r_tidal: the planet gets shredded and a debris stream
    // survives. At very high masses r_tidal shrinks below ~1.25 rs (Newtonian
    // tidal radius scales as M^(1/3) while the horizon scales as M), so the
    // planet is then swallowed whole — which is physically correct behaviour
    // for supermassive black holes.
    const rs = rsOf(S.mass), gm = gmOf(S.mass);
    const size = Math.min(S.planetSize, 5);
    const T0 = 0.8 / Math.max(S.tidal, 0.01);
    const rTidal = Math.cbrt(2 * gm * size / T0);
    const target = (rTidal * 0.85 > rs * 1.15)
      ? Math.min(rTidal * 0.85, rs * 3.0)   // graze the Roche limit -> shredding
      : rs * 0.95;                          // horizon swallows it whole (SMBH regime)
    const r0 = rs * (4.5 + Math.random() * 1.5);
    let bestF = 0.6, bestErr = Infinity;
    for (let f = 0.2; f <= 1.0; f += 0.02) {
      const err = Math.abs(periapsis(r0, f, gm) - target);
      if (err < bestErr) { bestErr = err; bestF = f; }
    }
    return spawnPlanet({ dist: r0, velFactor: bestF, size });
  }

  // ---------- destruction & cleanup ----------
  const _m = new THREE.Matrix4();
  const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3();
  const _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Color();
  const _e = new THREE.Euler();

  function addDebris(p, v, color, size) {
    if (debris.length >= debrisCap) return false;
    debris.push({ p: p.clone(), v: v.clone(), size, color: color.clone() });
    return true;
  }

  function detachBlock(body, idx) {
    if (!body.alive[idx]) return;
    body.alive[idx] = 0;
    body.aliveCount--;
    const i3 = idx * 3;
    _v1.set(body.triplets[i3], body.triplets[i3 + 1], body.triplets[i3 + 2]);
    _q.setFromEuler(_e.set(0, body.mesh.rotation.y, 0));
    _v1.applyQuaternion(_q).add(body.pos); // world position of the block
    _v4.copy(_v1);
    // read the block's color back out of the instanced attribute
    _c.setRGB(1, 1, 1);
    if (body.mesh.instanceColor) {
      _c.fromBufferAttribute(body.mesh.instanceColor, idx);
    }
    // kick: slight pull toward the hole + random scatter => tidal stream
    const dir = _v2.copy(body.pos).normalize();
    _v3.copy(body.vel).addScaledVector(dir, -(0.1 + Math.random() * 0.7));
    _v3.x += (Math.random() - 0.5) * 1.5;
    _v3.y += (Math.random() - 0.5) * 1.5;
    _v3.z += (Math.random() - 0.5) * 1.5;
    addDebris(_v4, _v3, _c, 0.35 + Math.random() * 0.4);
    // hide the instance by scaling it to zero (swap-free; count stays, matrix zeroed)
    _m.makeScale(0.0001, 0.0001, 0.0001);
    body.mesh.setMatrixAt(idx, _m);
  }

  function destroyBody(body) {
    body.dead = true;
    scene.remove(body.mesh);
    body.mesh.dispose();
    scene.remove(body.trail.line);
    body.trail.line.geometry.dispose(); body.trail.line.material.dispose();
    scene.remove(body.orbit);
    body.orbit.geometry.dispose(); body.orbit.material.dispose();
  }

  function removeAllDebris() {
    debris.length = 0;
    if (debrisMesh) debrisMesh.count = 0;
  }

  function clearAll() {
    for (const b of bodies.slice()) destroyBody(b);
    bodies.length = 0;
    for (const belt of belts) { scene.remove(belt.mesh); belt.mesh.dispose(); }
    belts.length = 0;
    removeAllDebris();
    nameCounter = { planet: 0, probe: 0 };
  }

  // ---------- physics ----------
  function gravityAccel(p, out, gm) {
    const r2 = p.lengthSq();
    const r = Math.sqrt(r2);
    return out.copy(p).multiplyScalar(-gm / (r2 * r + 1e-6));
  }

  function stepBody(body, h, gm) {
    if (!S.gravity) return;
    // leapfrog (kick-drift) with precomputed accel at start
    const gmR3 = gm; // GM constant
    gravityAccel(body.pos, _v1, gmR3);
    body.vel.addScaledVector(_v1, h * 0.5);
    body.pos.addScaledVector(body.vel, h);
    gravityAccel(body.pos, _v1, gmR3);
    body.vel.addScaledVector(_v1, h * 0.5);
  }

  function tidalCheck(body, dt) {
    const gm = gmOf(S.mass), rs = rsOf(S.mass);
    const r = body.pos.length();
    // Newtonian tidal stress across the body, scaled into a comparable unit.
    const stress = 2 * gm * body.R / (r * r * r + 1e-6);
    body.stress = stress;
    const T0 = 0.8 / Math.max(S.tidal, 0.01);
    if (!S.tidalDestruction || !S.gravity || stress <= T0) return;
    const over = stress / T0 - 1;
    let budget = Math.min(Math.ceil(over * 90 * dt), 40);
    if (budget <= 0) return;
    const dir = _v5.copy(body.pos).normalize(); // dedicated vector: detachBlock clobbers _v1.._v4
    // sample candidate blocks on the BH-facing side
    const n = body.aliveCount;
    let tries = 0;
    while (budget > 0 && tries < 80) {
      tries++;
      const idx = (Math.random() * n) | 0;
      if (!body.alive[idx]) continue;
      const i3 = idx * 3;
      _v2.set(body.triplets[i3], body.triplets[i3 + 1], body.triplets[i3 + 2]);
      _v2.applyQuaternion(_q.setFromEuler(_e.set(0, body.mesh.rotation.y, 0)));
      if (_v2.dot(dir) > -0.2) continue; // only the BH-facing (near) side sheds first
      detachBlock(body, idx);
      budget--;
    }
    if (body.mesh.instanceMatrix) body.mesh.instanceMatrix.needsUpdate = true;
    if (body.aliveCount < 24) {
      // final collapse: everything left becomes debris
      for (let i = 0; i < body.alive.length; i++) if (body.alive[i]) detachBlock(body, i);
      if (body.mesh.instanceMatrix) body.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function updateDebris(dt, gm, rs) {
    const n = debris.length;
    let w = 0;
    for (let i = 0; i < n; i++) {
      const d = debris[i];
      if (S.gravity) {
        const r2 = d.p.lengthSq();
        const r = Math.sqrt(r2);
        const a = -gm / (r2 * r + 1e-6);
        d.v.addScaledVector(_v1.copy(d.p).multiplyScalar(a), dt);
        d.p.addScaledVector(d.v, dt);
      } else {
        d.p.addScaledVector(d.v, dt);
      }
      if (d.p.length() < rs * 1.02) continue; // swallowed — drop from array
      // write instance
      _m.makeScale(d.size, d.size, d.size).setPosition(d.p);
      debrisMesh.setMatrixAt(w, _m);
      debrisMesh.setColorAt(w, d.color);
      w++;
    }
    debris.length = w;
    debrisMesh.count = w;
    debrisMesh.instanceMatrix.needsUpdate = true;
    if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
  }

  function updateBelts(dt, gm) {
    for (const belt of belts) {
      belt.mesh.visible = S.showAsteroids;
      if (!belt.mesh.visible) continue;
      const items = belt.items;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const omega = Math.sqrt(gm / (it.r * it.r * it.r)); // analytic Kepler
        it.th += omega * dt;
        _v1.set(Math.cos(it.th) * it.r, it.y, Math.sin(it.th) * it.r);
        _m.copy(it.m);
        _m.scale(_s.set(it.scale, it.scale, it.scale));
        _m.setPosition(_v1);
        belt.mesh.setMatrixAt(i, _m);
      }
      belt.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function updateDebug() {
    dbgLines.visible = S.debug;
    rsWire.visible = S.debug;
    if (!S.debug) return;
    rsWire.scale.setScalar(rsOf(S.mass));
    const gm = gmOf(S.mass);
    const pos = dbgGeo.attributes.position.array;
    const col = dbgGeo.attributes.color.array;
    let seg = 0;
    const put = (a, b, c, d, r, g, bl) => {
      pos[seg * 6] = a.x; pos[seg * 6 + 1] = a.y; pos[seg * 6 + 2] = a.z;
      pos[seg * 6 + 3] = c.x; pos[seg * 6 + 4] = c.y; pos[seg * 6 + 5] = c.z;
      col[seg * 6] = r; col[seg * 6 + 1] = g; col[seg * 6 + 2] = bl;
      col[seg * 6 + 3] = r; col[seg * 6 + 4] = g; col[seg * 6 + 5] = bl;
      seg++;
    };
    for (const b of bodies) {
      if (seg >= DEBUG_SEGS - 2) break;
      _v2.copy(b.pos).add(_v3.copy(b.vel).multiplyScalar(2)); // velocity (cyan)
      put(b.pos, null, _v2, null, 0.2, 0.9, 0.9);
      gravityAccel(b.pos, _v1, gm);
      _v2.copy(b.pos).addScaledVector(_v1, 4); // accel (amber)
      put(b.pos, null, _v2, null, 1.0, 0.7, 0.2);
    }
    // sample some debris velocities
    for (let i = 0; i < debris.length && seg < DEBUG_SEGS - 1; i += 7) {
      const d = debris[i];
      _v2.copy(d.p).add(_v3.copy(d.v).multiplyScalar(1.2));
      put(d.p, null, _v2, null, 0.9, 0.3, 0.4);
    }
    dbgGeo.setDrawRange(0, seg * 2);
    dbgGeo.attributes.position.needsUpdate = true;
    dbgGeo.attributes.color.needsUpdate = true;
  }

  // ---------- main per-frame update (dt already scaled by sim speed) ----------
  let simDtGlobal = 0;
  function update(dt, realDt) {
    simDtGlobal = dt;
    const gm = gmOf(S.mass);
    const rs = rsOf(S.mass);

    // sub-stepped, bounded physics for stability
    let remaining = dt;
    const MAX_H = 1 / 60;
    let iter = 0;
    while (remaining > 1e-6 && iter < 12) {
      const h = Math.min(remaining, MAX_H);
      remaining -= h; iter++;
      for (const body of bodies) {
        if (body.dead) continue;
        stepBody(body, h, gm);
      }
      updateDebris(h, gm, rs);
    }

    // per-body bookkeeping
    for (const b of bodies.slice()) {
      if (b.dead) continue;
      b.mesh.rotation.y += b.spin * dt;
      b.mesh.position.copy(b.pos);

      // horizon capture
      if (b.pos.length() < rs * 1.05) {
        if (S.tidalDestruction) {
          // whole-body capture (rare — tidal forces usually shred first)
          destroyBody(b);
          bodies.splice(bodies.indexOf(b), 1);
          continue;
        }
      }
      tidalCheck(b, dt);

      // trails (only while time is actually flowing)
      b.trail.tick += realDt;
      if (S.showTrails && simDtGlobal > 0 && b.trail.tick > 0.033) {
        b.trail.tick = 0;
        pushTrail(b.trail, b.pos);
      }
      b.trail.line.visible = S.showTrails;

      // orbit prediction (re-staggered to spread CPU cost)
      b.orbitTimer -= realDt;
      if (S.showOrbits && b.orbitTimer <= 0) {
        b.orbitTimer = 0.35 + Math.random() * 0.1;
        predictOrbit(b);
      }
      b.orbit.visible = S.showOrbits;
    }

    updateBelts(dt, gm);
    updateDebug();
  }

  // ---------- picking / selection ----------
  const raycaster = new THREE.Raycaster();
  const _ndc = new THREE.Vector2();
  function pick(nx, ny, camera) {
    _ndc.set(nx, ny);
    raycaster.setFromCamera(_ndc, camera);
    const meshes = bodies.filter(b => !b.dead).map(b => b.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    return hits.length ? hits[0].object.userData.body : null;
  }

  function stats() {
    return { bodies: bodies.length, debris: debris.length, belts: belts.length };
  }

  function setGraphics() {
    debrisCap = Q().debrisCap;
    buildDebrisMesh();
  }

  function dispose() {
    clearAll();
    scene.remove(dbgLines); dbgGeo.dispose();
    scene.remove(rsWire); rsWire.geometry.dispose(); rsWire.material.dispose();
    if (debrisMesh) { scene.remove(debrisMesh); debrisMesh.dispose(); }
    voxelMat.dispose(); beltMat.dispose(); voxelTex.dispose();
  }

  return {
    bodies, debris, belts,
    spawnPlanet, spawnProbe, spawnBelt, closeApproach,
    clearAll, update, pick, stats, setGraphics, dispose,
    removeAllDebris,
  };
}