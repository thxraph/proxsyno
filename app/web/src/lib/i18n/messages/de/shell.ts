export default {
  // Relative time (compact)
  justNow: 'gerade eben',
  minutesAgo: 'vor {n} Min.',
  hoursAgo: 'vor {n} Std.',
  daysAgo: 'vor {n} T.',

  // Taskbar
  apps: 'Apps',
  cpuUsage: 'CPU-Auslastung',
  memoryUsage: 'Speicherauslastung',
  cpuTemperature: 'CPU-Temperatur',

  // Update panel
  updateAvailable: 'Update verfügbar',
  newCommits_one: '{count} neuer Commit',
  newCommits_other: '{count} neue Commits',
  whatsNew: 'Neuigkeiten',
  changelogUnavailable: 'Changelog nicht verfügbar.',
  updateNow: 'Jetzt aktualisieren',

  // Notifications
  notifications: 'Benachrichtigungen',
  markAllRead: 'Alle als gelesen markieren',
  notificationSettings: 'Benachrichtigungseinstellungen',
  noNotifications: 'Keine Benachrichtigungen.',

  // User / session
  viewerReadOnly: 'Betrachter · schreibgeschützt',
  administrator: 'Administrator',
  user: 'Benutzer',
  session: 'Sitzung',
  sessionMenu: 'Sitzungsmenü',
  shutDown: 'Herunterfahren',
  restart: 'Neu starten',
  logOut: 'Abmelden',
  shutDownHost: 'Host herunterfahren',
  restartHost: 'Host neu starten',
  shutDownConfirm:
    'Den physischen Host jetzt ausschalten? Alle VMs und Container werden gestoppt und die Maschine muss manuell wieder eingeschaltet werden.',
  restartConfirm:
    'Den physischen Host jetzt neu starten? Alle VMs und Container werden gestoppt und diese Verbindung bricht ab, bis er wieder verfügbar ist.',

  // Shell states
  checkingSession: 'Sitzung wird geprüft…',

  // Mobile shell
  backToHome: 'Zurück zur Startseite',
  home: 'Start',

  // Window chrome
  minimize: 'Minimieren',
  restore: 'Wiederherstellen',
  maximize: 'Maximieren',

  // Notification settings modal
  errSaveSettings: 'Einstellungen konnten nicht gespeichert werden',
  errSendTest: 'Test konnte nicht gesendet werden',
  loadingSettings: 'Einstellungen werden geladen…',
  errLoadSettings: 'Einstellungen konnten nicht geladen werden',
  minSeverity: 'Mindestschweregrad',
  minSeverityHint: 'Nur Warnungen ab dieser Stufe senden.',
  sevInfo: 'Info',
  sevWarning: 'Warnung',
  sevCritical: 'Kritisch',
  diskUsageAlert: 'Warnung bei Speicherauslastung (%)',
  tempAlert: 'Temperaturwarnung (°C)',
  serverUrl: 'Server-URL',
  topic: 'Thema',
  postUrl: 'POST-URL',
  botToken: 'Bot-Token',
  chatId: 'Chat-ID',
  sending: 'Wird gesendet…',
  sendTest: 'Test senden',
  noSinksEnabled: 'Keine Kanäle aktiviert.',

  // Scheduled report
  errSaveReport: 'Berichtszeitplan konnte nicht gespeichert werden',
  errSendReport: 'Bericht konnte nicht gesendet werden',
  scheduledReport: 'Geplanter Bericht',
  reportDesc:
    'Eine wiederkehrende Zustandsübersicht (RAID, SMART, Speicherplatz, Backups), gesendet über die oben aktivierten Kanäle.',
  frequency: 'Häufigkeit',
  weekly: 'Wöchentlich',
  monthly: 'Monatlich',
  weekday: 'Wochentag',
  dayOfMonth: 'Tag des Monats',
  hour: 'Stunde',
  minute: 'Minute',
  recipient: 'Empfänger',
  recipientHint:
    'Optionale Bezeichnung als Referenz; der Bericht wird über die oben genannten Kanäle zugestellt.',
  saveSchedule: 'Zeitplan speichern',
  weekdaySun: 'So',
  weekdayMon: 'Mo',
  weekdayTue: 'Di',
  weekdayWed: 'Mi',
  weekdayThu: 'Do',
  weekdayFri: 'Fr',
  weekdaySat: 'Sa',

  // Restarting page
  restartingTitle: 'Server wird neu gestartet',
  restartingBody: 'Der Host startet neu. Das kann bis zu 5 Minuten dauern; diese Seite verbindet sich automatisch wieder, sobald er zurück ist.',
  restartOverdue: 'Das dauert länger als erwartet. Es wird weiter geprüft — du kannst proxsyno auch manuell öffnen.',
  restartExpected: 'Erwartet: bis zu {time}',
  restartWaitingDown: 'Warte, bis der Server herunterfährt…',
  restartWaitingUp: 'Server ist offline — prüfe, ob er wieder erreichbar ist…',
  restartBack: 'Der Server ist wieder da',
  restartRedirecting: 'proxsyno wird neu geladen…',
  restartOpenNow: 'proxsyno öffnen',

  // Terminal / console socket
  closeTerminal: 'Terminal schließen',
  consoleOpenFailed: 'Konsolen-Socket konnte nicht geöffnet werden',
  consoleConnectionError: 'Verbindungsfehler der Konsole',
  termConnecting: 'Verbinde…',
  termConnected: 'Verbunden',
  termDisconnected: 'Getrennt',
  termExitBadge: 'Exit {code}',
  termProcessExited: 'Prozess mit Code {code} beendet',
};
