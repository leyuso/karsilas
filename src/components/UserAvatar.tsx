import { useEffect, useState } from 'react';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import type { Gender } from '../types/radar';
import {
  extractFirstPhotoSrc,
  resolveUserAvatarVisual,
  type AvatarPhotoInput,
} from '../utils/userAvatarLogic';

export interface UserAvatarProps {
  src?: string | null;
  photos?: readonly AvatarPhotoInput[] | null;
  avatarId?: string | null;
  gender?: Gender | string | null;
  fallbackSrc?: string | null;
  alt: string;
  objectPosition?: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'sync' | 'async';
  fetchPriority?: 'high' | 'low' | 'auto';
  'data-testid'?: string;
}

function InlineFallbackAvatarSvg({
  gender,
  alt,
  className,
  testId,
}: {
  gender: Gender;
  alt: string;
  className: string;
  testId?: string;
}) {
  const palette =
    gender === 'male'
      ? { bg: '#0A1320', frame: '#10B981', head: '#00E5FF', shoulders: '#F8FAFC' }
      : gender === 'female'
        ? { bg: '#160B1E', frame: '#EC4899', head: '#F472B6', shoulders: '#FDF2F8' }
        : { bg: '#0E0D1D', frame: '#8B5CF6', head: '#A78BFA', shoulders: '#E2E8F0' };

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 240 240"
      role="img"
      aria-label={alt}
      data-testid={testId}
      className={className}
    >
      <rect width="240" height="240" fill={palette.bg} />
      <rect
        x="48"
        y="48"
        width="144"
        height="144"
        rx="36"
        fill={palette.frame}
        fillOpacity="0.16"
        stroke={palette.frame}
        strokeWidth="4"
      />
      <circle cx="120" cy="98" r="24" fill={palette.head} />
      <path
        d="M76 168 C84 136, 156 136, 164 168"
        fill="none"
        stroke={palette.shoulders}
        strokeWidth="10"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Unified, bulletproof avatar & profile photo renderer used across the entire app.
 * - Resolves valid uploaded photos and built-in preset avatars.
 * - Never renders a broken image icon, blank black box, or raw alt text inside an avatar frame.
 * - Automatically falls back to the user's `avatarId` or gender-matched built-in SVG silhouette
 *   whenever no valid photo exists or the underlying `<img>` fails to load (`onError`).
 */
export function UserAvatar({
  src,
  photos,
  avatarId,
  gender,
  fallbackSrc,
  alt,
  objectPosition = 'center 20%',
  className = 'w-full h-full object-cover',
  loading = 'lazy',
  decoding = 'async',
  fetchPriority,
  'data-testid': testId,
}: UserAvatarProps) {
  const firstPhotoSrc = extractFirstPhotoSrc(photos);
  const [imgError, setImgError] = useState(false);
  const [presetImgError, setPresetImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
    setPresetImgError(false);
  }, [src, firstPhotoSrc, avatarId, gender, fallbackSrc]);

  const visual = resolveUserAvatarVisual({
    src,
    photos,
    avatarId,
    gender,
    fallbackSrc,
    imgError,
    resolveUrl: resolveAvatarUrl,
  });

  if (visual.kind === 'preset') {
    if (presetImgError) {
      return (
        <InlineFallbackAvatarSvg
          gender={visual.normalizedGender}
          alt={alt}
          className={className}
          testId={testId}
        />
      );
    }

    return (
      <img
        src={visual.src}
        alt=""
        aria-label={alt}
        data-testid={testId}
        data-avatar-kind="preset"
        loading={loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
        draggable={false}
        style={{ objectPosition: 'center center' }}
        onError={() => setPresetImgError(true)}
        className={className}
      />
    );
  }

  return (
    <img
      src={visual.src}
      alt=""
      aria-label={alt}
      data-testid={testId}
      data-avatar-kind="photo"
      loading={loading}
      decoding={decoding}
      fetchPriority={fetchPriority}
      referrerPolicy="no-referrer"
      draggable={false}
      style={{ objectPosition }}
      onError={() => setImgError(true)}
      className={className}
    />
  );
}
