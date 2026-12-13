/*
 * The kinds of alert sound (services/notify sound-cue.ts sends one per alert row as `cue`). Its own file so the
 * alert list (alerts.ts) can read the field without importing the player (alertSounds.ts), which imports the list.
 */
export type Cue = 'new' | 'headsup' | 'switch' | 'comeback' | 'elon' | 'trump' | 'maker'
export const CUES: readonly Cue[] = ['new', 'headsup', 'switch', 'comeback', 'elon', 'trump', 'maker']
