/** The small block inserter shared by the slash menu (focus stays in the editor) and the "+" button (focus moves here). */
import { useEffect, useRef, useState } from "preact/hooks";
import { filterBlocks, type BlockId } from "./blog-blocks";

export type InserterKeys = (e: KeyboardEvent) => boolean;

export function Inserter({ mode, query, top, left, keys, onPick, onClose }: {
  mode: "slash" | "plus"; query: string; top: number; left: number;
  /** The slash menu gets its keys from the editor; this ref is filled with the handler. */
  keys: { current: InserterKeys | null };
  onPick: (id: BlockId) => void; onClose: () => void;
}) {
  const items = filterBlocks(query);
  const [active, setActiveState] = useState(0);
  const activeRef = useRef(0);
  const setActive = (i: number) => { activeRef.current = i; setActiveState(i); };
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => { if (mode === "plus") box.current?.focus(); }, [mode]);
  useEffect(() => { box.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const handle: InserterKeys = (e) => {
    if (e.key === "ArrowDown") { setActive(items.length ? (activeRef.current + 1) % items.length : 0); return true; }
    if (e.key === "ArrowUp") { setActive(items.length ? (activeRef.current - 1 + items.length) % items.length : 0); return true; }
    if (e.key === "Home") { setActive(0); return true; }
    if (e.key === "End") { setActive(Math.max(0, items.length - 1)); return true; }
    if (e.key === "Enter" || (mode === "plus" && e.key === "Tab")) { const it = items[activeRef.current]; if (it) { onPick(it.id); return true; } onClose(); return false; }
    if (e.key === "Escape") { onClose(); return true; }
    return false;
  };
  keys.current = handle;
  useEffect(() => () => { keys.current = null; }, []);

  return (
    <div ref={box} id="blog-inserter" class="blog-inserter" role="listbox" aria-label="Insert block" tabIndex={mode === "plus" ? 0 : -1}
      aria-activedescendant={items[active] ? `ins-${items[active]!.id}` : undefined}
      style={{ top: `${top}px`, left: `${left}px` }}
      onKeyDown={mode === "plus" ? (e) => { if (handle(e)) { e.preventDefault(); e.stopPropagation(); } } : undefined}
      onMouseDown={(e) => e.preventDefault()}>
      {items.length === 0 && <p class="blog-inserter-empty muted small" role="status">No block matches "{query}".</p>}
      {items.map((b, i) => (
        <div key={b.id} id={`ins-${b.id}`} data-i={i} role="option" aria-selected={i === active} class={"ins-item" + (i === active ? " on" : "")}
          onMouseEnter={() => setActive(i)} onClick={() => onPick(b.id)}>
          <strong>{b.label}</strong><span class="muted small">{b.hint}</span>
        </div>
      ))}
    </div>
  );
}
