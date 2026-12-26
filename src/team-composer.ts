// The channel picker owns the catalog and recents. The form decides where a sticker is sent.
import { randomInt } from 'node:crypto'

// Keep each roll stable through refreshes, quotes and forwarding.
export const rollDice = (text: string) => text === ':dice:' ? '⚀⚁⚂⚃⚄⚅'[randomInt(6)] : text
