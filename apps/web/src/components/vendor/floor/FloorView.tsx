'use client';

/**
 * Attendance — your shift, your month, and (with `staff.manage`) the floor.
 *
 * ── WHOSE CLOCK ─────────────────────────────────────────────────────────────
 * The running shift timer counts from the server's `punchInAt`, not from the
 * moment the button was pressed here — so a reload, a second tab or a phone
 * that punched in all show the same elapsed time. The seconds tick locally;
 * the minutes the API records are computed server-side at punch-out.
 *
 * "Today" and "this month" are IST days (`lib/vendor/floor`), the same days the
 * API counts in — a laptop whose clock is in another zone still asks for the
 * shop's today.
 *
 * ── WHAT A MANAGER SEES ─────────────────────────────────────────────────────
 * Two endpoints, joined on the member id for one table:
 *   GET /vendor/attendance?date=      who worked, for how long, who was on leave
 *   GET /vendor/team/analytics?date=  orders / billing / restock actions each
 * The join is done here and nowhere else; neither response is reshaped.
 *
 * Summon pages one person (a 20-second ring on their device); Notify sends a
 * quiet note to some or all of the team. Both are `staff.manage` on the API,
 * and both are throttled there to ten a minute.
 */

import { useEffect, useMemo, useState } from 'react';
import { useVendorMutation, useVendorQuery } from '@/hooks';
import { ALERT_RESPONSE_LABEL, istDay, istMonth, monthLabel } from '@/lib/vendor/floor';
import { STAFF_ROLE_LABEL, useVendorSession } from '@/lib/vendor/session';
import type {
  AlertView,
  FloorNoteBody,
  MyActivity,
  MyAttendance,
  Paged,
  PunchOutBody,
  ShiftView,
  StaffRole,
  SummonBody,
  TeamAnalyticsRow,
  TeamAttendanceRow,
  TeamMember,
} from '@/lib/vendor/types';
import { formatCalendarDay, formatClock, formatCount, formatDate, formatMinutes } from '../format';
import { IconBell, IconClock } from '../icons';
import { Drawer } from '../overlay';
import { VenPage, VenSection } from '../Page';
import {
  Btn,
  EmptyState,
  EndpointError,
  Field,
  KpiCell,
  Pill,
  RelativeTime,
  WriteFailure,
} from '../primitives';
import { VenTable, type Column } from '../table';
import { MyAccessRequests } from './AccessRequests';

/** `MANAGER` -> `Manager`; anything the label table does not know, as-is. */
function roleLabel(member: TeamMember): string {
  if (member.isOwner) return 'Owner';
  if (!member.staffRole) return 'Staff';
  return STAFF_ROLE_LABEL[member.staffRole as StaffRole] ?? member.staffRole;
}

function shiftSpan(shift: ShiftView): string {
  const from = formatDate(shift.punchInAt, 'time');
  return shift.punchOutAt ? `${from}–${formatDate(shift.punchOutAt, 'time')}` : `${from}–now`;
}

/** Re-renders once a second while `active` — the shift clock and nothing else. */
function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

export function FloorView() {
  const session = useVendorSession();
  const manage = session.can('staff.manage');
  const today = istDay();

  const [month, setMonth] = useState(() => istMonth());

  return (
    <VenPage
      title="Attendance"
      description="Punch in when you start, out when you leave. Your hours and your work are counted from that."
    >
      <MyShift month={month} onMonth={setMonth} today={today} />
      {manage ? <TeamDay today={today} /> : null}
      {/* The owner holds everything already; access requests are for staff. */}
      {session.known && !session.isOwner ? <MyAccessRequests /> : null}
    </VenPage>
  );
}

/* ================================================================== */
/* My shift and my month                                               */
/* ================================================================== */

function MyShift({
  month,
  onMonth,
  today,
}: {
  month: string;
  onMonth: (month: string) => void;
  today: string;
}) {
  const attendance = useVendorQuery<MyAttendance>('/vendor/attendance/me', { month });
  const activity = useVendorQuery<MyActivity>('/vendor/activity/me', { date: today });
  const punchIn = useVendorMutation<Record<string, never>, ShiftView>(
    '/vendor/attendance/punch-in',
    'POST',
  );
  const punchOut = useVendorMutation<PunchOutBody, ShiftView>(
    '/vendor/attendance/punch-out',
    'POST',
  );

  const [ending, setEnding] = useState(false);
  const [report, setReport] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const onShift = attendance.data?.onShift ?? null;
  const now = useTick(onShift !== null);
  const invalidate = ['/vendor/attendance', '/vendor/team', '/vendor/activity'];

  const start = () => {
    setFailure(null);
    void punchIn.mutate(
      {},
      { invalidate, onError: (error) => setFailure(error.friendlyMessage) },
    );
  };

  const finish = () => {
    setFailure(null);
    void punchOut.mutate(report.trim() ? { report: report.trim() } : {}, {
      invalidate,
      onSuccess: () => {
        setEnding(false);
        setReport('');
      },
      onError: (error) => setFailure(error.friendlyMessage),
    });
  };

  const stats = attendance.data?.stats;
  const days = attendance.data?.days ?? [];
  const counts = activity.data?.counts;

  const dayColumns: Column<MyAttendance['days'][number]>[] = [
    { key: 'date', header: 'Day', render: (row) => formatCalendarDay(row.date) },
    {
      key: 'shifts',
      header: 'Shifts',
      render: (row) => (
        <span className="ven-num">{row.shifts.map(shiftSpan).join(', ') || '—'}</span>
      ),
    },
    {
      key: 'minutes',
      header: 'Worked',
      align: 'right',
      numeric: true,
      render: (row) => formatMinutes(row.minutes),
    },
    {
      key: 'report',
      header: 'Report',
      render: (row) => {
        const reports = row.shifts.map((shift) => shift.report).filter(Boolean);
        return reports.length > 0 ? (
          <span className="ven-dim">{reports.join(' · ')}</span>
        ) : (
          <span className="ven-dim">—</span>
        );
      },
    },
  ];

  return (
    <>
      {attendance.error && attendance.data === null ? (
        <EndpointError
          path="/vendor/attendance/me"
          message={attendance.error.friendlyMessage}
          status={attendance.error.status}
          onRetry={attendance.refetch}
        />
      ) : null}
      {failure ? <WriteFailure message={failure} /> : null}

      <div className="ven-cols-2">
        <VenSection title="Your shift" panel>
          <div className="ven-shift" data-on={onShift ? 'true' : 'false'}>
            <span className="ven-shift__icon" aria-hidden="true">
              <IconClock />
            </span>
            <div className="ven-shift__text">
              <span className="ven-label">{onShift ? 'On shift' : 'Off shift'}</span>
              {onShift ? (
                <>
                  <span className="ven-shift__clock" aria-live="off">
                    {formatClock(now - new Date(onShift.punchInAt).getTime())}
                  </span>
                  <span className="ven-dim">
                    Since {formatDate(onShift.punchInAt, 'time')}
                  </span>
                </>
              ) : (
                <span className="ven-dim">
                  {attendance.hasLoadedOnce
                    ? 'Punch in when you start work.'
                    : 'Checking your shift…'}
                </span>
              )}
            </div>
            <div className="ven-shift__act">
              {onShift ? (
                ending ? null : (
                  <Btn variant="danger" size="lg" onClick={() => setEnding(true)}>
                    Punch out
                  </Btn>
                )
              ) : (
                <Btn
                  variant="primary"
                  size="lg"
                  disabled={!attendance.hasLoadedOnce || attendance.data === null || punchIn.loading}
                  onClick={start}
                >
                  {punchIn.loading ? 'Punching in…' : 'Punch in'}
                </Btn>
              )}
            </div>
          </div>

          {onShift && ending ? (
            <div className="ven-panel--pad ven-form">
              <Field
                label="End-of-shift report (optional)"
                hint={`What got done, what is left for the next shift. ${report.length}/1000`}
              >
                {(id) => (
                  <textarea
                    id={id}
                    className="ven-textarea"
                    value={report}
                    maxLength={1000}
                    placeholder="Restocked dairy, 3 orders waiting on a rider, counter cash handed to Ramesh."
                    onChange={(event) => setReport(event.target.value)}
                  />
                )}
              </Field>
              <div className="ven-row">
                <Btn onClick={() => setEnding(false)} disabled={punchOut.loading}>
                  Keep working
                </Btn>
                <Btn variant="danger" onClick={finish} disabled={punchOut.loading}>
                  {punchOut.loading ? 'Punching out…' : 'Punch out now'}
                </Btn>
              </div>
            </div>
          ) : null}
        </VenSection>

        <VenSection
          title="Your work today"
          description="Counted from the store's activity log — every accept, bill and restock you did."
          panel
        >
          <div className="ven-panel--pad">
            {activity.error && activity.data === null ? (
              <p className="ven-field__error">{activity.error.friendlyMessage}</p>
            ) : (
              <dl className="ven-figs">
                <div>
                  <dt>Orders</dt>
                  <dd>{counts ? formatCount(counts.orders) : '—'}</dd>
                </div>
                <div>
                  <dt>Billing</dt>
                  <dd>{counts ? formatCount(counts.billing) : '—'}</dd>
                </div>
                <div>
                  <dt>Restock</dt>
                  <dd>{counts ? formatCount(counts.restock) : '—'}</dd>
                </div>
                <div>
                  <dt>All actions</dt>
                  <dd>{counts ? formatCount(counts.total) : '—'}</dd>
                </div>
              </dl>
            )}
          </div>
        </VenSection>
      </div>

      <VenSection
        title={`Your month — ${monthLabel(month)}`}
        actions={
          <label className="ven-selectwrap">
            <span className="ven-selectwrap__label">Month</span>
            <input
              className="ven-input"
              type="month"
              value={month}
              max={istMonth()}
              onChange={(event) => {
                if (/^\d{4}-\d{2}$/.test(event.target.value)) onMonth(event.target.value);
              }}
            />
          </label>
        }
      >
        <div className="ven-kpigrid">
          <KpiCell
            label="Days present"
            value={stats?.daysPresent ?? 0}
            format={formatCount}
            loading={!stats}
            index={0}
          />
          <KpiCell
            label="Hours worked"
            value={stats?.totalMinutes ?? 0}
            format={formatMinutes}
            loading={!stats}
            note={stats ? `${formatCount(stats.shifts)} shifts` : undefined}
            index={1}
          />
          <KpiCell
            label="Average a day"
            value={stats?.averageMinutesPerDay ?? 0}
            format={formatMinutes}
            loading={!stats}
            index={2}
          />
          <KpiCell
            label="Leave taken"
            value={stats?.approvedLeaveDays ?? 0}
            format={(value) => `${value} ${value === 1 ? 'day' : 'days'}`}
            loading={!stats}
            index={3}
          />
        </div>
        <VenTable
          columns={dayColumns}
          rows={days}
          rowKey={(row) => row.date}
          loading={attendance.loading && !attendance.hasLoadedOnce}
          empty={
            <EmptyState
              tight
              title="No shifts this month"
              body="Every punch-in shows up here as a day, with the hours and your report."
            />
          }
        />
      </VenSection>
    </>
  );
}

/* ================================================================== */
/* The team on a day (staff.manage)                                    */
/* ================================================================== */

interface TeamRow {
  member: TeamMember;
  minutes: number;
  onLeave: boolean;
  shifts: ShiftView[];
  analytics: TeamAnalyticsRow | null;
}

function TeamDay({ today }: { today: string }) {
  const session = useVendorSession();
  const [date, setDate] = useState(today);
  const isToday = date === today;

  const attendance = useVendorQuery<TeamAttendanceRow[]>(
    '/vendor/attendance',
    { date },
    { refreshMs: isToday ? 60_000 : undefined },
  );
  const analytics = useVendorQuery<TeamAnalyticsRow[]>('/vendor/team/analytics', { date });
  const log = useVendorQuery<Paged<AlertView>>('/vendor/alerts', { limit: 10 });

  const summon = useVendorMutation<SummonBody, AlertView>('/vendor/staff/:id/summon', 'POST');
  const notify = useVendorMutation<FloorNoteBody, { sent: number }>('/vendor/team/notify', 'POST');

  const [summoning, setSummoning] = useState<TeamMember | null>(null);
  const [summonDraft, setSummonDraft] = useState({ message: '', location: '' });
  const [noting, setNoting] = useState(false);
  const [noteDraft, setNoteDraft] = useState<{ message: string; location: string; to: string[] | null }>({
    message: '',
    location: '',
    to: null,
  });
  const [done, setDone] = useState<string | null>(null);

  const rows = useMemo<TeamRow[]>(() => {
    const work = new Map((analytics.data ?? []).map((row) => [row.member.id, row]));
    return (attendance.data ?? []).map((row) => ({
      member: row.member,
      minutes: row.minutes,
      onLeave: row.onLeave,
      shifts: row.shifts,
      analytics: work.get(row.member.id) ?? null,
    }));
  }, [attendance.data, analytics.data]);

  const staffOnly = rows.filter((row) => !row.member.isOwner);

  const columns: Column<TeamRow>[] = [
    {
      key: 'member',
      header: 'Person',
      render: (row) => (
        <span>
          <strong>{row.member.name}</strong>
          <br />
          <span className="ven-dim">
            {roleLabel(row.member)}
            {row.member.shiftLabel ? ` · ${row.member.shiftLabel}` : ''}
          </span>
        </span>
      ),
    },
    {
      key: 'state',
      header: isToday ? 'Now' : 'That day',
      render: (row) =>
        row.onLeave ? (
          <Pill tone="info">On leave</Pill>
        ) : isToday && row.member.onShift ? (
          <Pill tone="good">On shift</Pill>
        ) : row.shifts.length > 0 ? (
          <Pill>Worked</Pill>
        ) : (
          <Pill tone="warn">Not in</Pill>
        ),
    },
    {
      key: 'shifts',
      header: 'Shifts',
      render: (row) => (
        <span className="ven-num">{row.shifts.map(shiftSpan).join(', ') || '—'}</span>
      ),
    },
    {
      key: 'minutes',
      header: 'Worked',
      align: 'right',
      numeric: true,
      render: (row) => formatMinutes(row.minutes),
    },
    {
      key: 'orders',
      header: 'Orders',
      align: 'right',
      numeric: true,
      render: (row) => (row.analytics ? formatCount(row.analytics.counts.orders) : '—'),
    },
    {
      key: 'billing',
      header: 'Billing',
      align: 'right',
      numeric: true,
      render: (row) => (row.analytics ? formatCount(row.analytics.counts.billing) : '—'),
    },
    {
      key: 'restock',
      header: 'Restock',
      align: 'right',
      numeric: true,
      render: (row) => (row.analytics ? formatCount(row.analytics.counts.restock) : '—'),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        row.member.id === session.userId ? null : (
          <Btn
            size="sm"
            title={`Ring ${row.member.name}'s device for 20 seconds`}
            onClick={() => {
              summon.reset();
              setSummonDraft({ message: '', location: '' });
              setSummoning(row.member);
            }}
          >
            <IconBell />
            Summon
          </Btn>
        ),
    },
  ];

  const logColumns: Column<AlertView>[] = [
    {
      key: 'at',
      header: 'When',
      render: (row) => <RelativeTime value={row.createdAt} />,
    },
    {
      key: 'kind',
      header: 'What',
      render: (row) =>
        row.kind === 'summon' ? <Pill tone="crit">Summon</Pill> : <Pill tone="info">Note</Pill>,
    },
    {
      key: 'who',
      header: 'From → to',
      render: (row) => `${row.from.name || '—'} → ${row.to.name || '—'}`,
    },
    {
      key: 'message',
      header: 'Message',
      render: (row) => (
        <span>
          {row.message}
          {row.location ? <span className="ven-dim"> · {row.location}</span> : null}
        </span>
      ),
    },
    {
      key: 'response',
      header: 'Answer',
      render: (row) =>
        row.response ? (
          <Pill tone={row.response === 'on_my_way' ? 'good' : 'neutral'}>
            {ALERT_RESPONSE_LABEL[row.response]}
          </Pill>
        ) : (
          <span className="ven-dim">—</span>
        ),
    },
  ];

  const sendSummon = () => {
    if (!summoning) return;
    const body: SummonBody = {
      ...(summonDraft.message.trim() ? { message: summonDraft.message.trim() } : {}),
      ...(summonDraft.location.trim() ? { location: summonDraft.location.trim() } : {}),
    };
    void summon.mutate(body, {
      params: { id: summoning.id },
      invalidate: ['/vendor/alerts'],
      onSuccess: () => {
        setDone(`${summoning.name}'s device is ringing.`);
        setSummoning(null);
      },
    });
  };

  const sendNote = () => {
    const body: FloorNoteBody = {
      message: noteDraft.message.trim(),
      ...(noteDraft.location.trim() ? { location: noteDraft.location.trim() } : {}),
      ...(noteDraft.to ? { staffIds: noteDraft.to } : {}),
    };
    void notify.mutate(body, {
      invalidate: ['/vendor/alerts'],
      onSuccess: (result) => {
        setDone(
          result.sent === 0
            ? 'Nobody to send it to — there is no active staff yet.'
            : `Sent to ${result.sent} ${result.sent === 1 ? 'person' : 'people'}.`,
        );
        setNoting(false);
      },
    });
  };

  const error = attendance.error ?? analytics.error;
  const noteValid =
    noteDraft.message.trim().length >= 1 && (noteDraft.to === null || noteDraft.to.length > 0);

  return (
    <>
      <VenSection
        title={isToday ? 'The floor today' : `The floor on ${formatCalendarDay(date)}`}
        description="Who came in, for how long, and what each of them got done."
        actions={
          <span className="ven-row">
            <label className="ven-selectwrap">
              <span className="ven-selectwrap__label">Day</span>
              <input
                className="ven-input"
                type="date"
                value={date}
                max={today}
                onChange={(event) => {
                  if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) setDate(event.target.value);
                }}
              />
            </label>
            <Btn
              onClick={() => {
                notify.reset();
                setNoteDraft({ message: '', location: '', to: null });
                setNoting(true);
              }}
            >
              Notify team
            </Btn>
          </span>
        }
      >
        {done ? (
          <p className="ven-dim" role="status">
            {done}
          </p>
        ) : null}
        {error && (attendance.data === null || analytics.data === null) ? (
          <EndpointError
            path={attendance.error ? '/vendor/attendance' : '/vendor/team/analytics'}
            message={error.friendlyMessage}
            status={error.status}
            onRetry={() => {
              attendance.refetch();
              analytics.refetch();
            }}
          />
        ) : (
          <VenTable
            columns={columns}
            rows={rows}
            rowKey={(row) => row.member.id}
            loading={attendance.loading && !attendance.hasLoadedOnce}
            empty={
              <EmptyState
                tight
                title="No team yet"
                body="Add staff on the Staff screen; once they punch in they show up here."
              />
            }
          />
        )}
      </VenSection>

      <VenSection
        title="Summons and notes"
        description="The last ten pages and floor notes, and how each was answered. Kept for 30 days."
      >
        {log.error && log.data === null ? (
          <EndpointError
            path="/vendor/alerts"
            message={log.error.friendlyMessage}
            status={log.error.status}
            onRetry={log.refetch}
          />
        ) : (
          <VenTable
            columns={logColumns}
            rows={log.data?.data ?? []}
            rowKey={(row) => row.id}
            loading={log.loading && !log.hasLoadedOnce}
            skeletonRows={3}
            empty={<EmptyState tight title="Nobody paged yet" body="Summons and notes you send appear here." />}
          />
        )}
      </VenSection>

      {/* ----------------------------------------------- summon ---- */}
      <Drawer
        open={summoning !== null}
        onClose={() => setSummoning(null)}
        title={`Summon ${summoning?.name ?? ''}`}
        subtitle="Their device rings for 20 seconds with I'm on my way / Silence."
        width="min(480px, 96vw)"
        actions={
          <>
            <span style={{ flex: '1 1 auto' }} />
            <Btn onClick={() => setSummoning(null)}>Cancel</Btn>
            <Btn variant="primary" disabled={summon.loading} onClick={sendSummon}>
              <IconBell />
              {summon.loading ? 'Ringing…' : 'Ring now'}
            </Btn>
          </>
        }
      >
        <div className="ven-form">
          {summon.error ? <WriteFailure message={summon.error.friendlyMessage} /> : null}
          <Field label="Message" hint="Leave empty for “Please come to the cabin”.">
            {(id) => (
              <input
                id={id}
                className="ven-input"
                value={summonDraft.message}
                maxLength={200}
                placeholder="Please come to the cabin"
                onChange={(event) => setSummonDraft({ ...summonDraft, message: event.target.value })}
              />
            )}
          </Field>
          <Field label="Where (optional)">
            {(id) => (
              <input
                id={id}
                className="ven-input"
                value={summonDraft.location}
                maxLength={60}
                placeholder="Cabin"
                onChange={(event) => setSummonDraft({ ...summonDraft, location: event.target.value })}
              />
            )}
          </Field>
        </div>
      </Drawer>

      {/* --------------------------------------------- notify ---- */}
      <Drawer
        open={noting}
        onClose={() => setNoting(false)}
        title="Notify the team"
        subtitle="A quiet notification — no ring. Owners are not included."
        width="min(560px, 96vw)"
        actions={
          <>
            <span style={{ flex: '1 1 auto' }} />
            <Btn onClick={() => setNoting(false)}>Cancel</Btn>
            <Btn variant="primary" disabled={!noteValid || notify.loading} onClick={sendNote}>
              {notify.loading ? 'Sending…' : 'Send'}
            </Btn>
          </>
        }
      >
        <div className="ven-form">
          {notify.error ? <WriteFailure message={notify.error.friendlyMessage} /> : null}
          <Field label="Message" hint={`${noteDraft.message.length}/500`}>
            {(id) => (
              <textarea
                id={id}
                className="ven-textarea"
                value={noteDraft.message}
                maxLength={500}
                placeholder="Truck is here — two people to the back door, please."
                onChange={(event) => setNoteDraft({ ...noteDraft, message: event.target.value })}
              />
            )}
          </Field>
          <Field label="Where (optional)">
            {(id) => (
              <input
                id={id}
                className="ven-input"
                value={noteDraft.location}
                maxLength={60}
                placeholder="Billing counter"
                onChange={(event) => setNoteDraft({ ...noteDraft, location: event.target.value })}
              />
            )}
          </Field>
          <fieldset className="ven-fieldset">
            <legend className="ven-field__label">Who</legend>
            <label className="ven-check">
              <input
                type="checkbox"
                checked={noteDraft.to === null}
                onChange={(event) =>
                  setNoteDraft({ ...noteDraft, to: event.target.checked ? null : [] })
                }
              />
              Everyone on staff
            </label>
            {noteDraft.to !== null ? (
              <div className="ven-permgrid">
                {staffOnly
                  .filter((row) => row.member.id !== session.userId)
                  .map((row) => {
                    const to = noteDraft.to ?? [];
                    const checked = to.includes(row.member.id);
                    return (
                      <label key={row.member.id} className="ven-permgrid__item">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNoteDraft({
                              ...noteDraft,
                              to: checked
                                ? to.filter((id) => id !== row.member.id)
                                : [...to, row.member.id],
                            })
                          }
                        />
                        <span>
                          <strong>{row.member.name}</strong>
                          <span className="ven-field__hint">
                            {roleLabel(row.member)}
                            {isToday && row.member.onShift ? ' · on shift' : ''}
                          </span>
                        </span>
                      </label>
                    );
                  })}
              </div>
            ) : null}
          </fieldset>
        </div>
      </Drawer>
    </>
  );
}
