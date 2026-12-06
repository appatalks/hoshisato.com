// Camera & player interaction: free-flight (WASD + mouse-look), orbit mode,
// cinematic auto-orbit, and follow-cam for a selected body. Touch supported:
// one finger = look/rotate, two-finger vertical drag = forward/back.
import * as THREE from 'three';
import { S, rsOf } from './config.js';

export function createCameraController(camera, dom, opts = {}) {
  const keys = new Set();
  // seed look angles from the camera's initial orientation (which faces the BH)
  const _seedEuler = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  let yaw = _seedEuler.y, pitch = _seedEuler.x;
  let moveSpeed = 24;          // units/sec (wheel adjustable)
  let smoothVel = new THREE.Vector3();

  // orbit-mode spherical coords (around BH or focus target)
  let orbTheta = Math.PI * 0.25, orbPhi = Math.PI * 0.42, orbDist = 90;
  let followBody = null;
  let followOffset = new THREE.Vector3(0, 20, 60);

  let cinematicT = Math.random() * 100;

  const onKeyPause = opts.onKeyPause || (() => {});
  const onModeChange = opts.onModeChange || (() => {});

  // ---------- input ----------
  dom.addEventListener('click', () => {
    if (S.cameraMode === 'fly' && document.pointerLockElement !== dom) {
      dom.requestPointerLock?.();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    keys.add(e.code);
    if (e.code === 'KeyP') onKeyPause();
  });
  document.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === dom && S.cameraMode === 'fly') {
      yaw -= e.movementX * 0.0022;
      pitch -= e.movementY * 0.0022;
      pitch = Math.max(-1.55, Math.min(1.55, pitch));
    }
  });

  // drag-look for orbit / follow modes (and touch)
  let dragging = false, lastX = 0, lastY = 0;
  let pinchPrev = 0, touchFwd = 0;

  dom.addEventListener('mousedown', (e) => {
    if (S.cameraMode === 'fly') return;
    dragging = true; lastX = e.clientX; lastY = e.clientY;
  });
  window.addEventListener('mouseup', () => { dragging = false; });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    orbTheta -= dx * 0.005;
    orbPhi = Math.max(0.05, Math.min(Math.PI - 0.05, orbPhi - dy * 0.005));
    if (S.cameraMode === 'follow') {
      // rotate follow offset around target
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -dx * 0.005, 0));
      followOffset.applyQuaternion(q);
      const right = new THREE.Vector3().crossVectors(camera.up, followOffset).normalize();
      const q2 = new THREE.Quaternion().setFromAxisAngle(right, -dy * 0.005);
      followOffset.applyQuaternion(q2);
    }
  });

  dom.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (S.cameraMode === 'fly') {
      moveSpeed *= e.deltaY < 0 ? 1.15 : 0.87;
      moveSpeed = Math.max(2, Math.min(400, moveSpeed));
    } else {
      orbDist *= e.deltaY < 0 ? 0.88 : 1.14;
      orbDist = Math.max(5, Math.min(2500, orbDist));
      followOffset.multiplyScalar(e.deltaY < 0 ? 0.88 : 1.14);
    }
  }, { passive: false });

  // ---------- touch ----------
  dom.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      dragging = true; lastX = e.touches[0].clientX; lastY = e.touches[0].clientY;
    } else if (e.touches.length === 2) {
      dragging = false;
      touchFwd = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    }
  }, { passive: true });
  dom.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (e.touches.length === 1 && dragging) {
      const dx = e.touches[0].clientX - lastX, dy = e.touches[0].clientY - lastY;
      lastX = e.touches[0].clientX; lastY = e.touches[0].clientY;
      if (S.cameraMode === 'fly') {
        yaw -= dx * 0.004;
        pitch = Math.max(-1.55, Math.min(1.55, pitch - dy * 0.004));
      } else {
        orbTheta -= dx * 0.005;
        orbPhi = Math.max(0.05, Math.min(Math.PI - 0.05, orbPhi - dy * 0.005));
      }
    } else if (e.touches.length === 2) {
      const mid = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const d = mid - touchFwd;
      touchFwd = mid;
      // dolly forward/back along view dir
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      camera.position.addScaledVector(dir, -d * 0.35);
    }
  }, { passive: false });
  dom.addEventListener('touchend', () => { dragging = false; });

  // ---------- API ----------
  function setMode(m) {
    S.cameraMode = m;
    if (m === 'fly') {
      document.exitPointerLock?.();
      // seed yaw/pitch from current orientation
      const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
      yaw = e.y; pitch = e.x;
    } else {
      document.exitPointerLock?.();
      const target = (m === 'follow' && followBody) ? followBody.pos : new THREE.Vector3();
      const off = new THREE.Vector3().subVectors(camera.position, target);
      orbDist = Math.max(off.length(), 8);
      orbTheta = Math.atan2(off.z, off.x);
      orbPhi = Math.acos(Math.max(-1, Math.min(1, off.y / orbDist)));
      if (m === 'follow') followOffset.copy(off);
    }
    onModeChange(m);
  }

  function focusBody(body) {
    if (!body) return;
    followBody = body;
    followOffset = new THREE.Vector3().subVectors(camera.position, body.pos);
    if (followOffset.length() > 120) followOffset.setLength(120);
    setMode('follow');
  }

  function reset() {
    followBody = null;
    camera.position.set(0, 26, 95);
    camera.lookAt(0, 0, 0);
    moveSpeed = 24;
    setMode('fly');
  }

  const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
  const _wish = new THREE.Vector3(), _target = new THREE.Vector3();

  function update(dt) {
    const rs = rsOf(S.mass);
    const mode = S.cameraMode;

    if (mode === 'fly') {
      camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      camera.getWorldDirection(_fwd);
      _right.crossVectors(_fwd, _up).normalize();
      _wish.set(0, 0, 0);
      const k = keys;
      if (k.has('KeyW')) _wish.add(_fwd);
      if (k.has('KeyS')) _wish.sub(_fwd);
      if (k.has('KeyD')) _wish.add(_right);
      if (k.has('KeyA')) _wish.sub(_right);
      if (k.has('KeyE') || k.has('Space')) _wish.add(_up);
      if (k.has('KeyQ')) _wish.sub(_up);
      const boost = (k.has('ShiftLeft') || k.has('ShiftRight')) ? 4 : 1;
      if (_wish.lengthSq() > 0) _wish.normalize().multiplyScalar(moveSpeed * boost);
      // smooth accel/decel
      smoothVel.lerp(_wish, Math.min(1, dt * 8));
      camera.position.addScaledVector(smoothVel, dt);
    } else if (mode === 'orbit' || mode === 'follow') {
      _target.set(0, 0, 0);
      if (mode === 'follow' && followBody && !followBody.dead) _target.copy(followBody.pos);
      if (mode === 'orbit') {
        const sp = Math.sin(orbPhi), cp = Math.cos(orbPhi);
        camera.position.set(
          _target.x + orbDist * sp * Math.cos(orbTheta),
          _target.y + orbDist * cp,
          _target.z + orbDist * sp * Math.sin(orbTheta)
        );
      } else if (followBody && !followBody.dead) {
        camera.position.copy(_target).add(followOffset);
      }
      camera.lookAt(_target);
    } else if (mode === 'cinematic') {
      cinematicT += dt * 0.12;
      const r = rs * 7.5 + Math.sin(cinematicT * 0.35) * rs * 2.0;
      const h = rs * (1.5 + Math.sin(cinematicT * 0.22) * 1.2);
      camera.position.set(Math.cos(cinematicT) * r, h, Math.sin(cinematicT) * r);
      camera.lookAt(0, 0, 0);
    }

    // never let the camera fall inside the event horizon or fly off to infinity
    const d = camera.position.length();
    const minD = rs * 1.35;
    if (d < minD) camera.position.multiplyScalar(minD / Math.max(d, 1e-4));
    if (d > 2800) camera.position.multiplyScalar(2800 / d);
  }

  return {
    update, setMode, focusBody, reset,
    get moveSpeed() { return moveSpeed; },
    get followBody() { return followBody; },
    set followBody(b) { followBody = b; },
    get pointerLocked() { return document.pointerLockElement === dom; },
  };
}