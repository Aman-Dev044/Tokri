'use client';

/**
 * The bell in the shop header. Same data as the admin one — `useNotifications`
 * — styled for this surface: `shop-*` classes, the same popover pattern
 * `ProfileMenu` already uses (a button, a ref, a click-outside listener).
 *
 * All / Orders / Offers / System are the API's own inbox tabs
 * (`?category=`), not a client-side filter over one page — a filter over
 * the newest twenty would show an empty Offers tab to anyone with a busy
 * order history. An item that names an order or a ticket in its `data`
 * opens it; everything else just marks itself read.
 */

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth/AuthProvider';
import { formatAgo } from '@/lib/shop/format';
import { useNotifications } from '@/hooks/useNotifications';
import {
  NOTIFICATION_TABS,
  notificationHref,
  type NotificationCategory,
} from '@/lib/notifications';

export function NotifyBell() {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const { unreadCount, items, loading, error, fetchList, markRead, markAllRead } =
    useNotifications();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<NotificationCategory | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    fetchList(1, category);
  }, [open, category, fetchList]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && event.target instanceof Node && !ref.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!isAuthenticated) return null;

  return (
    <div className="shop-notify" ref={ref}>
      <button
        type="button"
        className="shop-notify__button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true">
          <path
            d="M4 6.5a4 4 0 0 1 8 0c0 3 1 4 1.3 4.4H2.7C3 10.5 4 9.5 4 6.5Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M6.4 13a1.7 1.7 0 0 0 3.2 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
        {unreadCount > 0 ? (
          <span key={unreadCount} className="shop-notify__count" aria-hidden="true">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        ) : null}
        <span className="mnd-visually-hidden">
          Notifications{unreadCount > 0 ? `, ${unreadCount} unread` : ', none unread'}
        </span>
      </button>

      {open ? (
        <div className="shop-notify__panel" role="menu">
          <div className="shop-notify__head">
            <strong>Notifications</strong>
            {unreadCount > 0 ? (
              <button type="button" className="shop-linkish" onClick={() => markAllRead()}>
                Mark all read
              </button>
            ) : null}
          </div>

          <div className="shop-notify__tabs" role="group" aria-label="Show">
            {NOTIFICATION_TABS.map((tab) => (
              <button
                key={tab.label}
                type="button"
                className="shop-notify__tab"
                aria-pressed={category === tab.key}
                onClick={() => {
                  setCategory(tab.key);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {error !== null ? (
            <p className="shop-notify__empty">{error.friendlyMessage}</p>
          ) : loading && items.length === 0 ? (
            <p className="shop-notify__empty">Loading…</p>
          ) : items.length === 0 ? (
            <p className="shop-notify__empty">Nothing here yet.</p>
          ) : (
            <ul className="shop-notify__list" aria-busy={loading}>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="shop-notify__item"
                    data-unread={item.readAt === null ? 'true' : undefined}
                    onClick={() => {
                      if (item.readAt === null) markRead(item.id);
                      const href = notificationHref(item);
                      if (href !== null) {
                        setOpen(false);
                        router.push(href);
                      }
                    }}
                  >
                    <span className="shop-notify__dot" aria-hidden="true" />
                    <span className="shop-notify__text">
                      <strong>{item.title}</strong>
                      <span>{item.body}</span>
                      <span className="shop-notify__time mono">{formatAgo(item.createdAt)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
