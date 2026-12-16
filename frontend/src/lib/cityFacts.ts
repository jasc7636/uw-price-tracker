import type { City, Item } from '../api/types'
import type { Point } from './mapViewport'

export type NameSide = 'right' | 'left' | 'above' | 'below'

export interface CityFacts {
  /** Where the city is on the in-game map, in pixels of the picture the coastline was traced from. */
  position: Point
  /** The side of its marker the city's name is on. mapNames.test.ts checks that no name covers anything. */
  nameSide: NameSide
  /** The one good the city always sells cheaply (README.md, "About Uncharted Waters"). */
  specialty: Item
}

const city = (x: number, y: number, nameSide: NameSide, specialty: Item): CityFacts => ({ position: { x, y }, nameSide, specialty })

/** What the game fixes about each city. The game spreads the cities out, so they aren't where they really are. */
export const CITY_FACTS: Record<City, CityFacts> = {
  Stockholm: city(988, 62, 'right', 'Carpets'),
  Copenhagen: city(862, 125, 'right', 'Pearls'),
  Hamburg: city(790, 220, 'right', 'Porcelain'),
  Amsterdam: city(699, 220, 'above', 'Cloth'),
  London: city(563, 218, 'left', 'Firearms'),
  Nantes: city(634, 322, 'left', 'Alcohol'),
  Marseille: city(724, 410, 'below', 'Firearms'),
  Lisbon: city(450, 468, 'above', 'Medicine'),
  Seville: city(582, 527, 'below', 'Tobacco'),
  Venice: city(889, 407, 'above', 'Porcelain'),
  Athens: city(988, 455, 'right', 'Paper'),
  Istanbul: city(1105, 355, 'right', 'Dye'),

  'Las Palmas': city(431, 762, 'right', 'Fish'),
  'St. George’s': city(398, 907, 'right', 'Diamonds'),
  Tunis: city(717, 689, 'left', 'Peanuts'),
  Alexandria: city(920, 712, 'right', 'Medicine'),
  Luanda: city(655, 1222, 'right', 'Tin'),
  'Cape Town': city(736, 1410, 'right', 'Gold'),
  Mozambique: city(1057, 1099, 'right', 'Agate'),
  Basrah: city(1324, 755, 'right', 'Carpets'),
  Aden: city(1336, 862, 'left', 'Pearls'),

  Kolkata: city(1225, 552, 'left', 'Agate'),
  Calicut: city(1251, 668, 'right', 'Diamonds'),
  Ceylon: city(1452, 856, 'right', 'Tea Leaves'),
  Malacca: city(1379, 1184, 'right', 'Bananas'),
  Brunei: city(1517, 1046, 'above', 'Fish'),
  Manila: city(1552, 591, 'right', 'Gold'),
  Quanzhou: city(1411, 505, 'above', 'Cloth'),
  Hangzhou: city(1546, 323, 'above', 'Paper'),
  Edo: city(1632, 501, 'left', 'Alcohol'),
  Darwin: city(1567, 1350, 'above', 'Tea Leaves'),
  Pinjarra: city(1437, 1398, 'left', 'Meat'),

  Boston: city(266, 161, 'below', 'Leather'),
  Nassau: city(118, 193, 'below', 'Tin'),
  Jamaica: city(125, 343, 'right', 'Tobacco'),
  'Santo Domingo': city(229, 450, 'below', 'Peanuts'),
  'Panama City': city(149, 723, 'below', 'Bananas'),
  Cayenne: city(163, 988, 'right', 'Dye'),
  'Rio de Janeiro': city(213, 1238, 'right', 'Leather'),
  'Buenos Aires': city(78, 1413, 'right', 'Meat'),
}
