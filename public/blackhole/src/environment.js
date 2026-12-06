// Deep-space environment: voxel/pixel stars, nebulae and distant galaxies.
import * as THREE from 'three';
import { Q, S } from './config.js';
import { makeNebulaTexture, makeGalaxyTexture } from './textures.js';

export function createEnvironment(scene) {
  const group = new THREE.Group();
  scene.add(group);

  // ---- Pixel star field (square points => blocky look) ----
  let starPoints = null;
  function buildStars() {
    if (starPoints) {
      group.remove(starPoints);
      starPoints.geometry.dispose();
      starPoints.material.dispose();
    }
    const n = Q().starCount;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const R = 3000;
    const palette = [
      [1.0, 1.0, 1.0], [1.0, 0.95, 0.8], [0.8, 0.88, 1.0],
      [1.0, 0.8, 0.6], [0.7, 0.85, 1.0], [1.0, 0.9, 0.95],
    ];
    for (let i = 0; i < n; i++) {
      // uniform on sphere shell
      const u = Math.random() * 2 - 1;
      const ph = Math.random() * Math.PI * 2;
      const sr = Math.sqrt(1 - u * u);
      const r = R * (0.85 + Math.random() * 0.15);
      pos[i * 3] = sr * Math.cos(ph) * r;
      pos[i * 3 + 1] = u * r;
      pos[i * 3 + 2] = sr * Math.sin(ph) * r;
      const c = palette[(Math.random() * palette.length) | 0];
      const b = 0.45 + Math.random() * 0.55;
      col[i * 3] = c[0] * b; col[i * 3 + 1] = c[1] * b; col[i * 3 + 2] = c[2] * b;
      size[i] = Math.random() < 0.06 ? (2 + Math.random() * 2.5) : (1 + Math.random() * 1.2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uPR: { value: 1 } },
      vertexShader: `
        attribute float aSize; varying vec3 vC;
        uniform float uPR;
        void main(){
          vC = color;
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPR;
        }`,
      fragmentShader: `
        varying vec3 vC;
        void main(){ gl_FragColor = vec4(vC, 1.0); }`,
      vertexColors: true,
      depthWrite: false,
    });
    starPoints = new THREE.Points(geo, mat);
    starPoints.frustumCulled = false;
    group.add(starPoints);
    applyPR();
  }

  function applyPR() {
    if (starPoints) starPoints.material.uniforms.uPR.value = rendererPR();
  }
  function rendererPR() {
    // keep star pixel size consistent regardless of pixel ratio changes
    return Math.min(window.devicePixelRatio || 1, 2);
  }
  buildStars();

  // ---- Nebulae: big additive pixel sprites ----
  const nebColors = [[80, 40, 160], [30, 120, 150], [160, 40, 90], [40, 90, 170], [120, 60, 160]];
  const nebulaMats = [];
  for (let i = 0; i < 11; i++) {
    const c = nebColors[i % nebColors.length];
    const tex = makeNebulaTexture(c[0], c[1], c[2]);
    const mat = new THREE.SpriteMaterial({
      map: tex, blending: THREE.AdditiveBlending, depthWrite: false,
      transparent: true, opacity: 0.55,
    });
    nebulaMats.push(mat);
    const sp = new THREE.Sprite(mat);
    const u = Math.random() * 2 - 1, ph = Math.random() * Math.PI * 2;
    const sr = Math.sqrt(1 - u * u);
    const r = 2200 + Math.random() * 500;
    sp.position.set(sr * Math.cos(ph) * r, u * r, sr * Math.sin(ph) * r);
    const sc = 500 + Math.random() * 700;
    sp.scale.set(sc, sc, 1);
    group.add(sp);
  }

  // ---- Pixel galaxies ----
  const gTex = makeGalaxyTexture();
  for (let i = 0; i < 5; i++) {
    const mat = new THREE.SpriteMaterial({
      map: gTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.8,
    });
    const sp = new THREE.Sprite(mat);
    const u = (Math.random() * 2 - 1) * 0.8, ph = Math.random() * Math.PI * 2;
    const sr = Math.sqrt(1 - u * u);
    const r = 2600;
    sp.position.set(sr * Math.cos(ph) * r, u * r, sr * Math.sin(ph) * r);
    const sc = 160 + Math.random() * 220;
    sp.scale.set(sc, sc * 0.7, 1);
    sp.material.rotation = Math.random() * Math.PI;
    group.add(sp);
  }

  function setStarsVisible(v) {
    group.visible = true;
    if (starPoints) starPoints.visible = v;
    for (const m of nebulaMats) m.opacity = v ? 0.55 : 0.06;
  }

  function rebuild() { buildStars(); setStarsVisible(S.showStars); }

  function dispose() {
    if (starPoints) { starPoints.geometry.dispose(); starPoints.material.dispose(); }
    scene.remove(group);
  }

  return { group, buildStars, setStarsVisible, rebuild, dispose };
}