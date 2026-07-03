import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { HardDrive, Loader2, Lock, ShieldCheck, User as UserIcon } from 'lucide-react';
import { ApiError, errMsg } from '../api/client';
import { useLogin, useMe, useVerifyTotp } from '../hooks/useAuth';
import { useT } from '../lib/i18n';
import { LanguageSwitcher } from '../components/LanguageSwitcher';

function nextTarget(): string {
  const params = new URLSearchParams(window.location.search);
  const next = params.get('next');
  // Only allow internal relative paths.
  if (next && next.startsWith('/') && !next.startsWith('//')) return next;
  return '/';
}

export function Login() {
  const { t } = useT();
  const navigate = useNavigate();
  const login = useLogin();
  const verifyTotp = useVerifyTotp();
  const { data: me } = useMe();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Second-factor step state.
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [code, setCode] = useState('');

  // If already authenticated, bounce to the app.
  useEffect(() => {
    if (me) navigate(nextTarget(), { replace: true });
  }, [me, navigate]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await login.mutateAsync({ username: username.trim(), password });
      if ('twoFactorRequired' in res) {
        setPendingToken(res.pendingToken);
        setCode('');
        return; // show the code step
      }
      navigate(nextTarget(), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setError(t('login.errNotPermitted'));
      else if (err instanceof ApiError && err.status === 401) setError(t('login.errBadCreds'));
      else setError(errMsg(err, t('login.errGeneric')));
    }
  };

  const onSubmitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingToken) return;
    setError(null);
    try {
      await verifyTotp.mutateAsync({ pendingToken, code: code.trim() });
      navigate(nextTarget(), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError(t('login.errBadCode'));
      else setError(errMsg(err, t('login.errVerify')));
    }
  };

  const backToPassword = () => {
    setPendingToken(null);
    setCode('');
    setError(null);
    setPassword('');
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-zinc-950 px-4">
      <div className="absolute right-4 top-4">
        <LanguageSwitcher />
      </div>
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent-600 text-white shadow-lg">
            <HardDrive className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              proxsyno
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('login.tagline')}</p>
          </div>
        </div>

        {pendingToken ? (
          <form onSubmit={onSubmitCode} className="card space-y-4 p-6">
            <div className="flex flex-col items-center gap-1 text-center">
              <ShieldCheck className="h-6 w-6 text-accent-500" aria-hidden />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {t('login.twoFactor')}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('login.twoFactorHint')}
              </p>
            </div>

            <div>
              <label htmlFor="code" className="label">
                {t('login.code')}
              </label>
              <input
                id="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                className="input text-center tracking-[0.4em]"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="000000"
              />
            </div>

            {error && (
              <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn-primary w-full"
              disabled={verifyTotp.isPending || !code}
            >
              {verifyTotp.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {verifyTotp.isPending ? t('login.verifying') : t('login.verify')}
            </button>
            <button
              type="button"
              onClick={backToPassword}
              className="w-full text-center text-xs text-slate-400 hover:text-slate-200"
            >
              {t('login.backToSignIn')}
            </button>
          </form>
        ) : (
        <form onSubmit={onSubmit} className="card space-y-4 p-6">
          <div>
            <label htmlFor="username" className="label">
              {t('login.username')}
            </label>
            <div className="relative">
              <UserIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="username"
                name="username"
                autoComplete="username"
                autoFocus
                required
                className="input pl-9"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="root"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="label">
              {t('login.password')}
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                className="input pl-9"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn-primary w-full"
            disabled={login.isPending || !username || !password}
          >
            {login.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {login.isPending ? t('login.signingIn') : t('login.signIn')}
          </button>
        </form>
        )}

        <p className="mt-4 text-center text-xs text-slate-400">{t('login.pamNote')}</p>
      </div>
    </div>
  );
}
