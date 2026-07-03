import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, SlidersHorizontal } from 'lucide-react';
import { pve } from '../../api/client';
import { FormField } from '../../components/FormField';
import { useT } from '../../lib/i18n';
import { Banner, QueryGate, TabHeader, str, type PveRow } from './util';

// Common datacenter options surfaced as editable fields (Proxmox returns many more).
interface OptField {
  key: string;
  labelKey: string;
  hintKey?: string;
  options?: string[]; // present => <select>
}

const KEYBOARD = ['', 'en-us', 'en-gb', 'de', 'de-ch', 'fr', 'fr-be', 'fr-ca', 'fr-ch', 'it', 'es', 'pt', 'pt-br', 'da', 'nl', 'no', 'pl', 'sv', 'fi', 'hu', 'sl', 'tr', 'ja'];
const CONSOLE = ['', 'applet', 'vv', 'html5', 'xtermjs'];

const FIELDS: OptField[] = [
  { key: 'keyboard', labelKey: 'optKeyboard', options: KEYBOARD },
  { key: 'console', labelKey: 'optConsole', options: CONSOLE },
  { key: 'language', labelKey: 'optLanguage', hintKey: 'optLanguageHint' },
  { key: 'email_from', labelKey: 'optEmailFrom' },
  { key: 'http_proxy', labelKey: 'optHttpProxy', hintKey: 'optHttpProxyHint' },
  { key: 'mac_prefix', labelKey: 'optMacPrefix' },
  { key: 'migration', labelKey: 'optMigration', hintKey: 'optMigrationHint' },
  { key: 'bwlimit', labelKey: 'optBwlimit', hintKey: 'optBwlimitHint' },
];

export function OptionsTab() {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['dc', 'options'],
    queryFn: () => pve.get<PveRow>('/pve/cluster/options'),
  });

  return (
    <div>
      <TabHeader title={t('datacenter.optionsTitle')} icon={SlidersHorizontal} />
      <QueryGate query={q} loading={t('datacenter.loadingOptions')}>
        {(data) => <OptionsForm initial={data} />}
      </QueryGate>
    </div>
  );
}

function OptionsForm({ initial }: { initial: PveRow }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    for (const f of FIELDS) v[f.key] = str(initial[f.key]);
    return v;
  });
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const mut = useMutation({
    mutationFn: () => {
      const payload: Record<string, unknown> = {};
      const del: string[] = [];
      for (const f of FIELDS) {
        const cur = values[f.key].trim();
        const orig = str(initial[f.key]);
        if (cur === orig) continue;
        if (cur) payload[f.key] = cur;
        else del.push(f.key); // cleared a previously-set option
      }
      if (del.length) payload.delete = del.join(',');
      return pve.put('/pve/cluster/options', payload);
    },
    onSuccess: () => {
      setSaved(true);
      qc.invalidateQueries({ queryKey: ['dc', 'options'] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : t('datacenter.failedSaveOptions')),
  });

  const set = (k: string, val: string) => {
    setValues((prev) => ({ ...prev, [k]: val }));
    setSaved(false);
  };

  return (
    <div className="card max-w-2xl p-5">
      {error && <Banner tone="error">{error}</Banner>}
      {saved && <Banner tone="success">{t('datacenter.optionsSaved')}</Banner>}

      {FIELDS.map((f) => (
        <FormField
          key={f.key}
          label={t(`datacenter.${f.labelKey}`)}
          hint={f.hintKey ? t(`datacenter.${f.hintKey}`) : undefined}
        >
          {f.options ? (
            <select className="input" value={values[f.key]} onChange={(e) => set(f.key, e.target.value)}>
              {f.options.map((o) => (
                <option key={o} value={o}>{o || t('datacenter.optDefault')}</option>
              ))}
            </select>
          ) : (
            <input className="input" value={values[f.key]} onChange={(e) => set(f.key, e.target.value)} />
          )}
        </FormField>
      ))}

      <div className="mt-2 flex justify-end">
        <button className="btn-primary" onClick={() => { setError(null); mut.mutate(); }} disabled={mut.isPending}>
          <Save className="h-4 w-4" aria-hidden /> {mut.isPending ? t('common.saving') : t('datacenter.saveOptions')}
        </button>
      </div>
    </div>
  );
}
