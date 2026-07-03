import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { LOCALES, useT, type Locale } from '../../lib/i18n';

// Applies the user's server-saved UI language on login so it follows them across
// devices. Mounts inside the authenticated shell (so ['prefs'] resolves), reads
// prefs.locale once, and hydrates it locally — without writing back. A locally
// stored choice already showed pre-login; the server value, when present, wins.
export function LocaleSync() {
  const { hydrateLocale } = useT();
  const applied = useRef(false);

  const prefsQ = useQuery({
    queryKey: ['prefs'],
    queryFn: () => api.get<{ locale?: string }>('/prefs'),
    staleTime: Infinity,
  });

  const serverLocale = prefsQ.data?.locale;
  useEffect(() => {
    if (applied.current || !serverLocale) return;
    if ((LOCALES as readonly string[]).includes(serverLocale)) {
      applied.current = true;
      hydrateLocale(serverLocale as Locale);
    }
  }, [serverLocale, hydrateLocale]);

  return null;
}
