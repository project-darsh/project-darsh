import { useEffect, useRef, type ReactNode } from 'react';

/** A window over the page. Escape closes it, and the keyboard stays inside. */
export function Dialog(p: { label: string; close: () => void; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={p.label}
      className={p.wide ? 'wide' : ''}
      onCancel={(e) => {
        // A file field inside says "cancel" too, when no file was chosen.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        p.close();
      }}
    >
      {p.children}
    </dialog>
  );
}
