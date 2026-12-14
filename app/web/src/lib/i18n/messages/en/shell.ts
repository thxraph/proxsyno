export default {
  // Relative time (compact)
  justNow: 'just now',
  minutesAgo: '{n}m ago',
  hoursAgo: '{n}h ago',
  daysAgo: '{n}d ago',

  // Taskbar
  apps: 'Apps',
  cpuUsage: 'CPU usage',
  memoryUsage: 'Memory usage',
  cpuTemperature: 'CPU temperature',

  // Update panel
  updateAvailable: 'Update available',
  newCommits_one: '{count} new commit',
  newCommits_other: '{count} new commits',
  whatsNew: "What's new",
  changelogUnavailable: 'Changelog unavailable.',
  updateNow: 'Update now',

  // Notifications
  notifications: 'Notifications',
  markAllRead: 'Mark all read',
  notificationSettings: 'Notification settings',
  noNotifications: 'No notifications.',

  // User / session
  viewerReadOnly: 'Viewer · read-only',
  administrator: 'Administrator',
  user: 'User',
  session: 'Session',
  sessionMenu: 'Session menu',
  shutDown: 'Shut down',
  restart: 'Restart',
  logOut: 'Log out',
  shutDownHost: 'Shut down host',
  restartHost: 'Restart host',
  shutDownConfirm:
    'Power off the physical host now? All VMs and containers will be stopped and the machine will need to be powered back on manually.',
  restartConfirm:
    'Restart the physical host now? All VMs and containers will be stopped and this connection will drop until it comes back up.',

  // Shell states
  checkingSession: 'Checking session…',

  // Mobile shell
  backToHome: 'Back to home',
  home: 'Home',

  // Window chrome
  minimize: 'Minimize',
  restore: 'Restore',
  maximize: 'Maximize',

  // Notification settings modal
  errSaveSettings: 'Failed to save settings',
  errSendTest: 'Failed to send test',
  loadingSettings: 'Loading settings…',
  errLoadSettings: 'Failed to load settings',
  minSeverity: 'Minimum severity',
  minSeverityHint: 'Only send alerts at or above this level.',
  sevInfo: 'info',
  sevWarning: 'warning',
  sevCritical: 'critical',
  diskUsageAlert: 'Disk usage alert (%)',
  tempAlert: 'Temperature alert (°C)',
  serverUrl: 'Server URL',
  topic: 'Topic',
  postUrl: 'POST URL',
  botToken: 'Bot token',
  chatId: 'Chat ID',
  sending: 'Sending…',
  sendTest: 'Send test',
  noSinksEnabled: 'No sinks enabled.',

  // Scheduled report
  errSaveReport: 'Failed to save report schedule',
  errSendReport: 'Failed to send report',
  scheduledReport: 'Scheduled report',
  reportDesc:
    'A recurring health summary (RAID, SMART, disk usage, backups) sent through the enabled sinks above.',
  frequency: 'Frequency',
  weekly: 'Weekly',
  monthly: 'Monthly',
  weekday: 'Weekday',
  dayOfMonth: 'Day of month',
  hour: 'Hour',
  minute: 'Minute',
  recipient: 'Recipient',
  recipientHint: 'Optional label for reference; the report is delivered via the sinks above.',
  saveSchedule: 'Save schedule',
  weekdaySun: 'Sun',
  weekdayMon: 'Mon',
  weekdayTue: 'Tue',
  weekdayWed: 'Wed',
  weekdayThu: 'Thu',
  weekdayFri: 'Fri',
  weekdaySat: 'Sat',

  // Restarting page
  restartingTitle: 'Restarting the server',
  restartingBody: "The host is rebooting. This can take up to 5 minutes; this page will reconnect automatically when it's back.",
  restartOverdue: 'This is taking longer than expected. Still checking — you can also try opening proxsyno manually.',
  restartExpected: 'Expected: up to {time}',
  restartWaitingDown: 'Waiting for the server to go down…',
  restartWaitingUp: 'Server is down — checking for it to come back…',
  restartBack: 'The server is back',
  restartRedirecting: 'Reloading proxsyno…',
  restartOpenNow: 'Open proxsyno',

  // Terminal / console socket
  closeTerminal: 'Close terminal',
  consoleOpenFailed: 'Failed to open console socket',
  consoleConnectionError: 'Console connection error',
  termConnecting: 'Connecting…',
  termConnected: 'Connected',
  termDisconnected: 'Disconnected',
  termExitBadge: 'Exit {code}',
  termProcessExited: 'process exited with code {code}',
};
