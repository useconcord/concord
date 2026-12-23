import { useCallback, useEffect, useState } from "react";

/**
 * Half-written forms, kept in this tab's `sessionStorage` so they outlive an expired session: a 401
 * swaps every screen for the sign-in page, which unmounts whatever was being typed. Signing out
 * deletes them. Storage can be full, refused or missing; a form then works as if this did not exist.
 */
const PREFIX = "concord.draft:";
/** Whose drafts these are, so the next person to sign in on this tab never sees them. */
const OWNER_KEY = "concord.draft-owner";

export type Draft = Record<string, string>;

/** The workspace on screen. Asset ids repeat between workspaces, so it is part of every key. */
let workspace = "";

/** Call when a member is shown. Drafts wait for the member who wrote them and are deleted for anyone else. */
export function openDrafts(userId: string, orgId: string): void {
  workspace = orgId;
  try {
    if (sessionStorage.getItem(OWNER_KEY) === userId) return;
    clearDrafts();
    sessionStorage.setItem(OWNER_KEY, userId);
  } catch {
    // Without storage there are no drafts to protect.
  }
}

/** Deletes every draft in this tab. */
export function clearDrafts(): void {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(PREFIX) || key === OWNER_KEY) sessionStorage.removeItem(key);
    }
  } catch {
    // Without storage there is nothing to delete.
  }
}

/** Names one form: what it is, the asset it is on, and the break or action it is about. */
export function draftKey(form: string, assetId: string, ...about: string[]): string {
  return PREFIX + JSON.stringify([workspace, form, assetId, ...about]);
}

export function readDraft(key: string): Draft | undefined {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    return Object.values(value).every((v) => typeof v === "string") ? (value as Draft) : undefined;
  } catch {
    return undefined;
  }
}

function writeDraft(key: string, draft: Draft): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Too large or refused. An older draft would now be wrong, so it goes too.
    clearDraft(key);
  }
}

export function clearDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}

/**
 * Keeps `values` as the draft while they differ from what the form started with, `original`.
 * Returns a function that deletes the draft; call it once the form is submitted or cancelled.
 */
export function useKeepDraft(key: string, values: Draft, original: Draft): () => void {
  // Fixed at first render: a reload behind an untouched form must not make it look edited.
  const [untouched] = useState(() => JSON.stringify(original));
  const current = JSON.stringify(values);
  useEffect(() => {
    if (current === untouched) clearDraft(key);
    else writeDraft(key, JSON.parse(current) as Draft);
  }, [key, current, untouched]);
  return useCallback(() => clearDraft(key), [key]);
}
