// Living enemies as solid circles for the boarding-fight walker: you cannot walk through the captain or his crew.
// combat-wiring feeds the latest `combat_enemies` list in; onboard.ts reads it (as ship-local obstacles) while you fight on an enemy deck.
import { worldToLocal, type DeckObstacle, type EnemyView } from '@ahoy/shared';

let latest: readonly EnemyView[] = [];
export function setFightEnemies(list: readonly EnemyView[]): void { latest = list; }

/** Body radius (m) of a deck fighter: the captain is a wall of a man, brutes are broad, sailors ordinary. */
const RADIUS: Readonly<Record<string, number>> = { ship_captain: 1.1, boarder_brute: 0.8 };
const DEFAULT_RADIUS = 0.5;

/** The living enemies as obstacles in `ship`'s local frame (+X port, +Z bow). */
export function fightSolids(ship: { x: number; z: number; heading: number }): DeckObstacle[] {
  const out: DeckObstacle[] = [];
  for (const e of latest) {
    if (e.hp <= 0) continue;
    const p = worldToLocal(ship, { x: e.x, z: e.z });
    out.push({ x: p.x, z: p.z, r: RADIUS[e.archetype] ?? DEFAULT_RADIUS });
  }
  return out;
}
