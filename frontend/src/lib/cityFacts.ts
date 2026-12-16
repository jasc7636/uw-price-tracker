import type { City, Item } from '../api/types'

export type Region = 'Europe' | 'Africa & Middle East' | 'Asia & Oceania' | 'Americas'

export interface CityFacts {
  longitude: number
  latitude: number
  region: Region
  /** The one good the city always sells cheaply (README.md, "About Uncharted Waters"). */
  specialty: Item
}

const city = (region: Region, latitude: number, longitude: number, specialty: Item): CityFacts => ({ region, latitude, longitude, specialty })

/** Where each city is in the real world, and what the game fixes about it. A name that isn't one city stands for its main port of the time. */
export const CITY_FACTS: Record<City, CityFacts> = {
  Stockholm: city('Europe', 59.33, 18.07, 'Carpets'),
  Copenhagen: city('Europe', 55.68, 12.57, 'Pearls'),
  Hamburg: city('Europe', 53.55, 9.99, 'Porcelain'),
  Amsterdam: city('Europe', 52.37, 4.9, 'Cloth'),
  London: city('Europe', 51.51, -0.13, 'Firearms'),
  Nantes: city('Europe', 47.22, -1.55, 'Alcohol'),
  Marseille: city('Europe', 43.3, 5.37, 'Firearms'),
  Lisbon: city('Europe', 38.72, -9.14, 'Medicine'),
  Seville: city('Europe', 37.39, -5.98, 'Tobacco'),
  Venice: city('Europe', 45.44, 12.32, 'Porcelain'),
  Athens: city('Europe', 37.98, 23.73, 'Paper'),
  Istanbul: city('Europe', 41.01, 28.98, 'Dye'),

  'Las Palmas': city('Africa & Middle East', 28.12, -15.43, 'Fish'),
  // São Jorge da Mina (Elmina) on the Gold Coast: the game lists it among the African cities.
  'St. George’s': city('Africa & Middle East', 5.08, -1.35, 'Diamonds'),
  Tunis: city('Africa & Middle East', 36.81, 10.18, 'Peanuts'),
  Alexandria: city('Africa & Middle East', 31.2, 29.92, 'Medicine'),
  Luanda: city('Africa & Middle East', -8.84, 13.23, 'Tin'),
  'Cape Town': city('Africa & Middle East', -33.92, 18.42, 'Gold'),
  // The Island of Mozambique.
  Mozambique: city('Africa & Middle East', -15.03, 40.73, 'Agate'),
  Basrah: city('Africa & Middle East', 30.51, 47.78, 'Carpets'),
  Aden: city('Africa & Middle East', 12.79, 45.02, 'Pearls'),

  Kolkata: city('Asia & Oceania', 22.57, 88.36, 'Agate'),
  Calicut: city('Asia & Oceania', 11.25, 75.78, 'Diamonds'),
  // Colombo.
  Ceylon: city('Asia & Oceania', 6.93, 79.85, 'Tea Leaves'),
  Malacca: city('Asia & Oceania', 2.19, 102.25, 'Bananas'),
  Brunei: city('Asia & Oceania', 4.89, 114.94, 'Fish'),
  Manila: city('Asia & Oceania', 14.6, 120.98, 'Gold'),
  Quanzhou: city('Asia & Oceania', 24.87, 118.68, 'Cloth'),
  Hangzhou: city('Asia & Oceania', 30.25, 120.17, 'Paper'),
  // Tokyo.
  Edo: city('Asia & Oceania', 35.68, 139.77, 'Alcohol'),
  Darwin: city('Asia & Oceania', -12.46, 130.84, 'Tea Leaves'),
  Pinjarra: city('Asia & Oceania', -32.63, 115.87, 'Meat'),

  Boston: city('Americas', 42.36, -71.06, 'Leather'),
  Nassau: city('Americas', 25.05, -77.35, 'Tin'),
  // Kingston.
  Jamaica: city('Americas', 17.97, -76.79, 'Tobacco'),
  'Santo Domingo': city('Americas', 18.47, -69.89, 'Peanuts'),
  'Panama City': city('Americas', 8.98, -79.52, 'Bananas'),
  Cayenne: city('Americas', 4.92, -52.31, 'Dye'),
  'Rio de Janeiro': city('Americas', -22.91, -43.17, 'Leather'),
  'Buenos Aires': city('Americas', -34.6, -58.38, 'Meat'),
}

/** In the order the map offers them. */
export const REGIONS: Region[] = ['Europe', 'Africa & Middle East', 'Asia & Oceania', 'Americas']
