// Stylized isometric Canvas renderer: baked terrain columns (diorama look),
// dynamic entity layer, weather, day/night, selection & effects.
import { JOB_INFO } from './names.js';

export const TW = 64, TH = 32, HW = 32, HH = 16, LVH = 9;

const BIOME_TOP = {
  deep:    ['#0d3540', '#0c313c', '#0e3844'],
  water:   ['#155f74', '#14586c', '#176579'],
  beach:   ['#dcc98e', '#d5c184', '#e0cf99'],
  grass:   ['#54a05a', '#4d9854', '#5cab62'],
  forest:  ['#3a8a52', '#35824c', '#42935a'],
  hill:    ['#77935f', '#6f8b58', '#7f9c66'],
  mountain:['#95a0a0', '#8b9696', '#9dabaa']
};
const BIOME_SIDE = {
  deep:    ['#0a2830', '#0a2830'],
  water:   ['#0f4552', '#0f4552'],
  beach:   ['#b09a63', '#8f7c4e'],
  grass:   ['#7c5f3d', '#5f4830'],
  forest:  ['#6d5638', '#52402a'],
  hill:    ['#6f6a52', '#575343'],
  mountain:['#6f7a7d', '#596366']
};

function hashJitter(x, y, i) {
  let h = (x * 374761393 + y * 668265263 + i * 1442695041) | 0;
  h = (h ^ (h >>> 13)) | 0; h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = Math.max(0, Math.min(255, Math.round(r * f)));
  g = Math.max(0, Math.min(255, Math.round(g * f)));
  b = Math.max(0, Math.min(255, Math.round(b * f)));
  return `rgb(${r},${g},${b})`;
}

function parseCol(c) {
  if (c[0] === '#') {
    const n = parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = c.match(/(\d+),\s*(\d+),\s*(\d+)/);
  return m ? [+m[1], +m[2], +m[3]] : [128, 128, 128];
}

// blend a colour toward a sector-palette tint (per-act visual identity)
function mixCol(c, target, amt) {
  const [r, g, b] = parseCol(c);
  const [tr, tg, tb] = parseCol(target);
  return `rgb(${Math.round(r + (tr - r) * amt)},${Math.round(g + (tg - g) * amt)},${Math.round(b + (tb - b) * amt)})`;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { x: 0, y: 0, zoom: 1.15, tx: 0, ty: 0, tzoom: 1.15 };
    this.world = null;
    this.terrain = null;
    this.terrainVersion = -1;
    this.hover = null;        // {x,y} tile
    this.hoverNpc = null;
    this.selected = null;     // npc
    this.selectedBuilding = null;
    this.buildGhost = null;   // {type,x,y,valid}
    this.effects = [];
    this.particles = [];
    this.rain = [];
    this.time = 0;
    this.showLabels = true;
    this._minimap = document.getElementById('minimap');
    if (this._minimap) {
      this._minimap.addEventListener('pointerdown', (e) => {
        if (!this.world) return;
        const r = this._minimap.getBoundingClientRect();
        const p = this._minimapToWorld((e.clientX - r.left) * this._minimap.width / r.width, (e.clientY - r.top) * this._minimap.height / r.height);
        if (p) this.centerOn(p.x, p.y);
      });
    }
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  _resize() {
    const dpr = Math.min(3, Math.min(2, window.devicePixelRatio || 1) * (this.qualityScale || 1));
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(2, Math.round(r.width * dpr));
    this.canvas.height = Math.max(2, Math.round(r.height * dpr));
    this.dpr = dpr;
    this.vw = r.width; this.vh = r.height;
  }

  setWorld(world) {
    this.world = world;
    this.terrainVersion = -1;
    this.effects = [];
    this.particles = [];
    this.selected = null;
    this.selectedBuilding = null;
    this.hover = null; this.hoverNpc = null;
    const s = world.villageSite;
    const p = this.worldToScreen(s.x + 0.5, s.y + 0.5);
    this.cam.x = this.cam.tx = p.x;
    this.cam.y = this.cam.ty = p.y;
    this.cam.zoom = this.cam.tzoom = 1.15;
  }

  worldToScreen(x, y) {
    return { x: (x - y) * HW, y: (x + y) * HH };
  }

  screenToWorld(sx, sy) {
    // inverse with camera
    const wx = (sx - this.vw / 2) / this.cam.zoom + this.cam.x;
    const wy = (sy - this.vh / 2) / this.cam.zoom + this.cam.y;
    return { x: wx, y: wy };
  }

  centerOn(x, y) {
    const p = this.worldToScreen(x, y);
    this.cam.tx = p.x; this.cam.ty = p.y;
  }

  zoomAt(sx, sy, factor) {
    const before = this.screenToWorld(sx, sy);
    this.cam.tzoom = Math.max(0.55, Math.min(2.6, this.cam.tzoom * factor));
    this.cam.zoom = this.cam.tzoom;
    const after = this.screenToWorld(sx, sy);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.cam.tx = this.cam.x; this.cam.ty = this.cam.y;
  }

  panBy(dx, dy) {
    this.cam.x -= dx / this.cam.zoom;
    this.cam.y -= dy / this.cam.zoom;
    this.cam.tx = this.cam.x; this.cam.ty = this.cam.y;
  }

  // precise tile picking honoring elevation (front-to-back search)
  pickTile(sx, sy) {
    if (!this.world) return null;
    const w = this.screenToWorld(sx, sy);
    const W = this.world;
    for (let y = W.h - 1; y >= 0; y--) {
      for (let x = W.w - 1; x >= 0; x--) {
        const t = W.tiles[y * W.w + x];
        const colH = this._colH(t);
        const p = this.worldToScreen(x + 0.5, y + 0.5);
        const dx = Math.abs(w.x - p.x) / HW;
        const dy = Math.abs(w.y - (p.y - colH)) / HH;
        if (dx + dy <= 1) return { x, y };
      }
    }
    return null;
  }

  pickNPC(sx, sy) {
    if (!this.world) return null;
    const w = this.screenToWorld(sx, sy);
    let best = null, bestDepth = -1;
    for (const n of this.world.npcs) {
      if (!n.alive) continue;
      const t = this.world.tileAt(Math.floor(n.x), Math.floor(n.y));
      const colH = t ? this._colH(t) : 0;
      const p = this.worldToScreen(n.x, n.y);
      const px = p.x, py = p.y - colH;
      const depth = n.x + n.y;
      if (Math.abs(w.x - px) < 14 && w.y - py > -34 && w.y - py < 8 && depth > bestDepth) {
        best = n; bestDepth = depth;
      }
    }
    return best;
  }

  pickBuilding(sx, sy) {
    const tile = this.pickTile(sx, sy);
    if (!tile || !this.world) return null;
    return this.world.buildingAt(tile.x, tile.y);
  }

  _colH(t) {
    if (t.biome === 'deep' || t.biome === 'water') return 0;
    return (t.lv + 1) * LVH;
  }

  addEffect(type, tx, ty) {
    this.effects.push({ type, tx, ty, t0: this.time });
    const colors = {
      harvest: ['#e8c95a', '#d4b13f'], chop: ['#a8794a', '#8a5f36'],
      build: ['#c9b89a', '#a89877'], bless: ['#ffe9a0', '#ffd75e'],
      birth: ['#ffb3c9', '#ff8fb0'], death: ['#aab4ba', '#828e96'],
      faith: ['#c9a8f0', '#a67fe0'], fish: ['#8fd4e8', '#5eb8d4'],
      forage: ['#e06a7a', '#c94f60'], tend: ['#8fd48a', '#6ab868'],
      talk: ['#e8f0f2', '#bcd0d6']
    };
    const cols = colors[type] || ['#ffffff', '#dddddd'];
    const count = type === 'bless' ? 22 : 10;
    for (let i = 0; i < count; i++) {
      const t = this.world.tileAt(tx, ty);
      const colH = t ? this._colH(t) : 0;
      const p = this.worldToScreen(tx + 0.5, ty + 0.5);
      this.particles.push({
        x: p.x + (Math.random() - 0.5) * 22,
        y: p.y - colH - Math.random() * 8,
        vx: (Math.random() - 0.5) * 22,
        vy: -18 - Math.random() * 26,
        life: 0.9 + Math.random() * 0.7,
        age: 0,
        color: cols[i % cols.length],
        size: 1.5 + Math.random() * 2.2,
        glow: type === 'bless' || type === 'faith'
      });
    }
    if (this.particles.length > 400) this.particles.splice(0, this.particles.length - 400);
  }

  // ---------------- terrain baking ----------------
  _bake() {
    const W = this.world;
    const w = W.w, h = W.h;
    const pad = 80;
    const maxCol = 7 * LVH;
    const cw = (w + h) * HW + pad * 2;
    const chh = (w + h) * HH + maxCol + pad * 2 + 40;
    if (!this.terrain) this.terrain = document.createElement('canvas');
    this.terrain.width = cw; this.terrain.height = chh;
    const g = this.terrain.getContext('2d');
    this.ox = h * HW + pad;
    this.oy = maxCol + pad;
    this._forestGlows = [];
    g.clearRect(0, 0, cw, chh);

    const bx = (x, y) => (x - y) * HW + this.ox;
    const by = (x, y) => (x + y) * HH + this.oy;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const t = W.tiles[y * W.w + x];
        const j = hashJitter(x, y, 7);
        const cx = bx(x + 0.5, y + 0.5);
        const colH = this._colH(t);
        const cy = by(x + 0.5, y + 0.5) - colH;

        // corner points of the top diamond
        const N = { x: cx, y: cy - HH };
        const E = { x: cx + HW, y: cy };
        const S = { x: cx, y: cy + HH };
        const Wp = { x: cx - HW, y: cy };

        let topCols = BIOME_TOP[t.biome] || BIOME_TOP.grass;
        // smooth per-tile mottling instead of a hard 3-colour checker
        const m = hashJitter(x, y, 11);
        let top = shade(topCols[Math.floor(m * 2) % 2], 0.95 + m * 0.1);
        const zp = this.world && this.world.zonePalette;
        if (zp) top = mixCol(top, zp.mix, zp.amt);
        if (t.burnt > 0) top = shade('#4a3f33', 0.9 + j * 0.2);
        if (t.river) top = j > 0.5 ? '#2f9fbc' : '#2b93ae';

        // side faces for land
        if (colH > 0) {
          const sides = BIOME_SIDE[t.biome] || BIOME_SIDE.grass;
          const baseY = by(x + 0.5, y + 0.5);
          // left face (W-S)
          g.fillStyle = zp ? mixCol(shade(sides[0], 0.92 + j * 0.1), zp.mix, zp.amt) : shade(sides[0], 0.92 + j * 0.1);
          g.beginPath();
          g.moveTo(Wp.x, Wp.y); g.lineTo(S.x, S.y);
          g.lineTo(S.x, baseY + HH); g.lineTo(Wp.x, baseY);
          g.closePath(); g.fill();
          // right face (S-E)
          g.fillStyle = zp ? mixCol(shade(sides[1], 0.92 + j * 0.1), zp.mix, zp.amt) : shade(sides[1], 0.92 + j * 0.1);
          g.beginPath();
          g.moveTo(S.x, S.y); g.lineTo(E.x, E.y);
          g.lineTo(E.x, baseY); g.lineTo(S.x, baseY + HH);
          g.closePath(); g.fill();
        }

        // top diamond
        g.fillStyle = top;
        g.beginPath();
        g.moveTo(N.x, N.y); g.lineTo(E.x, E.y); g.lineTo(S.x, S.y); g.lineTo(Wp.x, Wp.y);
        g.closePath(); g.fill();

        // subtle edge
        g.strokeStyle = 'rgba(0,0,0,0.05)';
        g.lineWidth = 1;
        g.stroke();

        // coastal foam where water meets land
        if (t.biome === 'water' || t.biome === 'deep') {
          const FOAM_EDGES = {
            '1,0': [[0, HH], [HW, 0]], '-1,0': [[0, -HH], [-HW, 0]],
            '0,1': [[0, HH], [-HW, 0]], '0,-1': [[0, -HH], [HW, 0]]
          };
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const nt = W.tiles[ny * w + nx];
            if (nt.biome === 'water' || nt.biome === 'deep') continue;
            const e = FOAM_EDGES[`${dx},${dy}`];
            for (const [lw, al] of [[5, 0.14], [2.2, 0.38]]) {
              g.strokeStyle = `rgba(226,248,248,${al})`;
              g.lineWidth = lw;
              g.beginPath();
              g.moveTo(cx + e[0][0], cy + e[0][1]);
              g.lineTo(cx + e[1][0], cy + e[1][1]);
              g.stroke();
            }
          }
        }

        // grass tufts break up flat biome fills
        if ((t.biome === 'grass' || t.biome === 'forest') && !t.river && t.tree === 0) {
          if (hashJitter(x, y, 23) > 0.72) {
            g.strokeStyle = 'rgba(28,66,38,0.45)';
            g.lineWidth = 1;
            for (let k = 0; k < 3; k++) {
              const tx2 = cx + (hashJitter(x, y, 31 + k) - 0.5) * 30;
              const ty2 = cy + (hashJitter(x, y, 41 + k) - 0.5) * 14;
              g.beginPath(); g.moveTo(tx2, ty2); g.lineTo(tx2 + 1.5, ty2 - 3.5); g.stroke();
            }
          }
        }

        // crystal-grove glow points for the night light pass
        if (t.tree > 0 && hashJitter(x, y, 53) > 0.82 && this._forestGlows.length < 140) {
          this._forestGlows.push({ x: cx, y: cy });
        }

        // river highlight
        if (t.river) {
          g.strokeStyle = 'rgba(210,245,255,0.32)';
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(cx - HW * 0.45, cy + 1); g.lineTo(cx, cy - HH * 0.45);
          g.stroke();
          g.beginPath();
          g.moveTo(cx, cy - HH * 0.45); g.lineTo(cx + HW * 0.45, cy + 1);
          g.stroke();
        }
        // fishing spot marker
        if (t.fish) {
          g.fillStyle = 'rgba(190,235,245,0.5)';
          g.beginPath(); g.ellipse(cx, cy, 7, 3.5, 0, 0, Math.PI * 2); g.fill();
        }

        // resources
        if (t.tree > 0) this._drawTree(g, cx, cy, t.tree, j, x, y);
        if (t.berry > 0) this._drawBerries(g, cx, cy, t.berry, j);
        if (t.rock > 0) this._drawRock(g, cx, cy, j);
      }
    }
    this.terrainVersion = W.terrainVersion;
  }


  _drawTree(g, cx, cy, count, j, x, y) {
    for (let i = 0; i < count; i++) {
      const ox = (hashJitter(x, y, i * 3 + 1) - 0.5) * 26;
      const oy = (hashJitter(x, y, i * 3 + 2) - 0.5) * 12;
      const s = 0.8 + hashJitter(x, y, i * 3 + 3) * 0.5;
      const tx = cx + ox, ty = cy + oy;
      // shadow
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.beginPath(); g.ellipse(tx, ty + 2, 7 * s, 3 * s, 0, 0, Math.PI * 2); g.fill();
      // crystal trunk
      g.fillStyle = '#3e5b66';
      g.fillRect(tx - 1.5 * s, ty - 8 * s, 3 * s, 9 * s);
      // crystal canopy — faceted teal spires
      const base = shade('#2fae9f', 0.85 + j * 0.3);
      g.fillStyle = base;
      g.beginPath();
      g.moveTo(tx, ty - 26 * s);
      g.lineTo(tx + 8 * s, ty - 5 * s);
      g.lineTo(tx - 8 * s, ty - 5 * s);
      g.closePath(); g.fill();
      // lit facet
      g.fillStyle = shade('#7fe8d8', 0.9 + j * 0.25);
      g.beginPath();
      g.moveTo(tx, ty - 26 * s);
      g.lineTo(tx + 4 * s, ty - 10 * s);
      g.lineTo(tx - 1.5 * s, ty - 10 * s);
      g.closePath(); g.fill();
      // glint
      g.fillStyle = 'rgba(230,255,250,0.85)';
      g.fillRect(tx - 0.75 * s, ty - 22 * s, 1.5 * s, 3 * s);
    }
  }

  _drawBerries(g, cx, cy, amount, j) {
    const ox = (j - 0.5) * 16, oy = (hashJitter(Math.round(cx), Math.round(cy), 5) - 0.5) * 8;
    g.fillStyle = '#356e3c';
    g.beginPath(); g.ellipse(cx + ox, cy + oy, 8, 4.5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#d4527a';
    for (let i = 0; i < amount + 1; i++) {
      const a = (i / 5) * Math.PI * 2 + j * 6;
      g.beginPath();
      g.arc(cx + ox + Math.cos(a) * 4, cy + oy + Math.sin(a) * 2, 1.4, 0, Math.PI * 2);
      g.fill();
    }
  }

  _drawRock(g, cx, cy, j) {
    const ox = (j - 0.5) * 18;
    g.fillStyle = '#7e8a8d';
    g.beginPath();
    g.moveTo(cx + ox - 7, cy + 2);
    g.lineTo(cx + ox - 2, cy - 7);
    g.lineTo(cx + ox + 5, cy - 4);
    g.lineTo(cx + ox + 7, cy + 2);
    g.closePath(); g.fill();
    g.fillStyle = '#93a0a3';
    g.beginPath();
    g.moveTo(cx + ox - 2, cy - 7);
    g.lineTo(cx + ox + 5, cy - 4);
    g.lineTo(cx + ox + 1, cy);
    g.closePath(); g.fill();
  }

  // ---------------- frame ----------------
  frame(now, dt) {
    this.time = now / 1000;
    this._lastDt = dt;
    const ctx = this.ctx;
    const W = this.world;
    if (!W) return;

    // camera smoothing
    this.cam.x += (this.cam.tx - this.cam.x) * Math.min(1, dt * 8);
    this.cam.y += (this.cam.ty - this.cam.y) * Math.min(1, dt * 8);
    this.cam.zoom += (this.cam.tzoom - this.cam.zoom) * Math.min(1, dt * 10);
    // keep the camera over the world
    const mX = 140;
    this.cam.tx = Math.max(-W.h * HW + mX, Math.min(W.w * HW - mX, this.cam.tx));
    this.cam.ty = Math.max(mX, Math.min((W.w + W.h) * HH - mX, this.cam.ty));

    if (this.terrainVersion !== W.terrainVersion || !this.terrain) this._bake();

    const ctx2 = ctx;
    ctx2.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // background
    const grad = ctx2.createRadialGradient(this.vw / 2, this.vh / 2, 100, this.vw / 2, this.vh / 2, Math.max(this.vw, this.vh));
    grad.addColorStop(0, '#0c2b31');
    grad.addColorStop(1, '#071a1f');
    ctx2.fillStyle = grad;
    ctx2.fillRect(0, 0, this.vw, this.vh);

    ctx2.setTransform(
      this.dpr * this.cam.zoom, 0, 0, this.dpr * this.cam.zoom,
      this.dpr * (this.vw / 2 - this.cam.x * this.cam.zoom),
      this.dpr * (this.vh / 2 - this.cam.y * this.cam.zoom)
    );

    // terrain
    ctx2.drawImage(this.terrain, -this.ox, -this.oy);

    // hover / ghost highlight (under entities)
    if (this.hover && !this.buildGhost) this._drawTileHighlight(ctx2, this.hover.x, this.hover.y, 'rgba(126,240,212,0.5)');
    if (this.buildGhost) this._drawBuildGhost(ctx2);

    // entities sorted by depth
    const ents = [];
    for (const b of W.buildings) ents.push({ depth: b.x + b.y + (b.type === 'road' ? 0.4 : 0.5), kind: 'building', b });
    for (const n of W.npcs) if (n.alive) ents.push({ depth: n.x + n.y, kind: 'npc', n });
    for (const f of W.fires) ents.push({ depth: f.x + f.y + 0.6, kind: 'fire', f });
    ents.sort((a, b) => a.depth - b.depth);
    for (const e of ents) {
      if (e.kind === 'building') this._drawBuilding(ctx2, e.b);
      else if (e.kind === 'npc') this._drawNPC(ctx2, e.n);
      else this._drawFire(ctx2, e.f);
    }

    // sector-action combat layer (Sato, threats, objectives, beams)
    if (this.combatDraw) this.combatDraw(ctx2);

    // night light pools: colony windows and crystal groves glow after dark
    const nightAmt = this._nightAmount();
    if (nightAmt > 0.15) {
      ctx2.save();
      ctx2.globalCompositeOperation = 'lighter';
      for (const b of W.buildings) {
        if (b.built < 1) continue;
        const t = W.tileAt(b.x, b.y);
        const colH = t ? this._colH(t) : 0;
        const p = this.worldToScreen(b.x + 0.5, b.y + 0.5);
        const cy = p.y - colH - 12;
        const rg = ctx2.createRadialGradient(p.x, cy, 2, p.x, cy, 74);
        rg.addColorStop(0, `rgba(150,230,255,${0.3 * nightAmt})`);
        rg.addColorStop(1, 'rgba(150,230,255,0)');
        ctx2.fillStyle = rg;
        ctx2.beginPath(); ctx2.arc(p.x, cy, 74, 0, Math.PI * 2); ctx2.fill();
      }
      for (const f of this._forestGlows || []) {
        const rg = ctx2.createRadialGradient(f.x, f.y - 10, 2, f.x, f.y - 10, 54);
        rg.addColorStop(0, `rgba(110,240,220,${0.22 * nightAmt})`);
        rg.addColorStop(1, 'rgba(110,240,220,0)');
        ctx2.fillStyle = rg;
        ctx2.beginPath(); ctx2.arc(f.x, f.y - 10, 54, 0, Math.PI * 2); ctx2.fill();
        // fireflies drift over the groves at deep night
        if (nightAmt > 0.6 && this.particles.length < 400 && Math.random() < 0.12) {
          this.particles.push({
            x: f.x + (Math.random() - 0.5) * 60, y: f.y - 8 - Math.random() * 18,
            vx: (Math.random() - 0.5) * 8, vy: (Math.random() - 0.5) * 5,
            life: 2.5 + Math.random() * 2, age: 0, color: '#8ffce8', size: 1.4, glow: true
          });
        }
      }
      ctx2.restore();
    }

    // particles
    this._drawParticles(ctx2, dt);

    // selection ring
    if (this.selected && this.selected.alive) this._drawSelection(ctx2, this.selected);

    // screen-space: night, rain, vignette
    this._drawAtmosphere(ctx2);
    this._drawMinimap(ctx2);
    if (this.combatHud) this.combatHud();
  }

  // world-plane coords -> minimap pixel coords
  _mmTransform() {
    const S = this._minimap.width, SH = this._minimap.height;
    const s = Math.min(S / this.terrain.width, SH / this.terrain.height);
    return { S, SH, s, dx: (S - this.terrain.width * s) / 2, dy: (SH - this.terrain.height * s) / 2 };
  }

  _minimapToWorld(mx, my) {
    if (!this.terrain) return null;
    const { s, dx, dy } = this._mmTransform();
    const txp = (mx - dx) / s - this.ox;
    const typ = (my - dy) / s - this.oy;
    const a = txp / HW, b = typ / HH;   // x-y, x+y
    return { x: (a + b) / 2, y: (b - a) / 2 };
  }

  _drawMinimap(ctx) {
    const mm = this._minimap;
    if (!mm || !this.terrain || !this.world) return;
    const g = mm.getContext('2d');
    const { S, SH, s, dx, dy } = this._mmTransform();
    g.clearRect(0, 0, S, SH);
    g.save();
    g.globalAlpha = 0.92;
    g.drawImage(this.terrain, dx, dy, this.terrain.width * s, this.terrain.height * s);
    g.globalAlpha = 1;
    const W = this.world;
    // plane coords (worldToScreen output) -> minimap pixels
    const pl = (p) => [dx + (p.x + this.ox) * s, dy + (p.y + this.oy) * s];
    g.fillStyle = '#e0b060';
    for (const b of W.buildings) {
      if (b.built < 1) continue;
      const [x, y] = pl(this.worldToScreen(b.x + 0.5, b.y + 0.5));
      g.fillRect(x - 1.4, y - 1.4, 2.8, 2.8);
    }
    g.fillStyle = '#7ef0d4';
    for (const n of W.npcs) {
      if (!n.alive) continue;
      const [x, y] = pl(this.worldToScreen(n.x, n.y));
      g.fillRect(x - 1, y - 1, 2, 2);
    }
    // camera viewport rectangle
    const c = [this.screenToWorld(0, 0), this.screenToWorld(this.vw, 0),
               this.screenToWorld(this.vw, this.vh), this.screenToWorld(0, this.vh)];
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.lineWidth = 1;
    g.beginPath();
    c.forEach((p, i) => {
      const [x, y] = pl(p);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.closePath();
    g.stroke();
    g.restore();
  }

  _drawTileHighlight(ctx, x, y, color) {
    const t = this.world.tileAt(x, y);
    const colH = t ? this._colH(t) : 0;
    const p = this.worldToScreen(x + 0.5, y + 0.5);
    const cy = p.y - colH;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p.x, cy - HH); ctx.lineTo(p.x + HW, cy);
    ctx.lineTo(p.x, cy + HH); ctx.lineTo(p.x - HW, cy);
    ctx.closePath(); ctx.stroke();
    ctx.fillStyle = color.replace(/[\d.]+\)$/, '0.12)');
    ctx.fill();
  }

  _drawBuildGhost(ctx) {
    const g = this.buildGhost;
    const t = this.world.tileAt(g.x, g.y);
    const colH = t ? this._colH(t) : 0;
    const p = this.worldToScreen(g.x + 0.5, g.y + 0.5);
    const cy = p.y - colH;
    const color = g.valid ? 'rgba(126,240,180,0.85)' : 'rgba(240,110,110,0.85)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(p.x, cy - HH); ctx.lineTo(p.x + HW, cy);
    ctx.lineTo(p.x, cy + HH); ctx.lineTo(p.x - HW, cy);
    ctx.closePath(); ctx.stroke();
    ctx.fillStyle = g.valid ? 'rgba(126,240,180,0.18)' : 'rgba(240,110,110,0.18)';
    ctx.fill();
    // ghost structure
    ctx.globalAlpha = 0.55;
    this._drawStructure(ctx, p.x, cy, g.type, 1, null);
    ctx.globalAlpha = 1;
  }

  _drawBuilding(ctx, b) {
    const t = this.world.tileAt(b.x, b.y);
    const colH = t ? this._colH(t) : 0;
    const p = this.worldToScreen(b.x + 0.5, b.y + 0.5);
    const cy = p.y - colH;
    if (b.built < 1) {
      // construction site: foundation + scaffold
      ctx.strokeStyle = 'rgba(220,200,150,0.8)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(p.x, cy - HH); ctx.lineTo(p.x + HW, cy);
      ctx.lineTo(p.x, cy + HH); ctx.lineTo(p.x - HW, cy);
      ctx.closePath(); ctx.stroke();
      ctx.setLineDash([]);
      // scaffolding posts
      ctx.strokeStyle = '#8fa3ad';
      ctx.lineWidth = 2;
      for (const [ox, oy] of [[-14, 4], [14, 4], [0, -8]]) {
        ctx.beginPath();
        ctx.moveTo(p.x + ox, cy + oy);
        ctx.lineTo(p.x + ox, cy + oy - 16);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(p.x - 14, cy - 10); ctx.lineTo(p.x + 14, cy - 10);
      ctx.stroke();
      // progress bar
      const bw = 30;
      ctx.fillStyle = 'rgba(10,25,28,0.8)';
      ctx.fillRect(p.x - bw / 2 - 1, cy - 30, bw + 2, 6);
      ctx.fillStyle = '#7ef0d4';
      ctx.fillRect(p.x - bw / 2, cy - 29, bw * b.built, 4);
      return;
    }
    if (b.type === 'farm') { this._drawFarm(ctx, b, p.x, cy); return; }
    this._drawStructure(ctx, p.x, cy, b.type, 1, b);
    if (b.type === 'shrine') {
      const pulse = 0.5 + Math.sin(this.time * 2.4) * 0.3;
      ctx.fillStyle = `rgba(126,240,212,${0.25 + pulse * 0.3})`;
      ctx.beginPath(); ctx.arc(p.x, cy - 26, 7 + pulse * 3, 0, Math.PI * 2); ctx.fill();
    }
    if (b.type === 'workshop' && Math.random() < 0.05) {
      this.particles.push({
        x: p.x + 12, y: cy - 30, vx: (Math.random() - 0.3) * 6, vy: -14 - Math.random() * 8,
        life: 1.6, age: 0, color: 'rgba(200,200,200,0.5)', size: 3, glow: false
      });
    }
  }

  _drawStructure(ctx, x, y, type, built, b) {
    const night = this._nightAmount();
    if (type === 'road') {
      // paved road: flat slab that links to neighbouring road tiles
      if (b) {
        const dirs = [[1, 0, HW, HH], [-1, 0, -HW, -HH], [0, 1, -HW, HH], [0, -1, HW, -HH]];
        for (const [dx, dy, ox, oy] of dirs) {
          const nb = this.world.buildingAt(b.x + dx, b.y + dy);
          if (nb && nb.type === 'road') {
            ctx.strokeStyle = '#6f7a7e';
            ctx.lineWidth = 13;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + ox * 0.5, y + oy * 0.5);
            ctx.stroke();
          }
        }
      }
      ctx.fillStyle = '#6f7a7e';
      ctx.beginPath();
      ctx.moveTo(x, y - HH); ctx.lineTo(x + HW, y);
      ctx.lineTo(x, y + HH); ctx.lineTo(x - HW, y);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y - HH); ctx.lineTo(x + HW, y);
      ctx.lineTo(x, y + HH); ctx.lineTo(x - HW, y);
      ctx.closePath(); ctx.stroke();
      ctx.strokeStyle = 'rgba(240,230,180,0.35)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x - HW * 0.45, y - HH * 0.45);
      ctx.lineTo(x + HW * 0.45, y + HH * 0.45);
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    if (type === 'house') {
      // hab module — metallic dome with lit viewport band
      ctx.fillStyle = '#b9c6cc';
      ctx.beginPath();
      ctx.moveTo(x - 18, y);
      ctx.lineTo(x - 18, y - 14);
      ctx.quadraticCurveTo(x, y - 36, x + 18, y - 14);
      ctx.lineTo(x + 18, y);
      ctx.closePath(); ctx.fill();
      // shading
      ctx.fillStyle = '#8fa0a8';
      ctx.beginPath();
      ctx.moveTo(x - 18, y);
      ctx.lineTo(x - 18, y - 14);
      ctx.quadraticCurveTo(x - 8, y - 28, x - 4, y - 30);
      ctx.lineTo(x - 4, y);
      ctx.closePath(); ctx.fill();
      // panel seams
      ctx.strokeStyle = 'rgba(60,80,90,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x - 10, y - 27); ctx.lineTo(x - 10, y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + 9, y - 28); ctx.lineTo(x + 9, y); ctx.stroke();
      // viewport band (glows at night)
      ctx.fillStyle = night > 0.25 ? `rgba(140,230,255,${0.55 + night * 0.45})` : '#5f8d9e';
      ctx.fillRect(x - 13, y - 16, 26, 4);
      // airlock
      ctx.fillStyle = '#5c6e76';
      ctx.fillRect(x - 4, y - 11, 8, 11);
      ctx.fillStyle = '#7ef0d4';
      ctx.fillRect(x - 4, y - 11, 8, 2);
      // hull markings
      ctx.fillStyle = '#3d8f86';
      ctx.fillRect(x + 12, y - 24, 4, 4);
    } else if (type === 'hall') {
      // outpost command — armored block + delta mast
      ctx.fillStyle = '#9fb0b8';
      ctx.fillRect(x - 24, y - 24, 48, 24);
      ctx.fillStyle = '#7e9098';
      ctx.fillRect(x - 24, y - 24, 8, 24);
      ctx.fillStyle = '#c6d3d8';
      ctx.fillRect(x - 24, y - 28, 48, 5);
      // viewport band
      ctx.fillStyle = night > 0.25 ? `rgba(140,230,255,${0.55 + night * 0.45})` : '#5f8d9e';
      ctx.fillRect(x - 20, y - 18, 40, 5);
      // airlock door
      ctx.fillStyle = '#5c6e76';
      ctx.fillRect(x - 6, y - 12, 12, 12);
      // delta-shield mast
      ctx.strokeStyle = '#c6d3d8';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, y - 28); ctx.lineTo(x, y - 44); ctx.stroke();
      ctx.fillStyle = '#7ef0d4';
      ctx.beginPath();
      ctx.moveTo(x, y - 52);
      ctx.lineTo(x + 6, y - 42);
      ctx.lineTo(x, y - 45);
      ctx.lineTo(x - 6, y - 42);
      ctx.closePath(); ctx.fill();
    } else if (type === 'shrine') {
      // subspace beacon — antenna pylon with pulsing emitter
      ctx.fillStyle = '#77878e';
      ctx.beginPath();
      ctx.moveTo(x - 12, y); ctx.lineTo(x - 7, y - 8); ctx.lineTo(x + 7, y - 8); ctx.lineTo(x + 12, y);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#aab8be';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x, y - 34); ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x - 6, y - 20); ctx.lineTo(x + 6, y - 20); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 4, y - 28); ctx.lineTo(x + 4, y - 28); ctx.stroke();
      // emitter dish
      ctx.fillStyle = '#c6d3d8';
      ctx.beginPath();
      ctx.ellipse(x, y - 35, 7, 3, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#7ef0d4';
      ctx.beginPath();
      ctx.arc(x, y - 37, 2.5, 0, Math.PI * 2); ctx.fill();
    } else if (type === 'workshop') {
      // fabrication shop — low metal works with vent stack
      ctx.fillStyle = '#a9b6bc';
      ctx.fillRect(x - 18, y - 18, 36, 18);
      ctx.fillStyle = '#83939a';
      ctx.fillRect(x - 18, y - 18, 36, 4);
      ctx.fillStyle = '#6c7c83';
      ctx.beginPath();
      ctx.moveTo(x - 22, y - 18); ctx.lineTo(x + 22, y - 18); ctx.lineTo(x + 18, y - 26); ctx.lineTo(x - 18, y - 26);
      ctx.closePath(); ctx.fill();
      // vent stack
      ctx.fillStyle = '#5c6e76';
      ctx.fillRect(x + 8, y - 38, 7, 13);
      ctx.fillStyle = '#7ef0d4';
      ctx.fillRect(x + 8, y - 38, 7, 2);
      // blast door
      ctx.fillStyle = '#5c6e76';
      ctx.fillRect(x - 7, y - 11, 10, 11);
      ctx.strokeStyle = '#39474d';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x - 2, y - 11); ctx.lineTo(x - 2, y); ctx.stroke();
      // hazard stripe
      ctx.fillStyle = '#d9a04b';
      ctx.fillRect(x - 18, y - 3, 12, 2);
    }
  }

  _drawFarm(ctx, b, x, cy) {
    // hydroponics bay — dark grow beds under a faint magenta light glow
    ctx.fillStyle = '#3d4a52';
    ctx.beginPath();
    ctx.moveTo(x, cy - HH + 3); ctx.lineTo(x + HW - 6, cy);
    ctx.lineTo(x, cy + HH - 3); ctx.lineTo(x - HW + 6, cy);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(126,240,212,0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();
    const g = b.crop ? b.crop.growth : 0;
    // grow-bed rows
    for (let i = -2; i <= 2; i++) {
      ctx.strokeStyle = 'rgba(20,30,36,0.8)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x - HW + 8 + i * 4, cy - 6 + i * 3);
      ctx.lineTo(x + HW - 8 + i * 4, cy + 2 + i * 3 - 6);
      ctx.stroke();
    }
    // grow-light wash
    ctx.fillStyle = `rgba(214,120,220,${0.10 + (g >= 1 ? 0.06 : 0.04) + Math.sin(this.time * 1.7 + x * 0.1) * 0.02})`;
    ctx.beginPath();
    ctx.moveTo(x, cy - HH + 3); ctx.lineTo(x + HW - 6, cy);
    ctx.lineTo(x, cy + HH - 3); ctx.lineTo(x - HW + 6, cy);
    ctx.closePath(); ctx.fill();
    // crop rows
    const col = g >= 1 ? '#7fe08a' : g > 0.5 ? '#6dbf6a' : '#4f9f58';
    for (let i = 0; i < 7; i++) {
      const ox = ((i * 37) % 40) - 20;
      const oy = ((i * 53) % 16) - 8;
      const hh = 3 + g * 7;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x + ox, cy + oy);
      ctx.lineTo(x + ox, cy + oy - hh);
      ctx.stroke();
      if (g > 0.6) {
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x + ox, cy + oy - hh, 1.8, 0, Math.PI * 2); ctx.fill();
      }
    }
    // light gantry
    ctx.strokeStyle = '#5c6e76';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x - 16, cy - 4); ctx.lineTo(x - 16, cy - 18); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 16, cy - 4); ctx.lineTo(x + 16, cy - 18); ctx.stroke();
    ctx.strokeStyle = `rgba(214,140,230,${0.5 + Math.sin(this.time * 2.1) * 0.15})`;
    ctx.beginPath(); ctx.moveTo(x - 16, cy - 18); ctx.lineTo(x + 16, cy - 18); ctx.stroke();
    if (g >= 1) {
      // ready indicator
      ctx.fillStyle = `rgba(126,240,180,${0.6 + Math.sin(this.time * 3) * 0.3})`;
      ctx.beginPath(); ctx.arc(x, cy - 26, 3.4, 0, Math.PI * 2); ctx.fill();
    }
  }

  _drawNPC(ctx, n) {
    const t = this.world.tileAt(Math.floor(n.x), Math.floor(n.y));
    const colH = t ? this._colH(t) : 0;
    const p = this.worldToScreen(n.x, n.y);
    const moving = n.rt.moving;
    const bob = moving ? Math.sin(this.time * 10 + n.id) * 1.6 : 0;
    const x = p.x, y = p.y - colH + bob;
    const sleeping = n.rt.sleeping && !moving;
    const sick = n.sick;

    ctx.save();
    if (sleeping) ctx.globalAlpha = 0.55;

    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath(); ctx.ellipse(x, p.y - colH + 2.5, 7, 3, 0, 0, Math.PI * 2); ctx.fill();

    const cloth = sick ? shade(n.appearance.cloth, 0.8) : n.appearance.cloth;
    // body
    ctx.fillStyle = cloth;
    roundRect(ctx, x - 5, y - 16, 10, 14, 3.5);
    ctx.fill();
    // division pip on the chest
    const jc = JOB_INFO[n.job]?.color;
    if (jc && n.age >= 16) {
      ctx.fillStyle = jc;
      ctx.fillRect(x - 1.5, y - 13.5, 3, 3);
    }
    // head
    ctx.fillStyle = n.appearance.skin;
    ctx.beginPath(); ctx.arc(x, y - 20.5, 4.6, 0, Math.PI * 2); ctx.fill();
    // hair
    ctx.fillStyle = n.appearance.hair;
    ctx.beginPath(); ctx.arc(x, y - 21.5, 4.6, Math.PI, Math.PI * 2); ctx.fill();

    // child smaller
    if (n.age < 16) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath(); ctx.arc(x, y - 14, 2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // status indicators
    if (sleeping) {
      ctx.fillStyle = 'rgba(220,235,240,0.8)';
      ctx.font = '9px sans-serif';
      ctx.fillText('z', x + 8, y - 26 + Math.sin(this.time * 2) * 2);
      ctx.fillText('z', x + 13, y - 32 + Math.sin(this.time * 2 + 1) * 2);
    }
    if (sick) {
      ctx.fillStyle = `rgba(140,220,140,${0.6 + Math.sin(this.time * 4) * 0.3})`;
      ctx.beginPath(); ctx.arc(x, y - 30, 2.6, 0, Math.PI * 2); ctx.fill();
    }
    if (n.stats.satiety < 22 && !sleeping) {
      ctx.fillStyle = `rgba(255,170,90,${0.6 + Math.sin(this.time * 4 + 2) * 0.3})`;
      ctx.beginPath(); ctx.arc(x + 7, y - 28, 2.4, 0, Math.PI * 2); ctx.fill();
    }

    // name labels
    const isSel = this.selected === n;
    const isHover = this.hoverNpc === n;
    if ((isSel || isHover) && this.showLabels) {
      const label = `${n.name} — ${JOB_INFO[n.job]?.name || 'Colonist'}`;
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      const w = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(8,24,27,0.88)';
      roundRect(ctx, x - w / 2 - 7, y - 48, w + 14, 17, 8);
      ctx.fill();
      ctx.fillStyle = isSel ? '#7ef0d4' : '#d8ecee';
      ctx.textAlign = 'center';
      ctx.fillText(label, x, y - 36);
      ctx.textAlign = 'left';
    }
  }

  _drawFire(ctx, f) {
    const t = this.world.tileAt(f.x, f.y);
    const colH = t ? this._colH(t) : 0;
    const p = this.worldToScreen(f.x + 0.5, f.y + 0.5);
    const cy = p.y - colH;
    const flick = Math.sin(this.time * 14 + f.x * 3) * 0.5 + 0.5;
    ctx.fillStyle = `rgba(255,120,40,${0.5 + flick * 0.3})`;
    ctx.beginPath();
    ctx.moveTo(p.x - 6, cy);
    ctx.quadraticCurveTo(p.x, cy - 14 - flick * 8, p.x + 6, cy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = `rgba(255,220,120,${0.6 + flick * 0.3})`;
    ctx.beginPath();
    ctx.moveTo(p.x - 3, cy);
    ctx.quadraticCurveTo(p.x, cy - 8 - flick * 5, p.x + 3, cy);
    ctx.closePath(); ctx.fill();
    if (Math.random() < 0.2) {
      this.particles.push({
        x: p.x + (Math.random() - 0.5) * 8, y: cy - 8,
        vx: (Math.random() - 0.5) * 10, vy: -20 - Math.random() * 20,
        life: 0.8, age: 0, color: '#ff9a4d', size: 1.6, glow: true
      });
    }
  }

  _drawSelection(ctx, n) {
    const t = this.world.tileAt(Math.floor(n.x), Math.floor(n.y));
    const colH = t ? this._colH(t) : 0;
    const p = this.worldToScreen(n.x, n.y);
    const cy = p.y - colH;
    const pulse = 0.5 + Math.sin(this.time * 5) * 0.5;
    ctx.strokeStyle = `rgba(126,240,212,${0.55 + pulse * 0.4})`;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(p.x, cy + 2, 13 + pulse * 2.5, 6.5 + pulse * 1.2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  _drawParticles(ctx, dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.age += dt;
      if (pt.age >= pt.life) { this.particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 14 * dt;
      const a = 1 - pt.age / pt.life;
      ctx.globalAlpha = a;
      if (pt.glow) {
        ctx.shadowColor = pt.color; ctx.shadowBlur = 8;
      }
      ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size * a, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }
  }

  _nightAmount() {
    const h = this.world.metrics.hour + this.world.metrics.minute / 60;
    // 0 by day, up to 1 deep night
    if (h >= 21 || h < 4.5) return 1;
    if (h >= 19) return (h - 19) / 2;
    if (h < 6.5) return 1 - (h - 4.5) / 2;
    return 0;
  }

  _drawAtmosphere(ctx) {
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const night = this._nightAmount();
    if (night > 0) {
      ctx.fillStyle = `rgba(8,16,48,${night * 0.55})`;
      ctx.fillRect(0, 0, this.vw, this.vh);
      // stars
      if (!this._stars) {
        this._stars = [];
        for (let i = 0; i < 160; i++) {
          this._stars.push({ x: Math.random(), y: Math.random() * 0.7, s: Math.random() * 1.6 + 0.6, tw: Math.random() * 6 });
        }
      }
      ctx.fillStyle = '#e8f4ff';
      for (const st of this._stars) {
        const a = night * (0.4 + 0.5 * (0.5 + 0.5 * Math.sin(this.time * 1.7 + st.tw)));
        ctx.globalAlpha = a;
        ctx.fillRect(st.x * this.vw, st.y * this.vh, st.s, st.s);
      }
      ctx.globalAlpha = 1;
    }
    // storm rain
    const w = this.world;
    if (w.storm) {
      if (this.rain.length < 380) {
        for (let i = this.rain.length; i < 380; i++) {
          this.rain.push({ x: Math.random() * this.vw, y: Math.random() * this.vh, s: 8 + Math.random() * 10, v: 560 + Math.random() * 320 });
        }
      }
      ctx.strokeStyle = 'rgba(180,220,240,0.5)';
      ctx.lineWidth = 1.4;
      for (const r of this.rain) {
        ctx.beginPath();
        ctx.moveTo(r.x, r.y);
        ctx.lineTo(r.x - r.s * 0.35, r.y + r.s);
        ctx.stroke();
        r.y += r.v * this._lastDt;
        r.x -= r.v * 0.35 * this._lastDt;
        if (r.y > this.vh) { r.y = -10; r.x = Math.random() * (this.vw + 80); }
        if (r.x < -30) r.x = this.vw + 10;
      }
      ctx.fillStyle = 'rgba(16,34,54,0.42)';
      ctx.fillRect(0, 0, this.vw, this.vh);
      // occasional lightning flash
      if (Math.random() < 0.012) this._flash = 1;
    } else if (this.rain.length) {
      this.rain.length = 0;
    }
    if (this._flash > 0) {
      ctx.fillStyle = `rgba(222,238,255,${this._flash * 0.3})`;
      ctx.fillRect(0, 0, this.vw, this.vh);
      this._flash = Math.max(0, this._flash - this._lastDt * 4);
    }
    // per-act zone identity tint (sector actions only)
    const zp = this.world && this.world.zonePalette;
    if (zp) {
      const [zr, zg, zb] = parseCol(zp.mix);
      ctx.fillStyle = `rgba(${zr},${zg},${zb},0.10)`;
      ctx.fillRect(0, 0, this.vw, this.vh);
    }

    // vignette
    const vg = ctx.createRadialGradient(this.vw / 2, this.vh / 2, Math.min(this.vw, this.vh) * 0.42, this.vw / 2, this.vh / 2, Math.max(this.vw, this.vh) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(2,10,12,0.5)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, this.vw, this.vh);
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export { roundRect };