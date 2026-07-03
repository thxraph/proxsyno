export default {
  title: 'Partages',
  description: 'Exposer des dossiers via SMB et NFS',
  loadingShares: 'Chargement des partages…',

  // SMB table
  colName: 'Nom',
  colPath: 'Chemin',
  colComment: 'Commentaire',
  colAccess: 'Accès',
  colValidUsers: 'Utilisateurs autorisés',
  colUsage: 'Utilisation',
  external: 'Externe',
  readOnly: 'Lecture seule',
  readWrite: 'Lecture/écriture',
  guestOk: 'Invité autorisé',
  everyone: 'tout le monde',
  externalTitle: 'Défini dans smb.conf en dehors de proxsyno — à modifier là-bas',
  readOnlyLabel: 'lecture seule',
  newSmbShare: 'Nouveau partage SMB',
  noSmbShares:
    'Aucun partage SMB pour le moment. Créez-en un pour exposer un dossier sur le réseau.',
  deleteSmbTitle: 'Supprimer le partage SMB',
  deleteSmbMessagePre: 'Retirer le partage',
  deleteSmbMessagePost: " ? Le dossier sous-jacent n'est pas supprimé.",

  // Usage cell
  measuring: 'mesure…',
  overLimit: 'Limite dépassée',

  // SMB form
  editShareTitle: 'Modifier le partage · {name}',
  saveChanges: 'Enregistrer les modifications',
  createShare: 'Créer le partage',
  failedToSaveShare: "Échec de l'enregistrement du partage",
  shareName: 'Nom du partage',
  shareNameError:
    'Lettres, chiffres, tiret bas et tiret ; 1–32 caractères ; doit commencer par alphanumérique/_.',
  folderPath: 'Chemin du dossier',
  folderPathHint: "Chemin absolu sur l'hôte",
  pathError: 'Saisissez un chemin absolu (par ex. /mnt/raid/media).',
  comment: 'Commentaire',
  commentPlaceholder: 'Description facultative',
  softQuota: 'Quota indicatif',
  softQuotaHint:
    "Limite d'utilisation indicative — affiche une barre d'avertissement, non appliquée. Vide pour aucune limite.",
  quotaError: 'Saisissez un nombre de GiB non négatif, ou laissez vide pour aucune limite.',
  noLimit: 'Aucune limite',
  validUsers: 'Utilisateurs autorisés',
  validUsersHint: 'Qui peut se connecter. Laissez vide pour autoriser tout le monde.',
  readOnlyUsers: 'Utilisateurs en lecture seule',
  readOnlyUsersHint: 'Forcé en lecture seule même lorsque le partage est accessible en écriture.',
  allowGuestAccess: "Autoriser l'accès invité",
  recycleBin: 'Corbeille',
  timeMachine: 'Time Machine',

  // Principal picker
  users: 'Utilisateurs',
  groups: 'Groupes',
  other: 'Autre',
  noUsers: 'Aucun utilisateur disponible.',
  noGroups: 'Aucun groupe disponible.',

  // NFS table
  colExportPath: "Chemin d'export",
  colClients: 'Clients',
  clientsNone: 'aucun',
  newNfsExport: 'Nouvel export NFS',
  noNfsExports: 'Aucun export NFS pour le moment.',
  deleteNfsTitle: "Supprimer l'export NFS",
  deleteNfsMessagePre: "Retirer l'export",
  deleteNfsMessagePost: ' ?',

  // NFS form
  createExport: "Créer l'export",
  failedToSaveExport: "Échec de l'enregistrement de l'export",
  exportPath: "Chemin d'export",
  exportPathError: 'Saisissez un chemin absolu.',
  clients: 'Clients',
  clientsHint: "Modèle d'hôte et options d'export",
  clientsError: 'Ajoutez au moins un hôte client.',
  removeClient: 'Retirer le client',
  addClient: 'Ajouter un client',
};
