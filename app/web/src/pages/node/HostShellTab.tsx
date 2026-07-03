import { useState } from 'react';
import { RefreshCw, TerminalSquare } from 'lucide-react';
import { XTERM_THEME } from '../../lib/xtermTheme';
import { useT } from '../../lib/i18n';
import { Badge } from '../../components/Badge';
import { useXtermConsole } from '../../hooks/useXtermConsole';

// A root login shell on the host itself — the equivalent of Proxmox's node Shell.
// Speaks the same JSON PTY protocol as the community-script Terminal, but against
// /ws/host/shell. `attempt` forces a reconnect (Reconnect button / after exit).
export function HostShellTab() {
  const { t } = useT();
  const [attempt, setAttempt] = useState(0);
  const { containerRef, status } = useXtermConsole({
    path: '/ws/host/shell',
    reconnectKey: attempt,
    exitMessage: (code) => t('node.shellExited', { code }),
  });

  return (
    <div className="card flex h-[32rem] flex-col overflow-hidden p-0">
      <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <TerminalSquare className="h-4 w-4 text-zinc-400" aria-hidden />
          <span className="text-sm font-medium text-zinc-100">{t('node.hostShell')}</span>
          <span className="font-mono text-xs text-zinc-500">root@host</span>
        </div>
        <div className="flex items-center gap-3">
          <Badge
            tone={status === 'open' ? 'success' : status === 'connecting' ? 'info' : 'neutral'}
          >
            {status === 'open' ? t('node.connected') : status === 'connecting' ? t('node.connecting') : t('node.disconnected')}
          </Badge>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setAttempt((n) => n + 1)}
            title={t('node.restartShellTitle')}
          >
            <RefreshCw className="h-4 w-4" aria-hidden /> {t('node.reconnect')}
          </button>
        </div>
      </div>
      <div
        ref={containerRef}
        className="min-h-0 flex-1 p-2"
        style={{ backgroundColor: XTERM_THEME.background }}
      />
    </div>
  );
}
