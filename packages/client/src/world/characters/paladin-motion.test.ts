import { describe, expect, it } from 'vitest';
// The client's tsconfig carries no Node types; this test only reads the shipped model file.
// @ts-ignore
import { existsSync, readFileSync } from 'node:fs';
// @ts-ignore
import { fileURLToPath } from 'node:url';
import { ATTACK_POSES, SLASH_CUTS, assumedImpactU, isAttackPose, loopClip, locomotionSpeed, pickShot, planShot, shotCount } from './paladin-motion';
import { clipImpactU } from './poses';
import type { Pose } from './index';

const GLB = fileURLToPath(new URL('../../../public/models/world/characters/paladin.glb', import.meta.url));

/** The animation names and extras in the shipped GLB (the JSON chunk is not meshopt-compressed). */
function glbClips(): Map<string, { loop: boolean; speed: number; duration: number; impact?: number }> {
  const b = readFileSync(GLB), n = b.readUInt32LE(12), j = JSON.parse(b.toString('utf8', 20, 20 + n));
  return new Map((j.animations as { name: string; extras: { loop: boolean; speed: number; duration: number; impact?: number } }[]).map((a) => [a.name, a.extras]));
}

describe('which clip plays for a pose', () => {
  it('moving poses walk or run, the chores crouch or look about, everything else stands in the guard', () => {
    expect(loopClip('walk')).toBe('Walk'); expect(loopClip('board')).toBe('Walk');
    expect(loopClip('run')).toBe('Run'); expect(loopClip('swimFast')).toBe('Run');
    expect(loopClip('repair')).toBe('Squat'); expect(loopClip('bail')).toBe('LookAround');
    for (const p of ['idle', 'guard', 'helm', 'cannons', 'cheer', 'tread'] as Pose[]) expect(loopClip(p)).toBe('Idle');
  });
  it('a swing walks through its cuts so two in a row differ, and wraps around', () => {
    expect(pickShot('slash', 0)).toBe('slash'); expect(pickShot('slash', 1)).toBe('slash2');
    expect(new Set(Array.from({ length: SLASH_CUTS.length }, (_, i) => pickShot('slash', i))).size).toBe(SLASH_CUTS.length);
    expect(pickShot('slash', SLASH_CUTS.length)).toBe('slash'); expect(pickShot('slash', -1)).toBe(SLASH_CUTS[SLASH_CUTS.length - 1]);
    expect(pickShot('stab', 0)).toBe('bayonetStab'); expect(pickShot('stab', 1)).toBe('daggerStab');
    expect(pickShot('axeSpin', 5)).toBe('axeSpin');
    expect(pickShot('walk', 0)).toBeNull(); expect(shotCount('lunge')).toBe(2);
  });
  it('every pose that can be played once has a clip, and every clip it names is in the shipped file', () => {
    const clips = glbClips();
    const shots: Pose[] = ['attack', 'slash', 'stab', 'lunge', 'bayonetStab', 'daggerStab', 'hitReact', 'reactLarge', 'axeDown', 'axeBackhand', 'axeSpin', 'axeKick', 'axeLeap', 'axeCombo', 'stagger', 'hurt', 'parry', 'fall'];
    for (const p of shots) for (let i = 0; i < shotCount(p); i++) expect(clips.has(pickShot(p, i)!), `${p} #${i}`).toBe(true);
    for (const l of ['Idle', 'Walk', 'Run', 'LookAround', 'Squat']) expect(clips.has(l), l).toBe(true);
  });
});

describe('the shipped Paladin file carries every animation the game uses', () => {
  const clips = existsSync(GLB) ? glbClips() : new Map();
  it('has the loops (flagged as loops, in place except walk and run) and every cut with a blow time inside it', () => {
    expect(clips.size).toBe(26);
    for (const l of ['Idle', 'Walk', 'Run', 'LookAround', 'Squat']) expect(clips.get(l)?.loop, l).toBe(true);
    expect(clips.get('Walk')!.speed).toBeGreaterThan(100); expect(clips.get('Run')!.speed).toBeGreaterThan(clips.get('Walk')!.speed * 2);
    for (const [name, c] of clips) {
      if (c.loop) continue;
      expect(c.duration, name).toBeGreaterThan(0.4);
      if (/^(slash|axe|bayonet|dagger|heavy)/.test(name)) { expect(c.impact, name).toBeGreaterThan(0.1); expect(c.impact!, name).toBeLessThan(c.duration); }
    }
  });
  it('uses the same windows as the axe captain, so the baked blow fractions agree', () => {
    for (const [pose, clip] of [['axeDown', 'axeDown'], ['axeBackhand', 'axeBackhand'], ['axeSpin', 'axeSpin'], ['axeKick', 'axeKick'], ['axeLeap', 'axeLeap'], ['bayonetStab', 'bayonetStab'], ['daggerStab', 'daggerStab'], ['axeCombo', 'axeCombo']] as [Pose, string][]) {
      const c = clips.get(clip)!;
      expect(c.impact! / c.duration, clip).toBeCloseTo(clipImpactU(pose), 1);
    }
  });
});

describe('planning a shot', () => {
  const info = { duration: 1.3, impact: 0.75 };
  it('puts the clip’s blow where the caller expects it, whatever the cut', () => {
    // An enemy telegraph: the server strikes at `wind`; the caller stretched the shot to wind / assumed fraction.
    for (const pose of ['axeDown', 'slash', 'stab'] as Pose[]) {
      const wind = 0.8, dur = wind / assumedImpactU(pose), p = planShot(pose, 'axeDown', dur, info);
      expect(info.impact / p.speed, pose).toBeCloseTo(wind, 1);
    }
  });
  it('keeps the speed sane: a slow telegraph is not played in slow motion past 0.45×, a snap is not faster than 3×', () => {
    expect(planShot('slash', 'slash', 30, info).speed).toBe(0.45);
    expect(planShot('slash', 'slash', 0.01, info).speed).toBe(3);
  });
  it('fits a flinch to its whole duration', () => {
    expect(planShot('hitReact', 'hitReact', 0.7, { duration: 1.4 }).speed).toBeCloseTo(2, 5);
    expect(planShot('hitReact', 'hitReact', 5, { duration: 1.4 }).speed).toBe(0.6);
  });
  it('a fall plays the reel and freezes it at the turn; an unknown clip plays as authored', () => {
    const f = planShot('fall', 'reactLarge', 1.1, { duration: 1.77, impact: 0.2 }, true);
    expect(f.freezeAt).toBeGreaterThan(0.5); expect(f.freezeAt!).toBeLessThan(1.77); expect(f.speed).toBeGreaterThanOrEqual(1);
    expect(planShot('slash', 'slash', 0.5, null)).toEqual({ clip: 'slash', speed: 1 });
  });
  it('knows which poses swing', () => {
    expect(isAttackPose('slash')).toBe(true); expect(isAttackPose('hitReact')).toBe(false); expect(ATTACK_POSES.has('fall')).toBe(false);
  });
});

describe('keeping the feet with the ground', () => {
  it('scales a walk or run to the speed the body is moving, within limits, and stands still at 1', () => {
    expect(locomotionSpeed(2, 2)).toBe(1); expect(locomotionSpeed(1, 2)).toBe(0.55 > 0.5 ? 0.55 : 0.5);
    expect(locomotionSpeed(10, 2)).toBe(1.7); expect(locomotionSpeed(0, 2)).toBe(1); expect(locomotionSpeed(3, 0)).toBe(1);
  });
});
