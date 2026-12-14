import { useState } from 'react';
import { TerminalSquare, X } from 'lucide-react';
import { cx } from '../lib/format';
import { useT } from '../lib/i18n';
import { XTERM_THEME } from '../lib/xtermTheme';
import { Badge } from './Badge';
import { useXtermConsole } from '../hooks/useXtermConsole';
import type { ConsoleStatus } from '../hooks/useConsoleSocket';

interface TerminalProps {
  slug: string;
  // Human-friendly label for the header (e.g. the script name).
  name: string;
  onClose: () => void;
}

const STATUS_LABEL = {
  connecting: 'shell.termConnecting',
  open: 'shell.termConnected',
  closed: 'shell.termDisconnected',
} as const satisfies Record<ConsoleStatus, string>;

export function Terminal({ slug, name, onClose }: TerminalProps) {
  const { t } = useT();
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { containerRef, status, close } = useXtermConsole({
    path: `/ws/proxmox/console?script=${encodeURIComponent(slug)}`,
    exitMessage: (code) => t('shell.termProcessExited', { code }),
    onExit: setExitCode,
    onError: setErrorMsg,
  });

  return (
    <div className="card flex h-[32rem] flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex items-center gap-2">
          <TerminalSquare className="h-4 w-4 text-slate-400" />
          <span className="text-sm font-medium text-slate-800 dark:text-slate-100">{name}</span>
          <span className="font-mono text-xs text-slate-400">ct/{slug}.sh</span>
        </div>
        <div className="flex items-center gap-3">
          {exitCode !== null ? (
            <Badge tone={exitCode === 0 ? 'success' : 'danger'}>
              {t('shell.termExitBadge', { code: exitCode })}
            </Badge>
          ) : (
            <Badge
              tone={
                status === 'open' ? 'success' : status === 'connecting' ? 'info' : 'neutral'
              }
            >
              {t(STATUS_LABEL[status])}
            </Badge>
          )}
          <button
            type="button"
            className="btn-ghost h-8 w-8 rounded-lg p-0"
            onClick={() => {
              close();
              onClose();
            }}
            title={t('shell.closeTerminal')}
            aria-label={t('shell.closeTerminal')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-400">
          {errorMsg}
        </div>
      )}

      <div
        ref={containerRef}
        className={cx('min-h-0 flex-1 p-2')}
        style={{ backgroundColor: XTERM_THEME.background }}
      />
    </div>
  );
}
