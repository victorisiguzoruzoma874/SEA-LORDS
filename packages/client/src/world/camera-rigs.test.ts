import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from './camera';
import { CameraManager } from './camera-manager';
import { FreeLook, OTS_DEFAULTS, SAIL_DEFAULTS, makeOtsConfig, makeSailConfig } from './camera-config';
import { OtsCameraRig, type OtsEnv } from './camera-ots';

const open: OtsEnv = { groundY: () => 0, blocked: () => false };
const player = { x: 0, y: 0, z: 0 };
const run = (r: OtsCameraRig, env: OtsEnv, sec: number, p = player) => { for (let i = 0; i < sec * 60; i++) r.update(1 / 60, p, env); };

describe('on-foot over-the-shoulder camera', () => {
  it('sits behind, above and to the right of the player, looking straight ahead', () => {
    const r = new OtsCameraRig(); r.enter(0);   // yaw 0: looking along -z
    run(r, open, 2);
    expect(r.pos.z).toBeGreaterThan(2.5);                 // behind (player looks toward -z)
    expect(r.pos.y).toBeGreaterThan(OTS_DEFAULTS.pivotHeight);   // above the shoulder
    expect(r.pos.x).toBeGreaterThan(0.5);                 // right shoulder (camera right of the body, so the body reads at the left of the frame)
    expect(r.look.z).toBeLessThan(r.pos.z);               // looks forward, parallel to the boom
  });
  it('X switches the shoulder smoothly', () => {
    const r = new OtsCameraRig(); r.enter(0); run(r, open, 2);
    const right = r.pos.x; r.switchShoulder(); r.update(1 / 60, player, open);
    expect(Math.abs(r.pos.x - right)).toBeLessThan(0.3);   // no jump
    run(r, open, 2); expect(r.pos.x).toBeLessThan(-0.5);
  });
  it('free-look orbits the camera without touching the movement frame, then glides back', () => {
    const r = new OtsCameraRig(); r.enter(0.4); run(r, open, 1);
    const fwd0 = r.inputForward({ x: 0, z: 0 }), fx = fwd0.x, fz = fwd0.z, p0 = { x: r.pos.x, z: r.pos.z };
    r.setFreeLook(true);
    r.lookBy(400, -50); run(r, open, 1);
    expect(Math.hypot(r.pos.x - p0.x, r.pos.z - p0.z)).toBeGreaterThan(1);       // camera moved around the body
    const f = r.inputForward({ x: 0, z: 0 });
    expect(f.x).toBeCloseTo(fx, 9); expect(f.z).toBeCloseTo(fz, 9);              // movement direction unchanged
    r.setFreeLook(false); run(r, open, 3);
    expect(Math.hypot(r.pos.x - p0.x, r.pos.z - p0.z)).toBeLessThan(0.05);      // back behind the player
    expect(r.free.active).toBe(false);
  });
  it('mouse look turns the movement frame; free-look does not allow a full-circle jump on release', () => {
    const r = new OtsCameraRig(); r.enter(0);
    r.lookBy(200, 0);
    expect(r.yaw).not.toBe(0);
    r.setFreeLook(true); r.lookBy(1500, 0); r.setFreeLook(false);
    const before = r.free.yaw; r.update(1 / 60, player, open);
    expect(Math.abs(r.free.yaw)).toBeLessThan(Math.abs(before) + 1e-9);
  });
  it('the spring arm shortens at once next to a wall and restores slowly', () => {
    const r = new OtsCameraRig(); r.enter(0); run(r, open, 2);
    const full = r.armLength;
    const wall: OtsEnv = { groundY: () => 0, blocked: (_x, _y, z) => z > 1.2 };   // a wall 1.2 m behind the player
    run(r, wall, 0.5);
    expect(r.armLength).toBeLessThan(full * 0.5);
    const short = r.armLength;
    run(r, open, 0.1);
    expect(r.armLength - short).toBeLessThan(full * 0.35);   // restores gradually, no pop
    run(r, open, 3); expect(r.armLength).toBeCloseTo(full, 1);
    expect(r.pos.y).toBeGreaterThan(0);                       // never under the ground
  });
  it('queries the world only a few times per frame', () => {
    const r = new OtsCameraRig(); r.enter(0);
    let n = 0; const env: OtsEnv = { groundY: () => 0, blocked: () => { n++; return false; } };
    r.update(1 / 60, player, env);
    expect(n).toBeLessThanOrEqual(8);
  });
});

describe('on-foot view presets', () => {
  it('starts Close (the default) and cycles Close → Medium → Far → Close', () => {
    const r = new OtsCameraRig();
    expect(r.view.label).toBe('Close');
    expect(r.cycleView().label).toBe('Medium');
    expect(r.cycleView().label).toBe('Far');
    expect(r.cycleView().label).toBe('Close');
  });
  it('each step sits farther and higher than the last', () => {
    const r = new OtsCameraRig(); r.enter(0);
    const dist: number[] = [], height: number[] = [];
    for (let i = 0; i < 3; i++) { run(r, open, 3); dist.push(r.pos.z); height.push(r.pos.y); r.cycleView(); }
    expect(dist[1]).toBeGreaterThan(dist[0]); expect(dist[2]).toBeGreaterThan(dist[1]);
    expect(height[1]).toBeGreaterThan(height[0]); expect(height[2]).toBeGreaterThan(height[1]);
  });
  it('keeps the chosen view when the rig is re-entered (landing, respawn)', () => {
    const r = new OtsCameraRig(); r.setView(2); r.enter(0); run(r, open, 3);
    expect(r.view.label).toBe('Far'); expect(r.armLength).toBeGreaterThan(10);
  });
});

describe('on-foot view presets in a crowded village', () => {
  it('Medium and Far stay wide even when everything blocks the boom (buildings, trees)', () => {
    const walled: OtsEnv = { groundY: () => 0, blocked: () => true };
    const r = new OtsCameraRig(); r.enter(0);
    const len: number[] = [];
    for (let v = 0; v < 3; v++) { r.setView(v); run(r, walled, 4); len.push(r.armLength); }
    expect(len[0]).toBeLessThan(2);          // Close pulls in, but never into the character's back
    expect(len[0]).toBeGreaterThan(1.4);
    expect(len[1]).toBeGreaterThan(4.5);     // Medium
    expect(len[2]).toBeGreaterThan(len[1] + 3);   // Far
  });
});

describe('camera settings are independent per rig', () => {
  it('changing one config never changes the other or the defaults', () => {
    const ots = makeOtsConfig({ distance: 9 }), sail = makeSailConfig({ returnTau: 2 });
    expect(OTS_DEFAULTS.distance).not.toBe(9); expect(SAIL_DEFAULTS.returnTau).not.toBe(2);
    expect(ots.distance).toBe(9); expect(sail.returnTau).toBe(2);
    const a = new OtsCameraRig(), b = new OtsCameraRig(); a.cfg.fov = 90; expect(b.cfg.fov).toBe(OTS_DEFAULTS.fov);
  });
  it('FreeLook ignores motion unless held and clears on reset', () => {
    const f = new FreeLook(); f.look(100, 100, 0.01, 0.01); expect(f.yaw).toBe(0);
    f.set(true); f.look(100, 0, 0.01, 0.01); expect(f.yaw).not.toBe(0); f.reset(); expect(f.active).toBe(false);
  });
});

describe('sailing camera free-look', () => {
  function rigWith() {
    vi.stubGlobal('window', { addEventListener() {} });
    const camera = new THREE.PerspectiveCamera();
    return { camera, rig: new CameraRig(camera, {} as HTMLElement, () => true) };
  }
  it('orbits around the ship without changing its heading, then glides back behind it', () => {
    try {
      const { camera, rig } = rigWith();
      const ship = { x: 0, z: 0, heading: 0, length: 20 };
      for (let i = 0; i < 240; i++) rig.follow(ship, 1 / 60, 0);
      const behind = camera.position.clone();
      rig.setFreeLook(true);
      expect(rig.lookBy(500, -30)).toBe(true);
      for (let i = 0; i < 240; i++) rig.follow(ship, 1 / 60, 0);
      expect(camera.position.distanceTo(behind)).toBeGreaterThan(5);
      expect(ship.heading).toBe(0);
      rig.setFreeLook(false);
      for (let i = 0; i < 60 * 8; i++) rig.follow(ship, 1 / 60, 0);
      expect(camera.position.distanceTo(behind)).toBeLessThan(0.6);
    } finally { vi.unstubAllGlobals(); }
  });
  it('refuses free-look motion while Alt is not held', () => {
    try { const { rig } = rigWith(); rig.follow({ x: 0, z: 0, heading: 0, length: 20 }, 1, 0); expect(rig.lookBy(50, 50)).toBe(false); } finally { vi.unstubAllGlobals(); }
  });
});

describe('camera manager', () => {
  const mk = () => {
    const cam = new THREE.PerspectiveCamera();
    const m = new CameraManager(cam);
    const held = { a: false, b: false };
    m.register('onfoot', { setFreeLook: (o) => { held.a = o; }, lookBy: () => true, zoomBy: () => true });
    m.register('sailing', { setFreeLook: (o) => { held.b = o; }, lookBy: () => true, zoomBy: () => true });
    return { cam, m, held };
  };
  it('applies free-look to the active rig only and drops it on a mode switch', () => {
    const { m, held } = mk(); m.setMode('onfoot');
    expect(m.key('AltLeft', true)).toBe(true); expect(held.a).toBe(true); expect(held.b).toBe(false);
    m.setMode('sailing');
    expect(held.a).toBe(false); expect(m.freeLookHeld).toBe(false);
  });
  it('glides the pose across boarding instead of cutting', () => {
    const { cam, m } = mk(); m.setMode('onfoot');
    cam.position.set(0, 2, 5); m.update(1 / 60, 62);
    m.setMode('sailing'); cam.position.set(0, 30, 80);
    m.update(1 / 60, 80);
    expect(cam.position.z).toBeLessThan(20);          // first frame is still near the old pose
    for (let i = 0; i < 90; i++) { cam.position.set(0, 30, 80); m.update(1 / 60, 80); }
    expect(cam.position.z).toBeCloseTo(80, 0);        // and ends exactly on the new rig's pose
  });
  it('reset clears free-look (death, respawn, reconnect)', () => {
    const { m, held } = mk(); m.setMode('sailing'); m.key('AltLeft', true); m.reset();
    expect(held.b).toBe(false); expect(m.freeLookHeld).toBe(false);
  });
});
