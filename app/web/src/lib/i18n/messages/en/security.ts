export default {
  title: 'Security',
  description: 'Active sessions and the admin audit log',

  // Tabs
  tabSessions: 'Sessions',
  tab2fa: 'Two-factor',
  tabAudit: 'Audit log',
  tabBackup: 'Backup config',
  tabUpdate: 'Update',

  // Shared table headers
  colUser: 'User',
  colClient: 'Client',
  colSignedIn: 'Signed in',
  colExpires: 'Expires',
  colTime: 'Time',
  colAction: 'Action',
  colStatus: 'Status',

  // Sessions
  activeSessions: 'Active sessions',
  loadingSessions: 'Loading sessions…',
  noSessions: 'No active sessions.',
  thisSession: 'this session',
  signOutThis: 'Sign out (this session)',
  revoke: 'Revoke',
  signOut: 'Sign out',
  revokeSession: 'Revoke session',
  signOutMsg: 'Sign out of this session? You will be returned to the login screen.',
  revokeMsg: "Revoke {0}'s session from {1}? That client will be signed out.",

  // Two-factor
  loading2fa: 'Loading two-factor status…',
  errStartSetup: 'Failed to start setup',
  errIncorrectCode: 'Incorrect code',
  saveRecoveryTitle: 'Save your recovery codes',
  saveRecoveryDesc:
    'Store these somewhere safe. Each can be used once if you lose your authenticator. They won’t be shown again.',
  savedThem: 'I’ve saved them',
  setupTitle: 'Set up two-factor',
  setupDesc:
    'Scan this with an authenticator app (Google Authenticator, Authy, 1Password…), then enter the 6-digit code to confirm.',
  qrAlt: 'Two-factor QR code',
  enterKeyManually: 'Or enter this key manually',
  confirmationCode: 'Confirmation code',
  enabling: 'Enabling…',
  enable2fa: 'Enable two-factor',
  twoFactorTitle: 'Two-factor authentication',
  enabledDesc: 'A code from your authenticator app is required each time you sign in.',
  disabledDesc:
    'Require a time-based code from an authenticator app in addition to your password.',
  disableCodeLabel: 'Enter a current code or a recovery code to disable',
  disabling: 'Disabling…',
  disable2fa: 'Disable two-factor',
  starting: 'Starting…',

  // Audit log
  recentActions: 'Recent admin actions',
  loadingAudit: 'Loading audit log…',
  noActions: 'No recorded actions yet.',

  // Backup config
  importFailed: 'Import failed',
  downloadTitle: 'Download config backup',
  downloadDesc:
    'Download a {0} of proxsyno’s configuration — all settings under {1} plus the managed Samba ({2}) and NFS ({3}) entries. Keep it somewhere safe for disaster recovery. It contains secrets, so store it securely.',
  downloadBackup: 'Download backup',
  importTitle: 'Import config backup',
  importDesc:
    'Restore a previously downloaded backup. This {0} in place. A service restart is required afterwards for the restored settings to take effect — proxsyno will not restart on its own.',
  importOverwrites: 'overwrites the current configuration',
  restored_one: 'Restored {count} item. Restart proxsyno ({0}) to apply.',
  restored_other: 'Restored {count} items. Restart proxsyno ({0}) to apply.',
  importing: 'Importing…',
  importOverwriteBtn: 'Import & overwrite',
  overwriteTitle: 'Overwrite configuration',
  overwriteMsg:
    'Restore from {0}? This replaces the current proxsyno configuration (and the managed smb.conf / exports entries) with the archive’s contents. A restart is required afterwards. This cannot be undone.',
  overwrite: 'Overwrite',

  // Update
  updateFinished: 'Update finished. Review the log below.',
  updateFailed: 'Update failed. Review the log below.',
  updateRolledBack: 'Update failed — proxsyno was rolled back to the previous version and restarted. Review the log below.',
  updateFailedTitle: 'Update failed',
  reloadAfterRollback: 'proxsyno was rolled back to the previous version and restarted. Reload the page to reconnect.',
  errStartUpdate: 'Failed to start update',
  currentVersion: 'Current version',
  checking: 'Checking…',
  versionUnavailable: 'Version info unavailable.',
  localChanges: 'local changes',
  updatesAvailable_one: '{count} update available',
  updatesAvailable_other: '{count} updates available',
  upToDate: 'up to date',
  check: 'Check',
  whatsNew: "What's new",
  updateDesc:
    'Updating pulls the latest code, rebuilds the app, and restarts the service. The connection will drop briefly while proxsyno restarts — this page reconnects automatically.',
  updating: 'Updating…',
  restarting: 'Restarting…',
  updateProxsyno: 'Update proxsyno',
  restartingReconnecting: 'Restarting proxsyno — reconnecting…',
  updateComplete: 'Update complete',
  reloadPrompt: 'proxsyno has been updated and restarted. Reload the page to load the new version.',
  reloadNow: 'Reload now',
  later: 'Later',
  waitingOutput: 'Waiting for output…',
  updateConfirmMsg:
    'Pull the latest code, rebuild, and restart the service now? proxsyno will be briefly unavailable while it restarts.',
  updateNow: 'Update now',
};
