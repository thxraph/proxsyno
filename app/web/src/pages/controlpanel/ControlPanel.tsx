import { useMemo, useState } from 'react';
import {
  Archive,
  Container,
  DownloadCloud,
  FolderTree,
  Gauge,
  HardDrive,
  KeyRound,
  Monitor,
  Package,
  ScrollText,
  Search,
  Server,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { APP_MAP, useApps } from '../../components/desktop/appRegistry';
import { useWindows } from '../../components/desktop/windowManager';
import { requestSecurityTab } from '../security/securityNav';

// A DSM-style hub: one searchable place that gathers every administrative
// surface, grouped into sections. Each tile opens the relevant existing app
// window (deep-linking to a specific tab where the app supports it), so this is
// pure navigation — no settings logic is duplicated here.
interface Tile {
  label: string;
  desc: string;
  icon: LucideIcon;
  /** Target app key (must exist in APP_MAP / be currently available). */
  app: string;
  /** Optional Security sub-tab to deep-link to (sessions is the default tab). */
  securityTab?: string;
}

interface Section {
  title: string;
  tiles: Tile[];
}

const SECTIONS: Section[] = [
  {
    title: 'File Sharing',
    tiles: [
      { label: 'Shared Folders', desc: 'Samba shares & access', icon: FolderTree, app: 'shares' },
      { label: 'Users & Groups', desc: 'Accounts and membership', icon: Users, app: 'users' },
    ],
  },
  {
    title: 'System & Hardware',
    tiles: [
      { label: 'Overview', desc: 'System info & UPS', icon: Gauge, app: 'dashboard' },
      { label: 'Storage', desc: 'RAID, disks & SMART', icon: HardDrive, app: 'storage' },
      { label: 'Host', desc: 'Services, updates & disks', icon: Server, app: 'node' },
    ],
  },
  {
    title: 'Security',
    tiles: [
      { label: 'Sessions', desc: 'Active logins', icon: Monitor, app: 'security' },
      { label: 'Two-Factor', desc: 'TOTP & recovery codes', icon: KeyRound, app: 'security', securityTab: '2fa' },
      { label: 'Audit Log', desc: 'Admin action history', icon: ScrollText, app: 'security', securityTab: 'audit' },
      { label: 'Update', desc: 'Check & apply updates', icon: DownloadCloud, app: 'security', securityTab: 'update' },
    ],
  },
  {
    title: 'Applications',
    tiles: [
      { label: 'Package Center', desc: 'Install & update apps', icon: Package, app: 'appcenter' },
      { label: 'Docker', desc: 'Containers & compose', icon: Container, app: 'docker' },
      { label: 'Backups', desc: 'Schedules & restore', icon: Archive, app: 'backups' },
    ],
  },
];

export function ControlPanel() {
  const apps = useApps();
  const { open } = useWindows();
  const [query, setQuery] = useState('');

  // Only surface tiles whose target app is actually available (e.g. the Proxmox
  // apps vanish off a non-Proxmox host), then apply the search filter.
  const available = useMemo(() => new Set(apps.map((a) => a.key)), [apps]);
  const q = query.trim().toLowerCase();
  const sections = useMemo(
    () =>
      SECTIONS.map((s) => ({
        ...s,
        tiles: s.tiles.filter(
          (t) =>
            available.has(t.app) &&
            (q === '' ||
              t.label.toLowerCase().includes(q) ||
              t.desc.toLowerCase().includes(q)),
        ),
      })).filter((s) => s.tiles.length > 0),
    [available, q],
  );

  const openTile = (t: Tile) => {
    if (t.app === 'security' && t.securityTab) requestSecurityTab(t.securityTab);
    const a = APP_MAP[t.app];
    if (a) open(t.app, { title: a.title, ...a.defaultSize });
  };

  return (
    <div>
      <PageHeader
        title="Control Panel"
        description="Every administrative setting, in one place"
        actions={
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search settings…"
              className="input w-full pl-9 sm:w-64"
              aria-label="Search settings"
            />
          </div>
        }
      />

      {sections.length === 0 ? (
        <p className="rounded-xl bg-zinc-900 px-4 py-10 text-center text-sm text-zinc-500">
          No settings match “{query}”.
        </p>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="mb-2 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                {section.title}
              </h2>
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-zinc-800 sm:grid-cols-3 md:grid-cols-4">
                {section.tiles.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.label}
                      type="button"
                      onClick={() => openTile(t)}
                      className="group flex items-start gap-3 bg-zinc-900 p-4 text-left transition-colors hover:bg-zinc-800/70"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300 ring-1 ring-zinc-700 transition-colors group-hover:text-orange-400">
                        <Icon className="h-5 w-5" aria-hidden />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-zinc-100">
                          {t.label}
                        </span>
                        <span className="block truncate text-xs text-zinc-500">{t.desc}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
