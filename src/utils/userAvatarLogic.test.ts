import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ABSTRACT_AVATARS,
  FEMALE_SILHOUETTE_AVATAR,
  MALE_SILHOUETTE_AVATAR,
  NEUTRAL_SILHOUETTE_AVATAR,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
} from '../services/complianceService';
import {
  buildPhotoUploaderSlots,
  normalizeAvatarGender,
  resolveDefaultAvatarOption,
  resolveUserAvatarVisual,
} from './userAvatarLogic';

describe('UserAvatar Pure Resolution Logic', () => {
  it('normalizes Turkish and English gender strings to built-in default silhouette avatars', () => {
    assert.equal(normalizeAvatarGender('female'), 'female');
    assert.equal(normalizeAvatarGender('Kadın'), 'female');
    assert.equal(normalizeAvatarGender('kadin'), 'female');
    assert.equal(normalizeAvatarGender('male'), 'male');
    assert.equal(normalizeAvatarGender('Erkek'), 'male');
    assert.equal(normalizeAvatarGender('prefer_not_to_say'), 'prefer_not_to_say');
    assert.equal(normalizeAvatarGender(null), 'prefer_not_to_say');

    assert.equal(getDefaultAvatarForGender('Kadın').id, FEMALE_SILHOUETTE_AVATAR.id);
    assert.equal(getDefaultAvatarForGender('Erkek').id, MALE_SILHOUETTE_AVATAR.id);
    assert.equal(getDefaultAvatarForGender(undefined).id, NEUTRAL_SILHOUETTE_AVATAR.id);
  });

  it('prefers explicit avatarId over gender default when falling back', () => {
    const neonWave = ABSTRACT_AVATARS.find((a) => a.id === 'avatar_neon_wave');
    assert.ok(neonWave);

    const resolved = resolveDefaultAvatarOption({
      avatarId: neonWave.id,
      gender: 'female',
    });
    assert.equal(resolved.id, neonWave.id);
  });

  it('returns built-in gender default SVG avatar when src and photos are empty or invalid', () => {
    const femaleRes = resolveUserAvatarVisual({
      src: null,
      photos: [],
      gender: 'female',
    });
    assert.equal(femaleRes.kind, 'preset');
    assert.equal(femaleRes.src, FEMALE_SILHOUETTE_AVATAR.src);

    const maleRes = resolveUserAvatarVisual({
      src: 'blob:https://karsilas.vercel.app/dead-blob',
      photos: [''],
      gender: 'Erkek',
    });
    assert.equal(maleRes.kind, 'preset');
    assert.equal(maleRes.src, MALE_SILHOUETTE_AVATAR.src);

    const neutralRes = resolveUserAvatarVisual({
      src: '',
      gender: undefined,
    });
    assert.equal(neutralRes.kind, 'preset');
    assert.equal(neutralRes.src, NEUTRAL_SILHOUETTE_AVATAR.src);
  });

  it('falls back cleanly to avatarId or gender SVG silhouette when imgError is true', () => {
    const compass = ABSTRACT_AVATARS.find((a) => a.id === 'avatar_night_compass');
    assert.ok(compass);

    const brokenWithAvatarId = resolveUserAvatarVisual({
      src: 'https://cdn.example.com/broken-avatar.jpg',
      avatarId: compass.id,
      gender: 'male',
      imgError: true,
    });
    assert.equal(brokenWithAvatarId.kind, 'preset');
    assert.equal(brokenWithAvatarId.src, compass.src);

    const brokenWithGenderOnly = resolveUserAvatarVisual({
      src: 'https://cdn.example.com/broken-avatar.jpg',
      gender: 'Kadın',
      imgError: true,
    });
    assert.equal(brokenWithGenderOnly.kind, 'preset');
    assert.equal(brokenWithGenderOnly.src, FEMALE_SILHOUETTE_AVATAR.src);
  });

  it('resolves valid remote photos and preset tokens accurately', () => {
    const validPhoto = resolveUserAvatarVisual({
      src: 'https://cdn.example.com/u1/photo.jpg',
      gender: 'male',
      imgError: false,
    });
    assert.equal(validPhoto.kind, 'photo');
    assert.equal(validPhoto.src, 'https://cdn.example.com/u1/photo.jpg');
    assert.equal(validPhoto.fallbackAvatar.id, MALE_SILHOUETTE_AVATAR.id);

    const fromPhotosArray = resolveUserAvatarVisual({
      src: null,
      photos: [{ src: 'https://cdn.example.com/u2/p1.jpg' }],
      gender: 'female',
    });
    assert.equal(fromPhotosArray.kind, 'photo');
    assert.equal(fromPhotosArray.src, 'https://cdn.example.com/u2/p1.jpg');

    const fromPresetToken = resolveUserAvatarVisual({
      src: formatPresetAvatarValue('avatar_aura_ring'),
      gender: 'male',
    });
    assert.equal(fromPresetToken.kind, 'preset');
    assert.equal(fromPresetToken.presetAvatar?.id, 'avatar_aura_ring');
  });
});

describe('Edit Profile 3-Slot Photo Grid Layout', () => {
  it('displays selected avatar inside Slot 1 with Ana Görsel badge and puts real photos in Slots 2 & 3', () => {
    const aura = ABSTRACT_AVATARS.find((a) => a.id === 'avatar_aura_ring');
    assert.ok(aura);

    const photos = [
      { id: 'p1', src: 'https://cdn.example.com/1.jpg' },
      { id: 'p2', src: 'https://cdn.example.com/2.jpg' },
    ];

    const slots = buildPhotoUploaderSlots({
      photos,
      presetAvatarActive: true,
      selectedAvatar: aura,
    });

    assert.equal(slots.length, 3);
    assert.equal(slots[0].kind, 'avatar');
    if (slots[0].kind === 'avatar') {
      assert.equal(slots[0].avatar.id, aura.id);
      assert.equal(slots[0].badgeLabel, 'Ana Görsel');
      assert.equal(slots[0].isPrimary, true);
    }

    assert.equal(slots[1].kind, 'photo');
    if (slots[1].kind === 'photo') {
      assert.equal(slots[1].photo.id, 'p1');
      assert.equal(slots[1].photoIndex, 0);
      assert.equal(slots[1].isPrimary, false);
    }

    assert.equal(slots[2].kind, 'photo');
    if (slots[2].kind === 'photo') {
      assert.equal(slots[2].photo.id, 'p2');
      assert.equal(slots[2].photoIndex, 1);
      assert.equal(slots[2].isPrimary, false);
    }
  });

  it('displays default avatar in Slot 1 and empty Foto 2 / Foto 3 slots when user has 0 photos', () => {
    const slots = buildPhotoUploaderSlots({
      photos: [],
      presetAvatarActive: true,
      selectedAvatar: FEMALE_SILHOUETTE_AVATAR,
    });

    assert.equal(slots[0].kind, 'avatar');
    assert.equal(slots[1].kind, 'empty');
    if (slots[1].kind === 'empty') {
      assert.equal(slots[1].emptyLabel, 'Foto 2');
    }
    assert.equal(slots[2].kind, 'empty');
    if (slots[2].kind === 'empty') {
      assert.equal(slots[2].emptyLabel, 'Foto 3');
    }
  });

  it('places real primary photo in Slot 1 with Ana Görsel badge once promoted', () => {
    const photos = [
      { id: 'p2', src: 'https://cdn.example.com/2.jpg' },
      { id: 'p1', src: 'https://cdn.example.com/1.jpg' },
    ];

    const slots = buildPhotoUploaderSlots({
      photos,
      presetAvatarActive: false,
      selectedAvatar: null,
    });

    assert.equal(slots[0].kind, 'photo');
    if (slots[0].kind === 'photo') {
      assert.equal(slots[0].photo.id, 'p2');
      assert.equal(slots[0].isPrimary, true);
      assert.equal(slots[0].badgeLabel, 'Ana Görsel');
    }
    assert.equal(slots[1].kind, 'photo');
    if (slots[1].kind === 'photo') {
      assert.equal(slots[1].photo.id, 'p1');
      assert.equal(slots[1].isPrimary, false);
    }
    assert.equal(slots[2].kind, 'empty');
    if (slots[2].kind === 'empty') {
      assert.equal(slots[2].emptyLabel, 'Foto 3');
    }
  });
});
