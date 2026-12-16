"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatMoney } from "@/lib/money";
import { missingDraftFields, type ProductDraft } from "@/modules/product-catalog/drafts";
import type { Operation, Result, Selection } from "../catalog";

const feedback: Record<Result, string> = {
  saved: "Saved and audited.",
  unchanged: "Nothing changed.",
  stale: "This revision has changed. Reload before editing.",
  invalid:
    "Check the values. Use a name up to 120 characters, a description up to 2,000 characters or a USD price up to 99,999.99 with at most two decimals.",
  incomplete: "The draft is incomplete.",
  denied: "Access changed. Reload before continuing.",
  unavailable: "Could not confirm the change. Reload to review the saved version.",
};

type EditorField = "name" | "description" | "price";
type EditorValues = Partial<Record<EditorField, string>>;
type DraftValues = {
  id: string;
  revision: number;
  baseline: EditorValues;
  values: EditorValues;
  dirty: Set<EditorField>;
  conflict: boolean;
};

function valuesForRow(scope: Operation, row: Selection): EditorValues {
  if (
    scope === "copy" &&
    typeof row.name === "string" &&
    "description" in row &&
    typeof row.description === "string"
  )
    return { name: row.name, description: row.description };
  if (scope === "pricing" && "priceMinor" in row && typeof row.priceMinor === "number")
    return { price: (row.priceMinor / 100).toFixed(2) };
  return {};
}

function valuesForForm(scope: Operation, form: HTMLFormElement): EditorValues {
  if (scope === "copy") {
    const name = form.elements.namedItem("name");
    const description = form.elements.namedItem("description");
    return {
      ...(name instanceof HTMLInputElement ? { name: name.value } : {}),
      ...(description instanceof HTMLTextAreaElement ? { description: description.value } : {}),
    };
  }
  if (scope === "pricing") {
    const price = form.elements.namedItem("price");
    return price instanceof HTMLInputElement ? { price: price.value } : {};
  }
  return {};
}

function dirtyFields(values: EditorValues, baseline: EditorValues) {
  return new Set<EditorField>(
    (["name", "description", "price"] as const).filter(
      (field) => values[field] !== undefined && values[field] !== baseline[field],
    ),
  );
}

function restoreValues(scope: Operation, form: HTMLFormElement, values: EditorValues) {
  if (scope === "copy") {
    const name = form.elements.namedItem("name");
    const description = form.elements.namedItem("description");
    if (name instanceof HTMLInputElement && values.name !== undefined) name.value = values.name;
    if (description instanceof HTMLTextAreaElement && values.description !== undefined)
      description.value = values.description;
  } else if (scope === "pricing") {
    const price = form.elements.namedItem("price");
    if (price instanceof HTMLInputElement && values.price !== undefined) price.value = values.price;
  }
}

function Preview({
  draft,
  publicationConsent,
  setPublicationConsent,
}: {
  draft: ProductDraft;
  publicationConsent: string | null;
  setPublicationConsent: (consent: string | null) => void;
}) {
  const missing = missingDraftFields(draft);
  const consentKey = `${draft.id}:${draft.revision}`;
  return (
    <>
      <dl className="identity-details">
        <div>
          <dt>Name</dt>
          <dd>{draft.name ?? "—"}</dd>
        </div>
        <div>
          <dt>Brand</dt>
          <dd>{draft.brand ?? "—"}</dd>
        </div>
        <div>
          <dt>Category</dt>
          <dd>{draft.category ?? "—"}</dd>
        </div>
        <div>
          <dt>Display price</dt>
          <dd>{draft.priceMinor === null ? "—" : formatMoney(draft.priceMinor)}</dd>
        </div>
        <div>
          <dt>Demo quantity limit</dt>
          <dd>{draft.demoStock ?? "—"}</dd>
        </div>
        <div>
          <dt>Description</dt>
          <dd>{draft.description ?? "—"}</dd>
        </div>
      </dl>
      {missing.length ? (
        <p>Missing: {missing.join(", ")}. Return this draft to its editor.</p>
      ) : (
        <>
          <label className="staff-management-confirm">
            <input
              name="confirm"
              value="yes"
              type="checkbox"
              required
              checked={publicationConsent === consentKey}
              onChange={(event) =>
                setPublicationConsent(event.currentTarget.checked ? consentKey : null)
              }
            />{" "}
            Publish {draft.id} at revision {draft.revision}, including its saved images.
          </label>
          <button className="identity-button" type="submit">
            Publish saved draft
          </button>
        </>
      )}
    </>
  );
}
export function ScopedEditor({
  scope,
  rows,
  saveAction,
}: {
  scope: Operation;
  rows: Selection[];
  saveAction: (data: FormData) => Promise<Result>;
}) {
  const [selected, setSelected] = useState(() => rows[0]?.id ?? "");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [publicationConsent, setPublicationConsent] = useState<string | null>(null);
  const [trackedRevision, setTrackedRevision] = useState<number | null>(null);
  const selectedIsPresent = rows.some((r) => r.id === selected);
  const activeSelected = selectedIsPresent ? selected : (rows[0]?.id ?? "");
  const selectedRow = rows.find((r) => r.id === activeSelected);
  const row = selectedRow ?? rows[0];
  const formRef = useRef<HTMLFormElement>(null);
  const draftRef = useRef<DraftValues | null>(null);
  useEffect(() => {
    if (!row) {
      draftRef.current = null;
      return;
    }
    const serverValues = valuesForRow(scope, row);
    const previous = draftRef.current;
    let draft = previous && previous.id === row.id ? previous : null;
    if (!draft) {
      draft = {
        id: row.id,
        revision: row.revision,
        baseline: serverValues,
        values: serverValues,
        dirty: new Set(),
        conflict: false,
      };
      draftRef.current = draft;
      setTrackedRevision(row.revision);
    } else {
      const dirty = dirtyFields(draft.values, draft.baseline);
      const baseline = draft.baseline;
      const changedOnServer = new Set<EditorField>(
        (["name", "description", "price"] as const).filter(
          (field) => serverValues[field] !== baseline[field],
        ),
      );
      const conflicts = [...dirty].filter((field) => changedOnServer.has(field));
      if (row.revision !== draft.revision || changedOnServer.size) {
        if (conflicts.length) {
          draft = { ...draft, dirty, conflict: true };
          setResult("stale");
        } else {
          const values = { ...draft.values };
          for (const field of ["name", "description", "price"] as const)
            if (!dirty.has(field) && serverValues[field] !== undefined)
              values[field] = serverValues[field];
          draft = {
            ...draft,
            revision: row.revision,
            baseline: serverValues,
            values,
            dirty,
            conflict: false,
          };
        }
        draftRef.current = draft;
        setTrackedRevision(draft.revision);
      }
    }
    const form = formRef.current;
    if (form && draft) restoreValues(scope, form, draft.values);
  }, [row, rows, scope]);
  // Keep a section's form mounted across unrelated catalog refreshes. The
  // baseline tracks the last server version; only safe, non-conflicting fields
  // are reconciled into a dirty form.
  const formKey = row?.id;
  const editorRevision = trackedRevision ?? row?.revision;
  function rememberDraft(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const id = (form.elements.namedItem("id") as HTMLInputElement | null)?.value;
    if (!id) return;
    const previous = draftRef.current;
    const baseline = previous?.id === id ? previous.baseline : row ? valuesForRow(scope, row) : {};
    const values = valuesForForm(scope, form);
    draftRef.current = {
      id,
      revision: previous?.id === id ? previous.revision : (row?.revision ?? 0),
      baseline,
      values,
      dirty: dirtyFields(values, baseline),
      conflict: previous?.id === id ? previous.conflict : false,
    };
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    rememberDraft(event);
    setPending(true);
    setResult(null);
    try {
      const nextResult = await saveAction(data);
      if (nextResult === "saved") {
        draftRef.current = null;
        setTrackedRevision(null);
        setPublicationConsent(null);
      }
      setResult(nextResult);
    } catch {
      setResult("unavailable");
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <p role="status" data-result={result}>
        {pending ? "Saving…" : result ? feedback[result] : ""}
      </p>
      {row ? (
        <>
          <label className="identity-field">
            {scope === "publish" ? "Saved draft" : "Product"}
            <select
              disabled={pending}
              value={row.id}
              onChange={(e) => {
                setSelected(e.target.value);
                draftRef.current = null;
                setTrackedRevision(null);
                setPublicationConsent(null);
                setResult(null);
              }}
            >
              {rows.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name ?? "Untitled"} · {r.id}
                </option>
              ))}
            </select>
          </label>
          <form
            method="post"
            key={formKey}
            ref={formRef}
            onChange={rememberDraft}
            onSubmit={submit}
            onReset={(event) => event.preventDefault()}
          >
            <fieldset
              disabled={
                pending || result === "stale" || result === "denied" || result === "unavailable"
              }
            >
              <input type="hidden" name="id" value={row.id} />
              <input type="hidden" name="revision" value={editorRevision} />
              {"brand" in row ? (
                <Preview
                  draft={row}
                  publicationConsent={publicationConsent}
                  setPublicationConsent={setPublicationConsent}
                />
              ) : "description" in row ? (
                <>
                  <label className="identity-field">
                    Name
                    <input name="name" required defaultValue={row.name} />
                  </label>
                  <label className="identity-field">
                    Description
                    <textarea name="description" required rows={5} defaultValue={row.description} />
                  </label>
                  <button className="identity-button" type="submit">
                    Save copy
                  </button>
                </>
              ) : (
                <>
                  <label className="identity-field">
                    Display price (USD)
                    <input
                      name="price"
                      inputMode="decimal"
                      required
                      defaultValue={(row.priceMinor / 100).toFixed(2)}
                    />
                  </label>
                  <p className="identity-description">
                    Saved: {formatMoney(row.priceMinor)}. Enter up to $99,999.99 with at most two
                    decimals.
                  </p>
                  <button className="identity-button" type="submit">
                    Save price
                  </button>
                </>
              )}
            </fieldset>
          </form>
        </>
      ) : (
        <p>No {scope === "publish" ? "saved drafts" : "products"}.</p>
      )}
    </>
  );
}
