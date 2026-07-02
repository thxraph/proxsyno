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
import { cx } from '../../lib/format';
import { requestSecurityTab } from '../security/securityNav';

// A DSM-style hub: one searchable place that gathers every administrative
// surface, laid out as large colored icon tiles grouped into sections (the look
// Synology's Control Panel is known for). Each tile opens the relevant existing
// app window — deep-linking to a specific tab where the app supports it — so
// this is pure navigation, with no settings logic duplicated here.
interface Tile {
  label: string;
  desc: string;
  icon: LucideIcon;
  /** Tailwind gradient classes for the DSM-like colored icon badge. */
  color: string;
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
      { label: 'Shared Folders', desc: 'Samba shares & access', icon: FolderTree, color: 'from-sky-400 to-blue-600', app: 'shares' },
      { label: 'Users & Groups', desc: 'Accounts and membership', icon: Users, color: 'from-teal-400 to-emerald-600', app: 'users' },
    ],
  },
  {
    title: 'System & Hardware',
    tiles: [
      { label: 'Overview', desc: 'System info & UPS', icon: Gauge, color: 'from-amber-400 to-orange-600', app: 'dashboard' },
      { label: 'Storage', desc: 'RAID, disks & SMART', icon: HardDrive, color: 'from-indigo-400 to-violet-600', app: 'storage' },
      { label: 'Host', desc: 'Services, updates & disks', icon: Server, color: 'from-cyan-400 to-sky-600', app: 'node' },
    ],
  },
  {
    title: 'Security',
    tiles: [
      { label: 'Sessions', desc: 'Active logins', icon: Monitor, color: 'from-rose-400 to-red-600', app: 'security' },
      { label: 'Two-Factor', desc: 'TOTP & recovery codes', icon: KeyRound, color: 'from-violet-400 to-purple-600', app: 'security', securityTab: '2fa' },
      { label: 'Audit Log', desc: 'Admin action history', icon: ScrollText, color: 'from-slate-400 to-slate-600', app: 'security', securityTab: 'audit' },
      { label: 'Update', desc: 'Check & apply updates', icon: DownloadCloud, color: 'from-green-400 to-emerald-600', app: 'security', securityTab: 'update' },
    ],
  },
  {
    title: 'Applications',
    tiles: [
      { label: 'Package Center', desc: 'Install & update apps', icon: Package, color: 'from-sky-400 to-cyan-600', app: 'appcenter' },
      { label: 'Docker', desc: 'Containers & compose', icon: Container, color: 'from-blue-400 to-blue-600', app: 'docker' },
      { label: 'Backups', desc: 'Schedules & restore', icon: Archive, color: 'from-fuchsia-400 to-pink-600', app: 'backups' },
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
        <div className="space-y-7">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="mb-3 border-b border-zinc-800 pb-1.5 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                {section.title}
              </h2>
              <div className="grid grid-cols-3 gap-1 sm:grid-cols-4 lg:grid-cols-6">
                {section.tiles.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.label}
                      type="button"
                      onClick={() => openTile(t)}
                      title={t.desc}
                      className="group flex flex-col items-center gap-2 rounded-xl p-3 text-center transition-colors hover:bg-zinc-800/60"
                    >
                      <span
                        className={cx(
                          'flex h-16 w-16 items-center justify-center rounded-[1.15rem] bg-gradient-to-br text-white shadow-lg shadow-black/40 ring-1 ring-white/10 transition-transform group-hover:scale-105',
                          t.color,
                        )}
                      >
                        <Icon className="h-8 w-8" aria-hidden strokeWidth={1.75} />
                      </span>
                      <span className="text-xs font-medium leading-tight text-zinc-300 group-hover:text-zinc-100">
                        {t.label}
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
