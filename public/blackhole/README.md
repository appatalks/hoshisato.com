# VOXEL SINGULARITY — An Interactive Black Hole Laboratory

A fully interactive 3D black hole simulation set in a Minecraft-inspired voxel
universe. Built with **Three.js (WebGL2)**, custom GLSL shaders, procedural
geometry/textures and instanced particle systems. No external game assets, no
proprietary textures, no paid APIs — everything is generated in code.

## Running locally

On hoshisato.com, open `/blackhole/` from the homepage picker. The **Launch menu**
link returns to the directory. This standalone copy is deployed unchanged by
the site's Vite build; the import map and relative module paths need no bundling.

Any static HTTP server works (no build step required):

```bash
cd <this folder>
python3 -m http.server 8080
# then open http://localhost:8080/
```

or with Node:

```bash
npx serve .
```

> Opening `index.html` directly via `file://` will **not** work — browsers
> block ES modules over `file://`. Use one of the servers above.
>
> Three.js **r160** is pinned via CDN import map (`unpkg.com/three@0.160.0`),
> so you need an internet connection on first load.

**Requirements:** a WebGL2-capable desktop browser (Chrome, Edge, Firefox,
Safari 16+). Target hardware: any modern desktop GPU; use the Low/Medium
graphics buttons on weaker machines.

## Controls

| Input | Action |
|---|---|
| Click canvas | Capture mouse (Free Flight mode) |
| Mouse | Look around |
| W / A / S / D | Move |
| Q / E (or Space) | Down / Up |
| Shift | 4× boost |
| Mouse wheel | Movement speed (fly) / zoom (orbit & follow) |
| P | Pause / resume |
| Esc | Release mouse |
| Click a planet/probe | Select it (HUD shows its telemetry) |
| Touch | 1 finger = look, 2-finger drag = forward/back |

Camera modes (panel → Simulation): **Free Flight**, **Orbit** (around the
singularity), **Cinematic** (auto-orbit), **Follow** (chases the selected
body). The camera can never fall inside the event horizon.

## Feature tour

- **Singularity parameters** — mass, spin (approx. frame dragging), lensing
  strength, accretion rate, disk temperature, tidal multiplier, sim speed.
  All update the scene live.
- **Environment toggles** — disk, lensing, trails, asteroids, stars, jets,
  tidal destruction, orbit prediction lines, bloom/dynamic light, gravity,
  physics debug overlay (velocity/acceleration vectors + horizon wireframe).
- **Experiment playground** — spawn voxel planets at a chosen distance and
  fraction of circular velocity, launch test probes, deploy asteroid fields,
  or fire the *Close-Approach Experiment* (a planet tuned to be shredded
  between the horizon and the Roche limit).
- **Presets** — Stellar Black Hole, Supermassive Black Hole, Quiet
  Singularity, Cosmic Catastrophe, Custom Laboratory.
- **Telemetry HUD** — mass, horizon radius, camera distance, time factor,
  object/debris counts, FPS, and selected-body velocity & distance-to-horizon.

## Physics: what is exact, what is approximate

**Exact-ish (numerically stable):**
- Newtonian inverse-square gravity, integrated with leapfrog (kick-drift-kick)
  and bounded sub-steps. Circular orbits at r = 60 u stay circular for
  minutes of simulated time (verified).
- Horizon capture: anything crossing r ≈ 1.05·rₛ is removed.
- Tidal shredding uses the Newtonian tidal acceleration 2·GM·R/r³ across the
  body; blocks are shed from the black-hole-facing side and become fully
  independently simulated debris (up to 6000, pooled & instanced).

**Deliberate approximations (documented limitations):**
- Units are arbitrary "sim units"; mass is in "sim-solar" units, not kg.
- No relativistic orbit corrections (no perihelion precession, no ISCO).
- **Gravitational lensing is a screen-space post-process approximation**: the
  rendered image is bent around the hole's projected position with a 1/r²
  falloff, plus a shadow disk and photon-ring highlight. It is *not* a
  ray-traced relativistic image — the disk is not "wrapping" over the top of
  the hole the way a full ray-trace (e.g. Interstellar-style) would show.
- **Spin/frame dragging** is faked by boosting inner-disk angular velocity.
- The **accretion disk & jets** are GPU-animated particle systems using
  Keplerian-ish ω = √(GM/r³); temperature is a radius-based color gradient,
  not a solved blackbody profile.
- Debris does not model self-gravity, gas drag, or radiative effects; it
  spirals in purely ballistically (some debris is ejected, some accreted —
  roughly mimicking tidal disruption events).

## Performance notes

- All voxel collections (planets, debris, asteroid belts) use
  `THREE.InstancedMesh`; disk/jets/stars are single `BufferGeometry` point
  systems animated in the vertex shader (zero per-frame CPU cost).
- Bounded populations, object pooling for debris, adaptive sub-stepping,
  frustum-culling-friendly bounds, and proper GPU disposal on rebuild/reset.
- Low/Medium/High presets adjust pixel ratio, particle counts, debris cap,
  bloom strength and belt size.

## Project layout

```
index.html        — page shell, observatory UI styling, import map
src/config.js     — live simulation config, quality tiers, presets
src/textures.js   — procedural pixel textures (blocks, nebulae, galaxies)
src/environment.js— star field, nebulae, pixel galaxies
src/blackhole.js  — horizon, photon ring, accretion disk, jets (GLSL)
src/bodies.js     — planets/probes/debris/belts, gravity, tidal destruction
src/camera.js     — fly/orbit/cinematic/follow controller, mouse+touch
src/ui.js         — control panel + HUD generation
src/main.js       — assembly, post-processing (bloom + lensing), main loop
```