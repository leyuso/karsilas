export const INTRO_ONBOARDING_STORAGE_KEY = 'karsilas_onboarding_done';

export interface IntroSlideItem {
  id: 'proximity' | 'ephemeral' | 'privacy';
  title: string;
  description: string;
}

export const INTRO_ONBOARDING_SLIDES: readonly IntroSlideItem[] = [
  {
    id: 'proximity',
    title: 'Yakınında veya Türkiye Genelinde',
    description:
      'Bulunduğun çevredeki ya da Türkiye genelindeki aktif insanları keşfet, anlık karşılaş ve sosyalleş.',
  },
  {
    id: 'ephemeral',
    title: '10 Dakikalık Anlık Sohbet',
    description:
      'Sadece o ana odaklanan, geri sayımlı ve samimi sohbetlerle yeni insanlarla tanış.',
  },
  {
    id: 'privacy',
    title: 'Güvenli ve Gizli',
    description:
      'Haritasız ve gizlilik odaklı yapısıyla, konumunu haritada göstermeden güvenle sosyalleş.',
  },
] as const;

export function hasCompletedIntroOnboarding(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  searchQuery = ''
): boolean {
  if (searchQuery) {
    try {
      const params = new URLSearchParams(searchQuery);
      if (params.get('autostart') === '1') {
        return true;
      }
    } catch {
      // ignore malformed query strings
    }
  }

  if (!storage) return false;
  try {
    return storage.getItem(INTRO_ONBOARDING_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markIntroOnboardingDone(
  storage: Pick<Storage, 'setItem'> | null | undefined
): void {
  if (!storage) return;
  try {
    storage.setItem(INTRO_ONBOARDING_STORAGE_KEY, 'true');
  } catch {
    // ignore storage quota/privacy restrictions
  }
}

export function getNextIntroSlideIndex(
  currentIndex: number,
  totalSlides: number = INTRO_ONBOARDING_SLIDES.length
): number | null {
  if (totalSlides <= 0) return null;
  if (currentIndex < 0) return 0;
  if (currentIndex >= totalSlides - 1) return null;
  return currentIndex + 1;
}

export function getPrevIntroSlideIndex(currentIndex: number): number {
  return Math.max(0, currentIndex - 1);
}
