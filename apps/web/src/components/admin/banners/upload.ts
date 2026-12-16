/**
 * A banner image: presign with the API, then PUT the file straight to storage.
 *
 * ── THE RETURNED HEADERS ARE PART OF THE SIGNATURE ──────────────────────────
 * They are replayed verbatim on the PUT. A hand-built `Content-Type` changes
 * the canonical request and storage rejects the signature.
 *
 * ── THE 503 ─────────────────────────────────────────────────────────────────
 * Until object storage is configured the presign endpoint answers 503. That
 * is not an error to report — it is `unavailable`, and the form switches to
 * "paste an https image URL" instead. The banner can still be published.
 */

import { ApiError, api } from '@/lib/api-client';

import type { PresignedBannerUpload } from './fixtures';

export const BANNER_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'] as const;
export const BANNER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export type BannerUploadResult =
  | { kind: 'uploaded'; url: string }
  /** Storage is not configured on this server — paste a URL instead. */
  | { kind: 'unavailable' }
  | { kind: 'failed'; message: string };

export async function uploadBannerImage(file: File): Promise<BannerUploadResult> {
  if (!(BANNER_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return { kind: 'failed', message: 'Use a JPEG, PNG, WebP or AVIF image.' };
  }
  if (file.size <= 0 || file.size > BANNER_IMAGE_MAX_BYTES) {
    return { kind: 'failed', message: 'The image must be 5 MB or smaller.' };
  }

  let presigned: PresignedBannerUpload;
  try {
    presigned = await api.post<PresignedBannerUpload>('/admin/banners/image-upload', {
      contentType: file.type,
      sizeBytes: file.size,
    });
  } catch (cause) {
    if (cause instanceof ApiError) {
      if (cause.status === 503) return { kind: 'unavailable' };
      return { kind: 'failed', message: cause.problem.detail ?? cause.friendlyMessage };
    }
    return { kind: 'failed', message: 'The upload could not be started.' };
  }

  if (!presigned.uploadUrl || !presigned.publicUrl) return { kind: 'unavailable' };

  let response: Response;
  try {
    // Bare fetch, no credentials: a presigned URL carries its own signature,
    // and storage rejects a request with extra auth riding along.
    response = await fetch(presigned.uploadUrl, {
      method: presigned.method ?? 'PUT',
      headers: presigned.headers,
      body: file,
    });
  } catch {
    return {
      kind: 'failed',
      message: 'The image could not be sent to storage. Check the connection and try again.',
    };
  }

  if (!response.ok) {
    return {
      kind: 'failed',
      message: `Storage refused the upload (${response.status}). The signed link may have expired — try again.`,
    };
  }

  return { kind: 'uploaded', url: presigned.publicUrl };
}
