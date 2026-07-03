import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import { api, errMsg } from '../../api/client';
import { Modal } from '../../components/Modal';
import { FormField } from '../../components/FormField';
import { useT } from '../../lib/i18n';
import { DestinationPicker } from './DestinationPicker';
import type { DownloadCapabilities, DownloadJob } from './types';

const URL_RE = /^(https?|magnet):/i;

export function AddDownloadModal({
  capabilities,
  onClose,
}: {
  capabilities?: DownloadCapabilities;
  onClose: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const [dest, setDest] = useState('/mnt');
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (body: { url: string; dest: string }) =>
      api.post<DownloadJob>('/downloads', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      onClose();
    },
    onError: (e) => setError(errMsg(e, t('media.failedAddDownload'))),
  });

  const onSubmit = () => {
    setError(null);
    const trimmed = url.trim();
    if (!URL_RE.test(trimmed)) {
      setError(t('media.enterUrlError'));
      return;
    }
    if (trimmed.toLowerCase().startsWith('magnet:') && capabilities && !capabilities.magnet) {
      setError(t('media.magnetNeedsAria'));
      return;
    }
    mut.mutate({ url: trimmed, dest });
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={
        <span className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-accent-400" aria-hidden /> {t('media.addDownload')}
        </span>
      }
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? t('media.adding') : t('media.addDownload')}
          </button>
        </>
      }
    >
      {error && (
        <div className="mb-4 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-400">{error}</div>
      )}

      <FormField
        label="URL"
        required
        hint={capabilities?.magnet ? t('media.urlHintMagnet') : t('media.urlHintNoMagnet')}
      >
        <input
          className="input"
          value={url}
          autoFocus
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !mut.isPending && onSubmit()}
          placeholder="https://example.com/file.iso"
        />
      </FormField>

      <FormField label={t('media.destinationFolder')} required>
        <DestinationPicker value={dest} onChange={setDest} />
      </FormField>
    </Modal>
  );
}
