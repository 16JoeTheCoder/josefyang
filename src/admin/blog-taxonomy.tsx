/** Categories and tags: the manager (Blog workspace) and the per-post picker. */
import { useCallback, useEffect, useState } from "preact/hooks";
import { FAILURE_CATEGORY_ID, type TaxonomyTerm } from "../core/taxonomy";
import { api, isApiError } from "./api";

export type TermKind = TaxonomyTerm["kind"];

export function useTaxonomy() {
  const [terms, setTerms] = useState<TaxonomyTerm[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await api<TaxonomyTerm[] | { terms: TaxonomyTerm[] }>("GET", "taxonomy");
      setTerms(Array.isArray(response) ? response : response.terms ?? []);
      return true;
    } catch (e) {
      setError(isApiError(e) ? e.error : "Could not load categories and tags.");
      return false;
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { terms, error, loading, load };
}

export function TaxonomyManager({ taxonomy, onChanged }: { taxonomy: ReturnType<typeof useTaxonomy>; onChanged: () => Promise<void> | void }) {
  const [kind, setKind] = useState<TermKind>("category");
  const [editingId, setEditingId] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState(false);
  const noun = kind === "category" ? "category" : "tag";
  const matching = taxonomy.terms.filter((term) => term.kind === kind);
  const reset = () => { setEditingId(""); setName(""); setDescription(""); };
  const submit = async (event: Event) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setFeedback(""); setError(false);
    try {
      const data = { kind, name: name.trim(), description: description.trim() };
      await api(editingId ? "PATCH" : "POST", editingId ? "taxonomy/" + encodeURIComponent(editingId) : "taxonomy", data);
      setFeedback(editingId ? "Changes saved." : (kind === "category" ? "Category" : "Tag") + " created.");
      reset();
      await taxonomy.load();
      await onChanged();
    } catch (e) { setError(true); setFeedback(isApiError(e) ? e.error : "Could not save the " + noun + "."); }
    finally { setBusy(false); }
  };
  const remove = async (term: TaxonomyTerm) => {
    if (busy || !window.confirm(`Delete ${term.name}? This removes it from any posts that use it.`)) return;
    setBusy(true); setFeedback(""); setError(false);
    try {
      await api("DELETE", "taxonomy/" + encodeURIComponent(term.id));
      if (editingId === term.id) reset();
      setFeedback(`${term.name} deleted.`);
      await taxonomy.load();
      await onChanged();
    } catch (e) { setError(true); setFeedback(isApiError(e) ? e.error : "Could not delete the " + noun + "."); }
    finally { setBusy(false); }
  };
  const edit = (term: TaxonomyTerm) => { setEditingId(term.id); setName(term.name); setDescription(term.description); setFeedback(""); };
  return (
    <section class="taxonomy-manager" aria-label="Manage categories and tags">
      <div class="blog-subtabs" aria-label="Term type">
        <button type="button" aria-pressed={kind === "category"} onClick={() => { setKind("category"); reset(); setFeedback(""); }}>Categories</button>
        <button type="button" aria-pressed={kind === "tag"} onClick={() => { setKind("tag"); reset(); setFeedback(""); }}>Tags</button>
      </div>
      <div class="taxonomy-layout">
        <form class="taxonomy-form fields" onSubmit={submit}>
          <h2>{editingId ? "Edit " + noun : kind === "category" ? "New category" : "New tag"}</h2>
          <label class="field">Name<input required maxLength={kind === "tag" ? 30 : 60} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
          <label class="field">Description <span class="muted small">Optional</span><textarea rows={3} maxLength={240} value={description} onInput={(e) => setDescription(e.currentTarget.value)} /></label>
          <div class="blog-action-row">
            <button class="primary" type="submit" disabled={!name.trim() || busy}>{busy ? "Working…" : editingId ? "Save changes" : "Create " + noun}</button>
            {editingId && <button type="button" onClick={reset} disabled={busy}>Cancel</button>}
          </div>
          {feedback && <p class={error ? "warn" : "muted"} role={error ? "alert" : "status"}>{feedback}</p>}
        </form>
        <div class="taxonomy-list">
          {taxonomy.error && <p class="warn" role="alert">{taxonomy.error} <button type="button" onClick={taxonomy.load}>Try again</button></p>}
          {taxonomy.loading && <p class="muted" role="status">Loading {kind === "category" ? "categories" : "tags"}…</p>}
          {!taxonomy.loading && !taxonomy.error && !matching.length && <p class="muted">{kind === "category" ? "No categories yet." : "No tags yet."}</p>}
          <ul>
            {matching.map((term) => (
              <li key={term.id}>
                <div><strong>{term.name}</strong><span class="muted small">{term.slug}</span>{term.description && <p>{term.description}</p>}</div>
                <div class="blog-action-row">
                  {term.id === FAILURE_CATEGORY_ID && <span class="muted small">Built in</span>}
                  <button type="button" class="mini" disabled={busy} onClick={() => edit(term)}>Edit</button>
                  {term.id !== FAILURE_CATEGORY_ID && <button type="button" class="mini danger" disabled={busy} onClick={() => void remove(term)} aria-label={"Delete " + term.name}>Delete</button>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function AssignedTerms({ terms, value, onChange, kind }: { terms: TaxonomyTerm[]; value: string[]; onChange: (selected: string[]) => void; kind: TermKind }) {
  const isCategory = kind === "category";
  const limit = isCategory ? 12 : 8;
  const available = terms.filter((term) => term.kind === kind);
  const labels = new Map(available.map((term) => [term.id, term.name]));
  const heading = isCategory ? "Categories" : "Tags";
  const add = (event: Event) => {
    const input = event.currentTarget as HTMLSelectElement;
    const selected = input.value;
    if (selected && !value.includes(selected) && value.length < limit) onChange([...value, selected]);
    input.value = "";
  };
  return (
    <div class="field">
      <label for={"post-term-" + kind}>{heading}</label>
      {value.length > 0 && <ul class="post-terms">{value.map((selected) => (
        <li key={selected}>{labels.get(selected) ?? selected}<button type="button" class="mini" aria-label={"Remove " + (labels.get(selected) ?? selected)} onClick={() => onChange(value.filter((x) => x !== selected))}>Remove</button></li>
      ))}</ul>}
      <select id={"post-term-" + kind} disabled={value.length >= limit || !available.some((term) => !value.includes(term.id))} onChange={add}>
        <option value="">{value.length >= limit ? "Limit reached" : isCategory ? "Add a category" : "Add a tag"}</option>
        {available.filter((term) => !value.includes(term.id)).map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
      </select>
      {available.length === 0 && <p class="muted small">Manage {heading.toLowerCase()} in the Blog workspace (Categories &amp; tags).</p>}
    </div>
  );
}
