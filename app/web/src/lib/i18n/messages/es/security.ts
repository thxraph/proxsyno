export default {
  title: 'Seguridad',
  description: 'Sesiones activas y el registro de auditoría del administrador',

  // Tabs
  tabSessions: 'Sesiones',
  tab2fa: 'Doble factor',
  tabAudit: 'Registro de auditoría',
  tabBackup: 'Copia de configuración',
  tabUpdate: 'Actualizar',

  // Shared table headers
  colUser: 'Usuario',
  colClient: 'Cliente',
  colSignedIn: 'Inicio de sesión',
  colExpires: 'Caduca',
  colTime: 'Hora',
  colAction: 'Acción',
  colStatus: 'Estado',

  // Sessions
  activeSessions: 'Sesiones activas',
  loadingSessions: 'Cargando sesiones…',
  noSessions: 'No hay sesiones activas.',
  thisSession: 'esta sesión',
  signOutThis: 'Cerrar sesión (esta sesión)',
  revoke: 'Revocar',
  signOut: 'Cerrar sesión',
  revokeSession: 'Revocar sesión',
  signOutMsg: '¿Cerrar esta sesión? Volverás a la pantalla de inicio de sesión.',
  revokeMsg: '¿Revocar la sesión de {0} desde {1}? Ese cliente cerrará sesión.',

  // Two-factor
  loading2fa: 'Cargando estado de doble factor…',
  errStartSetup: 'No se pudo iniciar la configuración',
  errIncorrectCode: 'Código incorrecto',
  saveRecoveryTitle: 'Guarda tus códigos de recuperación',
  saveRecoveryDesc:
    'Guárdalos en un lugar seguro. Cada uno puede usarse una vez si pierdes tu aplicación de autenticación. No se mostrarán de nuevo.',
  savedThem: 'Los he guardado',
  setupTitle: 'Configurar doble factor',
  setupDesc:
    'Escanea esto con una aplicación de autenticación (Google Authenticator, Authy, 1Password…) y luego introduce el código de 6 dígitos para confirmar.',
  qrAlt: 'Código QR de doble factor',
  enterKeyManually: 'O introduce esta clave manualmente',
  confirmationCode: 'Código de confirmación',
  enabling: 'Activando…',
  enable2fa: 'Activar doble factor',
  twoFactorTitle: 'Autenticación de doble factor',
  enabledDesc: 'Se requiere un código de tu aplicación de autenticación cada vez que inicias sesión.',
  disabledDesc:
    'Requerir un código temporal de una aplicación de autenticación además de tu contraseña.',
  disableCodeLabel: 'Introduce un código actual o un código de recuperación para desactivar',
  disabling: 'Desactivando…',
  disable2fa: 'Desactivar doble factor',
  starting: 'Iniciando…',

  // Audit log
  recentActions: 'Acciones recientes del administrador',
  loadingAudit: 'Cargando registro de auditoría…',
  noActions: 'Aún no hay acciones registradas.',

  // Backup config
  importFailed: 'Error de importación',
  downloadTitle: 'Descargar copia de configuración',
  downloadDesc:
    'Descarga un {0} de la configuración de proxsyno — todos los ajustes en {1} más las entradas gestionadas de Samba ({2}) y NFS ({3}). Guárdalo en un lugar seguro para recuperación ante desastres. Contiene secretos, así que almacénalo de forma segura.',
  downloadBackup: 'Descargar copia',
  importTitle: 'Importar copia de configuración',
  importDesc:
    'Restaura una copia descargada previamente. Esto {0} en el sitio. Después se requiere reiniciar el servicio para que los ajustes restaurados surtan efecto — proxsyno no se reiniciará por sí solo.',
  importOverwrites: 'sobrescribe la configuración actual',
  restored_one: '{count} elemento restaurado. Reinicia proxsyno ({0}) para aplicar.',
  restored_other: '{count} elementos restaurados. Reinicia proxsyno ({0}) para aplicar.',
  importing: 'Importando…',
  importOverwriteBtn: 'Importar y sobrescribir',
  overwriteTitle: 'Sobrescribir configuración',
  overwriteMsg:
    '¿Restaurar desde {0}? Esto reemplaza la configuración actual de proxsyno (y las entradas gestionadas de smb.conf / exports) con el contenido del archivo. Después se requiere un reinicio. Esto no se puede deshacer.',
  overwrite: 'Sobrescribir',

  // Update
  updateFinished: 'Actualización finalizada. Revisa el registro a continuación.',
  updateFailed: 'La actualización falló. Revisa el registro a continuación.',
  updateRolledBack: 'La actualización falló: proxsyno se restauró a la versión anterior y se reinició. Revisa el registro a continuación.',
  updateFailedTitle: 'La actualización falló',
  reloadAfterRollback: 'proxsyno se restauró a la versión anterior y se reinició. Recargue la página para volver a conectarse.',
  errStartUpdate: 'No se pudo iniciar la actualización',
  currentVersion: 'Versión actual',
  checking: 'Comprobando…',
  versionUnavailable: 'Información de versión no disponible.',
  localChanges: 'cambios locales',
  updatesAvailable_one: '{count} actualización disponible',
  updatesAvailable_other: '{count} actualizaciones disponibles',
  upToDate: 'actualizado',
  check: 'Comprobar',
  whatsNew: 'Novedades',
  updateDesc:
    'Al actualizar se obtiene el código más reciente, se reconstruye la aplicación y se reinicia el servicio. La conexión se interrumpirá brevemente mientras proxsyno se reinicia — esta página se reconecta automáticamente.',
  updating: 'Actualizando…',
  restarting: 'Reiniciando…',
  updateProxsyno: 'Actualizar proxsyno',
  restartingReconnecting: 'Reiniciando proxsyno — reconectando…',
  updateComplete: 'Actualización completada',
  reloadPrompt: 'proxsyno se ha actualizado y reiniciado. Recargue la página para cargar la nueva versión.',
  reloadNow: 'Recargar ahora',
  later: 'Más tarde',
  waitingOutput: 'Esperando salida…',
  updateConfirmMsg:
    '¿Obtener el código más reciente, reconstruir y reiniciar el servicio ahora? proxsyno no estará disponible brevemente mientras se reinicia.',
  updateNow: 'Actualizar ahora',
};
