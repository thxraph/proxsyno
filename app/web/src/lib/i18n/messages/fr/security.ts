export default {
  title: 'Sécurité',
  description: 'Sessions actives et journal d’audit administrateur',

  // Tabs
  tabSessions: 'Sessions',
  tab2fa: 'Double authentification',
  tabAudit: 'Journal d’audit',
  tabBackup: 'Sauvegarde de la config',
  tabUpdate: 'Mise à jour',

  // Shared table headers
  colUser: 'Utilisateur',
  colClient: 'Client',
  colSignedIn: 'Connecté',
  colExpires: 'Expire',
  colTime: 'Heure',
  colAction: 'Action',
  colStatus: 'Statut',

  // Sessions
  activeSessions: 'Sessions actives',
  loadingSessions: 'Chargement des sessions…',
  noSessions: 'Aucune session active.',
  thisSession: 'cette session',
  signOutThis: 'Se déconnecter (cette session)',
  revoke: 'Révoquer',
  signOut: 'Se déconnecter',
  revokeSession: 'Révoquer la session',
  signOutMsg: 'Se déconnecter de cette session ? Vous serez renvoyé à l’écran de connexion.',
  revokeMsg: 'Révoquer la session de {0} depuis {1} ? Ce client sera déconnecté.',

  // Two-factor
  loading2fa: 'Chargement de l’état de la double authentification…',
  errStartSetup: 'Échec du démarrage de la configuration',
  errIncorrectCode: 'Code incorrect',
  saveRecoveryTitle: 'Enregistrez vos codes de récupération',
  saveRecoveryDesc:
    'Conservez-les en lieu sûr. Chacun peut être utilisé une fois si vous perdez votre application d’authentification. Ils ne seront plus affichés.',
  savedThem: 'Je les ai enregistrés',
  setupTitle: 'Configurer la double authentification',
  setupDesc:
    'Scannez ceci avec une application d’authentification (Google Authenticator, Authy, 1Password…), puis saisissez le code à 6 chiffres pour confirmer.',
  qrAlt: 'Code QR de double authentification',
  enterKeyManually: 'Ou saisissez cette clé manuellement',
  confirmationCode: 'Code de confirmation',
  enabling: 'Activation…',
  enable2fa: 'Activer la double authentification',
  twoFactorTitle: 'Double authentification',
  enabledDesc: 'Un code de votre application d’authentification est requis à chaque connexion.',
  disabledDesc:
    'Exiger un code temporel d’une application d’authentification en plus de votre mot de passe.',
  disableCodeLabel: 'Saisissez un code actuel ou un code de récupération pour désactiver',
  disabling: 'Désactivation…',
  disable2fa: 'Désactiver la double authentification',
  starting: 'Démarrage…',

  // Audit log
  recentActions: 'Actions administrateur récentes',
  loadingAudit: 'Chargement du journal d’audit…',
  noActions: 'Aucune action enregistrée pour le moment.',

  // Backup config
  importFailed: 'Échec de l’import',
  downloadTitle: 'Télécharger la sauvegarde de config',
  downloadDesc:
    'Téléchargez un {0} de la configuration de proxsyno — tous les paramètres sous {1} ainsi que les entrées Samba ({2}) et NFS ({3}) gérées. Conservez-le en lieu sûr pour la reprise après sinistre. Il contient des secrets, stockez-le donc en sécurité.',
  downloadBackup: 'Télécharger la sauvegarde',
  importTitle: 'Importer une sauvegarde de config',
  importDesc:
    'Restaurez une sauvegarde précédemment téléchargée. Cela {0} sur place. Un redémarrage du service est ensuite requis pour que les paramètres restaurés prennent effet — proxsyno ne redémarrera pas de lui-même.',
  importOverwrites: 'écrase la configuration actuelle',
  restored_one: '{count} élément restauré. Redémarrez proxsyno ({0}) pour appliquer.',
  restored_other: '{count} éléments restaurés. Redémarrez proxsyno ({0}) pour appliquer.',
  importing: 'Import…',
  importOverwriteBtn: 'Importer et écraser',
  overwriteTitle: 'Écraser la configuration',
  overwriteMsg:
    'Restaurer à partir de {0} ? Cela remplace la configuration proxsyno actuelle (et les entrées smb.conf / exports gérées) par le contenu de l’archive. Un redémarrage est ensuite requis. Cette action est irréversible.',
  overwrite: 'Écraser',

  // Update
  updateFinished: 'Mise à jour terminée. Consultez le journal ci-dessous.',
  updateFailed: 'Échec de la mise à jour. Consultez le journal ci-dessous.',
  updateRolledBack: 'Échec de la mise à jour — proxsyno a été restauré à la version précédente et redémarré. Consultez le journal ci-dessous.',
  updateFailedTitle: 'Échec de la mise à jour',
  reloadAfterRollback: 'proxsyno a été restauré à la version précédente et redémarré. Rechargez la page pour vous reconnecter.',
  errStartUpdate: 'Échec du démarrage de la mise à jour',
  currentVersion: 'Version actuelle',
  checking: 'Vérification…',
  versionUnavailable: 'Informations de version indisponibles.',
  localChanges: 'modifications locales',
  updatesAvailable_one: '{count} mise à jour disponible',
  updatesAvailable_other: '{count} mises à jour disponibles',
  upToDate: 'à jour',
  check: 'Vérifier',
  whatsNew: 'Nouveautés',
  updateDesc:
    'La mise à jour récupère le dernier code, reconstruit l’application et redémarre le service. La connexion sera brièvement interrompue pendant le redémarrage de proxsyno — cette page se reconnecte automatiquement.',
  updating: 'Mise à jour…',
  restarting: 'Redémarrage…',
  updateProxsyno: 'Mettre à jour proxsyno',
  restartingReconnecting: 'Redémarrage de proxsyno — reconnexion…',
  updateComplete: 'Mise à jour terminée',
  reloadPrompt: 'proxsyno a été mis à jour et redémarré. Rechargez la page pour charger la nouvelle version.',
  reloadNow: 'Recharger maintenant',
  later: 'Plus tard',
  waitingOutput: 'En attente de sortie…',
  updateConfirmMsg:
    'Récupérer le dernier code, reconstruire et redémarrer le service maintenant ? proxsyno sera brièvement indisponible pendant son redémarrage.',
  updateNow: 'Mettre à jour maintenant',
};
