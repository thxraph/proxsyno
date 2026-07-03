import { Languages } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { LOCALE_NAMES, useT } from '../../lib/i18n';

export function LanguageSettings() {
  const { t, locale } = useT();
  return (
    <div className="max-w-2xl">
      <PageHeader title={t('regional.title')} description={t('regional.description')} />

      <div className="card p-5">
        <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Languages className="h-4 w-4 text-zinc-400" aria-hidden /> {t('common.language')}
        </h3>

        <p className="mb-2 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
          {t('regional.displayLanguage')}
        </p>
        <LanguageSwitcher className="inline-block" />

        <p className="mt-4 text-xs text-zinc-500">
          {t('regional.note', { language: LOCALE_NAMES[locale] })}
        </p>
      </div>
    </div>
  );
}
