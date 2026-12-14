export default {
  // Relative time (compact)
  justNow: 'ahora mismo',
  minutesAgo: 'hace {n} min',
  hoursAgo: 'hace {n} h',
  daysAgo: 'hace {n} d',

  // Taskbar
  apps: 'Aplicaciones',
  cpuUsage: 'Uso de CPU',
  memoryUsage: 'Uso de memoria',
  cpuTemperature: 'Temperatura de CPU',

  // Update panel
  updateAvailable: 'Actualización disponible',
  newCommits_one: '{count} commit nuevo',
  newCommits_other: '{count} commits nuevos',
  whatsNew: 'Novedades',
  changelogUnavailable: 'Registro de cambios no disponible.',
  updateNow: 'Actualizar ahora',

  // Notifications
  notifications: 'Notificaciones',
  markAllRead: 'Marcar todo como leído',
  notificationSettings: 'Ajustes de notificaciones',
  noNotifications: 'Sin notificaciones.',

  // User / session
  viewerReadOnly: 'Observador · solo lectura',
  administrator: 'Administrador',
  user: 'Usuario',
  session: 'Sesión',
  sessionMenu: 'Menú de sesión',
  shutDown: 'Apagar',
  restart: 'Reiniciar',
  logOut: 'Cerrar sesión',
  shutDownHost: 'Apagar el host',
  restartHost: 'Reiniciar el host',
  shutDownConfirm:
    '¿Apagar el host físico ahora? Todas las VM y contenedores se detendrán y la máquina deberá encenderse de nuevo manualmente.',
  restartConfirm:
    '¿Reiniciar el host físico ahora? Todas las VM y contenedores se detendrán y esta conexión se interrumpirá hasta que vuelva a estar disponible.',

  // Shell states
  checkingSession: 'Comprobando la sesión…',

  // Mobile shell
  backToHome: 'Volver al inicio',
  home: 'Inicio',

  // Window chrome
  minimize: 'Minimizar',
  restore: 'Restaurar',
  maximize: 'Maximizar',

  // Notification settings modal
  errSaveSettings: 'No se pudieron guardar los ajustes',
  errSendTest: 'No se pudo enviar la prueba',
  loadingSettings: 'Cargando ajustes…',
  errLoadSettings: 'No se pudieron cargar los ajustes',
  minSeverity: 'Gravedad mínima',
  minSeverityHint: 'Enviar solo alertas de este nivel o superior.',
  sevInfo: 'info',
  sevWarning: 'advertencia',
  sevCritical: 'crítico',
  diskUsageAlert: 'Alerta de uso de disco (%)',
  tempAlert: 'Alerta de temperatura (°C)',
  serverUrl: 'URL del servidor',
  topic: 'Tema',
  postUrl: 'URL POST',
  botToken: 'Token del bot',
  chatId: 'ID de chat',
  sending: 'Enviando…',
  sendTest: 'Enviar prueba',
  noSinksEnabled: 'Ningún canal habilitado.',

  // Scheduled report
  errSaveReport: 'No se pudo guardar la programación del informe',
  errSendReport: 'No se pudo enviar el informe',
  scheduledReport: 'Informe programado',
  reportDesc:
    'Un resumen de estado periódico (RAID, SMART, uso de disco, copias de seguridad) enviado a través de los canales habilitados arriba.',
  frequency: 'Frecuencia',
  weekly: 'Semanal',
  monthly: 'Mensual',
  weekday: 'Día de la semana',
  dayOfMonth: 'Día del mes',
  hour: 'Hora',
  minute: 'Minuto',
  recipient: 'Destinatario',
  recipientHint:
    'Etiqueta opcional como referencia; el informe se entrega a través de los canales anteriores.',
  saveSchedule: 'Guardar programación',
  weekdaySun: 'Dom',
  weekdayMon: 'Lun',
  weekdayTue: 'Mar',
  weekdayWed: 'Mié',
  weekdayThu: 'Jue',
  weekdayFri: 'Vie',
  weekdaySat: 'Sáb',

  // Restarting page
  restartingTitle: 'Reiniciando el servidor',
  restartingBody: 'El host se está reiniciando. Puede tardar hasta 5 minutos; esta página se reconectará automáticamente cuando vuelva.',
  restartOverdue: 'Está tardando más de lo esperado. Se sigue comprobando — también puedes abrir proxsyno manualmente.',
  restartExpected: 'Previsto: hasta {time}',
  restartWaitingDown: 'Esperando a que el servidor se apague…',
  restartWaitingUp: 'Servidor caído — comprobando cuándo vuelve…',
  restartBack: 'El servidor ha vuelto',
  restartRedirecting: 'Recargando proxsyno…',
  restartOpenNow: 'Abrir proxsyno',

  // Terminal / console socket
  closeTerminal: 'Cerrar terminal',
  consoleOpenFailed: 'No se pudo abrir el socket de la consola',
  consoleConnectionError: 'Error de conexión de la consola',
  termConnecting: 'Conectando…',
  termConnected: 'Conectado',
  termDisconnected: 'Desconectado',
  termExitBadge: 'Salida {code}',
  termProcessExited: 'proceso terminado con el código {code}',
};
