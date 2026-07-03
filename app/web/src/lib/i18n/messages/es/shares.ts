export default {
  title: 'Recursos compartidos',
  description: 'Exponer carpetas por SMB y NFS',
  loadingShares: 'Cargando recursos compartidos…',

  // SMB table
  colName: 'Nombre',
  colPath: 'Ruta',
  colComment: 'Comentario',
  colAccess: 'Acceso',
  colValidUsers: 'Usuarios autorizados',
  colUsage: 'Uso',
  external: 'Externo',
  readOnly: 'Solo lectura',
  readWrite: 'Lectura/escritura',
  guestOk: 'Invitado OK',
  everyone: 'todos',
  externalTitle: 'Definido en smb.conf fuera de proxsyno — edítelo allí',
  readOnlyLabel: 'solo lectura',
  newSmbShare: 'Nuevo recurso SMB',
  noSmbShares: 'Aún no hay recursos SMB. Cree uno para exponer una carpeta en la red.',
  deleteSmbTitle: 'Eliminar recurso SMB',
  deleteSmbMessagePre: '¿Quitar el recurso',
  deleteSmbMessagePost: '? La carpeta subyacente no se elimina.',

  // Usage cell
  measuring: 'midiendo…',
  overLimit: 'Límite superado',

  // SMB form
  editShareTitle: 'Editar recurso · {name}',
  saveChanges: 'Guardar cambios',
  createShare: 'Crear recurso',
  failedToSaveShare: 'No se pudo guardar el recurso',
  shareName: 'Nombre del recurso',
  shareNameError:
    'Letras, dígitos, guion bajo y guion; 1–32 caracteres; debe empezar por alfanumérico/_.',
  folderPath: 'Ruta de la carpeta',
  folderPathHint: 'Ruta absoluta en el host',
  pathError: 'Introduzca una ruta absoluta (p. ej. /mnt/raid/media).',
  comment: 'Comentario',
  commentPlaceholder: 'Descripción opcional',
  softQuota: 'Cuota indicativa',
  softQuotaHint:
    'Límite de uso orientativo — muestra una barra de advertencia, no se aplica. En blanco para sin límite.',
  quotaError: 'Introduzca un número de GiB no negativo, o déjelo en blanco para sin límite.',
  noLimit: 'Sin límite',
  validUsers: 'Usuarios autorizados',
  validUsersHint: 'Quién puede conectarse. Déjelo vacío para permitir a todos.',
  readOnlyUsers: 'Usuarios de solo lectura',
  readOnlyUsersHint: 'Forzado a solo lectura incluso cuando el recurso es de escritura.',
  allowGuestAccess: 'Permitir acceso de invitado',
  recycleBin: 'Papelera de reciclaje',
  timeMachine: 'Time Machine',

  // Principal picker
  users: 'Usuarios',
  groups: 'Grupos',
  other: 'Otros',
  noUsers: 'No hay usuarios disponibles.',
  noGroups: 'No hay grupos disponibles.',

  // NFS table
  colExportPath: 'Ruta de exportación',
  colClients: 'Clientes',
  clientsNone: 'ninguno',
  newNfsExport: 'Nueva exportación NFS',
  noNfsExports: 'Aún no hay exportaciones NFS.',
  deleteNfsTitle: 'Eliminar exportación NFS',
  deleteNfsMessagePre: '¿Quitar la exportación',
  deleteNfsMessagePost: '?',

  // NFS form
  createExport: 'Crear exportación',
  failedToSaveExport: 'No se pudo guardar la exportación',
  exportPath: 'Ruta de exportación',
  exportPathError: 'Introduzca una ruta absoluta.',
  clients: 'Clientes',
  clientsHint: 'Patrón de host y opciones de exportación',
  clientsError: 'Añada al menos un host cliente.',
  removeClient: 'Quitar cliente',
  addClient: 'Añadir cliente',
};
