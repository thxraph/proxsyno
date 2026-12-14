import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2, LogIn, RotateCw } from 'lucide-react';
import { useT } from '../lib/i18n';

// Shown after the user restarts the host. The server answers until the scheduled
// reboot fires (~3s), so "back" means: we saw /api/health fail at least once and
// it now answers again. Then a full page load picks up the (possibly new) bundle;
// the auth guard sends the user to /login if their session didn't survive.
const EXPECTED_SEC = 5 * 60;
const POLL_MS = 3000;

async function healthy(): Promise<boolean> {
  try {
    const res = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    return res.ok;
  } catch {
    return false;
  }
}

function fmt(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

export function Restarting() {
  const { t } = useT();
  const [start] = useState(() => Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [back, setBack] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, [start]);

  // Only a fresh in-app reboot must first see the server go down (it keeps
  // answering until the scheduled reboot fires). A reload or a direct visit
  // can accept the first healthy answer. The flag lives in history state, which
  // survives a reload, so read it once and clear it.
  const location = useLocation();
  const navigate = useNavigate();
  const [fromReboot] = useState(
    () => (location.state as { fromReboot?: boolean } | null)?.fromReboot === true,
  );
  // After a reload the down phase is already past: we're waiting to come back.
  const [wentDown, setWentDown] = useState(!fromReboot);
  useEffect(() => {
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  }, [location, navigate]);

  useEffect(() => {
    if (back) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let sawDown = !fromReboot;
    // Sequential polling (next check only after the previous one settled), so a
    // slow, stale success can never overtake a newer failure.
    const check = async () => {
      const ok = await healthy();
      if (cancelled) return;
      if (ok && sawDown) {
        setBack(true);
        return;
      }
      if (!ok && !sawDown) {
        sawDown = true;
        setWentDown(true);
      }
      timer = setTimeout(check, POLL_MS);
    };
    timer = setTimeout(check, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [back, fromReboot]);

  useEffect(() => {
    if (!back) return;
    const id = setTimeout(() => window.location.assign('/'), 2000);
    return () => clearTimeout(id);
  }, [back]);

  const overdue = elapsed > EXPECTED_SEC;
  const pct = Math.min(100, (elapsed / EXPECTED_SEC) * 100);

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 text-zinc-100">
      <div className="w-full max-w-md bg-zinc-900 p-8 text-center">
        <div className="mb-5 flex justify-center">
          {back ? (
            <CheckCircle2 className="h-10 w-10 text-emerald-400" aria-hidden />
          ) : (
            <RotateCw className="h-10 w-10 animate-spin text-orange-400 [animation-duration:2.5s]" aria-hidden />
          )}
        </div>
        <h1 className="text-lg font-semibold">
          {back ? t('shell.restartBack') : t('shell.restartingTitle')}
        </h1>
        <p className="mt-2 text-sm text-zinc-400">
          {back
            ? t('shell.restartRedirecting')
            : overdue
              ? t('shell.restartOverdue')
              : t('shell.restartingBody')}
        </p>

        {!back && (
          <>
            <div className="mt-6 font-mono text-3xl tabular-nums">{fmt(elapsed)}</div>
            <div className="mt-1 text-[10px] uppercase tracking-wider text-zinc-500">
              {t('shell.restartExpected', { time: fmt(EXPECTED_SEC) })}
            </div>
            <div className="mt-4 h-1 w-full bg-zinc-800">
              <div
                className={`h-1 transition-all ${overdue ? 'bg-amber-300' : 'bg-orange-500'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="mt-4 flex items-center justify-center gap-2 text-xs text-zinc-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              {wentDown ? t('shell.restartWaitingUp') : t('shell.restartWaitingDown')}
            </div>
          </>
        )}

        {(back || overdue) && (
          <button className="btn-primary mt-6" onClick={() => window.location.assign('/')}>
            <LogIn className="h-4 w-4" aria-hidden />
            {t('shell.restartOpenNow')}
          </button>
        )}
      </div>
    </div>
  );
}
