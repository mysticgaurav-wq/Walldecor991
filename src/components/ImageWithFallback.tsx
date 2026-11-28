import React, { useEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';

interface ImageWithFallbackProps {
  src: string;
  avifSrc?: string;
  webpSrc?: string;
  alt: string;
  className?: string;
  priority?: boolean;
  aspectClassName?: string;
}

export function ImageWithFallback({
  src,
  avifSrc,
  webpSrc,
  alt,
  className = 'w-full h-full object-cover',
  priority = false,
  aspectClassName,
}: ImageWithFallbackProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src]);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#EDE6DB] text-[#6B6358] p-4 text-center ${
          aspectClassName ?? 'w-full h-full'
        }`}
        role="img"
        aria-label={alt}
      >
        <Layers className="w-6 h-6 text-[#8C6D3F] mb-1.5" strokeWidth={1.5} />
        <span className="text-xs font-medium line-clamp-2 max-w-[14ch]">{alt}</span>
      </div>
    );
  }

  return (
    <span className={`relative block overflow-hidden ${aspectClassName ?? 'w-full h-full'}`}>
      {!loaded && !priority && (
        <span
          aria-hidden="true"
          className="absolute inset-0 skeleton-shimmer"
        />
      )}
      <picture className="block w-full h-full">
        {avifSrc && <source srcSet={avifSrc} type="image/avif" />}
        {webpSrc && <source srcSet={webpSrc} type="image/webp" />}
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`${className} transition-opacity duration-300 ${
            loaded || priority ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </picture>
    </span>
  );
}

export function ProductCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="bg-white rounded-2xl border border-[#E8E2D8] overflow-hidden flex flex-col"
    >
      <div className="aspect-[4/3] skeleton-shimmer" />
      <div className="p-3.5 sm:p-4 space-y-2.5">
        <div className="h-3 w-20 rounded-md skeleton-shimmer" />
        <div className="h-4 w-5/6 rounded-md skeleton-shimmer" />
        <div className="h-3 w-2/3 rounded-md skeleton-shimmer" />
        <div className="pt-2.5 border-t border-[#E8E2D8] flex items-center justify-between gap-2">
          <div className="h-5 w-16 rounded-md skeleton-shimmer" />
          <div className="h-7 w-24 rounded-lg skeleton-shimmer" />
        </div>
      </div>
    </div>
  );
}
