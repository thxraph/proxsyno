// Trigger a browser download via a transient anchor. Used for both same-origin
// endpoint URLs (the auth cookie rides along) and object URLs.
export function triggerDownload(href: string, filename?: string): void {
  const a = document.createElement('a');
  a.href = href;
  if (filename) a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// Download an in-memory payload as a file, revoking the object URL afterwards.
export function downloadBlob(data: BlobPart, filename: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  triggerDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
