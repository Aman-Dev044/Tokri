'use client';

/**
 * The shop's logo and cover photo — one picker per picture.
 *
 * ── UPLOAD NOW, ATTACH ON SAVE ──────────────────────────────────────────────
 * Picking a file resizes it on this device, asks
 * `POST /vendor/profile/media/upload-url` for a presigned PUT and sends the
 * bytes straight to storage. What comes back is only a URL: it lands in the
 * settings draft like any other edit, the dirty bar names it, and it reaches
 * the shop through the same `PUT /vendor/profile` save as the store name.
 * Discard puts the old picture back, exactly as it does for every other field.
 *
 * Remove is the same: the draft goes to `null`, and the save sends `null`.
 *
 * ── THE 503 ─────────────────────────────────────────────────────────────────
 * Until storage is switched on the presign answers 503. That is said in a
 * plain sentence beside the picker — the rest of the settings still save.
 */

import { useState } from 'react';
import { ImageUploadError, formatBytes, uploadStoreMedia, type StoreMediaKind } from '@/lib/vendor/image';
import { Btn } from '../primitives';

type Phase = 'resizing' | 'signing' | 'uploading';

const PHASE_LABEL: Record<Phase, string> = {
  resizing: 'Resizing…',
  signing: 'Preparing…',
  uploading: 'Uploading…',
};

const COPY: Record<StoreMediaKind, { label: string; noun: string; hint: string }> = {
  logo: {
    label: 'Store logo',
    noun: 'logo',
    hint: 'A square picture works best. Shown beside your shop name.',
  },
  banner: {
    label: 'Cover photo',
    noun: 'cover photo',
    hint: 'A wide picture, about three times as wide as it is tall. Shown across the top of your shop.',
  },
};

export function StoreMediaPicker({
  kind,
  value,
  saved,
  onChange,
}: {
  kind: StoreMediaKind;
  /** The draft's URL — what the preview shows. */
  value: string | null;
  /** What the server has, so the hint can say "not saved yet". */
  saved: string | null;
  onChange: (url: string | null) => void;
}) {
  const [busy, setBusy] = useState<Phase | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [failed, setFailed] = useState(false);

  const copy = COPY[kind];

  const onPick = async (file: File) => {
    setMessage(null);
    setNotConfigured(false);
    setFailed(false);
    try {
      setBusy('resizing');
      const result = await uploadStoreMedia(kind, file, (phase) => setBusy(phase));
      onChange(result.url);
      setMessage(
        `Uploaded — ${formatBytes(result.originalBytes)} resized to ${formatBytes(result.bytes)}. Save to put it on your shop.`,
      );
    } catch (cause) {
      setFailed(true);
      if (cause instanceof ImageUploadError) {
        setMessage(cause.message);
        setNotConfigured(cause.notConfigured);
      } else {
        setMessage('That photo could not be uploaded.');
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="ven-field">
      <span className="ven-field__label">{copy.label}</span>

      <div className="ven-media" data-kind={kind}>
        <div className="ven-thumb ven-media__preview" data-kind={kind}>
          {value === null ? (
            <span className="ven-media__empty">No {copy.noun}</span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- S3 URL, no loader, unknown size.
            <img src={value} alt={`Your ${copy.noun}`} />
          )}
        </div>

        <div className="ven-row">
          <label className="ven-btn" data-variant="plain" data-size="sm">
            {busy !== null ? PHASE_LABEL[busy] : value === null ? `Add ${copy.noun}` : 'Change'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              hidden
              disabled={busy !== null}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void onPick(file);
              }}
            />
          </label>
          {value !== null ? (
            <Btn
              size="sm"
              variant="ghost"
              disabled={busy !== null}
              onClick={() => {
                setMessage(null);
                setFailed(false);
                onChange(null);
              }}
            >
              Remove
            </Btn>
          ) : null}
        </div>
      </div>

      <span className="ven-field__hint">
        {value !== saved && !failed
          ? value === null
            ? `The ${copy.noun} comes off your shop when you save.`
            : (message ?? 'Save to put it on your shop.')
          : copy.hint}
      </span>

      {failed && message ? (
        <span className={notConfigured ? 'ven-field__hint' : 'ven-field__error'} role="status">
          {message}
        </span>
      ) : null}
    </div>
  );
}
