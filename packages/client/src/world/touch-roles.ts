// One set of touch buttons, two jobs. The sea cluster (cannons, sail column, AUTO) keeps its places on land and simply changes what it does, so a
// player never has to learn a second layout: the thumb that fired the bow gun now swings the sword. Buttons that mean the same thing in both places
// (stick, VIEW, the CLIMB / JUMP context button, BACK TO SHIP) are not remapped. DOM-free so the mapping is unit-tested (touch-roles.test.ts).

/** The touch buttons whose job depends on where the player is. */
export type RoleSlot = 'bow' | 'port' | 'starboard' | 'sailUp' | 'sailDown' | 'autoFire';

/** Context-action ids (ui/context-actions.ts) that take a slot on land. Anything not listed keeps its place in the context stack. */
export const LAND_ROLES: Readonly<Record<RoleSlot, string>> = {
  bow: 'combat-attack',        // bow cannon → Fight (the big centre button)
  port: 'combat-guard',        // port broadside → Guard (hold)
  starboard: 'jump',           // starboard broadside → Jump
  sailUp: 'combat-swap',       // sail + → Swap weapon
  sailDown: 'combat-sheathe',  // sail − → Draw / sheathe
  autoFire: 'combat-equipment', // AUTO → Gear
};

export const ROLE_SLOTS = Object.keys(LAND_ROLES) as RoleSlot[];
/** Action ids that live in a slot on land (so the stack and the "arrange" screen leave them out). */
export const SLOTTED_ACTION_IDS: ReadonlySet<string> = new Set(Object.values(LAND_ROLES));

export const slotFor = (actionId: string): RoleSlot | null => ROLE_SLOTS.find((s) => LAND_ROLES[s] === actionId) ?? null;

/** Colour family of a land button, from the action's own class: combat reads red, jump green, everything else the neutral teal. */
export type RoleTone = 'weapon' | 'jump' | 'plain';
export const toneOf = (cls?: string): RoleTone => (cls?.includes('ctx-weapon') ? 'weapon' : cls?.includes('ctx-jump') ? 'jump' : 'plain');
