import { useEffect, useState } from 'react';
import { User } from 'lucide-react';

interface SafePortraitProps {
  src?: string;
  fallbackSrc?: string;
  alt: string;
  initials?: string;
  objectPosition?: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'sync' | 'async';
  fetchPriority?: 'high' | 'low' | 'auto';
}

export function SafePortrait({
  src,
  fallbackSrc,
  alt,
  initials,
  objectPosition = 'center 20%',
  className = 'w-full h-full object-cover',
  loading,
  decoding = 'async',
  fetchPriority,
}: SafePortraitProps) {
  const [failed, setFailed] = useState(false);
  const [fallbackFailed, setFallbackFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    setFallbackFailed(false);
  }, [src, fallbackSrc]);

  if (!src || failed) {
    if (fallbackSrc && !fallbackFailed && fallbackSrc !== src) {
      return (
        <img
          src={fallbackSrc}
          alt={alt}
          loading={loading}
          decoding={decoding}
          fetchPriority={fetchPriority}
          style={{ objectPosition }}
          onError={() => setFallbackFailed(true)}
          className={className}
        />
      );
    }

    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#232834] via-[#1A1D24] to-[#12151C] text-[#94A3B8] ${className}`}
      >
        {initials ? (
          <span className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">{initials}</span>
        ) : (
          <User className="w-8 h-8 text-[#94A3B8]" strokeWidth={2} aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      decoding={decoding}
      fetchPriority={fetchPriority}
      referrerPolicy="no-referrer"
      style={{ objectPosition }}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
