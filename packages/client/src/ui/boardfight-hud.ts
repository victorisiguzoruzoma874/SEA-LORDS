// Boarding-fight HUD: your hp, the defender / wave counters, the captain's boss bar and the short centred banners.
// Shown only while `you.fight` is set. Pure helpers are exported (and tested); the class only does DOM.
import { keyHint } from '../state/controls';
import type { BoardPhase, ShipPublic, YouFight, YouState } from '@ahoy/shared';
import { Bar, h, setHidden, setText, toggleClass } from './dom';

export const BANNER_MS = 2400;
export const BOSS_NAME = 'Ship Captain';

/** Phases in which the player is on the enemy deck and the combat bars apply. */
export const showsBars = (p: BoardPhase): boolean => p === 'fight' || p === 'boss_intro' || p === 'boss';

/** The one-shot banner a phase raises when it begins (null = none). */
export function phaseBanner(p: BoardPhase): string | null {
  switch (p) {
    case 'leap': return 'BOARDING!';
    case 'boss_intro': return 'THE CAPTAIN APPROACHES';
    case 'victory': return 'CAPTAIN DOWN! SHIP CAPTURED';
    case 'down': return 'YOU HAVE FALLEN';
    case 'raid': return 'THEY ARE BOARDING YOUR SHIP';
    case 'slaughter': return 'YOUR SHIP IS LOST';
    default: return null;
  }
}

/** Banner for a new wave: only when the wave number rises to 2 or more during the fight. */
export const waveBanner = (prev: number, wave: number): string | null => (wave > prev && wave >= 2 ? `Wave ${wave}` : null);

/** The status line under the bars ("Closing alongside..." while the ships come together). */
export const statusLine = (p: BoardPhase): string => (p === 'approach' || p === 'leap' ? 'Closing alongside...' : '');

export const frac = (v: number, max: number): number => (max > 0 && Number.isFinite(v) ? Math.max(0, Math.min(1, v / max)) : 0);

export interface FightView {
  bars: boolean;
  status: string;
  hp: { frac: number; text: string };
  /** 'Defenders left N / total' */
  defenders: string;
  /** 'Wave a/b' */
  wave: string;
  boss: { frac: number; text: string; name: string } | null;
}

/** Everything the HUD shows for a fight state; `target` is the enemy ship's public data (for the defender total). */
export function fightView(f: YouFight, target: ShipPublic | undefined): FightView {
  const bf = target?.boardFight;
  const total = Math.max(bf?.total ?? 0, f.left);
  const waves = f.waves || bf?.waves || 0;
  const boss = f.boss ?? bf?.boss;
  return {
    bars: showsBars(f.phase),
    status: statusLine(f.phase),
    hp: { frac: frac(f.hp, f.maxHp), text: `${Math.ceil(Math.max(0, f.hp))} / ${Math.ceil(f.maxHp)}` },
    defenders: `Defenders left ${f.left} / ${total}`,
    wave: waves > 0 ? `Wave ${Math.max(1, Math.min(waves, f.wave))}/${waves}` : '',
    boss: boss ? { frac: frac(boss.hp, boss.maxHp), text: `${Math.ceil(Math.max(0, boss.hp))} / ${Math.ceil(boss.maxHp)}`, name: BOSS_NAME } : null,
  };
}

/** The on-foot controls while you fight on the enemy deck (the ship's station bar is hidden): the same keys as on land. */
export const onFootHint = (): string => `${keyHint('onfoot.attack')} attack · ${keyHint('onfoot.guard')} guard · ${keyHint('onfoot.draw')} draw / sheathe · ${keyHint('onfoot.jump')} jump · ${keyHint('onfoot.sprint')} sprint · WASD move`;

export class BoardFightHud {
  private el: HTMLDivElement;
  private top: HTMLDivElement;
  private hp = new Bar('bf-hp');
  private defenders = h('span');
  private wave = h('span');
  private bossWrap: HTMLDivElement;
  private bossName = h('div', 'bf-boss-name', null, BOSS_NAME);
  private bossBar = new Bar('bf-boss-bar');
  private banner = h('div', 'bf-banner');
  private statusEl = h('div', 'bf-status');
  private keysEl = h('div', 'bf-keys');
  private lastPhase: BoardPhase | null = null;
  private lastShip = '';
  private lastWave = 0;
  private bannerUntil = 0;

  constructor(root: HTMLElement) {
    this.bossWrap = h('div', 'bf-boss', null, this.bossName, this.bossBar.el);
    this.top = h('div', 'bf-top', null, this.hp.el, h('div', 'bf-counts', null, this.defenders, this.wave), this.bossWrap);
    this.el = h('div', 'bf-hud', null, this.top, this.banner, this.statusEl, this.keysEl);
    this.el.hidden = true;
    root.appendChild(this.el);
  }

  update(you: YouState | null, ships: ShipPublic[] | ReadonlyMap<string, ShipPublic>): void {
    const f = you?.fight ?? null;
    if (!f) {
      this.el.hidden = true;
      this.lastPhase = null; this.lastShip = ''; this.lastWave = 0; this.bannerUntil = 0;
      return;
    }
    this.el.hidden = false;
    const now = Date.now();
    let target: ShipPublic | undefined;
    if (ships instanceof Map) target = ships.get(f.shipId);
    else for (const s of ships as ShipPublic[]) if (s.id === f.shipId) { target = s; break; }
    const v = fightView(f, target);

    // Banners fire on the phase change / wave rise (not on first sight of an already running fight).
    let text: string | null = null;
    if (this.lastShip !== f.shipId) { this.lastShip = f.shipId; this.lastWave = f.wave; this.lastPhase = null; }
    if (f.phase !== this.lastPhase) text = phaseBanner(f.phase);
    else if (f.phase === 'fight') text = waveBanner(this.lastWave, f.wave);
    else if (f.phase === 'boss' || f.phase === 'boss_intro') text = null;
    if (f.phase === 'fight' && f.wave !== this.lastWave) text = text ?? waveBanner(this.lastWave, f.wave);
    this.lastPhase = f.phase; this.lastWave = f.wave;
    if (text) { setText(this.banner, text); this.bannerUntil = now + BANNER_MS; }
    toggleClass(this.banner, 'on', now < this.bannerUntil);

    setHidden(this.top, !v.bars);
    setHidden(this.keysEl, !v.bars);
    if (v.bars) setText(this.keysEl, onFootHint());
    setText(this.statusEl, v.status);
    if (!v.bars) return;
    this.hp.set(v.hp.frac, v.hp.text);
    this.hp.state('low', v.hp.frac < 0.3);
    setText(this.defenders, v.defenders);
    setText(this.wave, v.wave);
    setHidden(this.bossWrap, !v.boss);
    if (v.boss) { setText(this.bossName, v.boss.name); this.bossBar.set(v.boss.frac, v.boss.text); }
  }

  dispose(): void { this.el.remove(); }
}
