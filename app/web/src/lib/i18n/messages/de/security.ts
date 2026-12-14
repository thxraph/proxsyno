export default {
  title: 'Sicherheit',
  description: 'Aktive Sitzungen und das Admin-Audit-Protokoll',

  // Tabs
  tabSessions: 'Sitzungen',
  tab2fa: 'Zwei-Faktor',
  tabAudit: 'Audit-Protokoll',
  tabBackup: 'Konfiguration sichern',
  tabUpdate: 'Aktualisieren',

  // Shared table headers
  colUser: 'Benutzer',
  colClient: 'Client',
  colSignedIn: 'Angemeldet',
  colExpires: 'Läuft ab',
  colTime: 'Zeit',
  colAction: 'Aktion',
  colStatus: 'Status',

  // Sessions
  activeSessions: 'Aktive Sitzungen',
  loadingSessions: 'Sitzungen werden geladen…',
  noSessions: 'Keine aktiven Sitzungen.',
  thisSession: 'diese Sitzung',
  signOutThis: 'Abmelden (diese Sitzung)',
  revoke: 'Widerrufen',
  signOut: 'Abmelden',
  revokeSession: 'Sitzung widerrufen',
  signOutMsg: 'Von dieser Sitzung abmelden? Sie werden zum Anmeldebildschirm zurückgeleitet.',
  revokeMsg: 'Die Sitzung von {0} von {1} widerrufen? Dieser Client wird abgemeldet.',

  // Two-factor
  loading2fa: 'Zwei-Faktor-Status wird geladen…',
  errStartSetup: 'Einrichtung konnte nicht gestartet werden',
  errIncorrectCode: 'Falscher Code',
  saveRecoveryTitle: 'Speichern Sie Ihre Wiederherstellungscodes',
  saveRecoveryDesc:
    'Bewahren Sie diese an einem sicheren Ort auf. Jeder kann einmal verwendet werden, falls Sie Ihre Authenticator-App verlieren. Sie werden nicht erneut angezeigt.',
  savedThem: 'Ich habe sie gespeichert',
  setupTitle: 'Zwei-Faktor einrichten',
  setupDesc:
    'Scannen Sie dies mit einer Authenticator-App (Google Authenticator, Authy, 1Password…) und geben Sie dann den 6-stelligen Code zur Bestätigung ein.',
  qrAlt: 'Zwei-Faktor-QR-Code',
  enterKeyManually: 'Oder geben Sie diesen Schlüssel manuell ein',
  confirmationCode: 'Bestätigungscode',
  enabling: 'Wird aktiviert…',
  enable2fa: 'Zwei-Faktor aktivieren',
  twoFactorTitle: 'Zwei-Faktor-Authentifizierung',
  enabledDesc: 'Bei jeder Anmeldung ist ein Code aus Ihrer Authenticator-App erforderlich.',
  disabledDesc:
    'Zusätzlich zu Ihrem Passwort einen zeitbasierten Code aus einer Authenticator-App verlangen.',
  disableCodeLabel: 'Geben Sie zum Deaktivieren einen aktuellen Code oder einen Wiederherstellungscode ein',
  disabling: 'Wird deaktiviert…',
  disable2fa: 'Zwei-Faktor deaktivieren',
  starting: 'Wird gestartet…',

  // Audit log
  recentActions: 'Letzte Admin-Aktionen',
  loadingAudit: 'Audit-Protokoll wird geladen…',
  noActions: 'Noch keine aufgezeichneten Aktionen.',

  // Backup config
  importFailed: 'Import fehlgeschlagen',
  downloadTitle: 'Konfigurationssicherung herunterladen',
  downloadDesc:
    'Laden Sie ein {0} der proxsyno-Konfiguration herunter — alle Einstellungen unter {1} sowie die verwalteten Samba- ({2}) und NFS-Einträge ({3}). Bewahren Sie es für den Notfall sicher auf. Es enthält Geheimnisse, speichern Sie es also sicher.',
  downloadBackup: 'Sicherung herunterladen',
  importTitle: 'Konfigurationssicherung importieren',
  importDesc:
    'Stellen Sie eine zuvor heruntergeladene Sicherung wieder her. Dies {0} an Ort und Stelle. Anschließend ist ein Neustart des Dienstes erforderlich, damit die wiederhergestellten Einstellungen wirksam werden — proxsyno startet nicht von selbst neu.',
  importOverwrites: 'überschreibt die aktuelle Konfiguration',
  restored_one: '{count} Element wiederhergestellt. Starten Sie proxsyno neu ({0}), um es anzuwenden.',
  restored_other:
    '{count} Elemente wiederhergestellt. Starten Sie proxsyno neu ({0}), um es anzuwenden.',
  importing: 'Wird importiert…',
  importOverwriteBtn: 'Importieren & überschreiben',
  overwriteTitle: 'Konfiguration überschreiben',
  overwriteMsg:
    'Aus {0} wiederherstellen? Dies ersetzt die aktuelle proxsyno-Konfiguration (und die verwalteten smb.conf-/exports-Einträge) durch den Inhalt des Archivs. Anschließend ist ein Neustart erforderlich. Dies kann nicht rückgängig gemacht werden.',
  overwrite: 'Überschreiben',

  // Update
  updateFinished: 'Aktualisierung abgeschlossen. Prüfen Sie das Protokoll unten.',
  updateFailed: 'Aktualisierung fehlgeschlagen. Prüfen Sie das Protokoll unten.',
  updateRolledBack: 'Aktualisierung fehlgeschlagen — proxsyno wurde auf die vorherige Version zurückgesetzt und neu gestartet. Prüfen Sie das Protokoll unten.',
  updateFailedTitle: 'Aktualisierung fehlgeschlagen',
  reloadAfterRollback: 'proxsyno wurde auf die vorherige Version zurückgesetzt und neu gestartet. Laden Sie die Seite neu, um sich erneut zu verbinden.',
  errStartUpdate: 'Aktualisierung konnte nicht gestartet werden',
  currentVersion: 'Aktuelle Version',
  checking: 'Wird geprüft…',
  versionUnavailable: 'Versionsinformationen nicht verfügbar.',
  localChanges: 'lokale Änderungen',
  updatesAvailable_one: '{count} Aktualisierung verfügbar',
  updatesAvailable_other: '{count} Aktualisierungen verfügbar',
  upToDate: 'aktuell',
  check: 'Prüfen',
  whatsNew: 'Neuigkeiten',
  updateDesc:
    'Beim Aktualisieren wird der neueste Code abgerufen, die App neu erstellt und der Dienst neu gestartet. Die Verbindung wird kurz unterbrochen, während proxsyno neu startet — diese Seite verbindet sich automatisch neu.',
  updating: 'Wird aktualisiert…',
  restarting: 'Wird neu gestartet…',
  updateProxsyno: 'proxsyno aktualisieren',
  restartingReconnecting: 'proxsyno wird neu gestartet — Verbindung wird wiederhergestellt…',
  updateComplete: 'Aktualisierung abgeschlossen',
  reloadPrompt: 'proxsyno wurde aktualisiert und neu gestartet. Laden Sie die Seite neu, um die neue Version zu laden.',
  reloadNow: 'Jetzt neu laden',
  later: 'Später',
  waitingOutput: 'Warten auf Ausgabe…',
  updateConfirmMsg:
    'Jetzt den neuesten Code abrufen, neu erstellen und den Dienst neu starten? proxsyno wird während des Neustarts kurz nicht verfügbar sein.',
  updateNow: 'Jetzt aktualisieren',
};
