'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { AdminPage } from '@/components/admin';

import styles from '../_shared-pages/pages.module.css';
import { CodBalancesTab } from './CodBalancesTab';
import { CodDepositsTab } from './CodDepositsTab';

type TabKey = 'balances' | 'deposits';

const TABS: readonly { key: TabKey; label: string }[] = [
  { key: 'balances', label: 'Riders holding cash' },
  { key: 'deposits', label: 'Deposits' },
];

/**
 * `/admin/cod?tab=deposits` — read once, to steer the INITIAL tab only, the
 * same way the catalog page does.
 */
export function CodView() {
  const params = useSearchParams();
  const initialTab: TabKey = params.get('tab') === 'deposits' ? 'deposits' : 'balances';
  const [tab, setTab] = useState<TabKey>(initialTab);

  return (
    <AdminPage
      title="COD cash"
      description="Cash riders collected on delivery and still owe the platform, and the deposits they say they have made against it."
      breadcrumbs={[
        { label: 'Admin', href: '/admin' },
        { label: 'COD cash', href: '/admin/cod' },
      ]}
    >
      <div className={styles.tabs} role="tablist" aria-label="COD cash sections">
        {TABS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            role="tab"
            id={`cod-tab-${entry.key}`}
            aria-selected={tab === entry.key}
            aria-controls={`cod-panel-${entry.key}`}
            className={styles.tab}
            onClick={() => setTab(entry.key)}
          >
            {entry.label}
          </button>
        ))}
        <span
          className={styles.tabInk}
          aria-hidden="true"
          style={{
            ['--adm-tab-i' as string]: String(Math.max(0, TABS.findIndex((entry) => entry.key === tab))),
            ['--adm-tab-n' as string]: String(TABS.length),
          }}
        />
      </div>

      {/* Mounted lazily, so the deposits query is not fired until the tab is opened. */}
      <div
        role="tabpanel"
        id={`cod-panel-${tab}`}
        aria-labelledby={`cod-tab-${tab}`}
        className={styles.enter}
        key={tab}
      >
        {tab === 'balances' ? <CodBalancesTab /> : <CodDepositsTab />}
      </div>
    </AdminPage>
  );
}
