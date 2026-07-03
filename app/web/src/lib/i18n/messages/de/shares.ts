export default {
  title: 'Freigaben',
  description: 'Ordner über SMB und NFS bereitstellen',
  loadingShares: 'Freigaben werden geladen…',

  // SMB table
  colName: 'Name',
  colPath: 'Pfad',
  colComment: 'Kommentar',
  colAccess: 'Zugriff',
  colValidUsers: 'Berechtigte Benutzer',
  colUsage: 'Auslastung',
  external: 'Extern',
  readOnly: 'Schreibgeschützt',
  readWrite: 'Lesen/Schreiben',
  guestOk: 'Gastzugriff OK',
  everyone: 'alle',
  externalTitle: 'In smb.conf außerhalb von proxsyno definiert — dort bearbeiten',
  readOnlyLabel: 'schreibgeschützt',
  newSmbShare: 'Neue SMB-Freigabe',
  noSmbShares:
    'Noch keine SMB-Freigaben. Erstellen Sie eine, um einen Ordner im Netzwerk bereitzustellen.',
  deleteSmbTitle: 'SMB-Freigabe löschen',
  deleteSmbMessagePre: 'Die Freigabe',
  deleteSmbMessagePost: ' entfernen? Der zugrunde liegende Ordner wird nicht gelöscht.',

  // Usage cell
  measuring: 'wird gemessen…',
  overLimit: 'Über Limit',

  // SMB form
  editShareTitle: 'Freigabe bearbeiten · {name}',
  saveChanges: 'Änderungen speichern',
  createShare: 'Freigabe erstellen',
  failedToSaveShare: 'Freigabe konnte nicht gespeichert werden',
  shareName: 'Freigabename',
  shareNameError:
    'Buchstaben, Ziffern, Unterstrich und Bindestrich; 1–32 Zeichen; muss mit alphanumerisch/_ beginnen.',
  folderPath: 'Ordnerpfad',
  folderPathHint: 'Absoluter Pfad auf dem Host',
  pathError: 'Geben Sie einen absoluten Pfad ein (z. B. /mnt/raid/media).',
  comment: 'Kommentar',
  commentPlaceholder: 'Optionale Beschreibung',
  softQuota: 'Soft-Quota',
  softQuotaHint:
    'Empfohlenes Nutzungslimit — zeigt einen Warnbalken, wird nicht erzwungen. Leer für kein Limit.',
  quotaError:
    'Geben Sie eine nicht-negative Anzahl GiB ein oder lassen Sie das Feld für kein Limit leer.',
  noLimit: 'Kein Limit',
  validUsers: 'Berechtigte Benutzer',
  validUsersHint: 'Wer sich verbinden darf. Leer lassen, um allen zu erlauben.',
  readOnlyUsers: 'Schreibgeschützte Benutzer',
  readOnlyUsersHint: 'Erzwungen schreibgeschützt, auch wenn die Freigabe beschreibbar ist.',
  allowGuestAccess: 'Gastzugriff erlauben',
  recycleBin: 'Papierkorb',
  timeMachine: 'Time Machine',

  // Principal picker
  users: 'Benutzer',
  groups: 'Gruppen',
  other: 'Andere',
  noUsers: 'Keine Benutzer verfügbar.',
  noGroups: 'Keine Gruppen verfügbar.',

  // NFS table
  colExportPath: 'Exportpfad',
  colClients: 'Clients',
  clientsNone: 'keine',
  newNfsExport: 'Neuer NFS-Export',
  noNfsExports: 'Noch keine NFS-Exporte.',
  deleteNfsTitle: 'NFS-Export löschen',
  deleteNfsMessagePre: 'Den Export',
  deleteNfsMessagePost: ' entfernen?',

  // NFS form
  createExport: 'Export erstellen',
  failedToSaveExport: 'Export konnte nicht gespeichert werden',
  exportPath: 'Exportpfad',
  exportPathError: 'Geben Sie einen absoluten Pfad ein.',
  clients: 'Clients',
  clientsHint: 'Host-Muster und Exportoptionen',
  clientsError: 'Fügen Sie mindestens einen Client-Host hinzu.',
  removeClient: 'Client entfernen',
  addClient: 'Client hinzufügen',
};
