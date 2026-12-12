import type { BlindZone, CurrentUserProfile, NearbyProfileRecord } from '../types/radar';

export const PORTRAIT_ASSETS = {
  selin: '/src/assets/images/portrait_selin_cafe_1796993993957.jpg',
  kerem: '/src/assets/images/portrait_kerem_cowork_1796993994542.jpg',
  elif: '/src/assets/images/portrait_elif_venue_1796993999421.jpg',
  mert: '/src/assets/images/portrait_mert_street_1796993996897.jpg',
  zeynep: '/src/assets/images/portrait_zeynep_gallery_1796993995807.jpg',
  can: '/src/assets/images/portrait_can_lounge_1796993999420.jpg',
} as const;

export const DEMO_USER_ID = 'user_current_ruzgar';

export function createInitialUserProfile(autostart = false): CurrentUserProfile {
  return {
    id: DEMO_USER_ID,
    firstName: autostart ? 'Rüzgar' : '',
    lastInitial: '',
    age: autostart ? 26 : 26,
    occupation: autostart ? 'Ürün Tasarımcısı' : '',
    photos: autostart
      ? [
          {
            id: 'user_photo_1',
            src: PORTRAIT_ASSETS.mert,
            alt: 'Rüzgar profil görseli',
            objectPosition: 'center 20%',
          },
        ]
      : [],
    intent: 'coffee',
    liveNote: autostart ? 'Cam kenarında kısa bir kahve molasındayım' : '',
    isVerified: autostart,
    verifiedAt: autostart ? Date.now() - 1000 * 60 * 15 : undefined,
    onboardingCompleted: autostart,
    locationPermissionGranted: autostart,
  };
}

export function createDemoBlindZones(): BlindZone[] {
  return [
    {
      id: 'bz_home',
      label: 'Ev (Moda)',
      category: 'home',
      radiusMeters: 150,
      enabled: true,
      simulatedInside: false,
    },
    {
      id: 'bz_work',
      label: 'Ofis (Levent)',
      category: 'work',
      radiusMeters: 150,
      enabled: true,
      simulatedInside: false,
    },
  ];
}

export function createInitialDemoProfiles(now = Date.now()): NearbyProfileRecord[] {
  return [
    {
      id: 'demo_selin',
      firstName: 'Defne_m',
      lastInitial: '',
      age: 26,
      occupation: 'Mimar',
      photos: [
        {
          id: 'selin_1',
          src: PORTRAIT_ASSETS.selin,
          alt: 'Defne_m kafede pencere kenarında kahve içerken',
          objectPosition: 'center 22%',
        },
        {
          id: 'selin_2',
          src: PORTRAIT_ASSETS.selin,
          alt: 'Defne_m yakın plan',
          objectPosition: 'center 14%',
          caption: 'V60 demleme notları ve kısa bir mola',
        },
      ],
      intent: 'coffee',
      liveNote: 'Cam kenarında filtre kahve molasındayım, 30 dk buralardayım.',
      isVerified: true,
      verifiedAt: now - 1000 * 60 * 60 * 48,
      status: 'active',
      serverDistanceMeters: 35,
      areaLabel: 'Moda',
      sessionExpiresAt: now + (24 * 60 + 45) * 1000,
      willMutualMatch: true,
      icebreakers: [
        'Selam Defne_m, filtre kahven nasıl? Ben de buralardayım.',
        'Merhaba! Kısa bir kahve molasına eşlik edebilir miyim?',
      ],
      demoIncomingReply:
        'Selam! Çok iyi denk geldik, V60 harika çıktı. İstersen cam kenarındaki masaya uğrayabilirsin.',
      behavioral: {
        accountAgeDays: 42,
        sameSpotWaveStreak: 1,
      },
      uniqueReporterIds: [],
      reports: [],
    },
    {
      id: 'demo_kerem',
      firstName: 'Kuzey',
      lastInitial: '',
      age: 29,
      occupation: 'Yazılım Mühendisi',
      photos: [
        {
          id: 'kerem_1',
          src: PORTRAIT_ASSETS.kerem,
          alt: 'Kuzey çalışma kafesinde defteriyle otururken',
          objectPosition: 'center 20%',
        },
        {
          id: 'kerem_2',
          src: PORTRAIT_ASSETS.kerem,
          alt: 'Kuzey yakın plan',
          objectPosition: 'center 12%',
          caption: 'Öğleden sonra sprint notları',
        },
      ],
      intent: 'cowork',
      liveNote: 'Ürünü yayına alıyoruz, yan masada sessiz odaklanacak biri varsa selam.',
      isVerified: true,
      verifiedAt: now - 1000 * 60 * 60 * 72,
      status: 'active',
      serverDistanceMeters: 48,
      areaLabel: 'Karaköy',
      sessionExpiresAt: now + (27 * 60 + 20) * 1000,
      willMutualMatch: true,
      icebreakers: [
        'Kolay gelsin Kuzey! Ne üzerine çalışıyorsun bugün?',
        'Selam, benim de 1 saatlik odaklanmam var. Birlikte çalışalım mı?',
      ],
      demoIncomingReply:
        'Çok teşekkürler! Yeni bir mobil arayüz üstünde çalışıyorum, mola verince kısa bir kahve iyi gider.',
      behavioral: {
        accountAgeDays: 68,
        sameSpotWaveStreak: 2,
      },
      uniqueReporterIds: [],
      reports: [],
    },
    {
      id: 'demo_can',
      firstName: 'Bora',
      lastInitial: '',
      age: 28,
      photos: [
        {
          id: 'can_1',
          src: PORTRAIT_ASSETS.can,
          alt: 'Bora akşam mekanında',
          objectPosition: 'center 18%',
        },
        {
          id: 'can_2',
          src: PORTRAIT_ASSETS.can,
          alt: 'Bora yakın plan',
          objectPosition: 'center 10%',
          caption: 'Akşam programı',
        },
      ],
      intent: 'event',
      liveNote: 'Akşam için iyi bir yer buldum, katılmak isteyen varsa yazsın.',
      isVerified: true,
      verifiedAt: now - 1000 * 60 * 60 * 24 * 2,
      status: 'active',
      serverDistanceMeters: 110,
      areaLabel: 'Beşiktaş',
      sessionExpiresAt: now + (21 * 60 + 12) * 1000,
      willMutualMatch: true,
      icebreakers: [
        'Selam Bora, hangi etkinlikten bahsediyorsun?',
        'Merhaba, bu çevrede canlı müzik mi var?',
      ],
      demoIncomingReply:
        'Selam, hemen gel bizim kulüp mekan çok iyi, lokasyon atayım Telegram üzerinden konuşalım girişte küçük bir ücret var.',
      behavioral: {
        accountAgeDays: 2,
        sameSpotWaveStreak: 9,
        venueTrapDemoEnabled: true,
      },
      // Pre-seeded with 2 unique verified reports so a single +1 report demonstrates 3/3 auto-suspend immediately
      uniqueReporterIds: ['verified_peer_101', 'verified_peer_204'],
      reports: [
        {
          id: 'rep_seed_1',
          reporterId: 'verified_peer_101',
          category: 'venue_trap_suspicion',
          createdAt: now - 1000 * 60 * 45,
        },
        {
          id: 'rep_seed_2',
          reporterId: 'verified_peer_204',
          category: 'commercial_marketing',
          createdAt: now - 1000 * 60 * 18,
        },
      ],
    },
    {
      id: 'demo_elif',
      firstName: 'Ece_k',
      lastInitial: '',
      age: 25,
      occupation: 'Müzisyen',
      photos: [
        {
          id: 'elif_1',
          src: PORTRAIT_ASSETS.elif,
          alt: 'Ece_k akustik müzik bahçesinde kahve tutarken',
          objectPosition: 'center 20%',
        },
        {
          id: 'elif_2',
          src: PORTRAIT_ASSETS.elif,
          alt: 'Ece_k yakın plan',
          objectPosition: 'center 12%',
          caption: 'Akustik akşam öncesi',
        },
      ],
      intent: 'event',
      liveNote: 'Akustik set başlamadan önce bahçede biraz hava alıyorum.',
      isVerified: true,
      verifiedAt: now - 1000 * 60 * 60 * 96,
      status: 'active',
      serverDistanceMeters: 42,
      areaLabel: 'Caddebostan',
      sessionExpiresAt: now + (18 * 60 + 50) * 1000,
      willMutualMatch: false,
      icebreakers: [
        'Selam Ece_k, sahneye kim çıkıyor bu akşam?',
        'Merhaba, bahçedeki atmosfer harika görünüyor!',
      ],
      behavioral: {
        accountAgeDays: 55,
        sameSpotWaveStreak: 1,
      },
      uniqueReporterIds: [],
      reports: [],
    },
    {
      id: 'demo_zeynep',
      firstName: 'Mira',
      lastInitial: '',
      age: 27,
      occupation: 'Sanat Tarihçisi',
      photos: [
        {
          id: 'zeynep_1',
          src: PORTRAIT_ASSETS.zeynep,
          alt: 'Mira sanat kitabevinde gülümserken',
          objectPosition: 'center 18%',
        },
        {
          id: 'zeynep_2',
          src: PORTRAIT_ASSETS.zeynep,
          alt: 'Mira yakın plan',
          objectPosition: 'center 10%',
          caption: 'Hafta sonu sergi turu',
        },
      ],
      intent: 'social',
      liveNote: 'Sergi çıkışında kitapçıya uğradım, samimi bir sosyalleşmeye açığım.',
      isVerified: true,
      verifiedAt: now - 1000 * 60 * 60 * 120,
      status: 'active',
      serverDistanceMeters: 135,
      areaLabel: 'Cihangir',
      sessionExpiresAt: now + (19 * 60 + 8) * 1000,
      willMutualMatch: false,
      icebreakers: [
        'Selam Mira, sergiyi nasıl buldun?',
        'Merhaba! Elindeki kitap dikkatimi çekti, önerir misin?',
      ],
      behavioral: {
        accountAgeDays: 90,
        sameSpotWaveStreak: 0,
      },
      uniqueReporterIds: [],
      reports: [],
    },
    {
      id: 'demo_mert',
      firstName: 'Deniz_s',
      lastInitial: '',
      age: 31,
      photos: [
        {
          id: 'mert_1',
          src: PORTRAIT_ASSETS.mert,
          alt: 'Deniz_s Karaköy sokak kafesinde çay içerken',
          objectPosition: 'center 20%',
        },
        {
          id: 'mert_2',
          src: PORTRAIT_ASSETS.mert,
          alt: 'Deniz_s yakın plan',
          objectPosition: 'center 12%',
          caption: 'Altın saatlerde çay molası',
        },
      ],
      intent: 'coffee',
      liveNote: 'Karaköy tarafında kısa bir çay molasındayım, sohbete açığım.',
      isVerified: false,
      verifiedAt: 0,
      status: 'active',
      serverDistanceMeters: 240,
      areaLabel: 'Karaköy',
      sessionExpiresAt: now + (26 * 60 + 15) * 1000,
      willMutualMatch: false,
      icebreakers: [
        'Afiyet olsun Deniz_s! Oralarda en iyi kahve/çay nerede?',
        'Selam, güneş batmadan kısa bir mola iyi fikirmiş.',
      ],
      behavioral: {
        accountAgeDays: 112,
        sameSpotWaveStreak: 1,
      },
      uniqueReporterIds: [],
      reports: [],
    },
  ];
}
