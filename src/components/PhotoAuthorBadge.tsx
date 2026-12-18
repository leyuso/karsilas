import { memo } from 'react';
import type { Gender } from '../types/radar';
import type { AvatarPhotoInput } from '../utils/userAvatarLogic';
import { UserAvatar } from './UserAvatar';

export interface PhotoAuthorBadgeProps {
  src?: string | null;
  photos?: readonly AvatarPhotoInput[] | null;
  avatarId?: string | null;
  gender?: Gender | string | null;
  fallbackSrc?: string | null;
  authorName?: string | null;
  size?: 'sm' | 'md';
  positionClass?: string;
}

/**
 * Small circular bottom-right profile avatar badge shown on shared photos/media
 * items to indicate who added the photo, with guaranteed UserAvatar fallback.
 */
export const PhotoAuthorBadge = memo(function PhotoAuthorBadge({
  src,
  photos,
  avatarId,
  gender,
  fallbackSrc,
  authorName,
  size = 'md',
  positionClass = 'bottom-2 right-2',
}: PhotoAuthorBadgeProps) {
  const safeAuthor = authorName?.trim() || 'Kullanıcı';
  const sizeClass = size === 'sm' ? 'w-6 h-6' : 'w-7 h-7';

  return (
    <div
      data-testid="photo-author-badge"
      aria-label={`${safeAuthor} tarafından eklendi`}
      title={safeAuthor}
      className={`pointer-events-none absolute ${positionClass} z-20 ${sizeClass} rounded-full p-[1.5px] bg-white/95 dark:bg-[#0b0d17]/90 ring-1 ring-black/15 dark:ring-white/25 shadow-[0_2px_8px_rgba(0,0,0,0.42)] overflow-hidden`}
    >
      <div className="w-full h-full rounded-full overflow-hidden bg-slate-200 dark:bg-[#161C34]">
        <UserAvatar
          src={src}
          photos={photos}
          avatarId={avatarId}
          gender={gender}
          fallbackSrc={fallbackSrc}
          alt={safeAuthor}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover"
        />
      </div>
    </div>
  );
});
