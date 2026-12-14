// Frontend contract — mirrors the response shapes in SPEC.md "API contract".
// Field names match the SPEC exactly.

// ---- Auth ----
export interface User {
  name: string;
  groups: string[];
  role: 'admin' | 'viewer';
  isAdmin: boolean;
}

export interface AuthResponse {
  user: User;
}

// /auth/login may return a session or ask for a second factor.
export interface TwoFactorRequired {
  twoFactorRequired: true;
  pendingToken: string;
}
export type LoginResponse = AuthResponse | TwoFactorRequired;

export interface TwoFactorStatus {
  enabled: boolean;
}
export interface TwoFactorSetup {
  secret: string;
  otpauthUrl: string;
  qrDataUrl: string;
}

export interface SessionInfo {
  jti: string;
  user: string;
  ip: string;
  userAgent: string;
  iat: number;
  exp: number;
  current: boolean;
}

export interface AuditEntry {
  ts: number;
  user: string;
  ip: string;
  method: string;
  path: string;
  status: number;
}

// ---- System / health ----
export interface HealthResponse {
  status: string;
  version: string;
}

// ---- Self-update ----
export interface VersionInfo {
  version: string;
  commit: string | null;
  branch: string | null;
  dirty: boolean;
  checked: boolean;
  behind: number | null;
  updateAvailable: boolean;
  changelog: string[];
}

export interface SelfUpdateStatus {
  running: boolean;
  log: string;
}

// ---- Host package upgrade (apt) ----
export interface AptUpgradeStatus {
  running: boolean;
  log: string;
}

// ---- Config backup (export/import) ----
export interface ConfigImportResult {
  /** Absolute paths that were restored from the archive. */
  restored: string[];
  restartRequired: true;
}

export interface SystemCpu {
  model: string;
  cores: number;
  loadAvg: [number, number, number] | number[];
}

export interface SystemMem {
  totalKb: number;
  usedKb: number;
  freeKb: number;
}

export interface System {
  hostname: string;
  ip: string;
  os: string;
  kernel: string;
  uptimeSec: number;
  cpu: SystemCpu;
  mem: SystemMem;
  isProxmox: boolean;
  pveVersion?: string;
  /** File-browser jail root (server FILES_ROOT). */
  filesRoot: string;
}

// WebSocket payload pushed on /ws/system
export interface SystemNetSample {
  iface: string;
  rxBps: number;
  txBps: number;
}

export interface SystemLiveSample {
  tsMs: number;
  cpuPct: number;
  cpuTempC?: number;
  mem: {
    usedKb: number;
    totalKb: number;
  };
  net: SystemNetSample[];
  load: number[];
}

// Persisted metrics history (GET /api/system/metrics)
export type MetricsRange = '1h' | '24h' | '7d';

export interface MetricsPoint {
  t: number; // epoch ms
  cpu: number; // 0-100
  memPct: number; // 0-100
  rxBps: number;
  txBps: number;
}

export interface MetricsHistory {
  range: MetricsRange;
  intervalSec: number;
  points: MetricsPoint[];
}

// ---- UPS (NUT) ----
export interface UpsStatus {
  available: boolean;
  provider?: 'nut' | 'apcupsd';
  name?: string;
  model?: string;
  batteryPct?: number;
  loadPct?: number;
  runtimeSec?: number;
  status?: string; // raw ups.status, e.g. "OL", "OB DISCHRG", "OB LB"
  online?: boolean;
  onBattery?: boolean;
  lowBattery?: boolean;
}

export interface UpsPolicy {
  enabled: boolean;
  onBatterySeconds: number;
  minBatteryPct: number;
}

// Cooling: hwmon temperatures / fan speeds and the PWM fan-control config.
export interface TempSensor {
  id: string;
  label: string;
  tempC: number;
  critC?: number;
  /** False when the reading can't be taken at face value (see SPEC). */
  reliable: boolean;
  /** Whether a fan curve may be driven by it (see SPEC). */
  curveSource: boolean;
}

export interface FanReading {
  id: string;
  label: string;
  rpm: number;
}

export type PwmMode = 'manual' | 'firmware' | 'full';

export interface PwmChannel {
  id: string;
  label: string;
  percent: number;
  mode: PwmMode;
  /** True only when proxsyno itself is driving the channel (see SPEC). */
  controlled: boolean;
  rpm?: number;
}

export interface CoolingChip {
  id: string;
  name: string;
  temps: TempSensor[];
  fans: FanReading[];
  pwms: PwmChannel[];
}

export interface CoolingStatus {
  available: boolean;
  chips: CoolingChip[];
}

export interface FanControllerDetection {
  status: 'already' | 'detected' | 'none';
  module: string | null;
  chip: string | null;
  persisted: boolean;
  tried: string[];
}

export type FanMode = 'auto' | 'manual' | 'curve';

export interface CurvePoint {
  tempC: number;
  percent: number;
}

export interface FanControl {
  pwmId: string;
  mode: FanMode;
  percent: number;
  sensorId: string;
  points: CurvePoint[];
}

export interface CoolingConfig {
  controls: FanControl[];
}

// apcupsd's own connection + shutdown config, read/written in /etc/apcupsd/apcupsd.conf.
export type ApcupsdConnectionType = 'usb' | 'net' | 'snmp';
export interface ApcupsdConfig {
  upsName: string;
  connectionType: ApcupsdConnectionType;
  cable: string;
  device: string;
  netServer: boolean;
  nisIp: string;
  nisPort: number;
  timeoutSeconds: number;
  batteryLevelPct: number;
  minutes: number;
}

// ---- Backups (scheduled rsync jobs) ----
export type BackupFrequency = 'disabled' | 'daily' | 'weekly' | 'monthly';

export interface BackupSchedule {
  frequency: BackupFrequency;
  weekday: number;
  day: number;
  hour: number;
  minute: number;
}

export interface BackupRun {
  startMs: number;
  endMs: number;
  ok: boolean;
  exitCode: number;
  bytes?: number;
  message?: string;
}

export interface BackupJob {
  name: string;
  source: string;
  dest: string;
  mirror: boolean;
  schedule: BackupSchedule;
  history: BackupRun[];
  lastRun?: BackupRun;
  nextRunMs?: number;
}

// ---- Guest backups (scheduled per-guest vzdump jobs) ----
export interface GuestBackupRun {
  startMs: number;
  endMs: number;
  ok: boolean;
  exitCode: number;
  message?: string;
}

export interface GuestBackupJob {
  name: string;
  vmid: number;
  storage: string;
  keep: number;
  schedule: BackupSchedule;
  history: GuestBackupRun[];
  lastRun?: GuestBackupRun;
  nextRunMs?: number;
}

// ---- Storage ----
export type DiskType = 'disk' | 'part' | 'raid' | 'lvm' | 'crypt';

export interface Disk {
  name: string;
  sizeBytes: number;
  model?: string;
  type: DiskType;
  fstype?: string;
  mountpoint?: string;
  children?: Disk[];
}

export interface RaidMember {
  device?: string;
  slot: number;
  state: string;
  faulty: boolean;
}

export interface RaidArray {
  device: string;
  level: string;
  state: string;
  sizeBytes: number;
  active: number;
  total: number;
  syncPct?: number;
  spares: string[];
  members: RaidMember[];
  usedDevSizeBytes?: number;
}

export interface ZfsScrub {
  state: 'none' | 'scrubbing' | 'resilvering' | 'finished' | 'canceled';
  progressPct?: number;
  completedMs?: number;
  errors?: number;
}

export interface ZfsVdev {
  name: string;
  state: string;
  read: number;
  write: number;
  cksum: number;
  depth: number;
}

export interface ZfsPool {
  pool: string;
  sizeBytes: number;
  allocBytes: number;
  freeBytes: number;
  health: string;
  capPct: number;
  scrub?: ZfsScrub;
  vdevs?: ZfsVdev[];
  errors?: string;
}

export interface BtrfsDevice {
  devid: number;
  sizeBytes: number;
  usedBytes: number;
  path: string;
}

export interface BtrfsScrubStatus {
  state: string;
  startedMs?: number;
  errorSummary?: string;
  hasErrors: boolean;
}

export interface BtrfsFilesystem {
  uuid: string;
  label?: string;
  sizeBytes: number;
  usedBytes: number;
  mountpoint?: string;
  devices: BtrfsDevice[];
  scrub?: BtrfsScrubStatus;
}

export interface Smart {
  device: string;
  /** null = health could not be assessed (no health line / no smartctl). */
  healthy: boolean | null;
  temperatureC?: number;
  powerOnHours?: number;
  reallocatedSectors?: number;
  raw?: string;
}

export type SmartHistoryRange = '7d' | '30d';

export interface SmartHistoryPoint {
  t: number;
  tempC?: number;
  realloc?: number;
}

export interface SmartHistory {
  range: SmartHistoryRange;
  intervalSec: number;
  /** disk = current kernel name (last-seen when absent); id = stable /dev/disk/by-id key. */
  disks: { disk: string; id?: string; present: boolean; points: SmartHistoryPoint[] }[];
}

export type ScrubFrequency = 'disabled' | 'weekly' | 'monthly';
export interface ScrubSchedule {
  frequency: ScrubFrequency;
  weekday: number; // 0=Sun..6=Sat (weekly)
  day: number;     // 1..28 (monthly)
  hour: number;
  minute: number;
}
export interface ScrubStatus {
  array: string;       // "md0"
  syncAction: string;  // idle | check | repair | resync | recover | reshape | frozen
  progressPct?: number;
  mismatchCnt: number;
  schedule: ScrubSchedule;
  lastRunMs?: number;
  nextRunMs?: number;
  distroChecks: DistroChecks; // host-wide, same on every array
}
/** Debian mdadm's own md checks that duplicate a proxsyno scrub schedule. */
export interface DistroChecks {
  timers: string[]; // enabled/active mdcheck_start.timer / mdcheck_continue.timer
  cron: boolean;    // /etc/cron.d/mdadm has an active checkarray line
}

export type SmartTestType = 'short' | 'long';
export type SmartTestFrequency = 'disabled' | 'weekly' | 'monthly';
export interface SmartTestSchedule {
  frequency: SmartTestFrequency;
  type: SmartTestType;
  weekday: number; // 0=Sun..6=Sat (weekly)
  day: number;     // 1..28 (monthly)
  hour: number;
  minute: number;
}
export interface SmartTestResult {
  num: number;
  description: string;
  status: string;
  passed: boolean;
  lifetimeHours?: number;
}
export interface SmartTestStatus {
  disk: string; // current kernel name
  id?: string;  // stable /dev/disk/by-id key the schedule is stored under
  running?: { remainingPct: number };
  lastResult?: SmartTestResult;
  history: SmartTestResult[];
  schedule: SmartTestSchedule;
  lastRunMs?: number;
  nextRunMs?: number;
}

// ---- Shares ----
export interface SmbShare {
  name: string;
  path: string;
  comment?: string;
  readOnly: boolean;
  guestOk: boolean;
  validUsers: string[];
  /** Users/@groups forced read-only even when the share is writable. */
  readList: string[];
  /** Deletions go to a `.recycle` bin (vfs_recycle) instead of vanishing. */
  recycle: boolean;
  /** Advertised to macOS Time Machine via the fruit VFS. */
  timeMachine: boolean;
  /** Optional soft usage limit in bytes (0/undefined = none). Display-only, not enforced. */
  quotaBytes?: number;
  /** false for hand-authored shares defined outside proxsyno (read-only in UI). */
  managed: boolean;
}

/** GET /api/shares/smb/:name/usage — measured disk usage of the share path. */
export interface ShareUsage {
  usedBytes: number;
}

export interface NfsClient {
  host: string;
  options: string;
}

export interface NfsExport {
  path: string;
  clients: NfsClient[];
}

export interface SharesResponse {
  smb: SmbShare[];
  nfs: NfsExport[];
}

// Request payloads
export interface SmbShareInput {
  name: string;
  path: string;
  comment?: string;
  readOnly?: boolean;
  guestOk?: boolean;
  validUsers?: string[];
  readList?: string[];
  recycle?: boolean;
  timeMachine?: boolean;
  quotaBytes?: number;
}

export interface NfsExportInput {
  path: string;
  clients: { host: string; options?: string }[];
}

// ---- Users / groups ----
export interface NasUser {
  name: string;
  uid: number;
  groups: string[];
  hasSamba: boolean;
  shell: string;
  home: string;
}

export interface Group {
  name: string;
  gid: number;
  members: string[];
}

export interface UserCreateInput {
  name: string;
  password: string;
  groups?: string[];
  sambaEnabled?: boolean;
}

export interface UserUpdateInput {
  password?: string;
  groups?: string[];
  sambaEnabled?: boolean;
}

// ---- Files ----
export type FileEntryType = 'file' | 'dir' | 'symlink';

export interface FileEntry {
  name: string;
  type: FileEntryType;
  sizeBytes: number;
  mtimeMs: number;
  /** Permission bits (st_mode & 0o7777) as a number; render as octal. */
  mode: number;
}

export interface FileListResponse {
  path: string;
  entries: FileEntry[];
}

export interface FileSearchHit extends FileEntry {
  path: string;
}

export interface FileSearchResponse {
  path: string;
  query: string;
  hits: FileSearchHit[];
  truncated: boolean;
}

// GET /api/files/preview — text/markdown responses (pdf is streamed, not JSON).
export interface FilePreviewResponse {
  kind: 'text' | 'markdown';
  content: string;
  truncated: boolean;
}

// ---- Virtualization (Proxmox) ----
export type GuestType = 'qemu' | 'lxc';
export type GuestStatus = 'running' | 'stopped' | 'paused' | 'unknown';
export type GuestAction = 'start' | 'stop' | 'shutdown' | 'reboot';

export interface Guest {
  vmid: number;
  type: GuestType;
  name: string;
  status: GuestStatus;
  node: string;
  cpu: number; // 0..1
  maxcpu: number;
  mem: number;
  maxmem: number;
  disk: number;
  maxdisk: number;
  uptimeSec: number;
  template: boolean;
}

export interface ProxmoxAvailable {
  isProxmox: boolean;
  node: string;
  pveVersion?: string;
}

export interface ProxmoxStorage {
  name: string;
  type: string;
  content: string[];
  availBytes: number;
  totalBytes: number;
}

export interface ProxmoxIso {
  volid: string;
  storage: string;
  sizeBytes: number;
}

export interface ProxmoxTemplate {
  volid: string;
  storage: string;
  name: string;
}

export interface ProxmoxBridge {
  name: string;
}

export interface ProxmoxOptions {
  node: string;
  nextId: number;
  storages: ProxmoxStorage[];
  isos: ProxmoxIso[];
  templates: ProxmoxTemplate[];
  bridges: ProxmoxBridge[];
  osTypes: string[];
}

export interface ScriptMeta {
  slug: string;
  kind: 'lxc' | 'vm';
  name: string;
  description?: string;
  category?: string;
  source: string; // "ct/<slug>.sh" (lxc) or "vm/<slug>.sh" (vm)
  url: string;
}

export interface VmCreateInput {
  name: string;
  cores: number;
  memoryMB: number;
  diskGB: number;
  storage: string;
  isoVolid?: string;
  bridge: string;
  ostype?: string;
  // Optional cloud-init (QEMU only).
  ciuser?: string;
  sshkeys?: string;
  ipconfig0?: string;
}

export interface LxcCreateInput {
  hostname: string;
  templateVolid: string;
  cores: number;
  memoryMB: number;
  diskGB: number;
  storage: string;
  bridge: string;
  password: string;
  unprivileged?: boolean;
  startOnCreate?: boolean;
}

export interface GuestCreateResponse {
  vmid: number;
}

// A restorable vzdump archive on a Proxmox storage.
export interface BackupArchive {
  volid: string;
  format: string;
  sizeBytes: number;
  ctime: number; // epoch seconds
  vmid?: number;
}

export interface RestoreInput {
  volid: string;
  storage: string;
  vmid: number;
  type: GuestType;
  force?: boolean;
}

// ---- Guest detail (raw Proxmox proxy shapes) ----
// Proxmox returns dynamic objects; keep these loose. `config` is an open record
// with helper-friendly typed accessors at the call site.

// Identifies a guest for the detail view (subset of Guest).
export interface GuestRef {
  vmid: number;
  type: GuestType;
  node: string;
  name: string;
}

// A guest config (qemu/lxc) — dynamic key/value map from `.../config`.
export type PveConfig = Record<string, unknown>;

// Guest metrics history (GET /api/proxmox/:node/:type/:vmid/rrddata)
export type RrdTimeframe = 'hour' | 'day' | 'week';

export interface RrdPoint {
  time: number; // epoch seconds
  cpuPct: number; // 0..100
  memUsed: number; // bytes
  memTotal: number; // bytes
  netinBps: number; // bytes/sec
  netoutBps: number; // bytes/sec
  diskread: number; // bytes/sec
  diskwrite: number; // bytes/sec
}

// `.../status/current`
export interface PveStatusCurrent {
  status?: string;
  uptime?: number;
  cpu?: number; // 0..1
  cpus?: number;
  mem?: number;
  maxmem?: number;
  disk?: number;
  maxdisk?: number;
  name?: string;
  ha?: unknown;
  [k: string]: unknown;
}

// `.../snapshot` list entries (plus the synthetic "current" node).
export interface PveSnapshot {
  name: string;
  description?: string;
  snaptime?: number;
  parent?: string;
  vmstate?: number;
  running?: number;
}

// `nodes/:node/tasks`
export interface PveTask {
  upid: string;
  type?: string;
  status?: string;
  starttime?: number;
  endtime?: number;
  user?: string;
  node?: string;
  id?: string;
  exitstatus?: string;
}

// `nodes/:node/storage`
export interface PveStorage {
  storage: string;
  type?: string;
  content?: string;
  active?: number;
  enabled?: number;
  avail?: number;
  total?: number;
  used?: number;
}

// `nodes/:node/storage/:storage/content`
export interface PveStorageContent {
  volid: string;
  content?: string;
  vmid?: number;
  size?: number;
  ctime?: number;
  format?: string;
  notes?: string;
}

// Console WebSocket wire protocol (JSON text frames)
export type ConsoleClientMessage =
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number };

export type ConsoleServerMessage =
  | { type: 'output'; data: string }
  | { type: 'exit'; code: number }
  | { type: 'error'; message: string };

// ---- Notifications ----
export type Severity = 'info' | 'warning' | 'critical';
export interface Notification {
  id: string;
  ts: number;
  severity: Severity;
  source: string;
  title: string;
  message: string;
}
export interface NotificationSettings {
  minSeverity: Severity;
  thresholds: { diskPct: number; tempC: number };
  sinks: {
    ntfy: { enabled: boolean; url: string; topic: string };
    webhook: { enabled: boolean; url: string };
    telegram: { enabled: boolean; botToken: string; chatId: string };
  };
}
export type ReportFrequency = 'weekly' | 'monthly';
export interface ReportConfig {
  enabled: boolean;
  frequency: ReportFrequency;
  weekday: number;
  day: number;
  hour: number;
  minute: number;
  recipient?: string;
}

// ---- Error envelope ----
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}
