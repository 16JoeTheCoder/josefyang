/**
 * Block-level editing helpers for the post editor: the supported block catalogue (one list feeds the slash menu and
 * the "+" inserter), duplicate / move of the current top-level block, keyboard shortcuts and safe paste.
 */
import { Extension, type Editor } from "@tiptap/core";
import { NodeSelection, Selection, type Transaction } from "@tiptap/pm/state";

export type BlockId = "paragraph" | "h2" | "h3" | "bullet" | "numbered" | "quote" | "code" | "image" | "gallery" | "video" | "divider";
export interface BlockDef { id: BlockId; label: string; hint: string; keywords: string }
export const BLOCKS: BlockDef[] = [
  { id: "paragraph", label: "Text", hint: "Plain paragraph", keywords: "paragraph text p" },
  { id: "h2", label: "Heading", hint: "Section heading", keywords: "heading h2 title" },
  { id: "h3", label: "Subheading", hint: "Smaller heading", keywords: "subheading h3" },
  { id: "bullet", label: "Bulleted list", hint: "Simple list", keywords: "bullet list ul" },
  { id: "numbered", label: "Numbered list", hint: "Ordered steps", keywords: "numbered ordered list ol" },
  { id: "quote", label: "Quote", hint: "Pull a line out", keywords: "quote blockquote" },
  { id: "code", label: "Code", hint: "Monospaced block", keywords: "code snippet pre" },
  { id: "image", label: "Image", hint: "From the media library", keywords: "image photo picture" },
  { id: "gallery", label: "Gallery", hint: "2 to 8 images", keywords: "gallery images grid" },
  { id: "video", label: "Video", hint: "MP4, up to 25 MB", keywords: "video clip mp4" },
  { id: "divider", label: "Divider", hint: "Horizontal rule", keywords: "divider rule hr line" },
];
export const filterBlocks = (q: string) => {
  const n = q.trim().toLowerCase();
  return n ? BLOCKS.filter((b) => b.label.toLowerCase().includes(n) || b.keywords.includes(n)) : BLOCKS;
};

/** Index of the current top-level block and its [start, end) range. Works for text cursors and node selections. */
function currentBlock(ed: Editor) {
  const { selection, doc } = ed.state;
  const $from = selection.$from;
  const index = $from.index(0);
  const node = doc.child(index);
  const start = $from.depth >= 1 ? $from.before(1) : selection instanceof NodeSelection ? selection.from : $from.pos;
  return { index, node, start, end: start + node.nodeSize };
}

function selectBlock(ed: Editor, tr: Transaction, start: number) {
  const n = tr.doc.nodeAt(start);
  tr.setSelection(n && (n.isAtom || n.isLeaf) ? NodeSelection.create(tr.doc, start) : Selection.near(tr.doc.resolve(Math.min(start + 1, tr.doc.content.size)), 1));
  ed.view.dispatch(tr.scrollIntoView());
  ed.view.focus();
}

export function moveBlock(ed: Editor, dir: -1 | 1): boolean {
  const { index, node, start, end } = currentBlock(ed);
  const doc = ed.state.doc;
  const sibling = doc.maybeChild(index + dir);
  if (!sibling) return false;
  const tr = ed.state.tr;
  tr.delete(start, end);
  const at = dir < 0 ? start - sibling.nodeSize : start + sibling.nodeSize;
  tr.insert(at, node);
  selectBlock(ed, tr, at);
  return true;
}
export function duplicateBlock(ed: Editor): boolean {
  const { node, end } = currentBlock(ed);
  const tr = ed.state.tr.insert(end, node.copy(node.content));
  selectBlock(ed, tr, end);
  return true;
}
export function canMove(ed: Editor | null, dir: -1 | 1): boolean {
  if (!ed) return false;
  const { index } = currentBlock(ed);
  return !!ed.state.doc.maybeChild(index + dir);
}

/** Makes the cursor sit in an empty top-level paragraph (reusing the current one when empty, else adding one after the block). */
export function ensureEmptyParagraph(ed: Editor) {
  const { node, start, end } = currentBlock(ed);
  if (node.type.name === "paragraph" && node.content.size === 0) {
    ed.chain().focus().setTextSelection(start + 1).run();
    return;
  }
  ed.chain().focus().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
}

/** Replaces the (empty) paragraph under the cursor with a media node, keeping a paragraph after it to continue writing. */
export function replaceEmptyWith(ed: Editor, node: { type: string; attrs: Record<string, unknown> }) {
  const { start, end } = currentBlock(ed);
  const last = end >= ed.state.doc.content.size;
  ed.chain().focus().insertContentAt({ from: start, to: end }, last ? [node, { type: "paragraph" }] : node).run();
}

/** Applies a text block type at the cursor (the cursor must already sit in an empty paragraph). */
export function applyTextBlock(ed: Editor, id: BlockId) {
  const c = ed.chain().focus();
  switch (id) {
    case "h2": c.setHeading({ level: 2 }).run(); break;
    case "h3": c.setHeading({ level: 3 }).run(); break;
    case "bullet": c.toggleBulletList().run(); break;
    case "numbered": c.toggleOrderedList().run(); break;
    case "quote": c.toggleBlockquote().run(); break;
    case "code": c.toggleCodeBlock().run(); break;
    case "divider": c.setHorizontalRule().run(); break;
    default: c.setParagraph().run();
  }
}

/** Keyboard: Alt+Shift+Up/Down moves the current top-level block, Alt+Shift+D duplicates it. */
export const BlockKeys = Extension.create({
  name: "blockKeys",
  addKeyboardShortcuts() {
    return {
      "Alt-Shift-ArrowUp": () => moveBlock(this.editor, -1),
      "Alt-Shift-ArrowDown": () => moveBlock(this.editor, 1),
      "Alt-Shift-d": () => duplicateBlock(this.editor),
    };
  },
});

const STRIP = "script,style,iframe,object,embed,form,input,button,textarea,select,svg,canvas,img,picture,video,audio,source,link,meta,noscript,figure[data-bp]";
const KEEP_ATTR: Record<string, string[]> = { A: ["href"] };
/** Reduces pasted HTML to what the editor supports: no styles, classes, ids, media or scripts; only link hrefs survive. */
export function cleanPastedHtml(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.body.querySelectorAll(STRIP).forEach((n) => n.remove());
  doc.body.querySelectorAll("*").forEach((n) => {
    const keep = KEEP_ATTR[n.tagName] ?? [];
    for (const a of [...n.attributes]) if (!keep.includes(a.name)) n.removeAttribute(a.name);
    if (n.tagName === "A" && !/^(https?:\/\/|mailto:|\/(?![/\\]))/i.test(n.getAttribute("href") ?? "")) n.removeAttribute("href");
  });
  return doc.body.innerHTML;
}
