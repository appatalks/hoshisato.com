// Procedural, Minecraft-inspired pixel textures generated on <canvas>.
// No external or proprietary assets are used anywhere in this project.
import * as THREE from 'three';

function canvasTex(size, draw, pixelate = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  if (pixelate > 1) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}

// 16x16 noisy "stone" block texture, tinted per-instance via instance color.
export function makeVoxelTexture() {
  return canvasTex(16, (g, s) => {
    const img = g.createImageData(s, s);
    for (let i = 0; i < s * s; i++) {
      const v = 165 + Math.floor(Math.random() * 90); // bright, so instance colors tint well
      img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // subtle darker border pixels to suggest block edges
    g.fillStyle = 'rgba(0,0,0,0.18)';
    for (let i = 0; i < s; i++) { g.fillRect(i, 0, 1, 1); g.fillRect(i, s - 1, 1, 1); g.fillRect(0, i, 1, 1); g.fillRect(s - 1, i, 1, 1); }
  });
}

// Pixelated nebula puff (radial noisy blob).
export function makeNebulaTexture(r, gB, b) {
  return canvasTex(64, (g, s) => {
    g.clearRect(0, 0, s, s);
    const half = s / 2;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = x - half, dy = y - half;
      const d = Math.sqrt(dx * dx + dy * dy) / half;
      if (d > 1) continue;
      const n = 0.35 + Math.random() * 0.65;
      const a = Math.pow(1 - d, 2.4) * n * 0.5;
      g.fillStyle = `rgba(${r},${gB},${b},${a.toFixed(3)})`;
      g.fillRect(x, y, 1, 1);
    }
  });
}

// Tiny pixelated spiral galaxy sprite.
export function makeGalaxyTexture() {
  return canvasTex(64, (g, s) => {
    g.clearRect(0, 0, s, s);
    const cx = s / 2;
    for (let i = 0; i < 260; i++) {
      const arm = i % 2;
      const t = (i / 260);
      const ang = arm * Math.PI + t * 4.4 + (Math.random() - 0.5) * 0.5;
      const rad = t * (s * 0.44) * (0.7 + Math.random() * 0.3);
      const x = Math.round(cx + Math.cos(ang) * rad);
      const y = Math.round(cx + Math.sin(ang) * rad * 0.55);
      const bright = 1 - t * 0.75;
      g.fillStyle = `rgba(${200 + Math.floor(55 * bright)},${190 + Math.floor(40 * bright)},${160 + Math.floor(95 * bright)},${(0.25 + 0.6 * bright).toFixed(2)})`;
      g.fillRect(x, y, 1, 1);
    }
    // bright core
    g.fillStyle = 'rgba(255,240,210,0.9)';
    g.fillRect(cx - 1, cx - 1, 3, 3);
  });
}

// Soft round-ish sprite used for star point glow fallback (not required for square points).
export function makeGlowTexture() {
  return canvasTex(32, (g, s) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
  });
}