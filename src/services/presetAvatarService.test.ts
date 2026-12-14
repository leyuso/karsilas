import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ABSTRACT_AVATARS,
  findPresetAvatar,
  formatPresetAvatarValue,
  isPresetAvatarValue,
} from './complianceService';
import { resolveAvatarUrl, resolveUploadedPhotoUrl } from './avatarUrlService';
import {
  mapNearbyUsersRpcRows,
  parseNearbyProfilesRpcData,
  sanitizeProfilePhotoUrls,
} from './radarDiscoveryService';

describe('Preset Avatar Resolution & Persistence', () => {
  it('formats and resolves every built-in preset avatar by token, id, and canonical SVG URI', () => {
    for (const preset of ABSTRACT_AVATARS) {
      const token = formatPresetAvatarValue(preset.id);
      assert.equal(token, `preset:${preset.id}`);
      assert.equal(isPresetAvatarValue(token), true);
      assert.equal(isPresetAvatarValue(preset.id), true);
      assert.equal(isPresetAvatarValue(preset.src), true);

      assert.equal(findPresetAvatar(token)?.id, preset.id);
      assert.equal(findPresetAvatar(preset.id)?.id, preset.id);
      assert.equal(findPresetAvatar(preset.src)?.id, preset.id);
      assert.equal(resolveAvatarUrl(token), preset.src);
    }
  });

  it('rejects arbitrary blob/data URLs and unknown preset tokens', () => {
    assert.equal(findPresetAvatar('blob:https://karsilas.vercel.app/123'), null);
    assert.equal(findPresetAvatar('data:image/png;base64,AAAA'), null);
    assert.equal(findPresetAvatar('preset:unknown_id'), null);

    assert.equal(resolveAvatarUrl('blob:https://karsilas.vercel.app/123'), null);
    assert.equal(resolveAvatarUrl('data:image/png;base64,AAAA'), null);
    assert.equal(resolveAvatarUrl('preset:unknown_id'), null);
  });

  it('keeps preset avatar tokens out of uploaded photo arrays while preserving real uploaded URLs', () => {
    const presetToken = formatPresetAvatarValue('avatar_silhouette_female');
    const uploadedUrl =
      'https://example.supabase.co/storage/v1/object/public/avatars/user-1/photo-1.jpg';

    assert.equal(resolveUploadedPhotoUrl(presetToken), null);
    assert.equal(resolveUploadedPhotoUrl(ABSTRACT_AVATARS[0].src), null);

    const onlyPreset = sanitizeProfilePhotoUrls([], presetToken, 3);
    assert.deepEqual(onlyPreset, []);

    const mixed = sanitizeProfilePhotoUrls([presetToken, uploadedUrl], presetToken, 3);
    assert.equal(mixed.length, 1);
    assert.ok(mixed[0].includes('/storage/v1/object/public/avatars/user-1/photo-1.jpg'));
  });

  it('renders a nearby peer saved preset avatar when photos array is empty', () => {
    const femalePreset = ABSTRACT_AVATARS.find((a) => a.id === 'avatar_silhouette_female');
    assert.ok(femalePreset);

    const rows = mapNearbyUsersRpcRows(
      [
        {
          id: 'peer-1',
          full_name: 'Deniz',
          age: 26,
          gender: 'male',
          profession: 'Mimar',
          category: 'coffee',
          status_note: 'Kahve içiyorum',
          avatar_url: formatPresetAvatarValue('avatar_silhouette_female'),
          photos: [],
          distance_band: 'very_close',
          last_seen: new Date().toISOString(),
        },
      ],
      {}
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].photos[0]?.src, femalePreset.src);
  });

  it('prioritizes an explicitly activated preset avatar even when peer also has uploaded photos', () => {
    const malePreset = ABSTRACT_AVATARS.find((a) => a.id === 'avatar_silhouette_male');
    assert.ok(malePreset);

    const rows = mapNearbyUsersRpcRows(
      [
        {
          id: 'peer-2',
          nickname: 'Kaan',
          category: 'social',
          bio: 'Sahilde yürüyorum',
          avatar_id: 'avatar_silhouette_male',
          avatar_url: formatPresetAvatarValue('avatar_silhouette_male'),
          photos: ['https://example.supabase.co/storage/v1/object/public/avatars/peer-2/pic1.jpg'],
          distance_band: 'very_close',
          last_seen: new Date().toISOString(),
        },
      ],
      {}
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].photos[0]?.src, malePreset.src);
  });

  it('parses get_nearby_profiles JSONB array responses (both direct arrays and JSON strings)', () => {
    const sample = [
      { id: 'u1', nickname: 'Ada', distance_meters: 40 },
      { id: 'u2', nickname: 'Mert', distance_meters: 120 },
    ];
    assert.equal(parseNearbyProfilesRpcData(sample).length, 2);
    assert.equal(parseNearbyProfilesRpcData(JSON.stringify(sample)).length, 2);
    assert.equal(parseNearbyProfilesRpcData(null).length, 0);
    assert.equal(parseNearbyProfilesRpcData('invalid-json').length, 0);
  });
});

