export default {
  // Files page
  title: 'Dateien',
  description: 'Dateien innerhalb des Jails durchsuchen, hochladen und verwalten',
  newFolder: 'Neuer Ordner',
  upload: 'Hochladen',
  uploading: 'Wird hochgeladen…',
  uploadFailed: 'Hochladen fehlgeschlagen:',
  unknownError: 'Unbekannter Fehler',
  root: 'Stamm',
  selectAll: 'Alle auswählen',
  selectItem: '{name} auswählen',
  colName: 'Name',
  colType: 'Typ',
  colSize: 'Größe',
  colMode: 'Modus',
  colModified: 'Geändert',
  colLocation: 'Ort',
  colDeleted: 'Gelöscht',
  preview: 'Vorschau',
  download: 'Herunterladen',
  downloadInstead: 'Stattdessen herunterladen',
  rename: 'Umbenennen',
  renaming: 'Wird umbenannt…',
  openFolder: 'Ordner öffnen',
  openContainingFolder: 'Enthaltenden Ordner öffnen',
  searchIn: 'In {path} suchen…',
  searchAria: 'Dateien durchsuchen',
  clearSearch: 'Suche löschen',
  dropToUpload: 'Dateien hier ablegen, um sie nach {path} hochzuladen',
  searchingFor: 'Suche nach „{query}“…',
  matchesFor_one: '{count} Treffer für „{query}“',
  matchesFor_other: '{count} Treffer für „{query}“',
  searchTruncated: '(erste 500 werden angezeigt — verfeinern Sie Ihre Suche)',
  noSearchMatch: 'Keine Dateien oder Ordner entsprechen Ihrer Suche.',
  move: 'Verschieben',
  moving: 'Wird verschoben…',
  copy: 'Kopieren',
  copying: 'Wird kopiert…',
  downloadZip: '.zip herunterladen',
  selectedCount_one: '{count} ausgewählt',
  selectedCount_other: '{count} ausgewählt',
  clear: 'Auswahl aufheben',
  upOneLevel: 'Eine Ebene nach oben',
  listingDirectory: 'Verzeichnis wird aufgelistet…',
  emptyFolder: 'Dieser Ordner ist leer. Ziehen Sie Dateien hierher oder nutzen Sie „Hochladen“.',

  // Delete confirmations
  deleteItemsTitle: 'Elemente löschen',
  deleteItemTitle: 'Element löschen',
  deleteItemsMessage_one:
    '{count} ausgewähltes Element löschen? Dies kann nicht rückgängig gemacht werden.',
  deleteItemsMessage_other:
    '{count} ausgewählte Elemente löschen? Dies kann nicht rückgängig gemacht werden.',
  deleteItemFile: '{name} löschen? Dies kann nicht rückgängig gemacht werden.',
  deleteItemDir:
    '{name} und seinen gesamten Inhalt löschen? Dies kann nicht rückgängig gemacht werden.',

  // Preview
  previewOf: 'Vorschau von {name}',
  loadingPreview: 'Vorschau wird geladen…',
  cannotPreview: 'Diese Datei kann nicht in der Vorschau angezeigt werden.',
  previewTruncated:
    'Es werden die ersten 512 KiB angezeigt — laden Sie die Datei für den vollständigen Inhalt herunter.',
  pdfInlineUnavailable:
    'Ihr Browser kann dieses PDF nicht direkt anzeigen. Laden Sie es zum Ansehen herunter.',

  // New folder modal
  creating: 'Wird erstellt…',
  failedCreateFolder: 'Ordner konnte nicht erstellt werden',
  errFolderNameSlashes: 'Geben Sie einen Ordnernamen ohne Schrägstriche ein.',
  folderNameLabel: 'Ordnername',
  folderNamePlaceholder: 'neuer-ordner',
  createdInside: 'Erstellt in',

  // Move / copy modal
  moveTitle_one: '{count} Element verschieben',
  moveTitle_other: '{count} Elemente verschieben',
  copyTitle_one: '{count} Element kopieren',
  copyTitle_other: '{count} Elemente kopieren',
  failedMove: 'Verschieben fehlgeschlagen',
  failedCopy: 'Kopieren fehlgeschlagen',
  moveHint: 'Der Zielordner muss bereits innerhalb des Jails existieren.',
  copyHint:
    'Der Zielordner muss bereits innerhalb des Jails existieren. Vorhandene Dateien werden nicht überschrieben.',
  destinationFolder: 'Zielordner',
  errAbsoluteDest: 'Geben Sie einen absoluten Zielpfad ein.',
  errDifferentDest: 'Wählen Sie einen anderen Zielordner.',

  // Rename modal
  renameTitle: '{name} umbenennen',
  failedRename: 'Umbenennen fehlgeschlagen',
  errNameSlashes: 'Geben Sie einen Namen ohne Schrägstriche ein.',
  newName: 'Neuer Name',

  // Recycle Bin page
  recycleBinTitle: 'Papierkorb',
  recycleBinDescription:
    'Aus Ihren Freigaben gelöschte Dateien wiederherstellen oder endgültig entfernen',
  emptyBin: 'Papierkorb leeren',
  loadingShares: 'Freigaben werden geladen…',
  noRecycleBinsTitle: 'Keine Papierkörbe',
  noRecycleBinsMessage:
    'Keine Freigabe hat einen Papierkorb. Aktivieren Sie ihn pro Freigabe unter „Freigaben“, um gelöschte Dateien wiederherstellbar zu halten.',
  restore: 'Wiederherstellen',
  deleteForever: 'Endgültig löschen',
  failedRestore: 'Wiederherstellen fehlgeschlagen',
  failedDelete: 'Löschen fehlgeschlagen',
  failedEmptyBin: 'Papierkorb konnte nicht geleert werden',
  listingBin: 'Papierkorb wird aufgelistet…',
  recycleBinEmpty: 'Der Papierkorb ist leer',
  deleteForeverFile: '{name} endgültig löschen? Dies kann nicht rückgängig gemacht werden.',
  deleteForeverDir:
    '{name} und seinen gesamten Inhalt endgültig löschen? Dies kann nicht rückgängig gemacht werden.',
  emptyRecycleBinTitle: 'Papierkorb leeren',
  emptyBinMessage:
    'Den gesamten Inhalt des Papierkorbs von {name} endgültig löschen? Dies kann nicht rückgängig gemacht werden.',
};
