// Lets the taskbar's "update available" alert deep-link straight to the Update
// tab. Windows are single-instance and don't remount on re-open, so a plain
// module variable won't do: we both stash a pending tab (consumed on first
// mount) and notify already-mounted Security instances via a listener.
type Listener = (tab: string) => void;

let pending: string | null = null;
const listeners = new Set<Listener>();

export function requestSecurityTab(tab: string): void {
  pending = tab;
  listeners.forEach((l) => l(tab));
}

export function consumePendingSecurityTab(): string | null {
  const t = pending;
  pending = null;
  return t;
}

export function onSecurityTab(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
