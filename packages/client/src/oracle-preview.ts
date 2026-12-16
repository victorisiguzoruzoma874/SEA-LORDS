// Dev preview of the Moonbound Oracle: open /oracle-preview.html while `npm run dev` runs. EmpressView plays a loop of scripted boss events (an orb
// volley, then the staff slam, then a moon-shard volley) under a slowly orbiting camera that takes the boss's screen shake. window.oracle steps it by hand.
import * as THREE from 'three';
import { altarCave } from '@ahoy/shared';
import { EmpressView } from './world/empress-view';
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); renderer.setSize(1280, 720, false);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x07080f); scene.fog = new THREE.Fog(0x07080f, 25, 70);
scene.add(new THREE.HemisphereLight(0x8890c0, 0x181820, 0.9)); const sun = new THREE.DirectionalLight(0xaab8ff, 1.3); sun.position.set(-6, 12, 8); scene.add(sun);
const cave = altarCave()!; const msgs: ((m: unknown) => void)[] = []; const shakes: number[] = [];
const v = new EmpressView(cave, 'high', (cb) => { msgs.push(cb); return () => {}; }, (a) => shakes.push(a));
scene.add(v.group);
const ax = v.anchor.x, az = v.anchor.z, fy = v.anchor.y;
const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 48), new THREE.MeshStandardMaterial({ color: 0x2a2c36, roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.position.set(ax, fy, az); scene.add(floor);
const cam = new THREE.PerspectiveCamera(48, 1280 / 720, 0.1, 200);
let t = 0;
(window as unknown as Record<string, unknown>).oracle = {
  ax, az, shakes,
  send: (event: unknown) => msgs[0]!({ t: 'isl_boss', boss: 'boss_blackwing_empress', event, hp: 360, maxHp: 360, phase: 1, x: ax, z: az }),
  advance: (s: number) => { const n = Math.max(1, Math.round(s / 0.016)); for (let i = 0; i < n; i++) { v.update(t, 0.016, { x: ax + 6, z: az + 6 }, cam); t += 0.016; } },
  view: (px: number, py: number, pz: number, lx: number, ly: number, lz: number, fov = 48) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(ax + px, fy + py, az + pz); cam.lookAt(ax + lx, fy + ly, az + lz); renderer.render(scene, cam); },
  ready: () => { let n = 0; v.group.traverse(o => { if ((o as THREE.Mesh).isMesh) n++; }); return n > 8; },
};

// ── realtime demo loop ──
const LOOP: { at: number; run: () => void }[] = [];
const land = (a: number, d: number) => ({ x: ax + Math.cos(a) * d, z: az + Math.sin(a) * d });
const marksFor = (a: number) => [land(a - 0.3, 6), land(a + 0.3, 9), land(a, 7.5)];
let cycle = 0;
const slam = () => {
  const a = cycle * 1.9 + 0.6, m = marksFor(a), L = m[2]!;
  const o = (window as unknown as { oracle: { send: (e: unknown) => void } }).oracle;
  o.send({ t: 'telegraph', attack: 'staff_slam', seconds: 1.7, radius: 2.6, rMark: 2.6, marks: m, landing: { ...L, radius: 6.5 }, cue: '' });
  setTimeout(() => o.send({ t: 'strike', attack: 'staff_slam', radius: 2.6, damage: 14, rMark: 2.6, marks: m, landing: { ...L, radius: 6.5, damage: 30 } }), 1700);
};
const orbs = () => {
  const o = (window as unknown as { oracle: { send: (e: unknown) => void } }).oracle, m = marksFor(cycle * 1.3);
  o.send({ t: 'telegraph', attack: 'light_orbs', seconds: 1.1, radius: 2.2, rMark: 2.2, marks: m, cue: '' });
  setTimeout(() => o.send({ t: 'strike', attack: 'light_orbs', radius: 2.2, damage: 9, rMark: 2.2, marks: m }), 1100);
};
const volley = () => {
  const o = (window as unknown as { oracle: { send: (e: unknown) => void } }).oracle, a = cycle * 0.8, marks = [1, 2, 3, 4, 5].map(i => land(a, 5 + 2.6 * i));
  o.send({ t: 'telegraph', attack: 'feather_volley', seconds: 1.4, radius: 1.6, rMark: 1.6, marks, cue: '' });
  setTimeout(() => o.send({ t: 'strike', attack: 'feather_volley', radius: 1.6, damage: 9, rMark: 1.6, marks }), 1400);
};
void LOOP;
if (new URLSearchParams(location.search).get('manual') === null) {
  let last = performance.now(), clock = 0, next = 2.5, shake = 0, orbit = 0;
  const o = (window as unknown as { oracle: { send: (e: unknown) => void } }).oracle;
  o.send({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0, cue: '' });
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt; orbit += dt * 0.12;
    v.update(clock, dt, { x: ax + 6, z: az + 6 }, cam);
    if (clock > next) { [orbs, slam, volley, slam][cycle++ % 4]!(); next = clock + 6.5; }
    shake = Math.max(shakes.length ? shakes[shakes.length - 1]! : 0, shake * Math.pow(0.02, dt)); shakes.length = 0;
    const r = 21, j = shake * 0.55;
    cam.position.set(ax + Math.sin(orbit) * r + (Math.random() - 0.5) * j, fy + 5 + (Math.random() - 0.5) * j, az + Math.cos(orbit) * r + (Math.random() - 0.5) * j); cam.lookAt(ax + 2, fy + 3.2, az + 2);
    renderer.render(scene, cam); requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
