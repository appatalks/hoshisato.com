// The black hole: event horizon, photon ring, accretion disk and relativistic jets.
// The disk and jets are GPU-animated (orbits computed in the vertex shader from
// Keplerian-ish angular velocities) — zero per-frame CPU cost.
import * as THREE from 'three';
import { S, Q, rsOf, gmOf } from './config.js';

export function createBlackHole(scene) {
  const group = new THREE.Group();
  scene.add(group);

  // ---------------- Event horizon ----------------
  // Pure-black sphere. Scale tracks the Schwarzschild radius (approx: rs ∝ mass).
  const horizonMat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
  const horizon = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), horizonMat);
  group.add(horizon);

  // Faint blue "gravity glow" shell just outside the horizon (BackSide fresnel-ish).
  const shellMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0x2244aa) } },
    vertexShader: `
      varying vec3 vN; varying vec3 vV;
      void main(){
        vN = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position,1.0);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; varying vec3 vN; varying vec3 vV;
      void main(){
        float f = pow(1.0 - abs(dot(vN, vV)), 3.0);
        gl_FragColor = vec4(uColor * f * 0.5, f * 0.35);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide,
  });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1.12, 32, 24), shellMat);
  group.add(shell);

  // ---------------- Photon ring (camera-facing billboard) ----------------
  const ringMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOn: { value: 1 } },
    vertexShader: `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform float uTime; uniform float uOn; varying vec2 vUv;
      void main(){
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ring = exp(-pow((r - 0.72) * 20.0, 2.0));
        float ring2 = exp(-pow((r - 0.80) * 44.0, 2.0)) * 0.35;
        float flick = 0.85 + 0.15 * sin(uTime * 6.0 + atan(p.y, p.x) * 9.0);
        float a = (ring + ring2) * uOn * flick;
        if (a < 0.012) discard;
        vec3 col = mix(vec3(1.0, 0.75, 0.42), vec3(1.0, 0.97, 0.9), ring);
        gl_FragColor = vec4(col * a * 0.8, a);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), ringMat);
  group.add(ring);

  // ---------------- Accretion disk ----------------
  // Each particle stores its radius in units of the horizon radius, so the whole
  // disk rescales instantly when the mass (and thus rs) changes.
  let disk = null;
  const diskMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uRs: { value: 6 },
      uGM: { value: 240 },
      uSpin: { value: 0.5 },
      uAccretion: { value: 1 },
      uTemp: { value: 0.55 },
      uInner: { value: 1.6 },
      uOuter: { value: 8.0 },
      uPixelScale: { value: 800 },
    },
    vertexShader: `
      attribute float aRn;    // radius in horizon-radius units
      attribute float aTheta; // initial angle
      attribute float aY;     // vertical offset (disk thickness)
      attribute float aSize;
      uniform float uTime, uRs, uGM, uSpin, uAccretion, uTemp, uInner, uOuter, uPixelScale;
      varying vec3 vColor; varying float vA;

      vec3 tempColor(float s){
        // 0 = hottest (inner, blue-white) -> 1 = coolest (outer, deep red)
        vec3 c1 = vec3(0.72, 0.85, 1.00);
        vec3 c2 = vec3(1.00, 0.96, 0.82);
        vec3 c3 = vec3(1.00, 0.60, 0.16);
        vec3 c4 = vec3(0.72, 0.14, 0.05);
        s = clamp(s, 0.0, 1.0);
        if (s < 0.33) return mix(c1, c2, s * 3.0);
        if (s < 0.66) return mix(c2, c3, (s - 0.33) * 3.0);
        return mix(c3, c4, (s - 0.66) * 3.0);
      }

      void main(){
        float r = aRn * uRs;
        // Approximate Keplerian angular velocity  omega = sqrt(GM / r^3),
        // with an inner-disk speed boost approximating frame dragging (spin).
        float omega = sqrt(uGM / (r * r * r));
        float drag = 1.0 + uSpin * 1.6 * (1.6 * uRs * 3.0) / r;
        float th = aTheta + uTime * omega * drag;
        vec3 pos = vec3(cos(th) * r, aY, sin(th) * r);
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;

        float t = (aRn - uInner) / (uOuter - uInner);
        vColor = tempColor(clamp(t * 0.85 + (1.0 - uTemp) * 0.3, 0.0, 1.0));
        float bright = (0.35 + 1.1 * (1.0 - t)) * uAccretion;
        vA = clamp(bright, 0.0, 1.1) * 0.72;
        float sz = aSize * (0.7 + 0.6 * uAccretion) * uPixelScale / max(-mv.z, 0.1);
        gl_PointSize = clamp(sz, 1.0, 10.0);
      }`,
    fragmentShader: `
      varying vec3 vColor; varying float vA;
      void main(){
        vec2 p = abs(gl_PointCoord - 0.5);
        float m = 1.0 - smoothstep(0.34, 0.5, max(p.x, p.y)); // square, blocky sprite
        float a = m * min(vA, 1.0);
        if (a < 0.02) discard;
        gl_FragColor = vec4(vColor * vA, a);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });

  function buildDisk() {
    if (disk) { group.remove(disk); disk.geometry.dispose(); }
    const n = Q().diskCount;
    const aRn = new Float32Array(n), aTheta = new Float32Array(n),
          aY = new Float32Array(n), aSize = new Float32Array(n);
    const posDummy = new Float32Array(n * 3); // unused positions (computed in shader)
    const inner = 1.6, outer = 8.0;
    for (let i = 0; i < n; i++) {
      const t = Math.pow(Math.random(), 1.65); // density falls off outward
      const rn = inner + t * (outer - inner);
      aRn[i] = rn;
      aTheta[i] = Math.random() * Math.PI * 2;
      // thickness grows with radius (flared disk)
      aY[i] = (Math.random() - 0.5) * (0.10 + 0.55 * t) * rn;
      aSize[i] = 0.05 + Math.random() * 0.08;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posDummy, 3));
    geo.setAttribute('aRn', new THREE.BufferAttribute(aRn, 1));
    geo.setAttribute('aTheta', new THREE.BufferAttribute(aTheta, 1));
    geo.setAttribute('aY', new THREE.BufferAttribute(aY, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), outer * rsOf(20) * 1.2);
    disk = new THREE.Points(geo, diskMat);
    disk.frustumCulled = false;
    group.add(disk);
    disk.visible = S.showDisk;
  }
  buildDisk();

  // ---------------- Relativistic jets ----------------
  const jetMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uRs: { value: 6 },
      uIntensity: { value: 1 }, uPixelScale: { value: 800 },
    },
    vertexShader: `
      attribute float aSide;   // +1 / -1
      attribute float aSeed;
      attribute float aSpread;
      uniform float uTime, uRs, uIntensity, uPixelScale;
      varying float vA;
      void main(){
        float speed = 0.05 + 0.06 * aSpread;
        float prog = fract(aSeed + uTime * speed);
        float h = prog * uRs * 12.0;
        float spread = (0.02 + prog * 0.16) * h * aSpread;
        float ang = aSeed * 61.0 + uTime * 1.5 + prog * 12.0;
        vec3 pos = vec3(cos(ang) * spread, aSide * (uRs * 1.05 + h), sin(ang) * spread);
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;
        vA = (1.0 - prog) * uIntensity * smoothstep(0.0, 0.08, prog);
        float sz = (0.10 + 0.14 * prog) * uPixelScale / max(-mv.z, 0.1);
        gl_PointSize = clamp(sz, 1.0, 7.0);
      }`,
    fragmentShader: `
      varying float vA;
      void main(){
        vec2 p = abs(gl_PointCoord - 0.5);
        float m = 1.0 - smoothstep(0.3, 0.5, max(p.x, p.y));
        float a = m * vA;
        if (a < 0.02) discard;
        vec3 col = mix(vec3(0.55, 0.7, 1.0), vec3(0.9, 0.95, 1.0), vA);
        gl_FragColor = vec4(col * (0.5 + vA), a * 0.4);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  let jets = null;
  function buildJets() {
    if (jets) { group.remove(jets); jets.geometry.dispose(); }
    const n = Math.floor(Q().diskCount * 0.3);
    const posDummy = new Float32Array(n * 3);
    const aSide = new Float32Array(n), aSeed = new Float32Array(n), aSpread = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      aSide[i] = i % 2 === 0 ? 1 : -1;
      aSeed[i] = Math.random();
      aSpread[i] = 0.4 + Math.random() * 0.9;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posDummy, 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));
    geo.setAttribute('aSpread', new THREE.BufferAttribute(aSpread, 1));
    jets = new THREE.Points(geo, jetMat);
    jets.frustumCulled = false;
    group.add(jets);
  }
  buildJets();

  // ---------------- Per-frame update ----------------
  function update(dt, camera, simTime) {
    const rs = rsOf(S.mass);
    const gm = gmOf(S.mass);

    horizon.scale.setScalar(rs);
    shell.scale.setScalar(rs);
    ring.scale.setScalar(rs * 1.9);
    ring.quaternion.copy(camera.quaternion); // billboard
    ringMat.uniforms.uTime.value = simTime;

    diskMat.uniforms.uTime.value = simTime;
    diskMat.uniforms.uRs.value = rs;
    diskMat.uniforms.uGM.value = gm;
    diskMat.uniforms.uSpin.value = S.spin;
    diskMat.uniforms.uAccretion.value = S.accretion;
    diskMat.uniforms.uTemp.value = S.temp;
    disk.visible = S.showDisk;

    jetMat.uniforms.uTime.value = simTime;
    jetMat.uniforms.uRs.value = rs;
    jetMat.uniforms.uIntensity.value = Math.max(0, S.accretion) * 0.8;
    jets.visible = S.showJets;
  }

  function setPixelScale(h) {
    diskMat.uniforms.uPixelScale.value = h * 0.6;
    jetMat.uniforms.uPixelScale.value = h * 0.6;
  }

  function rebuild() { buildDisk(); buildJets(); }

  function dispose() {
    if (disk) disk.geometry.dispose();
    if (jets) jets.geometry.dispose();
    diskMat.dispose(); jetMat.dispose(); ringMat.dispose(); shellMat.dispose(); horizonMat.dispose();
    horizon.geometry.dispose(); shell.geometry.dispose(); ring.geometry.dispose();
    scene.remove(group);
  }

  return { group, horizon, update, setPixelScale, rebuild, dispose,
           get diskMesh() { return disk; }, get jetMesh() { return jets; } };
}