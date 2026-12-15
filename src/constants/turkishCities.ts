/**
 * Official 81 provinces (iller) of Turkey in Turkish alphabetical order,
 * plus normalization helper for OpenStreetMap Nominatim / user-provided city strings.
 */

export const TURKISH_CITIES = [
  'Adana',
  'Adıyaman',
  'Afyonkarahisar',
  'Ağrı',
  'Aksaray',
  'Amasya',
  'Ankara',
  'Antalya',
  'Ardahan',
  'Artvin',
  'Aydın',
  'Balıkesir',
  'Bartın',
  'Batman',
  'Bayburt',
  'Bilecik',
  'Bingöl',
  'Bitlis',
  'Bolu',
  'Burdur',
  'Bursa',
  'Çanakkale',
  'Çankırı',
  'Çorum',
  'Denizli',
  'Diyarbakır',
  'Düzce',
  'Edirne',
  'Elazığ',
  'Erzincan',
  'Erzurum',
  'Eskişehir',
  'Gaziantep',
  'Giresun',
  'Gümüşhane',
  'Hakkari',
  'Hatay',
  'Iğdır',
  'Isparta',
  'İstanbul',
  'İzmir',
  'Kahramanmaraş',
  'Karabük',
  'Karaman',
  'Kars',
  'Kastamonu',
  'Kayseri',
  'Kırıkkale',
  'Kırklareli',
  'Kırşehir',
  'Kilis',
  'Kocaeli',
  'Konya',
  'Kütahya',
  'Malatya',
  'Manisa',
  'Mardin',
  'Mersin',
  'Muğla',
  'Muş',
  'Nevşehir',
  'Niğde',
  'Ordu',
  'Osmaniye',
  'Rize',
  'Sakarya',
  'Samsun',
  'Siirt',
  'Sinop',
  'Sivas',
  'Şanlıurfa',
  'Şırnak',
  'Tekirdağ',
  'Tokat',
  'Trabzon',
  'Tunceli',
  'Uşak',
  'Van',
  'Yalova',
  'Yozgat',
  'Zonguldak',
] as const;

export type TurkishCity = (typeof TURKISH_CITIES)[number];

function foldTurkishAscii(input: string): string {
  return input
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'c')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const CITY_LOOKUP_BY_FOLDED = new Map<string, TurkishCity>(
  TURKISH_CITIES.map((city) => [foldTurkishAscii(city), city])
);

const CITY_ALIASES: Record<string, TurkishCity> = {
  afyon: 'Afyonkarahisar',
  icel: 'Mersin',
  'k.maras': 'Kahramanmaraş',
  maras: 'Kahramanmaraş',
  urfa: 'Şanlıurfa',
  antep: 'Gaziantep',
  izmit: 'Kocaeli',
  adapazari: 'Sakarya',
  antakya: 'Hatay',
  hakkari: 'Hakkari',
  'hakkarı': 'Hakkari',
};

/**
 * Strips common Turkish/OSM province suffixes (" İli", " Province", " Büyükşehir Belediyesi")
 * and maps ASCII/accent variants to the canonical Turkish province name when matched.
 */
export function normalizeTurkishCityName(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/\s+(Büyükşehir Belediyesi|Buyuksehir Belediyesi|Metropolitan Municipality)$/i, '')
    .replace(/\s+(İli|Ili|ili|Province|Vilayeti|Merkez)$/iu, '')
    .trim();

  if (!cleaned) return null;

  const folded = foldTurkishAscii(cleaned);
  if (
    folded === 'turkiye' ||
    folded === 'turkey' ||
    folded === 'yakin cevre' ||
    folded === 'konum aktif' ||
    folded === 'null'
  ) {
    return null;
  }

  const exact = CITY_LOOKUP_BY_FOLDED.get(folded);
  if (exact) return exact;

  const alias = CITY_ALIASES[folded];
  if (alias) return alias;

  return cleaned;
}
