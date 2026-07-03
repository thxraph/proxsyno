export default {
  // Files page
  title: 'Archivos',
  description: 'Explorar, subir y gestionar archivos dentro del jail',
  newFolder: 'Nueva carpeta',
  upload: 'Subir',
  uploading: 'Subiendo…',
  uploadFailed: 'Error al subir:',
  unknownError: 'error desconocido',
  root: 'raíz',
  selectAll: 'Seleccionar todo',
  selectItem: 'Seleccionar {name}',
  colName: 'Nombre',
  colType: 'Tipo',
  colSize: 'Tamaño',
  colMode: 'Modo',
  colModified: 'Modificado',
  colLocation: 'Ubicación',
  colDeleted: 'Eliminado',
  preview: 'Vista previa',
  download: 'Descargar',
  downloadInstead: 'Descargar en su lugar',
  rename: 'Renombrar',
  renaming: 'Renombrando…',
  openFolder: 'Abrir carpeta',
  openContainingFolder: 'Abrir carpeta contenedora',
  searchIn: 'Buscar en {path}…',
  searchAria: 'Buscar archivos',
  clearSearch: 'Borrar búsqueda',
  dropToUpload: 'Suelta archivos para subirlos a {path}',
  searchingFor: 'Buscando «{query}»…',
  matchesFor_one: '{count} resultado para «{query}»',
  matchesFor_other: '{count} resultados para «{query}»',
  searchTruncated: '(mostrando los primeros 500 — refina tu búsqueda)',
  noSearchMatch: 'Ningún archivo o carpeta coincide con tu búsqueda.',
  move: 'Mover',
  moving: 'Moviendo…',
  copy: 'Copiar',
  copying: 'Copiando…',
  downloadZip: 'Descargar .zip',
  selectedCount_one: '{count} seleccionado',
  selectedCount_other: '{count} seleccionados',
  clear: 'Borrar',
  upOneLevel: 'Subir un nivel',
  listingDirectory: 'Listando el directorio…',
  emptyFolder: 'Esta carpeta está vacía. Arrastra archivos aquí o usa «Subir».',

  // Delete confirmations
  deleteItemsTitle: 'Eliminar elementos',
  deleteItemTitle: 'Eliminar elemento',
  deleteItemsMessage_one:
    '¿Eliminar {count} elemento seleccionado? Esta acción no se puede deshacer.',
  deleteItemsMessage_other:
    '¿Eliminar {count} elementos seleccionados? Esta acción no se puede deshacer.',
  deleteItemFile: '¿Eliminar {name}? Esta acción no se puede deshacer.',
  deleteItemDir: '¿Eliminar {name} y todo su contenido? Esta acción no se puede deshacer.',

  // Preview
  previewOf: 'Vista previa de {name}',
  loadingPreview: 'Cargando vista previa…',
  cannotPreview: 'Este archivo no se puede previsualizar.',
  previewTruncated:
    'Mostrando los primeros 512 KiB — descarga el archivo para ver el contenido completo.',
  pdfInlineUnavailable:
    'Tu navegador no puede mostrar este PDF directamente. Descárgalo para verlo.',

  // New folder modal
  creating: 'Creando…',
  failedCreateFolder: 'No se pudo crear la carpeta',
  errFolderNameSlashes: 'Introduce un nombre de carpeta sin barras.',
  folderNameLabel: 'Nombre de carpeta',
  folderNamePlaceholder: 'nueva-carpeta',
  createdInside: 'Creado en',

  // Move / copy modal
  moveTitle_one: 'Mover {count} elemento',
  moveTitle_other: 'Mover {count} elementos',
  copyTitle_one: 'Copiar {count} elemento',
  copyTitle_other: 'Copiar {count} elementos',
  failedMove: 'No se pudo mover',
  failedCopy: 'No se pudo copiar',
  moveHint: 'La carpeta de destino ya debe existir dentro del jail.',
  copyHint:
    'La carpeta de destino ya debe existir dentro del jail. Los archivos existentes no se sobrescribirán.',
  destinationFolder: 'Carpeta de destino',
  errAbsoluteDest: 'Introduce una ruta de destino absoluta.',
  errDifferentDest: 'Elige una carpeta de destino diferente.',

  // Rename modal
  renameTitle: 'Renombrar {name}',
  failedRename: 'No se pudo renombrar',
  errNameSlashes: 'Introduce un nombre sin barras.',
  newName: 'Nuevo nombre',

  // Recycle Bin page
  recycleBinTitle: 'Papelera',
  recycleBinDescription:
    'Restaura o elimina permanentemente los archivos borrados de tus recursos compartidos',
  emptyBin: 'Vaciar papelera',
  loadingShares: 'Cargando recursos compartidos…',
  noRecycleBinsTitle: 'Sin papeleras',
  noRecycleBinsMessage:
    'Ningún recurso compartido tiene papelera. Actívala por recurso en «Recursos compartidos» para poder recuperar los archivos eliminados.',
  restore: 'Restaurar',
  deleteForever: 'Eliminar para siempre',
  failedRestore: 'No se pudo restaurar',
  failedDelete: 'No se pudo eliminar',
  failedEmptyBin: 'No se pudo vaciar la papelera',
  listingBin: 'Listando la papelera…',
  recycleBinEmpty: 'La papelera está vacía',
  deleteForeverFile: '¿Eliminar permanentemente {name}? Esta acción no se puede deshacer.',
  deleteForeverDir:
    '¿Eliminar permanentemente {name} y todo su contenido? Esta acción no se puede deshacer.',
  emptyRecycleBinTitle: 'Vaciar papelera',
  emptyBinMessage:
    '¿Eliminar permanentemente todo el contenido de la papelera de {name}? Esta acción no se puede deshacer.',
};
