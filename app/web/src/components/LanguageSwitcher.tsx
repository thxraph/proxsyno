import { Languages } from 'lucide-react';
import { LOCALES, LOCALE_NAMES, useT } from '../lib/i18n';

// Compact language dropdown. Used on the Login page and the Control Panel
// Language panel. Writes through to the i18n provider (persists to localStorage).
export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, setLocale, t } = useT();
  return (
    <label className={className}>
      <span className="sr-only">{t('common.language')}</span>
      <span className="relative inline-flex items-center">
        <Languages
          className="pointer-events-none absolute left-2.5 h-4 w-4 text-zinc-400"
          aria-hidden
        />
        <select
          value={locale}
          onChange={(e) => setLocale(e.target.value as (typeof LOCALES)[number])}
          className="input h-9 cursor-pointer appearance-none pl-8 pr-8"
          aria-label={t('common.language')}
        >
          {LOCALES.map((l) => (
            <option key={l} value={l}>
              {LOCALE_NAMES[l]}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}
