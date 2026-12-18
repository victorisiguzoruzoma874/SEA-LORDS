// The sword sounds grew into the full combat sound kit (combat-audio.ts): the swish and blow of a blade are two of its voices. Kept so older
// imports keep working.
import { createCombatAudio, type CombatAudio } from './combat-audio';

export type SlashAudio = CombatAudio;
export const createSlashAudio = (): SlashAudio => createCombatAudio();
