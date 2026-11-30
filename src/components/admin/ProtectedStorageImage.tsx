import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import {
  fromPrivateDraftImageRef,
  isPrivateDraftImageRef,
  readPrivateBlobFromStorage,
} from '../../firebase/storageService';

interface ProtectedStorageImageProps {
  src: string | undefined | null;
  alt: string;
  className?: string;
}

/**
 * Renders either a standard public image URL (`https://...` or `/images/...`) or an
 * authenticated private Cloud Storage draft reference (`/private-drafts/...`) by loading
 * bytes through the Firebase Storage SDK (`getBytes`) into a short-lived in-memory object URL.
 *
 * Confidential unpublished draft images NEVER rely on persistent public download token URLs.
 */
export function ProtectedStorageImage({ src, alt, className = '' }: ProtectedStorageImageProps) {
  const isPrivateRef = isPrivateDraftImageRef(src);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => (!isPrivateRef && src ? src : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!src) {
      setResolvedUrl(null);
      setFailed(false);
      return;
    }

    if (!isPrivateDraftImageRef(src)) {
      setResolvedUrl(src);
      setFailed(false);
      return;
    }

    const storagePath = fromPrivateDraftImageRef(src);
    if (!storagePath) {
      setResolvedUrl(null);
      setFailed(true);
      return;
    }

    let active = true;
    let createdObjectUrl: string | null = null;
    setFailed(false);

    void readPrivateBlobFromStorage(storagePath)
      .then((blob) => {
        if (!active) return;
        createdObjectUrl = URL.createObjectURL(blob);
        setResolvedUrl(createdObjectUrl);
      })
      .catch(() => {
        if (!active) return;
        setResolvedUrl(null);
        setFailed(true);
      });

    return () => {
      active = false;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [src]);

  if (!src || failed || !resolvedUrl) {
    return (
      <div
        className={`flex items-center justify-center bg-[#FAF8F2] text-[#8C6D3F] ${className}`}
        title={isPrivateRef ? 'Private draft image (Admin/Staff authenticated preview)' : alt}
      >
        <Lock className="w-3.5 h-3.5" />
      </div>
    );
  }

  return <img src={resolvedUrl} alt={alt} className={className} />;
}
