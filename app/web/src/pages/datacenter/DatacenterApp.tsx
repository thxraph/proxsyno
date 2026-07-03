import { useState } from 'react';
import {
  Activity,
  Archive,
  Copy,
  Database,
  HeartPulse,
  Network,
  Shield,
  SlidersHorizontal,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { SummaryTab } from './SummaryTab';
import { StorageTab } from './StorageTab';
import { BackupTab } from './BackupTab';
import { PermissionsTab } from './PermissionsTab';
import { ReplicationTab } from './ReplicationTab';
import { HaTab } from './HaTab';
import { OptionsTab } from './OptionsTab';

type TabId = 'summary' | 'storage' | 'backup' | 'permissions' | 'replication' | 'ha' | 'options';

const TABS: { id: TabId; labelKey: string; icon: LucideIcon }[] = [
  { id: 'summary', labelKey: 'tabSummary', icon: Activity },
  { id: 'storage', labelKey: 'tabStorage', icon: Database },
  { id: 'backup', labelKey: 'tabBackup', icon: Archive },
  { id: 'permissions', labelKey: 'tabPermissions', icon: Shield },
  { id: 'replication', labelKey: 'tabReplication', icon: Copy },
  { id: 'ha', labelKey: 'tabHa', icon: HeartPulse },
  { id: 'options', labelKey: 'tabOptions', icon: SlidersHorizontal },
];

export function DatacenterApp() {
  const { t } = useT();
  const [tab, setTab] = useState<TabId>('summary');

  return (
    <div className="flex flex-col">
      <div className="mb-4 flex items-center gap-2">
        <Network className="h-5 w-5 text-accent-500" aria-hidden />
        <h1 className="text-xl font-semibold text-zinc-100">{t('datacenter.title')}</h1>
      </div>

      <nav className="mb-6 flex flex-wrap gap-1 border-b border-zinc-800">
        {TABS.map((entry) => {
          const Icon = entry.icon;
          const active = tab === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              className={cx(
                '-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                active
                  ? 'border-accent-500 text-accent-400'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden /> {t(`datacenter.${entry.labelKey}`)}
            </button>
          );
        })}
      </nav>

      <div>
        {tab === 'summary' && <SummaryTab />}
        {tab === 'storage' && <StorageTab />}
        {tab === 'backup' && <BackupTab />}
        {tab === 'permissions' && <PermissionsTab />}
        {tab === 'replication' && <ReplicationTab />}
        {tab === 'ha' && <HaTab />}
        {tab === 'options' && <OptionsTab />}
      </div>
    </div>
  );
}
