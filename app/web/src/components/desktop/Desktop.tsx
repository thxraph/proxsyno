import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { api } from '../../api/client';
import type { System, User } from '../../lib/types';
import { useMe } from '../../hooks/useAuth';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useT } from '../../lib/i18n';
import { formatUptime } from '../../lib/format';
import { LoadingState } from '../states';
import { useLauncherApps } from './appRegistry';
import { AppWindow } from './AppWindow';
import { DesktopIcons } from './DesktopIcons';
import { LocaleSync } from './LocaleSync';
import { MobileShell } from './MobileShell';
import { Taskbar } from './Taskbar';
import { WindowProvider, useWindows } from './windowManager';

// The single authenticated surface. Everything that isn't /login renders here.
// Phones get a full-screen launcher shell; larger screens get the window manager.
export function Desktop() {
  const { t } = useT();
  const { data: me, isLoading } = useMe();
  const isMobile = useIsMobile();

  // Put the node name in the tab title ("<node> - proxsyno") so it's obvious
  // which host a tab belongs to. Shares the ['system'] cache with the Dashboard.
  const sysQ = useQuery({
    queryKey: ['system'],
    queryFn: () => api.get<System>('/system'),
    enabled: !!me,
    staleTime: 5 * 60 * 1000,
  });
  useEffect(() => {
    const host = sysQ.data?.hostname;
    document.title = host ? `${host} - proxsyno` : 'proxsyno';
  }, [sysQ.data]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950">
        <LoadingState label={t('shell.checkingSession')} />
      </div>
    );
  }
  if (!me) return <Navigate to="/login" replace />;

  // MobileShell needs the provider too: app bodies (e.g. Dashboard) call
  // useWindows() even though the mobile shell renders no AppWindows.
  if (isMobile) {
    return (
      <WindowProvider>
        <LocaleSync />
        <MobileShell me={me} />
      </WindowProvider>
    );
  }

  return (
    <WindowProvider>
      <LocaleSync />
      <DesktopShell me={me} />
    </WindowProvider>
  );
}

function DesktopShell({ me }: { me: User }) {
  const apps = useLauncherApps();
  const { windows } = useWindows();
  const { data: sys, dataUpdatedAt: sysAt } = useQuery({
    queryKey: ['system'],
    queryFn: () => api.get<System>('/system'),
    staleTime: 5 * 60 * 1000,
  });

  return (
    <div className="fixed inset-0 overflow-hidden bg-zinc-950">
      {/* Subtle wallpaper: radial glow over a dark zinc base. */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(1200px 800px at 20% 0%, rgba(249,115,22,0.10), transparent 60%), radial-gradient(900px 700px at 100% 100%, rgba(39,39,42,0.8), transparent 55%)',
        }}
        aria-hidden
      />

      {/* Host identity watermarked into the wallpaper's bottom-right corner. */}
      {sys && (
        <div
          className="pointer-events-none absolute bottom-16 right-8 select-none text-right leading-none"
          aria-hidden
        >
          <div className="text-7xl font-bold tracking-tight text-zinc-100/[0.07]">{sys.hostname}</div>
          {sys.ip && (
            <div className="mt-3 text-5xl font-semibold tabular-nums text-zinc-100/[0.06]">{sys.ip}</div>
          )}
          <WatermarkUptime uptimeSec={sys.uptimeSec} at={sysAt} />
        </div>
      )}

      {/* Window layer (sits above icons, below the taskbar). */}
      <div className="absolute inset-x-0 bottom-12 top-0">
        <DesktopIcons apps={apps} />
        {windows.map((w) => (
          <AppWindow key={w.id} win={w} />
        ))}
      </div>

      <Taskbar me={me} />
    </div>
  );
}

// Live uptime under the host watermark: extrapolated from the cached /system
// reading (fetched at `at`) and re-rendered once a minute, so no extra polling.
function WatermarkUptime({ uptimeSec, at }: { uptimeSec: number; at: number }) {
  const { t } = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const sec = uptimeSec + Math.max(0, Math.floor((now - at) / 1000));
  return (
    <div className="mt-3 text-3xl font-semibold tabular-nums text-zinc-100/[0.06]">
      {t('dashboard.up', { uptime: formatUptime(sec) })}
    </div>
  );
}
