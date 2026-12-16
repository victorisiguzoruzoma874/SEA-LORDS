// One switch for the pop-up messages that appear over the game while you play: the event feed (new animal, island arrival, camera
// changes, trade results, level-ups, errors) and the island hazard / gate banner. Those stay off by request. Nothing is
// removed from the game's state (store.toasts keeps filling, the tutorial still reads it): only the on-screen display is skipped.
// Set `enabled` to true to bring them all back.
//
// `rewards` is the one exception: a very short pop-up (e.g. "+40 gold", "Treasure chest: +120 gold") shown only when the player finds or claims a reward.
export const NOTIFICATIONS = { enabled: false, rewards: true };
