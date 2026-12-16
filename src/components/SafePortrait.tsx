import type { Gender } from '../types/radar';
import type { AvatarPhotoInput } from '../utils/userAvatarLogic';
import { UserAvatar } from './UserAvatar';

interface SafePortraitProps {
  src?: string | null;
  photos?: readonly AvatarPhotoInput[] | null;
  avatarId?: string | null;
  gender?: Gender | string | null;
  fallbackSrc?: string | null;
  alt: string;
  /** Kept for backwards compatibility with existing callers; UserAvatar always renders a clean SVG fallback instead of raw text/initials. */
  initials?: string;
  objectPosition?: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'sync' | 'async';
  fetchPriority?: 'high' | 'low' | 'auto';
}

export function SafePortrait({
  src,
  photos,
  avatarId,
  gender,
  fallbackSrc,
  alt,
  objectPosition = 'center 20%',
  className = 'w-full h-full object-cover',
  loading,
  decoding = 'async',
  fetchPriority,
}: SafePortraitProps) {
  return (
    <UserAvatar
      src={src}
      photos={photos}
      avatarId={avatarId}
      gender={gender}
      fallbackSrc={fallbackSrc}
      alt={alt}
      objectPosition={objectPosition}
      className={className}
      loading={loading}
      decoding={decoding}
      fetchPriority={fetchPriority}
    />
  );
}
