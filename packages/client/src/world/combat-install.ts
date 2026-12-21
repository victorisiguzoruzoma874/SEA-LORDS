// One-call wiring of the combat client to the on-foot layer (onfoot.ts) and the touch HUD (ui/context-actions.ts).
//   const combat = installCombatClient({ quality, localId, send, local, groundY, project });
//   // every frame:        combat.update(dt, t)
//   // server messages:    combat.client.onResult / onEvents / onEnemies
//   // teardown:           combat.dispose()
// One input path for every place you can fight (island, cave, ship deck): this module owns the window key/pointer
// listeners and the HUD/touch weapon buttons, and asks `stance()` (combat-context.ts) whether weapons are usable, so a
// player at the helm or in the water never reaches the combat controller. Touch and the desktop HUD get a hold button
// via registerContextAction; keyboard/mouse use the same controller methods, so every input triggers the same logic.
import { weaponDef, weaponTiming, type WeaponFamily, type WeaponId } from '@ahoy/shared';
import type { Character } from './characters';
import type { Quality } from '../state/store';
import type { CombatIntent } from '@ahoy/shared';
import { CombatClient } from './combat-client';
import type { Project } from './combat-hud';
import { getOnFoot } from './onfoot';
import { controls } from '../state/controls';
import { stanceCanFight, stanceNote, type CombatStance } from './combat-context';
import { fightView, fightLabelWithKey } from './fight-button';
import { SlashFx } from './slash-fx';
import { impactKind } from './impact-plan';
import { isHeavy } from './hit-fx-plan';
import { ENEMIES } from '@ahoy/shared';
import { createCombatAudio, type CombatAudio } from './combat-audio';
import { surfaceOf } from './creature-fx-plan';
import { SHAKE_FREQ } from './combat-feel';
import { AxeCaptain } from './characters/axe-captain';
import { registerContextAction } from '../ui/context-actions';

export interface InstallOpts {
  quality: Quality; localId: string | (() => string);
  send(i: CombatIntent): void;
  /** The local fighter's figure: swimmer/walker ashore, or the body on the deck. */
  local(): Character | null;
  tiers(): Partial<Record<WeaponFamily, number>>;
  /** Found weapons held (Old Rusty Sword). */
  found?(): WeaponId[];
  equipped?(): string | undefined;
  groundY?(x: number, z: number): number;
  project?: Project;
  onDenied?(reason: string): void;
  /** Equipment panel hook (I key / Gear button). */
  toggleEquipment?(): void;
  /** Where the player is (see combat-context.ts). Default: the on-foot controller's state. */
  stance?(): CombatStance;
  /** World pose of the body while walking the deck (the on-foot walker is null there). */
  deckPose?(): { x: number; z: number; facing: number } | null;
  /** True during a boarding fight (see CombatPorts.boarding). */
  boarding?(): boolean;
}

const SVG = (d: string) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const ICONS = { attack: SVG('M5 19L17 7M14 5h5v5M5 19l2-2'), guard: SVG('M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z'), reload: SVG('M4 12a8 8 0 0 1 14-5M20 4v4h-4M20 12a8 8 0 0 1-14 5M4 20v-4h4'), swap: SVG('M7 7h11l-3-3M17 17H6l3 3'), gear: SVG('M4 7h16M4 12h16M4 17h16M8 5v4M16 10v4M10 15v4'),
  // Sword: blade running to the top right, crossguard, grip and pommel.
  sword: SVG('M20 4l-9.5 9.5M20 4h-4M20 4v4M8 11l5 5M6 18l-2 2M9 15l-3 3') };

export interface InstalledCombat { client: CombatClient; /** The fight's sound kit (combat-audio.ts). */ audio: CombatAudio; /** Slash trails and impacts (slash-fx.ts). */ slash: SlashFx; update(dt: number, t: number): void; dispose(): void; stance(): CombatStance }

const typing = (): boolean => { if (typeof document === 'undefined') return false; const el = document.activeElement; return el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)); };

export function installCombatClient(o: InstallOpts): InstalledCombat {
  const stance = (): CombatStance => o.stance?.() ?? (getOnFoot()?.state === 'on_foot' ? 'island' : 'none');
  /** Weapons usable right now: a fighting stance with no dialogue / merchant modal and no ship transition pending. */
  const live = (): boolean => {
    if (!stanceCanFight(stance())) return false;
    const f = getOnFoot();
    return !f || f.overlay.inputAllowed(f.state);
  };
  const client = new CombatClient({
    quality: o.quality, localId: o.localId, send: o.send, local: o.local, tiers: o.tiers, found: o.found, equipped: o.equipped, groundY: o.groundY, project: o.project, onDenied: o.onDenied,
    walker: () => getOnFoot()?.walker() ?? o.deckPose?.() ?? null,
    aim: () => {
      if (stance() === 'deck') { const p = o.deckPose?.(); return p ? p.facing : null; }
      const d = getOnFoot()?.aimDir(); return d ? Math.atan2(d.x, d.z) : null;
    },
    active: live,
    mode: () => (stance() === 'deck' ? 'deck' : 'island'),
    boarding: o.boarding,
  });
  // Bright slash trails for every melee swing (the local player's and remote players'); the ribbons live in the enemies' group so the scene mounts them with it.
  const slash = new SlashFx(o.quality);
  client.enemies.group.add(slash.group);
  const sfx = createCombatAudio();
  // the axe head biting the ground (a chop or the leap's landing blow): a thud and a short, heavy jolt
  slash.onGroundStrike = (_x, _y, _z, heavy) => { sfx.thud(heavy ? 1 : 0.6, 1); const fx = client.fx; if ((heavy ? 0.36 : 0.22) >= fx.shake) fx.shakeFreq = SHAKE_FREQ.heavy; fx.shake = Math.max(fx.shake, heavy ? 0.36 : 0.22); };
  // Footfalls come from the walk clip's own touch-down frames (AxeCaptain.onFootfall), so they land with the feet. They sound only while the figure really
  // walks in its own frame: on a ship that is the deck (its position inside the ship), so the ship sailing under a standing sailor makes no steps.
  let stepAt: { x: number; z: number } | null = null, walkedAt = -1, clock = 0, airborne = false;
  const footfall = (run: boolean) => { if (stance() !== 'water' && clock - walkedAt < 0.2) sfx.step(run ? 1 : 0.7, stance() === 'deck' ? 'wood' : 'grass'); };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  client.onAttackClip = (ch, w, combo, clip) => {
    slash.start(ch, w, combo, clip, ch instanceof AxeCaptain ? 'axe' : undefined);
    // The swish of the blade, timed to the cut (not the wind-up); the finisher of a combo is heavier. Other players' swings are quieter.
    const me = client.controller.weapon === w.id && ch === o.local();
    const wait = Math.max(0, weaponTiming(w, combo).impactSec - 0.22);
    // the Sea Lord swings his battle axe whatever weapon the rules say he holds: it sounds like an axe
    const look = ch instanceof AxeCaptain ? 'axe' : w.family === 'dagger' ? 'dagger' : 'sword';
    const t = setTimeout(() => { timers.delete(t); sfx.swish(w.comboLength > 1 ? combo / (w.comboLength - 1) : 0.5, me ? 1 : 0.45, look); }, wait * 1000);
    timers.add(t);
  };
  client.onMeleeHit = (ev, w, mine) => {
    // the blow sounds like what it struck: flesh, armour, hide, a ghost (blocks and parries ring as steel: combat-juice.ts)
    const hitView = ev.targetKind === 'enemy' ? client.enemies.views().find((v) => v.id === ev.targetId) : undefined;
    if (!ev.blocked && !ev.parried) sfx.impact(ev.crit || ev.killed ? 1 : Math.min(0.8, ev.damage / 40), mine ? 1 : 0.5, hitView ? surfaceOf(hitView.archetype) : 'flesh');
    // The flash, glint, spark fan and shock ring at the point of contact, flying the way the blow travelled (attacker -> victim).
    try {
      const at = client.enemies.chestPos(ev.targetId), from = client.enemies.attackerPos?.(ev.attackerId);
      if (!at || ev.targetKind !== 'enemy') return;
      let dx = from ? at.x - from.x : 0, dz = from ? at.z - from.z : 1; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const view = client.enemies.views().find((v) => v.id === ev.targetId), heavy = !!view && isHeavy(view.archetype, ENEMIES[view.archetype]?.kit.scale ?? 1);
      // what was struck and with what: the Sea Lord's axe (the figure that swung it) hits harder than a sword
      const axe = (mine ? o.local() : client.remoteChar?.(ev.attackerId)) instanceof AxeCaptain;
      slash.impacts.hit(at.x - dx * 0.25, at.y, at.z - dz * 0.25, dx, dz, impactKind(ev), w.tier, heavy, view ? surfaceOf(view.archetype) : 'flesh', axe ? 1.3 : 1);
    } catch { /* visuals only: never let an effect break the fight */ }
  };
  client.controller.setToggleEquipment(() => o.toggleEquipment?.());
  const c = client.controller;
  const weapon = () => (c.weapon ? weaponDef(c.weapon) ?? null : null);
  const fighting = () => live();
  const view = () => fightView({ live: fighting(), owned: c.owned(), weapon: c.activeWeapon, drawn: c.drawn });
  // The FIGHT button changes with what the player carries (see fight-button.ts). The label is read on every HUD refresh.
  const fightAction = { id: 'combat-attack', icon: ICONS.sword, cls: 'ctx-weapon ctx-round', onPress: () => c.fightDown(), onRelease: () => c.fightUp(), visible: () => view().visible };
  Object.defineProperty(fightAction, 'label', { get: () => fightLabelWithKey(view()), enumerable: true });
  const offs = [
    // Only exists while weapons are usable, so at the helm / in the water / in a dialogue it is gone.
    registerContextAction(fightAction as never),
    registerContextAction({ id: 'combat-sheathe', label: 'Sheathe', cls: 'ctx-round', icon: ICONS.swap, onPress: () => c.sheathe(), visible: () => view().canSheathe }),
    registerContextAction({ id: 'combat-guard', label: 'Guard', cls: 'ctx-round', icon: ICONS.guard, onPress: () => c.guardDown(), onRelease: () => c.guardUp(), visible: () => fighting() && (weapon()?.blockStaminaCost ?? 0) > 0 }),
    registerContextAction({ id: 'combat-equipment', label: 'Gear', cls: 'ctx-round', icon: ICONS.gear, onPress: () => o.toggleEquipment?.(), visible: () => fighting() && stance() === 'island' }),
    registerContextAction({ id: 'combat-swap', label: 'Swap', cls: 'ctx-round', icon: ICONS.swap, onPress: () => c.cycle(1), visible: () => view().canSwap }),
  ];
  // Window listeners (capture, so a handled key never also fires a ship control such as the bow cannon on Space).
  const down = (e: KeyboardEvent) => {
    // macOS never sends the keyup of a key that was already held when Cmd went down: let go of a held swing / guard instead of leaving it stuck.
    if (e.metaKey && (e.code === 'MetaLeft' || e.code === 'MetaRight')) { c.attackUp(); c.guardUp(); }
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing()) return;
    // At the helm or a station the sword stays put, but say why instead of doing nothing.
    if (!live()) { const s = stance(); if ((s === 'helm' || s === 'post') && (controls.matches('onfoot.draw', e.code) || controls.matches('onfoot.attack', e.code))) { const n = stanceNote(s); if (n) o.onDenied?.('stance'); } return; }
    if (c.key(e.code, true)) { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  const up = (e: KeyboardEvent) => { c.key(e.code, false); };   // releases always pass: a held attack / guard must not stick
  const pdown = (e: MouseEvent) => { if ((e.target as HTMLElement | null)?.tagName === 'CANVAS' && typing()) (document.activeElement as HTMLElement).blur();   // a click on the world takes the keyboard back from the chat box
    if ((e.target as HTMLElement | null)?.tagName === 'CANVAS' && live() && c.pointer(e.button, true)) e.preventDefault(); };
  const pup = (e: MouseEvent) => { c.pointer(e.button, false); };
  const ctx = (e: Event) => { if ((e.target as HTMLElement | null)?.tagName === 'CANVAS' && stance() === 'island') e.preventDefault(); };
  const blur = () => { c.attackUp(); c.guardUp(); };
  const win = typeof window === 'undefined' ? null : window;
  win?.addEventListener('keydown', down as EventListener, { capture: true }); win?.addEventListener('keyup', up as EventListener);
  win?.addEventListener('mousedown', pdown as EventListener); win?.addEventListener('mouseup', pup as EventListener); win?.addEventListener('contextmenu', ctx); win?.addEventListener('blur', blur);
  return {
    client, stance, audio: sfx, slash,
    update(dt, t) {
      client.update(dt, t); slash.update(dt);
      // is the local figure walking over its own ground (island) or deck (position inside the ship)? A jump in position (respawn, ship change) is not walking.
      clock += dt;
      const l = o.stance?.() === 'none' ? null : o.local();
      if (l) {
        if (l instanceof AxeCaptain && l.onFootfall !== footfall) l.onFootfall = footfall;
        const x = l.root.position.x, z = l.root.position.z;
        if (stepAt && dt > 0) { const d = Math.hypot(x - stepAt.x, z - stepAt.z); if (d / dt > 0.3 && d < Math.max(0.5, dt * 14)) walkedAt = clock; }
        stepAt = { x, z };
        // Jump and landing sounds on an island: the figure leaves / returns to the ground under it.
        const gy = o.groundY?.(x, z), up = gy !== undefined && stance() === 'island' && l.root.position.y - gy > 0.18;
        if (up !== airborne) { airborne = up; if (up) sfx.jump(); else sfx.land(); }
      } else { stepAt = null; airborne = false; }
    },
    dispose() {
      for (const off of offs) off();
      win?.removeEventListener('keydown', down as EventListener, { capture: true }); win?.removeEventListener('keyup', up as EventListener);
      win?.removeEventListener('mousedown', pdown as EventListener); win?.removeEventListener('mouseup', pup as EventListener); win?.removeEventListener('contextmenu', ctx); win?.removeEventListener('blur', blur);
      for (const t of timers) clearTimeout(t); timers.clear(); sfx.dispose(); client.onMeleeHit = undefined;
      client.onAttackClip = undefined; client.enemies.group.remove(slash.group); slash.dispose();
      client.dispose();
    },
  };
}
export { stanceNote };
