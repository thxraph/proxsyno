import { Suspense, useMemo, useState } from 'react';
import {
  Archive,
  BatteryCharging,
  ChevronLeft,
  Cloud,
  Container,
  DownloadCloud,
  FolderTree,
  Gauge,
  HardDrive,
  KeyRound,
  Languages,
  Monitor,
  Package,
  ScrollText,
  Search,
  Server,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { LoadingState } from '../../components/states';
import { APP_MAP, useApps } from '../../components/desktop/appRegistry';
import { cx } from '../../lib/format';
import { requestSecurityTab } from '../security/securityNav';

// A DSM-style Control Panel: one window that gathers every administrative
// surface. The overview is a grouped icon grid; selecting an item drills into a
// two-pane view (category sidebar + the setting rendered inline) — everything
// stays in this one window. The right pane reuses the existing app components,
// so no settings logic is duplicated here.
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
      { label: 'WebDAV', desc: 'Mount files as a drive', icon: Cloud, app: 'webdav' },
    ],
  },
  {
    title: 'System & Hardware',
    tiles: [
      { label: 'Overview', desc: 'System info & UPS', icon: Gauge, app: 'dashboard' },
      { label: 'Storage', desc: 'RAID, disks & SMART', icon: HardDrive, app: 'storage' },
      { label: 'Host', desc: 'Services, updates & disks', icon: Server, app: 'node' },
      { label: 'Power & UPS', desc: 'UPS status & host power', icon: BatteryCharging, app: 'ups' },
      { label: 'Language', desc: 'Interface display language', icon: Languages, app: 'language' },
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

function IconBadge({ icon: Icon, size = 'md' }: { icon: LucideIcon; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-10 w-10 rounded-lg';
  const glyph = size === 'sm' ? 'h-4 w-4' : 'h-5 w-5';
  return (
    <span
      className={cx(
        'flex shrink-0 items-center justify-center bg-zinc-800 text-zinc-300 ring-1 ring-zinc-700 transition-colors group-hover:text-orange-400',
        box,
      )}
    >
      <Icon className={glyph} aria-hidden />
    </span>
  );
}

export function ControlPanel() {
  const apps = useApps();
  const [active, setActive] = useState<Tile | null>(null);
  const [query, setQuery] = useState('');

  // Only surface tiles whose target app is actually available (e.g. the Proxmox
  // apps vanish off a non-Proxmox host).
  const available = useMemo(() => new Set(apps.map((a) => a.key)), [apps]);
  const availableSections = useMemo(
    () =>
      SECTIONS.map((s) => ({ ...s, tiles: s.tiles.filter((t) => available.has(t.app)) })).filter(
        (s) => s.tiles.length > 0,
      ),
    [available],
  );

  const select = (t: Tile) => {
    if (t.app === 'security' && t.securityTab) requestSecurityTab(t.securityTab);
    setActive(t);
  };

  // ---- Two-pane detail: sidebar + the selected setting rendered inline ----
  if (active) {
    const Body = APP_MAP[active.app]?.component;
    return (
      // Break out of the window body's padding (p-3 on the mobile shell, p-4 on
      // desktop) so the two-pane fills the whole window content edge-to-edge
      // instead of reading as an inset rounded card. Margin-box stays 100%, so
      // the body itself never scrolls — the panes below do.
      <div className="-m-3 flex h-[calc(100%+1.5rem)] min-h-0 gap-px overflow-hidden bg-zinc-800 md:-m-4 md:h-[calc(100%+2rem)]">
        {/* Desktop: a persistent category sidebar. Hidden on mobile, where the
            picker below takes over so the setting gets the full width. */}
        <aside className="hidden w-52 shrink-0 flex-col overflow-y-auto bg-zinc-900 py-2 md:flex">
          <button
            type="button"
            onClick={() => setActive(null)}
            className="mx-2 mb-1 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden /> Overview
          </button>
          {availableSections.map((section) => (
            <div key={section.title}>
              <h3 className="px-4 pb-1 pt-3 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                {section.title}
              </h3>
              {section.tiles.map((t) => {
                const Icon = t.icon;
                const isActive = t.label === active.label;
                return (
                  <button
                    key={t.label}
                    type="button"
                    onClick={() => select(t)}
                    className={cx(
                      'mx-2 flex w-[calc(100%-1rem)] items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                      isActive
                        ? 'bg-zinc-800 font-medium text-orange-400'
                        : 'text-zinc-300 hover:bg-zinc-800/60',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden />
                    <span className="truncate">{t.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col bg-zinc-950">
          {/* Mobile: the collapsed sidebar as a back button + grouped picker. */}
          <div className="flex items-center gap-2 border-b border-zinc-800 p-2 md:hidden">
            <button
              type="button"
              onClick={() => setActive(null)}
              aria-label="Back to overview"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
            <select
              className="input flex-1"
              value={active.label}
              onChange={(e) => {
                const t = availableSections
                  .flatMap((s) => s.tiles)
                  .find((x) => x.label === e.target.value);
                if (t) select(t);
              }}
              aria-label="Choose a setting"
            >
              {availableSections.map((section) => (
                <optgroup key={section.title} label={section.title}>
                  {section.tiles.map((t) => (
                    <option key={t.label} value={t.label}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <Suspense fallback={<LoadingState label="Loading…" />}>
              {Body ? <Body key={active.app} /> : null}
            </Suspense>
          </div>
        </div>
      </div>
    );
  }

  // ---- Overview: grouped icon grid, filtered by the search box ----
  const q = query.trim().toLowerCase();
  const sections = availableSections
    .map((s) => ({
      ...s,
      tiles: s.tiles.filter(
        (t) => q === '' || t.label.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q),
      ),
    }))
    .filter((s) => s.tiles.length > 0);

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
                {section.tiles.map((t) => (
                  <button
                    key={t.label}
                    type="button"
                    onClick={() => select(t)}
                    className="group flex items-start gap-3 bg-zinc-900 p-4 text-left transition-colors hover:bg-zinc-800/70"
                  >
                    <IconBadge icon={t.icon} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-zinc-100">
                        {t.label}
                      </span>
                      <span className="block truncate text-xs text-zinc-500">{t.desc}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
