import { lazy, useMemo, type ComponentType } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Archive,
  BatteryCharging,
  Building2,
  Cctv,
  Container,
  Cpu,
  Download,
  FolderOpen,
  Cloud,
  HardDrive,
  Image as ImageIcon,
  Languages,
  LayoutDashboard,
  Network,
  Package,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  Users as UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../../api/client';
import type { ProxmoxAvailable } from '../../lib/types';

// App bodies are lazy-loaded so each page splits into its own chunk, keeping the
// initial bundle small. Every render site (AppWindow, MobileShell) wraps these in
// a <Suspense>. Named exports are adapted to the default-export shape lazy() wants.
const Dashboard = lazy(() => import('../../pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Storage = lazy(() => import('../../pages/Storage').then((m) => ({ default: m.Storage })));
const Shares = lazy(() => import('../../pages/Shares').then((m) => ({ default: m.Shares })));
const Users = lazy(() => import('../../pages/Users').then((m) => ({ default: m.Users })));
const Files = lazy(() => import('../../pages/Files').then((m) => ({ default: m.Files })));
const RecycleBin = lazy(() =>
  import('../../pages/RecycleBin').then((m) => ({ default: m.RecycleBin })),
);
const Virtualization = lazy(() =>
  import('../../pages/Virtualization').then((m) => ({ default: m.Virtualization })),
);
const NodeApp = lazy(() => import('../../pages/node/NodeApp').then((m) => ({ default: m.NodeApp })));
const DatacenterApp = lazy(() =>
  import('../../pages/datacenter/DatacenterApp').then((m) => ({ default: m.DatacenterApp })),
);
const DockerApp = lazy(() =>
  import('../../pages/docker/DockerApp').then((m) => ({ default: m.DockerApp })),
);
const AppCenter = lazy(() =>
  import('../../pages/apps/AppCenter').then((m) => ({ default: m.AppCenter })),
);
const DownloadStation = lazy(() =>
  import('../../pages/downloads/DownloadStation').then((m) => ({ default: m.DownloadStation })),
);
const Photos = lazy(() => import('../../pages/photos/Photos').then((m) => ({ default: m.Photos })));
const NoteStation = lazy(() =>
  import('../../pages/notes/NoteStation').then((m) => ({ default: m.NoteStation })),
);
const Surveillance = lazy(() =>
  import('../../pages/surveillance/Surveillance').then((m) => ({ default: m.Surveillance })),
);
const Backups = lazy(() =>
  import('../../pages/backups/Backups').then((m) => ({ default: m.Backups })),
);
const Security = lazy(() =>
  import('../../pages/security/Security').then((m) => ({ default: m.Security })),
);
const ControlPanel = lazy(() =>
  import('../../pages/controlpanel/ControlPanel').then((m) => ({ default: m.ControlPanel })),
);
const UpsSettings = lazy(() =>
  import('../../pages/controlpanel/UpsSettings').then((m) => ({ default: m.UpsSettings })),
);
const WebdavSettings = lazy(() =>
  import('../../pages/controlpanel/WebdavSettings').then((m) => ({ default: m.WebdavSettings })),
);
const LanguageSettings = lazy(() =>
  import('../../pages/controlpanel/LanguageSettings').then((m) => ({ default: m.LanguageSettings })),
);

export interface AppDef {
  key: string;
  title: string;
  icon: LucideIcon;
  component: ComponentType;
  defaultSize: { w: number; h: number };
  /** Reachable via the Control Panel, so kept out of the desktop/launcher to
   *  avoid duplicate entry points. Still resolvable through APP_MAP. */
  hidden?: boolean;
}

// Every registerable app. The launcher/desktop-icon list is a *filtered* view of
// this (see useApps); window bodies always resolve through APP_MAP so a gated app
// that's already open still renders. A "docker" app slots in here later.
export const APPS: AppDef[] = [
  {
    key: 'dashboard',
    title: 'Dashboard',
    icon: LayoutDashboard,
    component: Dashboard,
    defaultSize: { w: 980, h: 680 },
  },
  {
    key: 'controlpanel',
    title: 'Control Panel',
    icon: SlidersHorizontal,
    component: ControlPanel,
    defaultSize: { w: 900, h: 640 },
  },
  {
    key: 'storage',
    title: 'Storage',
    icon: HardDrive,
    component: Storage,
    defaultSize: { w: 960, h: 660 },
    hidden: true,
  },
  {
    key: 'shares',
    title: 'Shares',
    icon: Network,
    component: Shares,
    defaultSize: { w: 900, h: 600 },
    hidden: true,
  },
  {
    key: 'users',
    title: 'Users',
    icon: UsersIcon,
    component: Users,
    defaultSize: { w: 880, h: 600 },
    hidden: true,
  },
  {
    key: 'security',
    title: 'Security',
    icon: ShieldCheck,
    component: Security,
    defaultSize: { w: 940, h: 640 },
    hidden: true,
  },
  {
    key: 'ups',
    title: 'Power & UPS',
    icon: BatteryCharging,
    component: UpsSettings,
    defaultSize: { w: 760, h: 640 },
    hidden: true,
  },
  {
    key: 'webdav',
    title: 'WebDAV',
    icon: Cloud,
    component: WebdavSettings,
    defaultSize: { w: 760, h: 620 },
    hidden: true,
  },
  {
    key: 'language',
    title: 'Language',
    icon: Languages,
    component: LanguageSettings,
    defaultSize: { w: 620, h: 480 },
    hidden: true,
  },
  {
    key: 'files',
    title: 'Files',
    icon: FolderOpen,
    component: Files,
    defaultSize: { w: 1000, h: 680 },
  },
  {
    key: 'recycle',
    title: 'Recycle Bin',
    icon: Trash2,
    component: RecycleBin,
    defaultSize: { w: 1000, h: 680 },
  },
  {
    key: 'backups',
    title: 'Backups',
    icon: Archive,
    component: Backups,
    defaultSize: { w: 900, h: 640 },
    hidden: true,
  },
  {
    key: 'virtualization',
    title: 'Virtualization',
    icon: Server,
    component: Virtualization,
    defaultSize: { w: 1040, h: 700 },
  },
  {
    key: 'node',
    title: 'Node',
    icon: Cpu,
    component: NodeApp,
    defaultSize: { w: 1080, h: 720 },
    hidden: true,
  },
  {
    key: 'datacenter',
    title: 'Datacenter',
    icon: Building2,
    component: DatacenterApp,
    defaultSize: { w: 1100, h: 740 },
  },
  {
    key: 'docker',
    title: 'Docker',
    icon: Container,
    component: DockerApp,
    defaultSize: { w: 1040, h: 700 },
    hidden: true,
  },
  {
    key: 'appcenter',
    title: 'Package Center',
    icon: Package,
    component: AppCenter,
    defaultSize: { w: 1040, h: 720 },
    hidden: true,
  },
  {
    key: 'downloads',
    title: 'Download Station',
    icon: Download,
    component: DownloadStation,
    defaultSize: { w: 1000, h: 660 },
  },
  {
    key: 'photos',
    title: 'Photos',
    icon: ImageIcon,
    component: Photos,
    defaultSize: { w: 1040, h: 720 },
  },
  {
    key: 'notes',
    title: 'Note Station',
    icon: StickyNote,
    component: NoteStation,
    defaultSize: { w: 1100, h: 720 },
  },
  {
    key: 'surveillance',
    title: 'Surveillance',
    icon: Cctv,
    component: Surveillance,
    defaultSize: { w: 1040, h: 720 },
  },
];

// Apps that only make sense on a Proxmox host (hidden otherwise).
const PROXMOX_APPS = new Set(['virtualization', 'node', 'datacenter', 'docker', 'appcenter']);

export const APP_MAP: Record<string, AppDef> = Object.fromEntries(
  APPS.map((a) => [a.key, a]),
);

// Apps available to launch. Virtualization only when the host runs Proxmox
// (carried over from the old Sidebar gate).
export function useApps(): AppDef[] {
  const proxmoxQ = useQuery({
    queryKey: ['proxmox', 'available'],
    queryFn: () => api.get<ProxmoxAvailable>('/proxmox/available'),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const isProxmox = proxmoxQ.data?.isProxmox ?? false;
  return useMemo(
    () => (isProxmox ? APPS : APPS.filter((a) => !PROXMOX_APPS.has(a.key))),
    [isProxmox],
  );
}

// Apps shown on the desktop and in the launcher/home grid. Excludes apps reached
// through the Control Panel (hidden) so there's a single entry point for those.
export function useLauncherApps(): AppDef[] {
  const apps = useApps();
  return useMemo(() => apps.filter((a) => !a.hidden), [apps]);
}
