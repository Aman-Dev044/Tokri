'use client';

/**
 * Customer photo uploads — the profile photo and review photos.
 *
 *   1. POST <presign endpoint> { contentType, sizeBytes }
 *        → { uploadUrl, method: 'PUT', headers, key, publicUrl, expiresAt, maxBytes }
 *   2. PUT the bytes to `uploadUrl` with EXACTLY `headers`
 *   3. hand `publicUrl` to the attach endpoint (`PUT /auth/me/avatar`, or the
 *      review's `photos`)
 *
 * The PUT goes with plain `fetch`, NOT `api-client`: that client adds our
 * Authorization header and `credentials: 'include'`, and S3 rejects a
 * presigned request carrying either. `sizeBytes` is signed into the URL, so
 * it must be the size of the bytes actually sent — the resized blob.
 *
 * A phone photo is 4–8 MB and the cap is 5 MB, so the image is scaled to a
 * 1600 px longest edge and re-encoded (WebP, JPEG where WebP is refused)
 * before anything leaves the device.
 *
 * 503 means storage is not configured on this server yet. That is surfaced
 * as `notConfigured`, which the screens turn into a plain sentence (or hide
 * the picker) rather than an error.
 */

import { ApiError, api } from '@/lib/api-client';
import { isDict } from './types';

const MAX_EDGE = 1600;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ACCEPTED = /^image\/(jpeg|png|webp|avif)$/;

export class PhotoUploadError extends Error {
  /** storage is not configured on the server — a wiring gap, not a failure */
  readonly notConfigured: boolean;
  /** the API's refusal, when there was one */
  readonly apiError: ApiError | null;

  constructor(message: string, options: { notConfigured?: boolean; apiError?: ApiError } = {}) {
    super(message);
    this.name = 'PhotoUploadError';
    this.notConfigured = options.notConfigured ?? false;
    this.apiError = options.apiError ?? null;
  }
}

interface Presign {
  uploadUrl: string;
  headers: Record<string, string>;
  publicUrl: string;
}

function readPresign(value: unknown): Presign | null {
  if (!isDict(value)) return null;
  const uploadUrl = value['uploadUrl'];
  const publicUrl = value['publicUrl'];
  if (typeof uploadUrl !== 'string' || typeof publicUrl !== 'string') return null;
  const headers: Record<string, string> = {};
  const raw = value['headers'];
  if (isDict(raw)) {
    for (const [key, entry] of Object.entries(raw)) {
      if (typeof entry === 'string') headers[key] = entry;
    }
  }
  return { uploadUrl, headers, publicUrl };
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      resolve(image);
      URL.revokeObjectURL(url);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new PhotoUploadError('That file could not be read as an image.'));
    };
    image.src = url;
  });
}

/** Longest edge down to 1600 px, re-encoded. Falls back to the original. */
async function prepare(file: File): Promise<{ blob: Blob; contentType: string }> {
  if (!file.type.startsWith('image/')) {
    throw new PhotoUploadError('Pick a photo — JPEG, PNG or WebP.');
  }
  try {
    const image = await loadImage(file);
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    const scale = longest > MAX_EDGE ? MAX_EDGE / longest : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      let blob = await encode(canvas, 'image/webp', 0.82);
      if (blob && blob.type === 'image/webp') return { blob, contentType: 'image/webp' };
      blob = await encode(canvas, 'image/jpeg', 0.85);
      if (blob) return { blob, contentType: 'image/jpeg' };
    }
  } catch (cause) {
    if (cause instanceof PhotoUploadError) throw cause;
  }
  if (!ACCEPTED.test(file.type)) {
    throw new PhotoUploadError('Pick a photo — JPEG, PNG or WebP.');
  }
  return { blob: file, contentType: file.type };
}

/**
 * Resize, presign, PUT. Resolves to the `publicUrl` to attach.
 * `presignPath` is the endpoint that answers the presign.
 */
export async function uploadPhoto(presignPath: string, file: File): Promise<string> {
  const { blob, contentType } = await prepare(file);
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new PhotoUploadError('That photo is larger than 5 MB, even after resizing.');
  }

  let presign: Presign | null;
  try {
    presign = readPresign(
      await api.post<unknown>(presignPath, { contentType, sizeBytes: blob.size }),
    );
  } catch (cause) {
    if (cause instanceof ApiError) {
      if (cause.status === 503 || cause.status === 501) {
        throw new PhotoUploadError('Photo upload is not available yet.', {
          notConfigured: true,
          apiError: cause,
        });
      }
      // A refusal the API authored (403 REVIEW_NEEDS_DELIVERED_ORDER, …) says
      // why in its own sentence.
      const detail = typeof cause.problem.detail === 'string' ? cause.problem.detail : null;
      throw new PhotoUploadError(detail ?? cause.friendlyMessage, { apiError: cause });
    }
    throw new PhotoUploadError('Could not start the upload. Try again.');
  }
  if (presign === null) throw new PhotoUploadError('Could not start the upload. Try again.');

  let res: Response;
  try {
    res = await fetch(presign.uploadUrl, {
      method: 'PUT',
      headers: presign.headers,
      body: blob,
    });
  } catch {
    throw new PhotoUploadError('The photo did not upload. Check your connection and try again.');
  }
  if (!res.ok) {
    throw new PhotoUploadError('The photo did not upload. Try again.');
  }
  return presign.publicUrl;
}
