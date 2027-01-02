import { useSyncExternalStore } from 'react';
import { T } from './text';

/** Edge and Chrome send this when Darsh can be installed and is not installed yet. */
interface InstallOffer extends Event {
  prompt: () => Promise<unknown>;
}
let offer: InstallOffer | null = null;
const listeners = new Set<() => void>();
const set = (next: InstallOffer | null) => {
  offer = next;
  listeners.forEach((tell) => tell());
};
const listen = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

// The browser asks only once, often before the first page is drawn, so this listens from the start.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  set(e as InstallOffer);
});
window.addEventListener('appinstalled', () => set(null));

/** Puts Darsh on this computer, with its own icon and window. Hidden where the browser does not offer that. */
export function InstallButton({ className }: { className?: string }) {
  const ready = useSyncExternalStore(listen, () => offer);
  if (!ready) return null;
  const install = () => {
    set(null); // an offer works only once; the browser sends a new one if the person says no
    void ready.prompt();
  };
  return (
    <button type="button" className={className} onClick={install}>
      {T.install}
    </button>
  );
}
