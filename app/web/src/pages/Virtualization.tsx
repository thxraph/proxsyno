import { lazy, Suspense, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArchiveRestore,
  Boxes,
  ChevronDown,
  ChevronLeft,
  Container,
  MonitorPlay,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Settings2,
  Square,
  Terminal as TerminalIcon,
} from 'lucide-react';
import { api, errMsg } from '../api/client';
import type {
  BackupArchive,
  Guest,
  GuestAction,
  GuestType,
  LxcCreateInput,
  ProxmoxAvailable,
  ProxmoxOptions,
  RestoreInput,
  ScriptMeta,
  VmCreateInput,
} from '../lib/types';
import { cx, formatBytes, formatUnix, formatUptime } from '../lib/format';
import { PageHeader } from '../components/PageHeader';
import { IconBtn } from '../components/IconBtn';
import { SubmitError } from '../components/SubmitError';
import { DataTable, type Column } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Modal } from '../components/Modal';
import { FormField } from '../components/FormField';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorState, LoadingState } from '../components/states';
import { ProgressBar } from '../components/ProgressBar';
// xterm is heavy and only needed when a community-script console opens — code-split it.
const Terminal = lazy(() =>
  import('../components/Terminal').then((m) => ({ default: m.Terminal })),
);
import { GuestDetail, type TabId } from './guest/GuestDetail';
import { Toggle } from './Shares';
import { useT } from '../lib/i18n';

type TFn = (key: string, vars?: Record<string, string | number>) => string;

const ACTION_KEYS: Record<string, string> = {
  start: 'actionStart',
  stop: 'actionStop',
  reboot: 'actionReboot',
  shutdown: 'actionShutdown',
};

function actionVerb(t: TFn, a: GuestAction): string {
  return t(`guest.${ACTION_KEYS[a] ?? 'actionStart'}`);
}

const STATUS_KEYS: Record<string, string> = {
  running: 'statusRunning',
  stopped: 'statusStopped',
  paused: 'statusPaused',
  unknown: 'statusUnknown',
};

function statusLabel(t: TFn, status: string): string {
  return STATUS_KEYS[status] ? t(`guest.${STATUS_KEYS[status]}`) : status;
}

const GUESTS_REFETCH_MS = 5000;

// Actions that change a running guest in a disruptive way → confirm first.
const CONFIRM_ACTIONS: GuestAction[] = ['stop', 'reboot', 'shutdown'];

export function Virtualization() {
  const { t } = useT();
  const availQ = useQuery({
    queryKey: ['proxmox', 'available'],
    queryFn: () => api.get<ProxmoxAvailable>('/proxmox/available'),
    staleTime: 60_000,
  });

  const [activeScript, setActiveScript] = useState<ScriptMeta | null>(null);

  if (availQ.isLoading) {
    return (
      <div>
        <PageHeader title={t('guest.title')} description={t('guest.description')} />
        <LoadingState label={t('guest.checkingProxmox')} />
      </div>
    );
  }

  if (availQ.isError) {
    return (
      <div>
        <PageHeader title={t('guest.title')} description={t('guest.description')} />
        <ErrorState error={availQ.error} onRetry={() => availQ.refetch()} />
      </div>
    );
  }

  if (!availQ.data?.isProxmox) {
    return (
      <div>
        <PageHeader title={t('guest.title')} description={t('guest.description')} />
        <EmptyState
          icon={Server}
          title={t('guest.notDetectedTitle')}
          message={t('guest.notDetectedMessage')}
        />
      </div>
    );
  }

  // Active community-script terminal takes over the page until closed.
  if (activeScript) {
    return (
      <div>
        <PageHeader
          title={t('guest.title')}
          description={t('guest.runningScript')}
          actions={
            <button className="btn-secondary" onClick={() => setActiveScript(null)}>
              {t('guest.backToGuests')}
            </button>
          }
        />
        <Suspense fallback={<div className="p-4 text-sm text-zinc-400">{t('guest.loadingTerminal')}</div>}>
          <Terminal
            slug={activeScript.slug}
            name={activeScript.name}
            onClose={() => setActiveScript(null)}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <GuestsView
      node={availQ.data.node}
      pveVersion={availQ.data.pveVersion}
      onLaunchScript={setActiveScript}
    />
  );
}

function GuestsView({
  node,
  pveVersion,
  onLaunchScript,
}: {
  node: string;
  pveVersion?: string;
  onLaunchScript: (s: ScriptMeta) => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const guestsQ = useQuery({
    queryKey: ['proxmox', 'guests'],
    queryFn: () => api.get<Guest[]>('/proxmox/guests'),
    refetchInterval: GUESTS_REFETCH_MS,
  });

  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [selected, setSelected] = useState<Guest | null>(null);
  const [selectedTab, setSelectedTab] = useState<TabId>('summary');
  const [pendingAction, setPendingAction] = useState<{ guest: Guest; action: GuestAction } | null>(
    null,
  );

  // Open a guest's detail view, optionally jumping straight to a tab (e.g. Console).
  const openGuest = (guest: Guest, tab: TabId = 'summary') => {
    setSelectedTab(tab);
    setSelected(guest);
  };

  const actionMut = useMutation({
    mutationFn: ({ guest, action }: { guest: Guest; action: GuestAction }) =>
      api.post<{ ok: true }>(
        `/proxmox/guests/${guest.type}/${guest.vmid}/${action}`,
        undefined,
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: ['proxmox', 'guests'] }),
  });

  const runAction = (guest: Guest, action: GuestAction) => {
    if (CONFIRM_ACTIONS.includes(action)) {
      setPendingAction({ guest, action });
    } else {
      actionMut.mutate({ guest, action });
    }
  };

  // Selected guest takes over the page (mirrors the community-script terminal).
  if (selected) {
    return (
      <div>
        <PageHeader
          title={selected.name || `guest-${selected.vmid}`}
          description={t('guest.guestSubtitle', {
            kind: selected.type === 'qemu' ? 'VM' : 'LXC',
            vmid: selected.vmid,
            node: selected.node,
          })}
          actions={
            <button className="btn-secondary" onClick={() => setSelected(null)}>
              <ChevronLeft className="h-4 w-4" /> {t('guest.backToGuests')}
            </button>
          }
        />
        <GuestDetail key={`${selected.type}-${selected.vmid}`} guest={selected} initialTab={selectedTab} />
      </div>
    );
  }

  const columns: Column<Guest>[] = [
    {
      key: 'name',
      header: t('guest.colName'),
      render: (g) => (
        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
          {g.type === 'qemu' ? (
            <MonitorPlay className="h-4 w-4 text-slate-400" />
          ) : (
            <Container className="h-4 w-4 text-slate-400" />
          )}
          {g.name || `guest-${g.vmid}`}
          {g.template && <Badge tone="neutral">{t('guest.templateBadge')}</Badge>}
        </span>
      ),
    },
    {
      key: 'type',
      header: t('guest.colType'),
      render: (g) => (
        <Badge tone={g.type === 'qemu' ? 'accent' : 'info'}>
          {g.type === 'qemu' ? 'VM' : 'LXC'}
        </Badge>
      ),
    },
    {
      key: 'vmid',
      header: 'VMID',
      align: 'right',
      render: (g) => <span className="tabular-nums">{g.vmid}</span>,
    },
    {
      key: 'status',
      header: t('guest.colStatus'),
      render: (g) => <StatusBadge status={g.status} />,
    },
    {
      key: 'cpu',
      header: 'CPU',
      render: (g) => (
        <div className="w-32">
          <ProgressBar value={g.cpu * 100} showLabel autoTone />
        </div>
      ),
    },
    {
      key: 'mem',
      header: t('guest.colMemory'),
      render: (g) => (
        <div className="w-40">
          <ProgressBar value={g.maxmem ? (g.mem / g.maxmem) * 100 : 0} showLabel autoTone />
          <p className="mt-0.5 text-[11px] tabular-nums text-slate-400">
            {formatBytes(g.mem)} / {formatBytes(g.maxmem)}
          </p>
        </div>
      ),
    },
    {
      key: 'uptime',
      header: t('guest.colUptime'),
      render: (g) =>
        g.status === 'running' ? (
          <span className="tabular-nums text-xs">{formatUptime(g.uptimeSec)}</span>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (g) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <IconBtn
            title={t('guest.manage')}
            onClick={() => openGuest(g)}
            icon={Settings2}
          />
          <IconBtn
            title={t('guest.tabConsole')}
            onClick={() => openGuest(g, 'console')}
            icon={TerminalIcon}
          />
          <GuestActions guest={g} onAction={runAction} busy={actionMut.isPending} />
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('guest.title')}
        description={`${t('guest.nodeDescription', { node })}${pveVersion ? ` · PVE ${pveVersion}` : ''}`}
        actions={
          <>
            <button className="btn-secondary" onClick={() => guestsQ.refetch()}>
              <RefreshCw className="h-4 w-4" /> {t('common.refresh')}
            </button>
            <button className="btn-secondary" onClick={() => setRestoring(true)}>
              <ArchiveRestore className="h-4 w-4" /> {t('guest.restore')}
            </button>
            <button className="btn-primary" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> {t('common.create')}
            </button>
          </>
        }
      />

      {guestsQ.isLoading ? (
        <LoadingState label={t('guest.loadingGuests')} />
      ) : guestsQ.isError ? (
        <ErrorState error={guestsQ.error} onRetry={() => guestsQ.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={guestsQ.data ?? []}
          rowKey={(g) => `${g.type}-${g.vmid}`}
          onRowClick={(g) => openGuest(g)}
          emptyMessage={t('guest.noGuests')}
        />
      )}

      {creating && (
        <CreateWizard
          onClose={() => setCreating(false)}
          onLaunchScript={(s) => {
            setCreating(false);
            onLaunchScript(s);
          }}
        />
      )}

      {restoring && (
        <RestoreWizard
          onClose={() => setRestoring(false)}
          onRestored={() => {
            setRestoring(false);
            qc.invalidateQueries({ queryKey: ['proxmox', 'guests'] });
          }}
        />
      )}

      <ConfirmDialog
        open={!!pendingAction}
        title={pendingAction ? t('guest.actionGuestTitle', { action: actionVerb(t, pendingAction.action) }) : ''}
        message={
          pendingAction ? (
            <>
              {actionVerb(t, pendingAction.action)} <strong>{pendingAction.guest.name}</strong> (
              {pendingAction.guest.type === 'qemu' ? 'VM' : 'LXC'} {pendingAction.guest.vmid})?
            </>
          ) : (
            ''
          )
        }
        confirmLabel={pendingAction ? actionVerb(t, pendingAction.action) : t('common.confirm')}
        busy={actionMut.isPending}
        onCancel={() => setPendingAction(null)}
        onConfirm={async () => {
          if (!pendingAction) return;
          await actionMut.mutateAsync(pendingAction);
          setPendingAction(null);
        }}
      />
    </div>
  );
}

function StatusBadge({ status }: { status: Guest['status'] }) {
  const { t } = useT();
  const tone =
    status === 'running' ? 'success' : status === 'paused' ? 'warning' : status === 'stopped' ? 'neutral' : 'danger';
  return <Badge tone={tone}>{statusLabel(t, status)}</Badge>;
}

function GuestActions({
  guest,
  onAction,
  busy,
}: {
  guest: Guest;
  onAction: (g: Guest, a: GuestAction) => void;
  busy: boolean;
}) {
  const { t } = useT();
  const running = guest.status === 'running';
  return (
    <div className="flex justify-end gap-1">
      {running ? (
        <>
          <IconBtn
            title={t('guest.actionReboot')}
            disabled={busy}
            onClick={() => onAction(guest, 'reboot')}
            icon={RotateCcw}
          />
          <IconBtn
            title={t('guest.actionShutdown')}
            disabled={busy}
            onClick={() => onAction(guest, 'shutdown')}
            icon={Power}
          />
          <IconBtn
            title={t('guest.actionStop')}
            disabled={busy}
            danger
            onClick={() => onAction(guest, 'stop')}
            icon={Square}
          />
        </>
      ) : (
        <IconBtn
          title={t('guest.actionStart')}
          disabled={busy}
          onClick={() => onAction(guest, 'start')}
          icon={Play}
        />
      )}
    </div>
  );
}

/* ------------------------------ create wizard ----------------------------- */

type WizardTab = 'vm' | 'lxc' | 'script';

function CreateWizard({
  onClose,
  onLaunchScript,
}: {
  onClose: () => void;
  onLaunchScript: (s: ScriptMeta) => void;
}) {
  const { t } = useT();
  const [tab, setTab] = useState<WizardTab>('vm');

  const optionsQ = useQuery({
    queryKey: ['proxmox', 'options'],
    queryFn: () => api.get<ProxmoxOptions>('/proxmox/options'),
    enabled: tab === 'vm' || tab === 'lxc',
    staleTime: 30_000,
  });

  return (
    <Modal open onClose={onClose} size="lg" title={t('guest.createGuestTitle')}>
      <div className="mb-4 inline-flex rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
        <WizardTabButton active={tab === 'vm'} onClick={() => setTab('vm')} icon={MonitorPlay} label={t('guest.tabVm')} />
        <WizardTabButton active={tab === 'lxc'} onClick={() => setTab('lxc')} icon={Boxes} label={t('guest.tabLxc')} />
        <WizardTabButton active={tab === 'script'} onClick={() => setTab('script')} icon={TerminalIcon} label={t('guest.tabScript')} />
      </div>

      {tab === 'script' ? (
        <ScriptTab onLaunch={onLaunchScript} />
      ) : optionsQ.isLoading ? (
        <LoadingState label={t('guest.loadingOptions')} />
      ) : optionsQ.isError ? (
        <ErrorState error={optionsQ.error} onRetry={() => optionsQ.refetch()} />
      ) : optionsQ.data ? (
        <GuestForm key={tab} kind={tab} options={optionsQ.data} onClose={onClose} />
      ) : null}
    </Modal>
  );
}

function WizardTabButton({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof MonitorPlay;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
        active
          ? 'bg-accent-600 text-white'
          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
      )}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
}

// Storages capable of holding a given content type.
function storagesFor(options: ProxmoxOptions, content: string) {
  return options.storages.filter((s) => s.content.includes(content));
}

const HOSTNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/;

// Shared cores/RAM/disk row — identical for VMs and containers.
function ResourceFields({
  cores,
  memoryMB,
  diskGB,
  setCores,
  setMemoryMB,
  setDiskGB,
  errors,
}: {
  cores: string;
  memoryMB: string;
  diskGB: string;
  setCores: (v: string) => void;
  setMemoryMB: (v: string) => void;
  setDiskGB: (v: string) => void;
  errors: Record<string, string>;
}) {
  const { t } = useT();
  return (
    <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
      <FormField label={t('guest.cores')} required error={errors.cores}>
        <input className="input" type="number" min={1} value={cores} onChange={(e) => setCores(e.target.value)} />
      </FormField>
      <FormField label={t('guest.ramMb')} required error={errors.memoryMB}>
        <input className="input" type="number" min={16} step={16} value={memoryMB} onChange={(e) => setMemoryMB(e.target.value)} />
      </FormField>
      <FormField label={t('guest.diskGb')} required error={errors.diskGB}>
        <input className="input" type="number" min={1} value={diskGB} onChange={(e) => setDiskGB(e.target.value)} />
      </FormField>
    </div>
  );
}

// Shared create mutation — same success handling for both kinds, endpoint/message differ.
function useGuestCreate(
  kind: 'vm' | 'lxc',
  onClose: () => void,
  onError: (msg: string) => void,
) {
  const { t } = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: VmCreateInput | LxcCreateInput) =>
      api.post<{ vmid: number }>(kind === 'vm' ? '/proxmox/vm' : '/proxmox/lxc', payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['proxmox', 'guests'] });
      onClose();
    },
    onError: (e) =>
      onError(errMsg(e, kind === 'vm' ? t('guest.createVmError') : t('guest.createLxcError'))),
  });
}

/* ------------------------------- guest form ------------------------------- */

function GuestForm({
  kind,
  options,
  onClose,
}: {
  kind: 'vm' | 'lxc';
  options: ProxmoxOptions;
  onClose: () => void;
}) {
  const { t } = useT();
  const isVm = kind === 'vm';
  const storages = useMemo(
    () => storagesFor(options, isVm ? 'images' : 'rootdir'),
    [options, isVm],
  );

  const [name, setName] = useState('');
  const [hostname, setHostname] = useState('');
  const [cores, setCores] = useState('1');
  const [memoryMB, setMemoryMB] = useState(isVm ? '2048' : '512');
  const [diskGB, setDiskGB] = useState(isVm ? '32' : '8');
  const [storage, setStorage] = useState(storages[0]?.name ?? '');
  const [bridge, setBridge] = useState(options.bridges[0]?.name ?? '');
  // VM-only
  const [isoVolid, setIsoVolid] = useState('');
  const [ostype, setOstype] = useState('');
  // VM-only cloud-init (optional; collapsed by default)
  const [ciOpen, setCiOpen] = useState(false);
  const [ciuser, setCiuser] = useState('');
  const [sshkeys, setSshkeys] = useState('');
  const [ipconfig0, setIpconfig0] = useState('');
  // LXC-only
  const [templateVolid, setTemplateVolid] = useState(options.templates[0]?.volid ?? '');
  const [password, setPassword] = useState('');
  const [unprivileged, setUnprivileged] = useState(true);
  const [startOnCreate, setStartOnCreate] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const mut = useGuestCreate(kind, onClose, setSubmitError);

  // Storage/bridge selects are shared markup; only the storage source list and hint differ by kind.
  const storageField = (
    <FormField
      label={t('guest.storage')}
      required
      error={errors.storage}
      hint={isVm ? t('guest.storageHint') : undefined}
    >
      <select className="input" value={storage} onChange={(e) => setStorage(e.target.value)}>
        {storages.length === 0 && (
          <option value="">{isVm ? t('guest.noImageStorage') : t('guest.noRootdirStorage')}</option>
        )}
        {storages.map((s) => (
          <option key={s.name} value={s.name}>
            {s.name} ({t('guest.freeAmount', { size: formatBytes(s.availBytes) })})
          </option>
        ))}
      </select>
    </FormField>
  );

  const bridgeField = (
    <FormField label={t('guest.networkBridge')} required error={errors.bridge}>
      <select className="input" value={bridge} onChange={(e) => setBridge(e.target.value)}>
        {options.bridges.length === 0 && <option value="">{t('guest.noBridges')}</option>}
        {options.bridges.map((b) => (
          <option key={b.name} value={b.name}>
            {b.name}
          </option>
        ))}
      </select>
    </FormField>
  );

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (isVm) {
      if (!name.trim()) next.name = t('guest.nameRequired');
    } else {
      if (!HOSTNAME_RE.test(hostname)) next.hostname = t('guest.hostnameInvalid');
      if (!templateVolid) next.templateVolid = t('guest.selectTemplate');
    }
    if (!(Number(cores) >= 1)) next.cores = t('guest.minCores');
    if (!(Number(memoryMB) >= 16)) next.memoryMB = t('guest.minRam');
    if (!(Number(diskGB) >= 1)) next.diskGB = t('guest.minDisk');
    if (!storage) next.storage = t('guest.selectStorage');
    if (!bridge) next.bridge = t('guest.selectBridge');
    if (!isVm && password.length < 5) next.password = t('guest.minPassword');
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = () => {
    setSubmitError(null);
    if (!validate()) return;
    if (isVm) {
      const payload: VmCreateInput = {
        name: name.trim(),
        cores: Number(cores),
        memoryMB: Number(memoryMB),
        diskGB: Number(diskGB),
        storage,
        bridge,
      };
      if (isoVolid) payload.isoVolid = isoVolid;
      if (ostype) payload.ostype = ostype;
      if (ciuser.trim()) payload.ciuser = ciuser.trim();
      if (sshkeys.trim()) payload.sshkeys = sshkeys.trim();
      if (ipconfig0.trim()) payload.ipconfig0 = ipconfig0.trim();
      mut.mutate(payload);
    } else {
      mut.mutate({
        hostname: hostname.trim(),
        templateVolid,
        cores: Number(cores),
        memoryMB: Number(memoryMB),
        diskGB: Number(diskGB),
        storage,
        bridge,
        password,
        unprivileged,
        startOnCreate,
      });
    }
  };

  return (
    <div>
      {submitError && <SubmitError message={submitError} />}

      {isVm ? (
        <FormField label={t('guest.name')} required error={errors.name}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="my-vm" />
        </FormField>
      ) : (
        <>
          <FormField label={t('guest.hostname')} required error={errors.hostname}>
            <input className="input" value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="my-container" />
          </FormField>

          <FormField label={t('guest.template')} required error={errors.templateVolid} hint={t('guest.templateHint')}>
            <select className="input" value={templateVolid} onChange={(e) => setTemplateVolid(e.target.value)}>
              {options.templates.length === 0 && <option value="">{t('guest.noTemplates')}</option>}
              {options.templates.map((t) => (
                <option key={t.volid} value={t.volid}>
                  {t.name}
                </option>
              ))}
            </select>
          </FormField>
        </>
      )}

      <ResourceFields
        cores={cores}
        memoryMB={memoryMB}
        diskGB={diskGB}
        setCores={setCores}
        setMemoryMB={setMemoryMB}
        setDiskGB={setDiskGB}
        errors={errors}
      />

      {isVm ? (
        <>
          {storageField}

          <FormField label={t('guest.installIso')} hint={t('guest.isoHint')}>
            <select className="input" value={isoVolid} onChange={(e) => setIsoVolid(e.target.value)}>
              <option value="">{t('guest.noIso')}</option>
              {options.isos.map((iso) => (
                <option key={iso.volid} value={iso.volid}>
                  {iso.volid} ({formatBytes(iso.sizeBytes)})
                </option>
              ))}
            </select>
          </FormField>

          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {bridgeField}
            <FormField label={t('guest.osType')} hint={t('guest.hintOptional')}>
              <select className="input" value={ostype} onChange={(e) => setOstype(e.target.value)}>
                <option value="">{t('guest.defaultOption')}</option>
                {options.osTypes.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="mt-1 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setCiOpen((v) => !v)}
              className="flex w-full items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300"
            >
              <ChevronDown className={cx('h-4 w-4 transition-transform', ciOpen ? '' : '-rotate-90')} />
              Cloud-Init
              <span className="text-xs font-normal text-slate-400">{t('guest.optionalTag')}</span>
            </button>

            {ciOpen && (
              <div className="mt-3">
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  <FormField label={t('guest.user')} hint={t('guest.ciUserHint')}>
                    <input className="input" value={ciuser} onChange={(e) => setCiuser(e.target.value)} placeholder="ubuntu" />
                  </FormField>
                  <FormField label={t('guest.ipConfig')} hint={t('guest.ipConfigHint')}>
                    <input className="input" value={ipconfig0} onChange={(e) => setIpconfig0(e.target.value)} placeholder="ip=dhcp" />
                  </FormField>
                </div>
                <FormField label={t('guest.sshKey')} hint={t('guest.sshKeyHint')}>
                  <textarea
                    className="input"
                    rows={3}
                    value={sshkeys}
                    onChange={(e) => setSshkeys(e.target.value)}
                    placeholder="ssh-ed25519 AAAA…"
                  />
                </FormField>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {storageField}
            {bridgeField}
          </div>

          <FormField label={t('guest.rootPassword')} required error={errors.password} hint={t('guest.rootPasswordHint')}>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="••••••••"
            />
          </FormField>

          <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
            <Toggle label={t('guest.unprivileged')} checked={unprivileged} onChange={setUnprivileged} />
            <Toggle label={t('guest.startAfterCreate')} checked={startOnCreate} onChange={setStartOnCreate} />
          </div>
        </>
      )}

      <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
        <p className="text-xs text-slate-400">{t('guest.nextVmid', { id: options.nextId })}</p>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? t('guest.creating') : isVm ? t('guest.createVm') : t('guest.createLxc')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ restore wizard ---------------------------- */

// Backup archives encode their guest kind in the volid (vzdump-qemu-… / vzdump-lxc-…).
function inferGuestType(volid: string): GuestType {
  return /lxc|openvz/i.test(volid) ? 'lxc' : 'qemu';
}

function RestoreWizard({
  onClose,
  onRestored,
}: {
  onClose: () => void;
  onRestored: () => void;
}) {
  const { t } = useT();
  const optionsQ = useQuery({
    queryKey: ['proxmox', 'options'],
    queryFn: () => api.get<ProxmoxOptions>('/proxmox/options'),
    staleTime: 30_000,
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <ArchiveRestore className="h-4 w-4 text-accent-500" aria-hidden /> {t('guest.restoreBackupTitle')}
        </span>
      }
    >
      {optionsQ.isLoading ? (
        <LoadingState label={t('guest.loadingOptions')} />
      ) : optionsQ.isError ? (
        <ErrorState error={optionsQ.error} onRetry={() => optionsQ.refetch()} />
      ) : optionsQ.data ? (
        <RestoreForm options={optionsQ.data} onClose={onClose} onRestored={onRestored} />
      ) : null}
    </Modal>
  );
}

function RestoreForm({
  options,
  onClose,
  onRestored,
}: {
  options: ProxmoxOptions;
  onClose: () => void;
  onRestored: () => void;
}) {
  const { t } = useT();
  const backupStorages = useMemo(() => storagesFor(options, 'backup'), [options]);

  const [sourceStorage, setSourceStorage] = useState(backupStorages[0]?.name ?? '');
  const [volid, setVolid] = useState('');
  const [type, setType] = useState<GuestType>('qemu');
  const [vmid, setVmid] = useState(String(options.nextId));
  const [targetStorage, setTargetStorage] = useState('');
  const [force, setForce] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  const backupsQ = useQuery({
    queryKey: ['proxmox', 'backups', sourceStorage],
    queryFn: () =>
      api.get<BackupArchive[]>(`/proxmox/backups?storage=${encodeURIComponent(sourceStorage)}`),
    enabled: !!sourceStorage,
  });

  const archives = backupsQ.data ?? [];
  const selected = archives.find((a) => a.volid === volid) ?? null;

  // Seed type/vmid from the chosen archive (both stay editable afterwards).
  const onSelectArchive = (v: string) => {
    setVolid(v);
    const a = archives.find((x) => x.volid === v);
    if (a) {
      setType(inferGuestType(a.volid));
      if (a.vmid) setVmid(String(a.vmid));
    }
  };

  const targetStorages = useMemo(
    () => storagesFor(options, type === 'qemu' ? 'images' : 'rootdir'),
    [options, type],
  );
  const effectiveTargetStorage = targetStorage || targetStorages[0]?.name || '';

  const mut = useMutation({
    mutationFn: (payload: RestoreInput) => api.post<{ vmid: number }>('/proxmox/restore', payload),
    onSuccess: onRestored,
    onError: (e) => setSubmitError(errMsg(e, t('guest.restoreError'))),
  });

  const vmidNum = Number(vmid);
  const canSubmit =
    !!volid &&
    Number.isInteger(vmidNum) &&
    vmidNum > 0 &&
    !!effectiveTargetStorage &&
    (!force || confirmText === vmid) &&
    !mut.isPending;

  const onSubmit = () => {
    setSubmitError(null);
    const payload: RestoreInput = {
      volid,
      storage: effectiveTargetStorage,
      vmid: vmidNum,
      type,
    };
    if (force) payload.force = true;
    mut.mutate(payload);
  };

  return (
    <div>
      {submitError && <SubmitError message={submitError} />}

      <FormField label={t('guest.sourceStorage')} hint={t('guest.sourceStorageHint')}>
        <select
          className="input"
          value={sourceStorage}
          onChange={(e) => {
            setSourceStorage(e.target.value);
            setVolid('');
          }}
        >
          {backupStorages.length === 0 && <option value="">{t('guest.noBackupStorage')}</option>}
          {backupStorages.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </FormField>

      <FormField label={t('guest.backupArchive')} required>
        {backupsQ.isLoading ? (
          <p className="py-2 text-xs text-slate-400">{t('guest.loadingArchives')}</p>
        ) : (
          <select className="input" value={volid} onChange={(e) => onSelectArchive(e.target.value)}>
            <option value="">{t('guest.selectArchive')}</option>
            {archives.map((a) => (
              <option key={a.volid} value={a.volid}>
                {a.volid} · {formatBytes(a.sizeBytes)} · {formatUnix(a.ctime)}
              </option>
            ))}
          </select>
        )}
        {!backupsQ.isLoading && archives.length === 0 && (
          <p className="mt-1 text-xs text-slate-400">{t('guest.noBackupsOnStorage')}</p>
        )}
      </FormField>

      {selected && (
        <>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            <FormField label={t('guest.guestType')} hint={t('guest.guestTypeHint')}>
              <select
                className="input"
                value={type}
                onChange={(e) => setType(e.target.value as GuestType)}
              >
                <option value="qemu">{t('guest.guestTypeQemu')}</option>
                <option value="lxc">{t('guest.tabLxc')}</option>
              </select>
            </FormField>
            <FormField label={t('guest.targetVmid')} required hint={t('guest.targetVmidHint')}>
              <input
                className="input"
                type="number"
                min={1}
                value={vmid}
                onChange={(e) => setVmid(e.target.value)}
              />
            </FormField>
          </div>

          <FormField label={t('guest.targetStorage')} required hint={t('guest.targetStorageHintRestore')}>
            <select
              className="input"
              value={effectiveTargetStorage}
              onChange={(e) => setTargetStorage(e.target.value)}
            >
              {targetStorages.length === 0 && <option value="">{t('guest.noCompatibleStorage')}</option>}
              {targetStorages.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name} ({t('guest.freeAmount', { size: formatBytes(s.availBytes) })})
                </option>
              ))}
            </select>
          </FormField>

          <div className="mt-1 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
            <Toggle
              label={t('guest.forceToggle')}
              checked={force}
              onChange={(v) => {
                setForce(v);
                setConfirmText('');
              }}
            />
            {force && (
              <>
                <div className="mt-2 flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>
                    {t('guest.forceWarnA')} <strong>{t('guest.forceWarnDestroys')}</strong>{' '}
                    {t('guest.forceWarnB', { vmid })}{' '}
                    <span className="font-mono font-semibold">{vmid}</span> {t('guest.forceWarnConfirm')}
                  </span>
                </div>
                <input
                  className="input mt-2"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder={t('guest.typeToConfirm', { vmid })}
                />
              </>
            )}
          </div>
        </>
      )}

      <div className="mt-4 flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
        <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
          {t('common.cancel')}
        </button>
        <button
          className={force ? 'btn-danger' : 'btn-primary'}
          onClick={onSubmit}
          disabled={!canSubmit}
        >
          <ArchiveRestore className="h-4 w-4" />
          {mut.isPending ? t('guest.restoring') : t('guest.restore')}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------- script tab ------------------------------- */

function ScriptTab({ onLaunch }: { onLaunch: (s: ScriptMeta) => void }) {
  const { t } = useT();
  const scriptsQ = useQuery({
    queryKey: ['proxmox', 'scripts'],
    queryFn: () => api.get<ScriptMeta[]>('/proxmox/scripts'),
    staleTime: 6 * 60 * 60 * 1000,
  });

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState<ScriptMeta | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const s of scriptsQ.data ?? []) if (s.category) set.add(s.category);
    return Array.from(set).sort();
  }, [scriptsQ.data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (scriptsQ.data ?? []).filter((s) => {
      if (category && s.category !== category) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        (s.description?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [scriptsQ.data, query, category]);

  // Group the (filtered) scripts by category for section headers, mirroring the
  // community-scripts site. Uncategorised scripts (new upstream additions not in
  // the metadata snapshot) collect in a trailing "Other" bucket.
  const OTHER = '__other__';
  const groups = useMemo(() => {
    const map = new Map<string, ScriptMeta[]>();
    for (const s of filtered) {
      const key = s.category ?? OTHER;
      const bucket = map.get(key);
      if (bucket) bucket.push(s);
      else map.set(key, [s]);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === OTHER) return 1; // uncategorised always last
      if (b === OTHER) return -1;
      return a.localeCompare(b);
    });
  }, [filtered]);

  if (selected) {
    return (
      <div>
        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                {t('guest.scriptWarnTitle')}
              </p>
              <p className="mt-1 text-sm text-amber-700 dark:text-amber-300/90">
                {t('guest.scriptWarnBody')}
              </p>
            </div>
          </div>
        </div>

        <div className="mb-4 space-y-2">
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-400">{t('guest.scriptLabel')}</p>
            <p className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
              {selected.name}
              <Badge tone={selected.kind === 'vm' ? 'info' : 'neutral'}>
                {selected.kind === 'vm' ? 'VM' : 'LXC'}
              </Badge>
            </p>
          </div>
          {selected.description && (
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">{t('guest.descriptionLabel')}</p>
              <p className="text-sm text-slate-600 dark:text-slate-300">{selected.description}</p>
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-400">{t('guest.sourceUrl')}</p>
            <a
              href={selected.url}
              target="_blank"
              rel="noreferrer noopener"
              className="break-all font-mono text-xs text-accent-600 hover:underline dark:text-accent-400"
            >
              {selected.url}
            </a>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
          <button className="btn-secondary" onClick={() => setSelected(null)}>
            {t('common.back')}
          </button>
          <button className="btn-primary" onClick={() => onLaunch(selected)}>
            <TerminalIcon className="h-4 w-4" /> {t('guest.runInTerminal')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            className="input pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('guest.searchScripts')}
          />
        </div>
        {categories.length > 0 && (
          <select
            className="input sm:w-48"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t('guest.allCategories')}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
      </div>

      {scriptsQ.isLoading ? (
        <LoadingState label={t('guest.loadingScripts')} />
      ) : scriptsQ.isError ? (
        <ErrorState error={scriptsQ.error} onRetry={() => scriptsQ.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState title={t('guest.noScriptsTitle')} message={t('guest.noScriptsMessage')} />
      ) : (
        <div className="max-h-96 space-y-3 overflow-y-auto rounded-lg border border-slate-200 p-1.5 dark:border-slate-800">
          {groups.map(([cat, items]) => (
            <section key={cat}>
              <div className="sticky top-0 z-10 -mx-1.5 flex items-center gap-2 border-b border-slate-100 bg-white/95 px-3 py-1.5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {cat === OTHER ? t('guest.otherCategory') : cat}
                </h4>
                <Badge tone="neutral">{items.length}</Badge>
              </div>
              <ul className="mt-1 space-y-1">
                {items.map((s) => (
                  <li key={s.slug}>
                    <button
                      type="button"
                      onClick={() => setSelected(s)}
                      className="flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <span className="flex items-center gap-2">
                        <span className="text-sm font-medium text-slate-800 dark:text-slate-100">
                          {s.name}
                        </span>
                        <Badge tone={s.kind === 'vm' ? 'info' : 'neutral'}>
                          {s.kind === 'vm' ? 'VM' : 'LXC'}
                        </Badge>
                      </span>
                      {s.description && (
                        <span className="line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                          {s.description}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
