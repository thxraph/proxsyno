// App names shown on the desktop icons, launcher grid, taskbar and window
// titlebars. Keyed by the app's registry key (appRegistry APPS[].key). This is
// the single source of truth for app names — resolved via t(`launcher.${key}`).
// Synology-style product names ("* Station") and technical tokens (WebDAV,
// Docker, Node, Datacenter) stay untranslated across locales by convention.
export default {
  dashboard: 'Dashboard',
  controlpanel: 'Control Panel',
  storage: 'Storage',
  shares: 'Shares',
  users: 'Users',
  security: 'Security',
  cooling: 'Cooling',
  ups: 'Power & UPS',
  webdav: 'WebDAV',
  language: 'Language',
  files: 'Files',
  recycle: 'Recycle Bin',
  backups: 'Backups',
  virtualization: 'Virtualization',
  node: 'Node',
  datacenter: 'Datacenter',
  docker: 'Docker',
  appcenter: 'Package Center',
  downloads: 'Download Station',
  photos: 'Photos',
  notes: 'Note Station',
  surveillance: 'Surveillance',
};
