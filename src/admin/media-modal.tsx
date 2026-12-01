/** Native <dialog> modal: focus is trapped by showModal(), Escape closes, focus returns to the opener. */
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";

export function Modal({ label, onClose, children, busy = false }: { label: string; onClose: () => void; children: ComponentChildren; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const locked = useRef(busy);
  locked.current = busy;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const opener = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => { if (d.open) d.close(); if (opener && document.contains(opener)) opener.focus(); };
  }, []);
  return (
    <dialog ref={ref} class="mm" aria-label={label}
      onCancel={(e) => { e.preventDefault(); if (!locked.current) close.current(); }}
      onClick={(e) => { if (e.target === ref.current && !locked.current) close.current(); }}>
      <div class="mm-box">{children}</div>
    </dialog>
  );
}
