// Single place for every item/flag/npc/zone id the Saltborn content uses, so a rename is a one-line change.
// Item ids marked (reg) are registered in ahoy-81's registry (islands-mod/items.ts); weapon/ammo ids come from the contract / combat.
export const SALTBORN = 'saltborn_cay';

export const ITEM = {
  dagger: 'dagger_t1', cutlass: 'cutlass_t1', rustySword: 'old_rusty_sword',      // contract weaponId(family, 1)
  salvage: 'salvage_scrap', driftwood: 'driftwood', crabClaw: 'crab_claw', seaSage: 'herb_sea_sage', // (reg)
  keyWatchtower: 'key_watchtower', chartNext: 'chart_saltborn_next',   // (reg, protected)
} as const;

export const ZONE = {
  scrub: 'saltborn_palm_scrub',
  cove: 'saltborn_cove', wreck: 'saltborn_broken_hull', ridge: 'saltborn_watchtower_ridge',
} as const;

export const FLAG = {
  dockRepaired: 'flag_net_landing_dock_repaired',
  coveCleared: 'flag_saltborn_cove_cleared',
  ridgeCleared: 'flag_saltborn_ridge_cleared',
  weaponsFound: 'flag_saltborn_weapons_found',
  introDone: 'flag_saltborn_intro_done',
} as const;

