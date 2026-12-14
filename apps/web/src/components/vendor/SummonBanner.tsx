'use client';

/**
 * ★ "PLEASE COME TO THE CABIN" — the summon banner.
 *
 * Drawn above every screen while a summon addressed to the signed-in person
 * is unanswered. Red that moves is reserved on this panel for things that
 * are urgent while unactioned (vendor.css header); a manager paging you is
 * exactly that, so this is the third member of that club.
 *
 * Two answers, the same two the store app offers:
 *   · I'm on my way — the sender is notified;
 *   · Silence — stops the ring and clears the banner; nobody is told.
 *
 * ── THE SENDER'S NAME ───────────────────────────────────────────────────────
 * `GET /vendor/alerts/active` currently sends `from.name` as an empty string,
 * so the name is looked up in the team directory by `from.id`, and the banner
 * falls back to "Your manager" rather than printing a blank.
 */

import { useMemo } from 'react';
import { useVendorQuery } from '@/hooks';
import type { TeamMember } from '@/lib/vendor/types';
import { useFloorWatch } from './FloorWatchProvider';
import { IconBell } from './icons';
import { Btn, RelativeTime } from './primitives';

export function SummonBanner() {
  const { alerts, respond, responding, respondError } = useFloorWatch();

  const needsNames = alerts.some((alert) => alert.from.name === '');
  const directory = useVendorQuery<TeamMember[]>('/vendor/team/directory', undefined, {
    enabled: needsNames,
  });
  const names = useMemo(
    () => new Map((directory.data ?? []).map((member) => [member.id, member.name])),
    [directory.data],
  );

  if (alerts.length === 0) return null;

  return (
    <div className="ven-summons" role="alert" aria-live="assertive">
      {alerts.map((alert) => {
        const from = alert.from.name || names.get(alert.from.id) || 'Your manager';
        return (
          <div className="ven-summon" key={alert.id}>
            <span className="ven-summon__icon" aria-hidden="true">
              <IconBell />
            </span>
            <div className="ven-summon__text">
              <p className="ven-summon__title">
                {from} is calling you{alert.location ? ` to the ${alert.location}` : ''}
              </p>
              <p className="ven-summon__body">
                {alert.message} · <RelativeTime value={alert.createdAt} />
              </p>
              {respondError ? <p className="ven-field__error">{respondError}</p> : null}
            </div>
            <div className="ven-summon__act">
              <Btn
                variant="primary"
                disabled={responding}
                onClick={() => respond(alert.id, 'on_my_way')}
              >
                I&apos;m on my way
              </Btn>
              <Btn
                variant="ghost"
                disabled={responding}
                title="Stop the ring. The sender is not told."
                onClick={() => respond(alert.id, 'silenced')}
              >
                Silence
              </Btn>
            </div>
          </div>
        );
      })}
    </div>
  );
}
