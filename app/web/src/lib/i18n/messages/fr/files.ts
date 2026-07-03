export default {
  // Files page
  title: 'Fichiers',
  description: 'Parcourir, téléverser et gérer les fichiers dans le jail',
  newFolder: 'Nouveau dossier',
  upload: 'Téléverser',
  uploading: 'Téléversement…',
  uploadFailed: 'Échec du téléversement :',
  unknownError: 'erreur inconnue',
  root: 'racine',
  selectAll: 'Tout sélectionner',
  selectItem: 'Sélectionner {name}',
  colName: 'Nom',
  colType: 'Type',
  colSize: 'Taille',
  colMode: 'Mode',
  colModified: 'Modifié',
  colLocation: 'Emplacement',
  colDeleted: 'Supprimé',
  preview: 'Aperçu',
  download: 'Télécharger',
  downloadInstead: 'Télécharger à la place',
  rename: 'Renommer',
  renaming: 'Renommage…',
  openFolder: 'Ouvrir le dossier',
  openContainingFolder: 'Ouvrir le dossier contenant',
  searchIn: 'Rechercher dans {path}…',
  searchAria: 'Rechercher des fichiers',
  clearSearch: 'Effacer la recherche',
  dropToUpload: 'Déposez des fichiers pour les téléverser dans {path}',
  searchingFor: 'Recherche de « {query} »…',
  matchesFor_one: '{count} résultat pour « {query} »',
  matchesFor_other: '{count} résultats pour « {query} »',
  searchTruncated: '(500 premiers affichés — affinez votre recherche)',
  noSearchMatch: 'Aucun fichier ou dossier ne correspond à votre recherche.',
  move: 'Déplacer',
  moving: 'Déplacement…',
  copy: 'Copier',
  copying: 'Copie…',
  downloadZip: 'Télécharger le .zip',
  selectedCount_one: '{count} sélectionné',
  selectedCount_other: '{count} sélectionnés',
  clear: 'Effacer',
  upOneLevel: 'Remonter d’un niveau',
  listingDirectory: 'Listage du répertoire…',
  emptyFolder: 'Ce dossier est vide. Glissez des fichiers ici ou utilisez « Téléverser ».',

  // Delete confirmations
  deleteItemsTitle: 'Supprimer des éléments',
  deleteItemTitle: 'Supprimer l’élément',
  deleteItemsMessage_one:
    'Supprimer {count} élément sélectionné ? Cette action est irréversible.',
  deleteItemsMessage_other:
    'Supprimer {count} éléments sélectionnés ? Cette action est irréversible.',
  deleteItemFile: 'Supprimer {name} ? Cette action est irréversible.',
  deleteItemDir: 'Supprimer {name} et tout son contenu ? Cette action est irréversible.',

  // Preview
  previewOf: 'Aperçu de {name}',
  loadingPreview: 'Chargement de l’aperçu…',
  cannotPreview: 'Ce fichier ne peut pas être prévisualisé.',
  previewTruncated:
    'Affichage des 512 premiers KiB — téléchargez le fichier pour obtenir le contenu complet.',
  pdfInlineUnavailable:
    'Votre navigateur ne peut pas afficher ce PDF directement. Téléchargez-le pour le consulter.',

  // New folder modal
  creating: 'Création…',
  failedCreateFolder: 'Échec de la création du dossier',
  errFolderNameSlashes: 'Saisissez un nom de dossier sans barre oblique.',
  folderNameLabel: 'Nom du dossier',
  folderNamePlaceholder: 'nouveau-dossier',
  createdInside: 'Créé dans',

  // Move / copy modal
  moveTitle_one: 'Déplacer {count} élément',
  moveTitle_other: 'Déplacer {count} éléments',
  copyTitle_one: 'Copier {count} élément',
  copyTitle_other: 'Copier {count} éléments',
  failedMove: 'Échec du déplacement',
  failedCopy: 'Échec de la copie',
  moveHint: 'Le dossier de destination doit déjà exister dans le jail.',
  copyHint:
    'Le dossier de destination doit déjà exister dans le jail. Les fichiers existants ne seront pas écrasés.',
  destinationFolder: 'Dossier de destination',
  errAbsoluteDest: 'Saisissez un chemin de destination absolu.',
  errDifferentDest: 'Choisissez un autre dossier de destination.',

  // Rename modal
  renameTitle: 'Renommer {name}',
  failedRename: 'Échec du renommage',
  errNameSlashes: 'Saisissez un nom sans barre oblique.',
  newName: 'Nouveau nom',

  // Recycle Bin page
  recycleBinTitle: 'Corbeille',
  recycleBinDescription:
    'Restaurer ou supprimer définitivement les fichiers supprimés de vos partages',
  emptyBin: 'Vider la corbeille',
  loadingShares: 'Chargement des partages…',
  noRecycleBinsTitle: 'Aucune corbeille',
  noRecycleBinsMessage:
    'Aucun partage ne dispose d’une corbeille. Activez-la par partage dans « Partages » pour pouvoir récupérer les fichiers supprimés.',
  restore: 'Restaurer',
  deleteForever: 'Supprimer définitivement',
  failedRestore: 'Échec de la restauration',
  failedDelete: 'Échec de la suppression',
  failedEmptyBin: 'Échec du vidage de la corbeille',
  listingBin: 'Listage de la corbeille…',
  recycleBinEmpty: 'La corbeille est vide',
  deleteForeverFile: 'Supprimer définitivement {name} ? Cette action est irréversible.',
  deleteForeverDir:
    'Supprimer définitivement {name} et tout son contenu ? Cette action est irréversible.',
  emptyRecycleBinTitle: 'Vider la corbeille',
  emptyBinMessage:
    'Supprimer définitivement tout le contenu de la corbeille de {name} ? Cette action est irréversible.',
};
