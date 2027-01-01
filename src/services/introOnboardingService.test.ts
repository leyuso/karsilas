import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  INTRO_ONBOARDING_SLIDES,
  INTRO_ONBOARDING_STORAGE_KEY,
  getNextIntroSlideIndex,
  getPrevIntroSlideIndex,
  hasCompletedIntroOnboarding,
  markIntroOnboardingDone,
} from './introOnboardingService';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('introOnboardingService — 3-step intro carousel & localStorage state', () => {
  test('exposes the exact 3 Turkish intro slides in order without nickname wording on slide 3', () => {
    assert.equal(INTRO_ONBOARDING_SLIDES.length, 3);
    assert.equal(INTRO_ONBOARDING_SLIDES[0].title, 'Yakınında veya Türkiye Genelinde');
    assert.equal(INTRO_ONBOARDING_SLIDES[1].title, '10 Dakikalık Anlık Sohbet');
    assert.equal(INTRO_ONBOARDING_SLIDES[2].title, 'Güvenli ve Gizli');
    assert.equal(
      INTRO_ONBOARDING_SLIDES[2].description,
      'Haritasız ve gizlilik odaklı yapısıyla, konumunu haritada göstermeden güvenle sosyalleş.'
    );
    assert.equal(
      INTRO_ONBOARDING_SLIDES[2].description.toLocaleLowerCase('tr-TR').includes('takma ad'),
      false
    );
    assert.equal(
      INTRO_ONBOARDING_SLIDES[2].description.toLocaleLowerCase('tr-TR').includes('anonim'),
      false
    );
  });

  test('persists completion flag under karsilas_onboarding_done and supports ?autostart=1', () => {
    const storage = createMemoryStorage();
    assert.equal(hasCompletedIntroOnboarding(storage), false);
    assert.equal(hasCompletedIntroOnboarding(storage, '?autostart=1'), true);

    markIntroOnboardingDone(storage);
    assert.equal(storage.getItem(INTRO_ONBOARDING_STORAGE_KEY), 'true');
    assert.equal(hasCompletedIntroOnboarding(storage), true);
  });

  test('advances slides sequentially and signals completion on the final slide', () => {
    assert.equal(getNextIntroSlideIndex(0, 3), 1);
    assert.equal(getNextIntroSlideIndex(1, 3), 2);
    assert.equal(getNextIntroSlideIndex(2, 3), null);
    assert.equal(getPrevIntroSlideIndex(0), 0);
    assert.equal(getPrevIntroSlideIndex(2), 1);
  });
});
