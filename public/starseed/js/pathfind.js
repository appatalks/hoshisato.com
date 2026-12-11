// A* pathfinding on the tile grid (8-directional, octile heuristic).
class MinHeap {
  constructor() { this.a = []; this.f = []; }
  get size() { return this.a.length; }
  push(item, f) {
    this.a.push(item); this.f.push(f);
    let i = this.a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.f[p] <= this.f[i]) break;
      [this.a[p], this.a[i]] = [this.a[i], this.a[p]];
      [this.f[p], this.f[i]] = [this.f[i], this.f[p]];
      i = p;
    }
  }
  pop() {
    const top = this.a[0];
    const la = this.a.pop(), lf = this.f.pop();
    if (this.a.length) {
      this.a[0] = la; this.f[0] = lf;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < this.a.length && this.f[l] < this.f[m]) m = l;
        if (r < this.a.length && this.f[r] < this.f[m]) m = r;
        if (m === i) break;
        [this.a[m], this.a[i]] = [this.a[i], this.a[m]];
        [this.f[m], this.f[i]] = [this.f[i], this.f[m]];
        i = m;
      }
    }
    return top;
  }
}

const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]
];

/**
 * Find a path on world grid. world implements isWalkable(x, y).
 * Returns array of {x,y} waypoints (excluding start) or null.
 */
export function findPath(world, sx, sy, tx, ty, maxIter = 5000) {
  const w = world.w, h = world.h;
  sx = Math.round(sx); sy = Math.round(sy); tx = Math.round(tx); ty = Math.round(ty);
  if (sx === tx && sy === ty) return [];
  if (!world.isWalkable(tx, ty)) {
    // find nearest walkable neighbor of target
    let found = null;
    for (const [dx, dy] of DIRS) {
      const nx = tx + dx, ny = ty + dy;
      if (world.isWalkable(nx, ny)) { found = { x: nx, y: ny }; break; }
    }
    if (!found) return null;
    tx = found.x; ty = found.y;
  }
  const start = sy * w + sx, goal = ty * w + tx;
  const g = new Float32Array(w * h).fill(Infinity);
  const from = new Int32Array(w * h).fill(-1);
  const closed = new Uint8Array(w * h);
  const heap = new MinHeap();
  const hfn = (x, y) => {
    const dx = Math.abs(x - tx), dy = Math.abs(y - ty);
    return (dx + dy) + (1.4142 - 2) * Math.min(dx, dy);
  };
  g[start] = 0;
  heap.push(start, hfn(sx, sy));
  let iter = 0;
  while (heap.size && iter++ < maxIter) {
    const cur = heap.pop();
    if (cur === goal) {
      const path = [];
      let n = cur;
      while (n !== start && n !== -1) { path.push({ x: n % w, y: Math.floor(n / w) }); n = from[n]; }
      path.reverse();
      return path;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cx = cur % w, cy = Math.floor(cur / w);
    for (const [dx, dy, cost] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (!world.isWalkable(nx, ny)) continue;
      // prevent corner cutting on diagonals
      if (dx && dy) {
        if (!world.isWalkable(cx + dx, cy) || !world.isWalkable(cx, cy + dy)) continue;
      }
      const ni = ny * w + nx;
      if (closed[ni]) continue;
      const ng = g[cur] + cost;
      if (ng < g[ni]) {
        g[ni] = ng; from[ni] = cur;
        heap.push(ni, ng + hfn(nx, ny) * 1.05);
      }
    }
  }
  return null;
}