import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_BROWSER_PROFILE_ID,
  type PreviewSessionSnapshot,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { create } from "zustand";
import { msg } from "gt-react";

import { toastManager } from "./components/ui/toast";
import { m } from "./i18n/messages";
import { pinnedPageUrlKey } from "./browser/pinnedPageAsset";

export interface PinnedBrowserPage {
  url: string;
  title: string;
  profileId: string;
}

function sanitizePage(value: unknown): PinnedBrowserPage | null {
  if (!value || typeof value !== "object") return null;
  const { url, title, profileId } = value as Record<string, unknown>;
  if (typeof url !== "string" || typeof profileId !== "string" || !profileId) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.username = parsed.password = "";
    return {
      url: parsed.href,
      title: typeof title === "string" ? title.trim().slice(0, 512) : "",
      profileId,
    };
  } catch {
    return null;
  }
}

export function pinnedPageFromSnapshot(
  snapshot: PreviewSessionSnapshot | null,
  navigation = snapshot?.navStatus,
): PinnedBrowserPage | null {
  if (!snapshot || !navigation || navigation._tag === "Idle") return null;
  return sanitizePage({
    url: navigation.url,
    title: navigation.title,
    profileId: snapshot.profileId ?? DEFAULT_BROWSER_PROFILE_ID,
  });
}

export function samePinnedPage(left: PinnedBrowserPage, right: PinnedBrowserPage): boolean {
  return (
    left.profileId === right.profileId && pinnedPageUrlKey(left.url) === pinnedPageUrlKey(right.url)
  );
}

const STORAGE_KEY = "t3code:pinned-browser-pages:v1";
type PageStorage = Pick<Storage, "getItem" | "setItem">;
type PageIndex = Record<string, PinnedBrowserPage[]>;

function readPages(storage: PageStorage): PageIndex {
  const saved = storage.getItem(STORAGE_KEY);
  if (saved === null) return {};
  const value: unknown = JSON.parse(saved);
  if (
    !value ||
    typeof value !== "object" ||
    !("version" in value) ||
    value.version !== 0 ||
    !("state" in value) ||
    !value.state ||
    typeof value.state !== "object" ||
    !("byThreadKey" in value.state)
  ) {
    throw new Error("Unknown pinned pages format");
  }
  const raw = value.state.byThreadKey;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("Invalid pinned pages");
  return Object.fromEntries(
    Object.entries(raw).flatMap(([key, entries]) => {
      if (!Array.isArray(entries)) return [];
      const pages: PinnedBrowserPage[] = [];
      for (const entry of entries) {
        const page = sanitizePage(entry);
        if (page && !pages.some((existing) => samePinnedPage(existing, page))) pages.push(page);
      }
      return pages.length ? [[key, pages]] : [];
    }),
  );
}

async function commitPageEdit(commit: () => void) {
  if (typeof window === "undefined") return commit();
  if (window.navigator.locks) return window.navigator.locks.request(STORAGE_KEY, commit);

  // Plain HTTP on a LAN lacks Web Locks. A readwrite transaction queues other windows
  // until this callback returns. Keep one source of truth in the existing profile key.
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(STORAGE_KEY, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("edits");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("edits", "readwrite");
      tx.onabort = () => reject(tx.error);
      tx.objectStore("edits").get(0).onsuccess = () => {
        try {
          commit();
          resolve();
        } catch (error) {
          reject(error);
        }
      };
    });
  } finally {
    db.close();
  }
}

interface PinnedBrowserPagesState {
  byThreadKey: PageIndex;
  pin: (ref: ScopedThreadRef, page: PinnedBrowserPage) => Promise<void>;
  unpin: (ref: ScopedThreadRef, page: PinnedBrowserPage) => Promise<void>;
  refresh: () => void;
}

export function createPinnedBrowserPagesStore(storage: () => PageStorage) {
  return create<PinnedBrowserPagesState>((set) => {
    async function update(ref: ScopedThreadRef, input: PinnedBrowserPage, pinned: boolean) {
      const page = sanitizePage(input);
      if (!page) return;
      const key = scopedThreadKey(ref);
      // Other windows can change the same profile before their storage event arrives.
      const commit = () => {
        const target = storage();
        const byThreadKey = readPages(target);
        const pages = byThreadKey[key] ?? [];
        const matches = (existing: PinnedBrowserPage) => samePinnedPage(existing, page);
        if (pages.some(matches) !== pinned) {
          const next = pinned ? [...pages, page] : pages.filter((entry) => !matches(entry));
          if (next.length) byThreadKey[key] = next;
          else delete byThreadKey[key];
          target.setItem(STORAGE_KEY, JSON.stringify({ state: { byThreadKey }, version: 0 }));
        }
        set({ byThreadKey });
      };
      try {
        await commitPageEdit(commit);
      } catch {
        toastManager.add({
          type: "error",
          title: m(msg("Could not save pinned pages. Try again.")),
        });
      }
    }
    return {
      byThreadKey: {},
      pin: (ref, page) => update(ref, page, true),
      unpin: (ref, page) => update(ref, page, false),
      refresh: () => {
        try {
          set({ byThreadKey: readPages(storage()) });
        } catch {
          toastManager.add({ type: "error", title: m(msg("Could not load pinned pages.")) });
        }
      },
    };
  });
}

export const usePinnedBrowserPagesStore = createPinnedBrowserPagesStore(() => window.localStorage);

if (typeof window !== "undefined") {
  const refresh = usePinnedBrowserPagesStore.getState().refresh;
  refresh();
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) refresh();
  };
  window.addEventListener("storage", onStorage);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", onStorage));
}

const EMPTY_PAGES: readonly PinnedBrowserPage[] = [];

export function usePinnedBrowserPages(ref: ScopedThreadRef): readonly PinnedBrowserPage[] {
  return usePinnedBrowserPagesStore(
    (state) => state.byThreadKey[scopedThreadKey(ref)] ?? EMPTY_PAGES,
  );
}
