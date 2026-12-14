export default {
  // Relative time (compact)
  justNow: "à l'instant",
  minutesAgo: 'il y a {n} min',
  hoursAgo: 'il y a {n} h',
  daysAgo: 'il y a {n} j',

  // Taskbar
  apps: 'Applis',
  cpuUsage: 'Utilisation CPU',
  memoryUsage: 'Utilisation mémoire',
  cpuTemperature: 'Température CPU',

  // Update panel
  updateAvailable: 'Mise à jour disponible',
  newCommits_one: '{count} nouveau commit',
  newCommits_other: '{count} nouveaux commits',
  whatsNew: 'Nouveautés',
  changelogUnavailable: 'Journal des modifications indisponible.',
  updateNow: 'Mettre à jour',

  // Notifications
  notifications: 'Notifications',
  markAllRead: 'Tout marquer comme lu',
  notificationSettings: 'Paramètres de notification',
  noNotifications: 'Aucune notification.',

  // User / session
  viewerReadOnly: 'Observateur · lecture seule',
  administrator: 'Administrateur',
  user: 'Utilisateur',
  session: 'Session',
  sessionMenu: 'Menu de session',
  shutDown: 'Éteindre',
  restart: 'Redémarrer',
  logOut: 'Se déconnecter',
  shutDownHost: "Éteindre l'hôte",
  restartHost: "Redémarrer l'hôte",
  shutDownConfirm:
    "Éteindre l'hôte physique maintenant ? Toutes les VM et tous les conteneurs seront arrêtés et la machine devra être rallumée manuellement.",
  restartConfirm:
    "Redémarrer l'hôte physique maintenant ? Toutes les VM et tous les conteneurs seront arrêtés et cette connexion sera interrompue jusqu'à son retour en ligne.",

  // Shell states
  checkingSession: 'Vérification de la session…',

  // Mobile shell
  backToHome: "Retour à l'accueil",
  home: 'Accueil',

  // Window chrome
  minimize: 'Réduire',
  restore: 'Restaurer',
  maximize: 'Agrandir',

  // Notification settings modal
  errSaveSettings: "Échec de l'enregistrement des paramètres",
  errSendTest: "Échec de l'envoi du test",
  loadingSettings: 'Chargement des paramètres…',
  errLoadSettings: 'Échec du chargement des paramètres',
  minSeverity: 'Gravité minimale',
  minSeverityHint: 'Envoyer uniquement les alertes de ce niveau ou supérieur.',
  sevInfo: 'info',
  sevWarning: 'avertissement',
  sevCritical: 'critique',
  diskUsageAlert: "Alerte d'utilisation du disque (%)",
  tempAlert: 'Alerte de température (°C)',
  serverUrl: 'URL du serveur',
  topic: 'Sujet',
  postUrl: 'URL POST',
  botToken: 'Jeton du bot',
  chatId: 'ID du chat',
  sending: 'Envoi…',
  sendTest: 'Envoyer un test',
  noSinksEnabled: 'Aucun canal activé.',

  // Scheduled report
  errSaveReport: "Échec de l'enregistrement de la planification du rapport",
  errSendReport: "Échec de l'envoi du rapport",
  scheduledReport: 'Rapport planifié',
  reportDesc:
    "Un résumé de santé récurrent (RAID, SMART, utilisation du disque, sauvegardes) envoyé via les canaux activés ci-dessus.",
  frequency: 'Fréquence',
  weekly: 'Hebdomadaire',
  monthly: 'Mensuel',
  weekday: 'Jour de la semaine',
  dayOfMonth: 'Jour du mois',
  hour: 'Heure',
  minute: 'Minute',
  recipient: 'Destinataire',
  recipientHint:
    'Libellé facultatif à titre de référence ; le rapport est distribué via les canaux ci-dessus.',
  saveSchedule: 'Enregistrer la planification',
  weekdaySun: 'Dim',
  weekdayMon: 'Lun',
  weekdayTue: 'Mar',
  weekdayWed: 'Mer',
  weekdayThu: 'Jeu',
  weekdayFri: 'Ven',
  weekdaySat: 'Sam',

  // Restarting page
  restartingTitle: 'Redémarrage du serveur',
  restartingBody: "L'hôte redémarre. Cela peut prendre jusqu'à 5 minutes ; cette page se reconnectera automatiquement à son retour.",
  restartOverdue: 'Cela prend plus de temps que prévu. Vérification en cours — vous pouvez aussi ouvrir proxsyno manuellement.',
  restartExpected: "Prévu : jusqu'à {time}",
  restartWaitingDown: "En attente de l'arrêt du serveur…",
  restartWaitingUp: 'Serveur hors ligne — vérification de son retour…',
  restartBack: 'Le serveur est de retour',
  restartRedirecting: 'Rechargement de proxsyno…',
  restartOpenNow: 'Ouvrir proxsyno',

  // Terminal / console socket
  closeTerminal: 'Fermer le terminal',
  consoleOpenFailed: "Impossible d'ouvrir le socket de la console",
  consoleConnectionError: 'Erreur de connexion de la console',
  termConnecting: 'Connexion…',
  termConnected: 'Connecté',
  termDisconnected: 'Déconnecté',
  termExitBadge: 'Sortie {code}',
  termProcessExited: 'processus terminé avec le code {code}',
};
