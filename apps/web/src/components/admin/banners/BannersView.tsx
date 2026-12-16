'use client';

import { useMemo, useState } from 'react';

import {
  AdminPage,
  ConfirmDialog,
  DataTable,
  DetailDrawer,
  FilterBar,
  KpiTile,
  StatusPill,
} from '@/components/admin';
import { useAdminMutation } from '@/hooks';
import { formatDate } from '@/lib/admin/format';

import { problemCode, writeErrorMessage } from '../_shared-pages/money';
import { SampleBanner } from '../_shared-pages/SampleBanner';
import styles from '../_shared-pages/pages.module.css';
import { cleanParams, pageCount, paginate, useSourcedList } from '../_shared-pages/useSourced';
import {
  BANNER_STATE_LABEL,
  BANNERS_FIXTURE,
  BLANK_BANNER,
  fromApiBanner,
  LINK_TYPE_LABEL,
  PLACEMENT_LABEL,
  toApiBannerBody,
  toDraft,
  type ApiBannerRow,
  type BannerDraft,
  type BannerLinkType,
  type BannerPlacement,
  type BannerRow,
} from './fixtures';
import { BANNER_IMAGE_TYPES, uploadBannerImage } from './upload';

const ENDPOINT = '/admin/banners';
const LIMIT = 20;

/** Built from the label maps so a new value cannot be added and forgotten. */
const STATE_OPTIONS = [
  { label: 'Any state', value: '' },
  ...Object.entries(BANNER_STATE_LABEL).map(([value, label]) => ({ label, value })),
];

const PLACEMENT_OPTIONS = [
  { label: 'Any placement', value: '' },
  ...Object.entries(PLACEMENT_LABEL).map(([value, label]) => ({ label, value })),
];

interface Filters {
  state: string;
  placement: string;
}

const EMPTY_FILTERS: Filters = { state: '', placement: '' };

/* ------------------------------------------------------------------ */
/* Validation — a local mirror of the server's rules                   */
/* ------------------------------------------------------------------ */

type FieldKey =
  | 'title'
  | 'subtitle'
  | 'imageUrl'
  | 'ctaLabel'
  | 'linkValue'
  | 'vendorId'
  | 'priority'
  | 'validTo';

type DraftErrors = Partial<Record<FieldKey, string>>;

const MONGO_ID = /^[a-f0-9]{24}$/i;
const COUPON_CODE = /^[A-Za-z0-9_-]{4,24}$/;

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Deliberately a MIRROR, not the authority — the API re-validates every rule
 * and is what decides. This only means the admin hears about it per field,
 * before the round trip.
 */
function validate(draft: BannerDraft): DraftErrors {
  const errors: DraftErrors = {};
  const title = draft.title.trim();
  if (title.length < 2 || title.length > 80) errors.title = 'Two to eighty characters.';
  if (draft.subtitle.trim().length > 140) errors.subtitle = 'At most 140 characters.';

  const image = draft.imageUrl.trim();
  if (image === '') errors.imageUrl = 'Upload an image or paste its https URL.';
  else if (!isHttpsUrl(image) || image.length < 10) errors.imageUrl = 'An https URL.';

  if (draft.ctaLabel.trim().length > 24) errors.ctaLabel = 'At most 24 characters.';

  const link = draft.linkValue.trim();
  switch (draft.linkType) {
    case 'store':
    case 'category':
    case 'product':
      if (!MONGO_ID.test(link)) errors.linkValue = `The ${draft.linkType}'s 24-character id.`;
      break;
    case 'coupon':
      if (!COUPON_CODE.test(link)) errors.linkValue = 'A coupon code, 4–24 characters.';
      break;
    case 'url':
      if (!isHttpsUrl(link)) errors.linkValue = 'An https URL.';
      break;
    default:
      break;
  }

  const vendor = draft.vendorId.trim();
  if (vendor !== '' && !MONGO_ID.test(vendor)) errors.vendorId = 'A 24-character store id.';

  const priority = Number(draft.priority);
  if (draft.priority.trim() === '' || !Number.isInteger(priority) || priority < -1000 || priority > 1000) {
    errors.priority = 'A whole number from −1000 to 1000.';
  }

  if (draft.validFrom !== '' && draft.validTo !== '' && draft.validFrom > draft.validTo) {
    errors.validTo = 'The window must end on or after the day it starts.';
  }

  return errors;
}

/** The API's codes for a refused write, in words. */
function saveError(code: string | null, fallback: string): string {
  switch (code) {
    case 'STORE_NOT_FOUND':
      return 'No store has that id. Check it and try again — nothing was saved.';
    case 'BANNER_LINK_INVALID':
    case 'BANNER_WINDOW_INVALID':
      return `${fallback} Nothing was saved.`;
    default:
      return `${fallback} Nothing was saved — your edits are still in the form.`;
  }
}

function linkSummary(row: BannerRow): string {
  switch (row.linkType) {
    case 'none':
      return 'Display only';
    case 'coupon':
      return `Coupon ${row.linkValue ?? ''}`;
    case 'url':
      return row.linkValue ?? 'Web page';
    default:
      return `${row.linkType[0]?.toUpperCase() ?? ''}${row.linkType.slice(1)} ${row.linkValue ?? ''}`;
  }
}

/** The artwork. A plain `<img>`: the source is any https host the admin chose. */
function Thumb({ src, large = false }: { src: string; large?: boolean }) {
  if (src === '') return null;
  // An arbitrary https host (S3 or a pasted CDN link) that next/image is not
  // configured for, so a plain element.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      className={`${styles.thumb} ${large ? styles.thumbLarge : ''}`}
    />
  );
}

export function BannersView() {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<BannerRow | null>(null);
  const [draft, setDraft] = useState<BannerDraft | null>(null);
  const [deleting, setDeleting] = useState<BannerRow | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  /** Storage answered 503 — the form offers the URL box only. */
  const [uploadUnavailable, setUploadUnavailable] = useState(false);

  const params = useMemo(
    () => cleanParams({ state: filters.state, placement: filters.placement, page, limit: LIMIT }),
    [filters.state, filters.placement, page],
  );

  const {
    rows: apiRows,
    meta,
    loading,
    isSample,
    refetch,
  } = useSourcedList<ApiBannerRow>(ENDPOINT, params, BANNERS_FIXTURE);

  const rows = useMemo(() => apiRows.map(fromApiBanner), [apiRows]);

  const sampleRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          (filters.state === '' || row.state === filters.state) &&
          (filters.placement === '' || row.placement === filters.placement),
      ),
    [rows, filters.state, filters.placement],
  );
  const visible = isSample ? paginate(sampleRows, page, LIMIT) : rows;
  const pages = isSample ? pageCount(sampleRows.length, LIMIT) : Math.max(1, meta.pages);
  const total = isSample ? sampleRows.length : meta.total;

  const counts = useMemo(() => {
    let live = 0;
    let scheduled = 0;
    for (const row of visible) {
      if (row.state === 'live') live += 1;
      if (row.state === 'scheduled') scheduled += 1;
    }
    return { live, scheduled };
  }, [visible]);

  const save = useAdminMutation<Record<string, unknown>, ApiBannerRow>(
    editing === null ? ENDPOINT : `${ENDPOINT}/${editing.id}`,
    editing === null ? 'POST' : 'PATCH',
  );
  const remove = useAdminMutation<undefined, undefined>(`${ENDPOINT}/:id`, 'DELETE');

  const errors = draft === null ? {} : validate(draft);
  const canSave = draft !== null && Object.keys(errors).length === 0 && !uploading;

  function patch(next: Partial<BannerDraft>) {
    setDraft((prev) => (prev === null ? prev : { ...prev, ...next }));
  }

  function resetUpload() {
    setUploading(false);
    setUploadNote(null);
  }

  function openNew() {
    save.reset();
    resetUpload();
    setEditing(null);
    setDraft({ ...BLANK_BANNER });
  }

  function openEdit(row: BannerRow) {
    save.reset();
    resetUpload();
    setEditing(row);
    setDraft(toDraft(row));
  }

  function close() {
    setEditing(null);
    setDraft(null);
    resetUpload();
  }

  async function onFile(file: File | undefined) {
    if (file === undefined) return;
    setUploading(true);
    setUploadNote('Uploading…');
    const result = await uploadBannerImage(file);
    setUploading(false);
    if (result.kind === 'uploaded') {
      patch({ imageUrl: result.url });
      setUploadNote('Uploaded.');
    } else if (result.kind === 'unavailable') {
      setUploadUnavailable(true);
      setUploadNote(
        'Image upload is not configured on this server yet. Paste the https URL of an image that is already hosted instead.',
      );
    } else {
      setUploadNote(result.message);
    }
  }

  async function submit() {
    if (draft === null || !canSave) return;
    const result = await save.mutate(toApiBannerBody(draft));
    if (result === null) return;
    close();
    refetch();
  }

  async function confirmDelete() {
    if (deleting === null) return;
    const result = await remove.mutate(undefined, { params: { id: deleting.id } });
    if (result === null) return;
    setDeleting(null);
    close();
    refetch();
  }

  return (
    <AdminPage
      title="Banners"
      description="The promotional strips the customer apps show on home, the cart and store pages — what they say, where they lead and when they run."
      breadcrumbs={[
        { label: 'Admin', href: '/admin' },
        { label: 'Banners', href: '/admin/banners' },
      ]}
      actions={
        <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={openNew}>
          New banner
        </button>
      }
    >
      {isSample ? <SampleBanner endpoint={ENDPOINT} onRetry={refetch} /> : null}

      <div className={styles.kpiRow}>
        <KpiTile index={0} isFixture={isSample} label="Banners" value={total} loading={loading} />
        <KpiTile
          index={1}
          isFixture={isSample}
          label="Live on this page"
          value={counts.live}
          tone="good"
          loading={loading}
        />
        <KpiTile
          index={2}
          isFixture={isSample}
          label="Scheduled on this page"
          value={counts.scheduled}
          loading={loading}
        />
      </div>

      <FilterBar
        filters={[
          { key: 'state', label: 'State', type: 'select', options: STATE_OPTIONS },
          { key: 'placement', label: 'Placement', type: 'select', options: PLACEMENT_OPTIONS },
        ]}
        values={filters}
        onChange={(next) => {
          setFilters({ state: next.state ?? '', placement: next.placement ?? '' });
          setPage(1);
        }}
        onReset={() => {
          setFilters(EMPTY_FILTERS);
          setPage(1);
        }}
      />

      <DataTable
        rowKey={(row: BannerRow) => row.id}
        rows={visible}
        loading={loading}
        empty="No banner matches those filters."
        onRowClick={openEdit}
        page={page}
        pageCount={pages}
        total={total}
        onPageChange={setPage}
        columns={[
          {
            key: 'image',
            header: '',
            width: '7rem',
            render: (row: BannerRow) => <Thumb src={row.imageUrl} />,
          },
          {
            key: 'title',
            header: 'Banner',
            render: (row: BannerRow) => (
              <span className={styles.twoLine}>
                <span className={styles.strong}>{row.title}</span>
                <span className={styles.subtle}>
                  {row.subtitle ?? 'No subtitle'}
                  {row.ctaLabel === null ? '' : ` · “${row.ctaLabel}”`}
                </span>
              </span>
            ),
          },
          {
            key: 'placement',
            header: 'Where',
            width: '10rem',
            render: (row: BannerRow) => (
              <span className={styles.twoLine}>
                <span className={styles.tag}>{PLACEMENT_LABEL[row.placement] ?? row.placement}</span>
                <span className={styles.subtle}>
                  {row.vendorId === null ? 'platform-wide' : (row.storeName ?? 'one store')}
                </span>
              </span>
            ),
          },
          {
            key: 'link',
            header: 'Opens',
            width: '12rem',
            render: (row: BannerRow) => (
              <span className={`${styles.subtle} ${styles.truncate}`} title={linkSummary(row)}>
                {linkSummary(row)}
              </span>
            ),
          },
          {
            key: 'priority',
            header: 'Priority',
            align: 'right',
            width: '6rem',
            numeric: true,
            render: (row: BannerRow) => <span className={styles.num}>{row.priority}</span>,
          },
          {
            key: 'window',
            header: 'Window',
            width: '12rem',
            render: (row: BannerRow) => (
              <span className={styles.mono}>
                {row.validFrom === null ? 'now' : formatDate(row.validFrom, 'day')} –{' '}
                {row.validTo === null ? 'open-ended' : formatDate(row.validTo, 'day')}
              </span>
            ),
          },
          {
            key: 'state',
            header: 'State',
            width: '8rem',
            render: (row: BannerRow) => <StatusPill status={row.state} kind="banner" />,
          },
        ]}
      />

      <DetailDrawer
        open={draft !== null}
        onClose={close}
        width="40rem"
        title={editing === null ? 'New banner' : editing.title}
        subtitle={
          editing === null
            ? 'Validated here and again by the API — the API is the one that decides.'
            : `Last changed ${formatDate(editing.updatedAt, 'full')}`
        }
        actions={
          <>
            {editing === null ? null : (
              <button
                type="button"
                className={`${styles.btn} ${styles.btnDanger}`}
                onClick={() => {
                  remove.reset();
                  setDeleting(editing);
                }}
              >
                Delete
              </button>
            )}
            <button type="button" className={styles.btn} onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={!canSave || save.loading}
              onClick={() => {
                void submit();
              }}
            >
              {save.loading ? 'Saving…' : editing === null ? 'Create banner' : 'Save changes'}
            </button>
          </>
        }
      >
        {draft === null ? null : (
          <div className={`${styles.formGrid} ${styles.formGrid2}`}>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.label} htmlFor="bnr-title">
                Title
              </label>
              <input
                id="bnr-title"
                className={`${styles.input} ${errors.title === undefined ? '' : styles.inputInvalid}`}
                value={draft.title}
                maxLength={80}
                aria-invalid={errors.title !== undefined}
                onChange={(event) => patch({ title: event.target.value })}
              />
              {errors.title === undefined ? null : (
                <span className={styles.fieldError}>{errors.title}</span>
              )}
            </div>

            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.label} htmlFor="bnr-subtitle">
                Subtitle<span className={styles.labelHint}> — optional</span>
              </label>
              <input
                id="bnr-subtitle"
                className={`${styles.input} ${
                  errors.subtitle === undefined ? '' : styles.inputInvalid
                }`}
                value={draft.subtitle}
                maxLength={140}
                onChange={(event) => patch({ subtitle: event.target.value })}
              />
              {errors.subtitle === undefined ? null : (
                <span className={styles.fieldError}>{errors.subtitle}</span>
              )}
            </div>

            <div className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.label}>Image</span>
              <Thumb src={errors.imageUrl === undefined ? draft.imageUrl.trim() : ''} large />
              {uploadUnavailable ? null : (
                <>
                  <label className={styles.label} htmlFor="bnr-file">
                    Upload<span className={styles.labelHint}> — JPEG, PNG, WebP or AVIF, up to 5 MB</span>
                  </label>
                  <input
                    id="bnr-file"
                    type="file"
                    accept={BANNER_IMAGE_TYPES.join(',')}
                    disabled={uploading}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      void onFile(file);
                    }}
                  />
                </>
              )}
              {uploadNote === null ? null : (
                <span className={styles.fieldHint} role="status">
                  {uploadNote}
                </span>
              )}
              <label className={styles.label} htmlFor="bnr-image">
                {uploadUnavailable ? 'Image URL' : 'or paste an image URL'}
                <span className={styles.labelHint}> — https only</span>
              </label>
              <input
                id="bnr-image"
                type="url"
                inputMode="url"
                className={`${styles.input} ${
                  errors.imageUrl === undefined ? '' : styles.inputInvalid
                }`}
                value={draft.imageUrl}
                placeholder="https://cdn.example.com/banners/winter.webp"
                aria-invalid={errors.imageUrl !== undefined}
                onChange={(event) => patch({ imageUrl: event.target.value })}
              />
              {errors.imageUrl === undefined ? null : (
                <span className={styles.fieldError}>{errors.imageUrl}</span>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="bnr-cta">
                Button label<span className={styles.labelHint}> — optional</span>
              </label>
              <input
                id="bnr-cta"
                className={`${styles.input} ${
                  errors.ctaLabel === undefined ? '' : styles.inputInvalid
                }`}
                value={draft.ctaLabel}
                maxLength={24}
                placeholder="Shop now"
                onChange={(event) => patch({ ctaLabel: event.target.value })}
              />
              {errors.ctaLabel === undefined ? null : (
                <span className={styles.fieldError}>{errors.ctaLabel}</span>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="bnr-placement">
                Placement
              </label>
              <select
                id="bnr-placement"
                className={styles.select}
                value={draft.placement}
                onChange={(event) => patch({ placement: event.target.value as BannerPlacement })}
              >
                {Object.entries(PLACEMENT_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="bnr-link-type">
                Tapping it opens
              </label>
              <select
                id="bnr-link-type"
                className={styles.select}
                value={draft.linkType}
                onChange={(event) =>
                  // A store id is not a coupon code: clear the value on a
                  // change of kind rather than carry it across.
                  patch({ linkType: event.target.value as BannerLinkType, linkValue: '' })
                }
              >
                {Object.entries(LINK_TYPE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="bnr-link-value">
                {draft.linkType === 'coupon'
                  ? 'Coupon code'
                  : draft.linkType === 'url'
                    ? 'URL'
                    : draft.linkType === 'none'
                      ? 'Link'
                      : `${LINK_TYPE_LABEL[draft.linkType].replace(/^A /, '')} id`}
              </label>
              <input
                id="bnr-link-value"
                className={`${styles.input} ${styles.inputNum} ${
                  errors.linkValue === undefined ? '' : styles.inputInvalid
                }`}
                value={draft.linkValue}
                disabled={draft.linkType === 'none'}
                maxLength={500}
                autoComplete="off"
                onChange={(event) => patch({ linkValue: event.target.value })}
              />
              {errors.linkValue === undefined ? (
                draft.linkType === 'none' ? (
                  <span className={styles.fieldHint}>The banner is display-only.</span>
                ) : null
              ) : (
                <span className={styles.fieldError}>{errors.linkValue}</span>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="bnr-vendor">
                Store id<span className={styles.labelHint}> — blank for platform-wide</span>
              </label>
              <input
                id="bnr-vendor"
                className={`${styles.input} ${styles.inputNum} ${
                  errors.vendorId === undefined ? '' : styles.inputInvalid
                }`}
                value={draft.vendorId}
                maxLength={24}
                autoComplete="off"
                onChange={(event) => patch({ vendorId: event.target.value.trim() })}
              />
              {errors.vendorId === undefined ? (
                <span className={styles.fieldHint}>
                  {editing !== null &&
                  editing.storeName !== null &&
                  draft.vendorId === (editing.vendorId ?? '')
                    ? editing.storeName
                    : 'A store banner disappears while that store is suspended.'}
                </span>
              ) : (
                <span className={styles.fieldError}>{errors.vendorId}</span>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="bnr-priority">
                Priority<span className={styles.labelHint}> — higher shows first</span>
              </label>
              <input
                id="bnr-priority"
                type="number"
                min={-1000}
                max={1000}
                step={1}
                className={`${styles.input} ${styles.inputNum} ${
                  errors.priority === undefined ? '' : styles.inputInvalid
                }`}
                value={draft.priority}
                onChange={(event) => patch({ priority: event.target.value })}
              />
              {errors.priority === undefined ? null : (
                <span className={styles.fieldError}>{errors.priority}</span>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="bnr-from">
                Runs from<span className={styles.labelHint}> — blank for now</span>
              </label>
              <input
                id="bnr-from"
                type="date"
                className={`${styles.input} ${styles.inputNum}`}
                value={draft.validFrom}
                onChange={(event) => patch({ validFrom: event.target.value })}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="bnr-to">
                Runs until<span className={styles.labelHint}> — blank for open-ended</span>
              </label>
              <input
                id="bnr-to"
                type="date"
                className={`${styles.input} ${styles.inputNum} ${
                  errors.validTo === undefined ? '' : styles.inputInvalid
                }`}
                value={draft.validTo}
                onChange={(event) => patch({ validTo: event.target.value })}
              />
              {errors.validTo === undefined ? (
                <span className={styles.fieldHint}>Inclusive — to the end of that day, IST.</span>
              ) : (
                <span className={styles.fieldError}>{errors.validTo}</span>
              )}
            </div>

            <div className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.checkRow}>
                <input
                  id="bnr-active"
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(event) => patch({ isActive: event.target.checked })}
                />
                <label htmlFor="bnr-active" className={styles.label}>
                  Active
                  <span className={styles.labelHint}>
                    {' '}
                    — an inactive banner is never shown, even inside its window.
                  </span>
                </label>
              </span>
            </div>

            {save.error === null ? null : (
              <p className={`${styles.fieldError} ${styles.fieldWide}`} role="alert">
                {saveError(problemCode(save.error), writeErrorMessage(save.error))}
              </p>
            )}
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this banner?"
        body={
          deleting === null ? (
            ''
          ) : (
            <>
              <p>
                “{deleting.title}” is removed for good and stops showing in the apps straight away.
                {deleting.state === 'live'
                  ? ' It is live right now.'
                  : ' To pause it instead, untick Active and save.'}
              </p>
              {remove.error === null ? null : (
                <p className="adm-dialog__error">{writeErrorMessage(remove.error)}</p>
              )}
            </>
          )
        }
        confirmLabel="Delete"
        destructive
        loading={remove.loading}
        onConfirm={() => {
          void confirmDelete();
        }}
        onCancel={() => setDeleting(null)}
      />
    </AdminPage>
  );
}
