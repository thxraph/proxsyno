import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Clock,
  HardDrive,
  ListChecks,
  Network,
  Package,
  Server,
  Shield,
  TerminalSquare,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { api } from '../../api/client';
import { cx } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { PageHeader } from '../../components/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '../../components/states';
import { SummaryTab } from './SummaryTab';
import { NetworkTab } from './NetworkTab';
import { DnsTimeTab } from './DnsTimeTab';
import { UpdatesTab } from './UpdatesTab';
import { ServicesTab } from './ServicesTab';
import { DisksTab } from './DisksTab';
import { TasksTab } from './TasksTab';
import { FirewallTab } from './FirewallTab';
import { HostShellTab } from './HostShellTab';

// `/api/proxmox/available` is NOT wrapped in a `{ data }` envelope.
interface ProxmoxAvailable {
  isProxmox: boolean;
  node: string;
}

interface TabDef {
  key: string;
  label: string;
  icon: LucideIcon;
  render: (node: string) => JSX.Element;
}

export function NodeApp() {
  const { t } = useT();
  const availQ = useQuery({
    queryKey: ['proxmox', 'available'],
    queryFn: () => api.get<ProxmoxAvailable>('/proxmox/available'),
    staleTime: 60_000,
  });

  const TABS: TabDef[] = [
    { key: 'summary', label: t('node.tabSummary'), icon: Server, render: (n) => <SummaryTab node={n} /> },
    { key: 'network', label: t('node.tabNetwork'), icon: Network, render: (n) => <NetworkTab node={n} /> },
    { key: 'dns', label: t('node.tabDns'), icon: Clock, render: (n) => <DnsTimeTab node={n} /> },
    { key: 'updates', label: t('node.tabUpdates'), icon: Package, render: (n) => <UpdatesTab node={n} /> },
    { key: 'services', label: t('node.tabServices'), icon: Wrench, render: (n) => <ServicesTab node={n} /> },
    { key: 'disks', label: t('node.tabDisks'), icon: HardDrive, render: (n) => <DisksTab node={n} /> },
    { key: 'tasks', label: t('node.tabTasks'), icon: ListChecks, render: (n) => <TasksTab node={n} /> },
    { key: 'firewall', label: t('node.tabFirewall'), icon: Shield, render: (n) => <FirewallTab node={n} /> },
    { key: 'shell', label: t('node.tabShell'), icon: TerminalSquare, render: () => <HostShellTab /> },
  ];

  const [active, setActive] = useState(TABS[0].key);

  const header = <PageHeader title={t('node.title')} description={t('node.headerDescription')} />;

  if (availQ.isLoading) {
    return (
      <div>
        {header}
        <LoadingState label={t('node.checkingProxmox')} />
      </div>
    );
  }
  if (availQ.isError) {
    return (
      <div>
        {header}
        <ErrorState error={availQ.error} onRetry={() => availQ.refetch()} />
      </div>
    );
  }
  if (!availQ.data?.isProxmox || !availQ.data.node) {
    return (
      <div>
        {header}
        <EmptyState
          icon={Server}
          title={t('node.notDetectedTitle')}
          message={t('node.notDetectedMessage')}
        />
      </div>
    );
  }

  const node = availQ.data.node;
  const activeTab = TABS.find((tab) => tab.key === active) ?? TABS[0];

  return (
    <div>
      <PageHeader title={t('node.title')} description={t('node.hostDescription', { node })} />

      <div className="mb-4 flex flex-wrap gap-1 border-b border-zinc-800">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.key === active;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActive(tab.key)}
              className={cx(
                '-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'border-orange-500 text-orange-400'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden /> {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab.render(node)}
    </div>
  );
}

export default NodeApp;
