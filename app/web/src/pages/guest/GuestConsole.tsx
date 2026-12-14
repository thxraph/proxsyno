import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Keyboard, MonitorPlay, RefreshCw } from 'lucide-react';
import RFB from '@novnc/novnc';
import type { Guest } from '../../lib/types';
import { api, errMsg, wsUrl } from '../../api/client';
import { Badge } from '../../components/Badge';
import { cx } from '../../lib/format';
import { downloadBlob } from '../../lib/download';
import { useT } from '../../lib/i18n';

type Status = 'connecting' | 'connected' | 'disconnected' | 'error';

// In-browser VNC console for a Proxmox guest (qemu VM or LXC).
//
// Protocol (two-step): POST /console/vnc mints the proxy and returns the VNC
// password (`ticket`) plus a single-use `token`; we then let noVNC open
// /ws/pve/console?token=… itself, which swaps the token for the pre-created
// proxy and bridges raw RFB bytes. noVNC starts the RFB handshake on the
// socket's `open` event, so it must own the socket from the start — hence the
// separate REST mint rather than a control frame on the socket.
export function GuestConsole({ guest }: { guest: Guest }) {
  const { t } = useT();
  const screenRef = useRef<HTMLDivElement | null>(null);
  const rfbRef = useRef<RFB | null>(null);
  const [status, setStatus] = useState<Status>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Bumping this re-runs the connect effect (Reconnect button).
  const [attempt, setAttempt] = useState(0);
  // The connect effect reads `t` through a ref: listing `t` as a dependency
  // would tear down and reconnect the console on every language change.
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    const el = screenRef.current;
    if (!el) return;
    // Clear any canvas a previous RFB instance left behind.
    el.innerHTML = '';
    setStatus('connecting');
    setErrorMsg(null);

    let disposed = false;
    let rfb: RFB | null = null;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => {
      if (timeout) {
        clearTimeout(timeout);
        timeout = null;
      }
    };

    // Two-step handshake: mint the proxy over REST (returns the VNC password and
    // a one-time token), then let noVNC open the WebSocket itself with that token
    // — noVNC starts the RFB handshake on the socket's `open` event, so it MUST
    // own the socket from the start (it can't adopt an already-open one).
    void (async () => {
      let ticket: string;
      let token: string;
      try {
        const r = await api.post<{ ticket: string; token: string }>('/console/vnc', {
          node: guest.node,
          type: guest.type,
          vmid: guest.vmid,
        });
        ticket = r.ticket;
        token = r.token;
      } catch (err) {
        if (!disposed) {
          setStatus('error');
          setErrorMsg(err instanceof Error ? err.message : tRef.current('guest.openConsoleError'));
        }
        return;
      }
      if (disposed) return;

      try {
        rfb = new RFB(el, wsUrl(`/ws/pve/console?token=${encodeURIComponent(token)}`), {
          credentials: { password: ticket },
        });
      } catch (err) {
        if (!disposed) {
          setStatus('error');
          setErrorMsg(err instanceof Error ? err.message : tRef.current('guest.novncInitError'));
        }
        return;
      }
      rfbRef.current = rfb;
      rfb.scaleViewport = true;
      rfb.background = '#000000';

      rfb.addEventListener('connect', () => {
        clearTimer();
        if (!disposed) setStatus('connected');
      });
      rfb.addEventListener('disconnect', (e: CustomEvent) => {
        clearTimer();
        if (disposed) return;
        const clean = (e.detail as { clean?: boolean } | undefined)?.clean;
        setStatus('disconnected');
        if (!clean) setErrorMsg(tRef.current('guest.connectionLost'));
      });
      rfb.addEventListener('securityfailure', (e: CustomEvent) => {
        clearTimer();
        if (disposed) return;
        const reason = (e.detail as { reason?: string } | undefined)?.reason;
        setStatus('error');
        setErrorMsg(reason ? tRef.current('guest.authFailedReason', { reason }) : tRef.current('guest.authFailed'));
      });

      // Surface a stuck handshake instead of showing "Connecting…" forever.
      timeout = setTimeout(() => {
        if (disposed) return;
        setStatus('error');
        setErrorMsg(tRef.current('guest.consoleTimeout'));
        try {
          rfb?.disconnect();
        } catch {
          /* already gone */
        }
      }, 20_000);
    })();

    return () => {
      disposed = true;
      clearTimer();
      if (rfb) {
        try {
          rfb.disconnect();
        } catch {
          /* already gone */
        }
      }
      rfbRef.current = null;
    };
  }, [guest.node, guest.type, guest.vmid, attempt]);

  const reconnect = useCallback(() => setAttempt((n) => n + 1), []);
  const sendCtrlAltDel = useCallback(() => rfbRef.current?.sendCtrlAltDel(), []);

  // SPICE (qemu only): download a virt-viewer .vv file that launches the user's
  // native SPICE client. There is no robust in-browser SPICE client, so — like
  // the Proxmox UI — we hand off to remote-viewer rather than embedding it.
  const [spiceBusy, setSpiceBusy] = useState(false);
  const [spiceErr, setSpiceErr] = useState<string | null>(null);
  const openSpice = useCallback(async () => {
    setSpiceBusy(true);
    setSpiceErr(null);
    try {
      const { vv, filename } = await api.post<{ vv: string; filename: string }>('/console/spice', {
        node: guest.node,
        vmid: guest.vmid,
      });
      downloadBlob(vv, filename, 'application/x-virt-viewer');
    } catch (err) {
      setSpiceErr(errMsg(err, t('guest.spiceError')));
    } finally {
      setSpiceBusy(false);
    }
  }, [guest.node, guest.vmid, t]);

  const overlay = status === 'connecting' || status === 'error' || status === 'disconnected';

  return (
    <div className="card overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <MonitorPlay className="h-4 w-4 text-slate-400" aria-hidden />
          <span className="text-sm font-medium text-slate-900 dark:text-slate-50">{t('guest.tabConsole')}</span>
          <ConsoleStatusBadge status={status} />
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-secondary"
            onClick={sendCtrlAltDel}
            disabled={status !== 'connected'}
          >
            <Keyboard className="h-4 w-4" /> Ctrl-Alt-Del
          </button>
          {guest.type === 'qemu' && (
            <button
              type="button"
              className="btn-secondary"
              onClick={openSpice}
              disabled={spiceBusy}
              title={t('guest.spiceTitle')}
            >
              <ExternalLink className="h-4 w-4" /> {spiceBusy ? t('guest.opening') : t('guest.openSpice')}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={reconnect}>
            <RefreshCw className="h-4 w-4" /> {t('guest.reconnect')}
          </button>
        </div>
      </div>

      {spiceErr && (
        <div className="border-b border-slate-200 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-slate-800 dark:bg-rose-500/10 dark:text-rose-300">
          {spiceErr}
        </div>
      )}

      <div className="relative bg-black">
        <div ref={screenRef} className="h-[60vh] w-full" />
        {overlay && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70 px-6 text-center text-sm">
            {status === 'connecting' ? (
              <span className="text-slate-300">{t('guest.connectingConsole')}</span>
            ) : (
              <div className="space-y-3">
                <p className={cx(status === 'error' ? 'text-rose-400' : 'text-slate-300')}>
                  {errorMsg ?? (status === 'error' ? t('guest.consoleErrorMsg') : t('guest.disconnectedMsg'))}
                </p>
                <button type="button" className="btn-secondary mx-auto" onClick={reconnect}>
                  <RefreshCw className="h-4 w-4" /> {t('guest.reconnect')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ConsoleStatusBadge({ status }: { status: Status }) {
  const { t } = useT();
  switch (status) {
    case 'connected':
      return <Badge tone="success">{t('guest.badgeConnected')}</Badge>;
    case 'connecting':
      return <Badge tone="warning">{t('guest.badgeConnecting')}</Badge>;
    case 'error':
      return <Badge tone="danger">{t('guest.badgeError')}</Badge>;
    default:
      return <Badge tone="neutral">{t('guest.badgeDisconnected')}</Badge>;
  }
}
