import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildProfileCardSubtitleRow,
  formatQuotedInstantNote,
  resolveDiscoveryCardPhotos,
  resolveProfileOccupation,
  resolveRadarCardCityLabel,
  resolveRadarCardScopeLocationLabel,
  resolveRadarGenderBadgeMeta,
  stepGalleryPhotoIndex,
} from './radarCardHelpers';

describe('radarCardHelpers — City pill, Scope location badge & Gender icon resolution', () => {
  it('prefers normalized city, falls back to district when city is empty, and hides pill when both are empty/generic', () => {
    assert.equal(resolveRadarCardCityLabel({ city: 'Mersin İli', district: 'Mezitli' }), 'Mersin');
    assert.equal(resolveRadarCardCityLabel({ city: 'istanbul', district: 'Kadıköy' }), 'İstanbul');
    assert.equal(resolveRadarCardCityLabel({ city: '', district: 'Kadıköy' }), 'Kadıköy');
    assert.equal(resolveRadarCardCityLabel({ city: 'Türkiye', district: 'Beşiktaş' }), 'Beşiktaş');
    assert.equal(resolveRadarCardCityLabel({ city: null, district: null }), null);
    assert.equal(resolveRadarCardCityLabel({ city: 'Türkiye', district: '0 m' }), null);
    assert.equal(resolveRadarCardCityLabel({ city: 'NaN', district: 'null' }), null);
  });

  it('resolves dynamic top-right Radar card badge strictly by active scope', () => {
    const full = {
      city: 'Mersin İli',
      district: 'Akdeniz İlçesi',
      neighborhood: 'Gündoğdu Mahallesi',
    };

    // turkey -> city ONLY (never falls back to district or neighborhood)
    assert.equal(resolveRadarCardScopeLocationLabel(full, 'turkey'), 'Mersin');
    assert.equal(
      resolveRadarCardScopeLocationLabel(
        { city: null, district: 'Akdeniz', neighborhood: 'Gündoğdu' },
        'turkey'
      ),
      null
    );
    assert.equal(
      resolveRadarCardScopeLocationLabel(
        { city: 'Türkiye', district: 'Kadıköy', neighborhood: 'Moda' },
        'turkey'
      ),
      null
    );

    // near_5km -> district, fallback city only (never falls back to neighborhood)
    assert.equal(resolveRadarCardScopeLocationLabel(full, 'near_5km'), 'Akdeniz');
    assert.equal(
      resolveRadarCardScopeLocationLabel(
        { city: 'Mersin', district: null, neighborhood: 'Gündoğdu' },
        'near_5km'
      ),
      'Mersin'
    );
    assert.equal(
      resolveRadarCardScopeLocationLabel(
        { city: null, district: null, neighborhood: 'Gündoğdu' },
        'near_5km'
      ),
      null
    );

    // near_500m -> neighborhood, fallback district, fallback city
    assert.equal(resolveRadarCardScopeLocationLabel(full, 'near_500m'), 'Gündoğdu');
    assert.equal(
      resolveRadarCardScopeLocationLabel(
        { city: 'Mersin', district: 'Akdeniz', neighborhood: null },
        'near_500m'
      ),
      'Akdeniz'
    );
    assert.equal(
      resolveRadarCardScopeLocationLabel(
        { city: 'Mersin', district: null, neighborhood: null },
        'near_500m'
      ),
      'Mersin'
    );
    assert.equal(
      resolveRadarCardScopeLocationLabel(
        { city: null, district: null, neighborhood: null },
        'near_500m'
      ),
      null
    );
  });

  it('maps male, female, prefer_not_to_say/other gender strings accurately and omits icon when empty', () => {
    assert.deepEqual(resolveRadarGenderBadgeMeta('male'), { variant: 'male', ariaLabel: 'Erkek' });
    assert.deepEqual(resolveRadarGenderBadgeMeta('Erkek'), { variant: 'male', ariaLabel: 'Erkek' });
    assert.deepEqual(resolveRadarGenderBadgeMeta('m'), { variant: 'male', ariaLabel: 'Erkek' });

    assert.deepEqual(resolveRadarGenderBadgeMeta('female'), { variant: 'female', ariaLabel: 'Kadın' });
    assert.deepEqual(resolveRadarGenderBadgeMeta('Kadın'), { variant: 'female', ariaLabel: 'Kadın' });
    assert.deepEqual(resolveRadarGenderBadgeMeta('kadin'), { variant: 'female', ariaLabel: 'Kadın' });
    assert.deepEqual(resolveRadarGenderBadgeMeta('F'), { variant: 'female', ariaLabel: 'Kadın' });

    assert.deepEqual(resolveRadarGenderBadgeMeta('prefer_not_to_say'), {
      variant: 'pride',
      ariaLabel: 'Belirtmek istemiyorum',
    });
    assert.deepEqual(resolveRadarGenderBadgeMeta('other'), {
      variant: 'pride',
      ariaLabel: 'Belirtmek istemiyorum',
    });
    assert.deepEqual(resolveRadarGenderBadgeMeta('Belirtmek istemiyorum'), {
      variant: 'pride',
      ariaLabel: 'Belirtmek istemiyorum',
    });
    assert.deepEqual(resolveRadarGenderBadgeMeta('non_binary'), {
      variant: 'pride',
      ariaLabel: 'Belirtmek istemiyorum',
    });

    assert.equal(resolveRadarGenderBadgeMeta(''), null);
    assert.equal(resolveRadarGenderBadgeMeta('   '), null);
    assert.equal(resolveRadarGenderBadgeMeta(null), null);
    assert.equal(resolveRadarGenderBadgeMeta(undefined), null);
  });

  it('cycles multi-photo gallery indices cleanly forward and backward across 1st, 2nd, and 3rd photos', () => {
    assert.equal(stepGalleryPhotoIndex(0, 3, 'next'), 1);
    assert.equal(stepGalleryPhotoIndex(1, 3, 'next'), 2);
    assert.equal(stepGalleryPhotoIndex(2, 3, 'next'), 0);

    assert.equal(stepGalleryPhotoIndex(0, 3, 'prev'), 2);
    assert.equal(stepGalleryPhotoIndex(2, 3, 'prev'), 1);
    assert.equal(stepGalleryPhotoIndex(1, 3, 'prev'), 0);

    assert.equal(stepGalleryPhotoIndex(0, 1, 'next'), 0);
    assert.equal(stepGalleryPhotoIndex(0, 1, 'prev'), 0);
    assert.equal(stepGalleryPhotoIndex(0, 0, 'next'), 0);
  });

  it('reads all unique images from profile photos array and falls back to single photo field when empty', () => {
    const multi = resolveDiscoveryCardPhotos({
      id: 'u-1',
      displayName: 'Selin Yılmaz',
      photos: [
        { id: 'p1', src: 'https://cdn.example.com/1.jpg', alt: '1' },
        { id: 'p2', src: 'https://cdn.example.com/2.jpg', alt: '2' },
        { id: 'p2-dup', src: 'https://cdn.example.com/2.jpg', alt: '2' },
        { id: 'p3', src: 'https://cdn.example.com/3.jpg', alt: '3' },
      ],
    });
    assert.equal(multi.length, 3);
    assert.deepEqual(
      multi.map((p) => p.src),
      ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg']
    );

    const fallbackSingle = resolveDiscoveryCardPhotos({
      id: 'u-2',
      displayName: 'Ege',
      photos: [],
      avatarUrl: 'https://cdn.example.com/solo.jpg',
    });
    assert.equal(fallbackSingle.length, 1);
    assert.equal(fallbackSingle[0].src, 'https://cdn.example.com/solo.jpg');
  });

  it('resolves profession/occupation across common fallback keys and omits empty/whitespace values cleanly', () => {
    assert.equal(resolveProfileOccupation({ occupation: '  Mimar  ' }), 'Mimar');
    assert.equal(resolveProfileOccupation({ profession: 'Yazılım Mühendisi' }), 'Yazılım Mühendisi');
    assert.equal(resolveProfileOccupation({ job_title: 'Ürün Tasarımcısı' }), 'Ürün Tasarımcısı');
    assert.equal(resolveProfileOccupation({ jobTitle: 'Grafiker' }), 'Grafiker');
    assert.equal(resolveProfileOccupation({ job: 'Barista' }), 'Barista');
    assert.equal(resolveProfileOccupation({ title: 'Karşılaş Kurucusu' }), 'Karşılaş Kurucusu');

    // Priority: occupation -> profession -> job_title -> jobTitle -> job
    assert.equal(
      resolveProfileOccupation({
        occupation: '   ',
        profession: 'Doktor',
        job_title: 'Fallback',
      }),
      'Doktor'
    );

    // Cleanly returns null for empty, whitespace-only, placeholder, or nullish inputs
    assert.equal(resolveProfileOccupation({ occupation: '', profession: '   ' }), null);
    assert.equal(resolveProfileOccupation({ occupation: 'null', job: 'undefined' }), null);
    assert.equal(resolveProfileOccupation(null), null);
    assert.equal(resolveProfileOccupation(undefined), null);
  });

  it('wraps instant notes in double quotes and builds the inline Row 2 subtitle cleanly', () => {
    assert.equal(formatQuotedInstantNote('Moda sahilde kahve içiyorum!'), '"Moda sahilde kahve içiyorum!"');
    assert.equal(formatQuotedInstantNote('  "Zaten tırnaklı"  '), '"Zaten tırnaklı"');
    assert.equal(formatQuotedInstantNote('“Akıllı tırnak”'), '"Akıllı tırnak"');
    assert.equal(formatQuotedInstantNote('   '), null);
    assert.equal(formatQuotedInstantNote('""'), null);
    assert.equal(formatQuotedInstantNote(null), null);

    // Note + occupation with default unset suffix -> suffix omitted cleanly
    assert.deepEqual(
      buildProfileCardSubtitleRow({
        instantNote: 'Kahveye açığım',
        profile: { occupation: 'Mimar' },
      }),
      {
        quotedNote: '"Kahveye açığım"',
        occupation: 'Mimar',
        suffix: null,
        hasAny: true,
      }
    );

    // Note + occupation + explicit suffix phrase -> suffix included right after profession
    assert.deepEqual(
      buildProfileCardSubtitleRow({
        instantNote: 'Kahveye açığım',
        profile: { job_title: 'Yazılımcı' },
        professionSuffix: 'olarak çalışıyor',
      }),
      {
        quotedNote: '"Kahveye açığım"',
        occupation: 'Yazılımcı',
        suffix: 'olarak çalışıyor',
        hasAny: true,
      }
    );

    // Suffix without profession is omitted cleanly; empty row yields hasAny: false
    assert.deepEqual(
      buildProfileCardSubtitleRow({
        instantNote: '   ',
        profile: { occupation: '' },
        professionSuffix: 'olarak çalışıyor',
      }),
      {
        quotedNote: null,
        occupation: null,
        suffix: null,
        hasAny: false,
      }
    );
  });
});
