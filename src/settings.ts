import type { GameKind } from './game/match'
import { load } from './game/storage'
import { colorFromRgb, type ColorModel } from './vision/tracker'

export type ThrowMode = 'mouse' | 'flick' | 'front' | 'wall'

export const PLAYER_COLORS = ['#e0474c', '#3f8fe0', '#f0b429', '#46b67c']

export const PRESET_COLORS: { name: string; model: ColorModel }[] = [
  { name: 'أحمر', model: colorFromRgb(205, 35, 40) },
  { name: 'أخضر', model: colorFromRgb(40, 165, 75) },
  { name: 'أزرق', model: colorFromRgb(35, 90, 205) },
  { name: 'برتقالي', model: colorFromRgb(240, 120, 30) },
  { name: 'أصفر', model: colorFromRgb(230, 205, 40) },
  { name: 'فوشيا', model: colorFromRgb(225, 45, 140) },
]

export interface Settings {
  players: string[]
  kind: GameKind
  doubleOut: boolean
  mode: ThrowMode
  color: ColorModel
  /** Real size of the thrown object, for depth */
  objectCm: number
  screenInches: number
  muted: boolean
}

export const loadSettings = (): Settings => ({
  players: ['زياد', 'عبد الله'],
  kind: '301',
  doubleOut: false,
  mode: 'flick',
  color: PRESET_COLORS[0].model,
  objectCm: 6.5,
  screenInches: 15.6,
  muted: false,
  ...load<Partial<Settings>>('settings', {}),
})

/** Red and green objects vanish against a red and green board when a camera watches the screen. */
export function clashesWithBoard(c: ColorModel) {
  return [PRESET_COLORS[0], PRESET_COLORS[1], PRESET_COLORS[5]].some(
    ({ model }) => model.cb * c.cb + model.cr * c.cr > Math.cos((32 * Math.PI) / 180),
  )
}
