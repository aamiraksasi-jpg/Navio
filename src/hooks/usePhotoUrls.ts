import { useEffect, useState } from 'react';
import type { Photo } from '../lib/types';

/**
 * Creates object URLs for photo blobs and revokes them automatically
 * when the photos change or the component unmounts. Prevents the
 * memory growth that slowed down list scrolling.
 */
export function usePhotoUrls(photos: Photo[]): string[] {
  const [urls, setUrls] = useState<string[]>([]);

  useEffect(() => {
    if (photos.length === 0) {
      setUrls((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const created: string[] = [];
    const next = photos.map((p) => {
      if (!(p?.blob instanceof Blob) || p.blob.size === 0) return '';
      try {
        const url = URL.createObjectURL(p.blob);
        created.push(url);
        return url;
      } catch {
        return '';
      }
    });
    setUrls(next);
    return () => created.forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  return urls;
}
