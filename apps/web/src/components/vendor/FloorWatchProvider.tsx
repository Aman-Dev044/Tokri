'use client';

/**
 * ★ THE FLOOR WATCH — summons that are ringing for you, and unread chat.
 *
 * Two slow polls shared by the whole panel, for the same reason the new-order
 * watch is one poll: the rail badge, the banner and the chat screen must read
 * one answer, not three.
 *
 * ── WHY POLLING AND NOT THE SOCKET ──────────────────────────────────────────
 * The API pushes `team.message` and a `staff_summon` notification on the
 * user's socket room, but this panel holds no socket connection of its own —
 * the order board is a poll too. Opening one just for a badge would be a
 * second live connection per tab for something a 20-second poll covers. If
 * the panel ever gains a socket, this file is the one place to swap it in.
 *
 * ── THE RING ────────────────────────────────────────────────────────────────
 * A summon carries `ringSeconds` (20). With the order sound switched on, a new
 * summon chimes every few seconds until that window from `createdAt` is over or
 * it is answered — the same opt-in the order chime uses, because a browser
 * refuses audio until the page has been touched and a "ringing" summon that
 * silently does not ring is worse than an honest banner. The banner shows
 * either way.
 *
 * A summon is answered through `POST /vendor/alerts/:id/respond`; the server
 * drops it from `GET /vendor/alerts/active` once answered, and drops anything
 * older than ten minutes on its own.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useVendorMutation, useVendorQuery } from '@/hooks';
import { playNewOrderChime } from '@/lib/vendor/alert';
import { useVendorSession } from '@/lib/vendor/session';
import type { AlertView, ChatThreadView, StaffAlertResponse } from '@/lib/vendor/types';
import { useVendorAlerts } from './VendorAlertProvider';

/** How often the panel asks whether anyone is paging this person. */
export const SUMMON_POLL_MS = 20_000;
/** The thread list behind the rail's unread badge. */
const CHAT_POLL_MS = 30_000;
/** One chime every this-many ms while a summon is inside its ring window. */
const RING_EVERY_MS = 2_500;

export interface FloorWatchState {
  /** summons still waiting for an answer, newest first */
  alerts: AlertView[];
  respond: (id: string, response: StaffAlertResponse) => void;
  responding: boolean;
  /** the last respond failure, for the banner */
  respondError: string | null;
  /** unread messages across every thread this person is in */
  chatUnread: number;
}

const FALLBACK: FloorWatchState = {
  alerts: [],
  respond: () => undefined,
  responding: false,
  respondError: null,
  chatUnread: 0,
};

const FloorWatchContext = createContext<FloorWatchState | null>(null);

export function FloorWatchProvider({ children }: { children: ReactNode }) {
  const session = useVendorSession();
  const { soundOn } = useVendorAlerts();
  // These routes have no sample data: with no API there is nothing to poll.
  const enabled = session.status === 'ready';

  const active = useVendorQuery<AlertView[]>('/vendor/alerts/active', undefined, {
    enabled,
    refreshMs: SUMMON_POLL_MS,
  });
  const threads = useVendorQuery<ChatThreadView[]>('/vendor/chat/threads', undefined, {
    enabled,
    refreshMs: CHAT_POLL_MS,
  });
  const answer = useVendorMutation<{ response: StaffAlertResponse }, AlertView>(
    '/vendor/alerts/:id/respond',
    'POST',
  );
  // `mutate` is stable; the result object around it is not.
  const { mutate: answerMutate } = answer;

  const [respondError, setRespondError] = useState<string | null>(null);
  // Answered here but perhaps still in the last poll — hidden at once.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set<string>());

  const alerts = useMemo(
    () => (active.data ?? []).filter((alert) => !answered.has(alert.id)),
    [active.data, answered],
  );

  const respond = useCallback(
    (id: string, response: StaffAlertResponse) => {
      setRespondError(null);
      void answerMutate(
        { response },
        {
          params: { id },
          invalidate: ['/vendor/alerts'],
          onSuccess: () => setAnswered((previous) => new Set(previous).add(id)),
          onError: (error) => setRespondError(error.friendlyMessage),
        },
      );
    },
    [answerMutate],
  );

  /* ---- the ring ---- */
  const ringing = useMemo(
    () =>
      alerts.filter(
        (alert) =>
          alert.kind === 'summon' &&
          Date.now() - new Date(alert.createdAt).getTime() < alert.ringSeconds * 1000,
      ),
    [alerts],
  );
  const ringRef = useRef(ringing);
  ringRef.current = ringing;

  useEffect(() => {
    if (!soundOn || ringing.length === 0) return;
    const ring = () => {
      const live = ringRef.current.some(
        (alert) => Date.now() - new Date(alert.createdAt).getTime() < alert.ringSeconds * 1000,
      );
      if (live) playNewOrderChime();
    };
    ring();
    const id = window.setInterval(ring, RING_EVERY_MS);
    // The window closes on its own; the longest one bounds the interval.
    const longest = Math.max(...ringing.map((alert) => alert.ringSeconds * 1000));
    const stop = window.setTimeout(() => window.clearInterval(id), longest);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(stop);
    };
  }, [soundOn, ringing]);

  const chatUnread = useMemo(
    () => (threads.data ?? []).reduce((sum, thread) => sum + thread.unread, 0),
    [threads.data],
  );

  const value = useMemo<FloorWatchState>(
    () => ({
      alerts,
      respond,
      responding: answer.loading,
      respondError,
      chatUnread,
    }),
    [alerts, respond, answer.loading, respondError, chatUnread],
  );

  return <FloorWatchContext.Provider value={value}>{children}</FloorWatchContext.Provider>;
}

export function useFloorWatch(): FloorWatchState {
  return useContext(FloorWatchContext) ?? FALLBACK;
}
