import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { expect, it, vi } from "vite-plus/test";

import { toastManager } from "./components/ui/toast";
import { createPinnedBrowserPagesStore } from "./pinnedBrowserPagesStore";

const ref = { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("thread") };
const page = { url: "https://example.com/docs#setup", title: "Setup", profileId: "work" };
const STORAGE_KEY = "t3code:pinned-browser-pages:v1";

function setup() {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (name: string) => saved.get(name) ?? null,
    setItem: (name: string, value: string) => {
      saved.set(name, value);
    },
  };
  const open = () => {
    const store = createPinnedBrowserPagesStore(() => storage);
    store.getState().refresh();
    return store;
  };
  return { storage, open, store: open() };
}

it("pins once per URL and profile, separately for each thread and environment", async () => {
  const { store } = setup();
  const otherThread = { ...ref, threadId: ThreadId.make("other") };
  const otherEnvironment = { ...ref, environmentId: EnvironmentId.make("remote") };
  await store.getState().pin(ref, page);
  await store.getState().pin(ref, { ...page, title: "Changed title" });
  await store.getState().pin(ref, { ...page, profileId: "personal" });
  await store.getState().pin(otherThread, page);
  await store.getState().pin(otherEnvironment, page);
  expect(store.getState().byThreadKey[scopedThreadKey(ref)]).toEqual([
    page,
    { ...page, profileId: "personal" },
  ]);
  await store.getState().unpin(ref, page);
  expect(store.getState().byThreadKey[scopedThreadKey(ref)]).toEqual([
    { ...page, profileId: "personal" },
  ]);
  expect(store.getState().byThreadKey[scopedThreadKey(otherThread)]).toEqual([page]);
  expect(store.getState().byThreadKey[scopedThreadKey(otherEnvironment)]).toEqual([page]);
});

it("opens the installed desktop format cold and keeps removals across stale windows and upgrades", async () => {
  const { storage, open } = setup();
  const main = { ...ref, threadId: ThreadId.make("mcp:main") };
  const key = scopedThreadKey(main);
  const other = { ...main, environmentId: EnvironmentId.make("remote") };
  const saved = {
    url: "http://127.0.0.1:8765/",
    title: "Main · Chief of Staff",
    profileId: "default",
  };
  storage.setItem(
    STORAGE_KEY,
    JSON.stringify({ state: { byThreadKey: { [key]: [saved] } }, version: 0 }),
  );
  const first = open();
  const stale = open();
  expect(first.getState().byThreadKey[key]).toEqual([saved]);
  await first.getState().pin(other, page);
  await first.getState().unpin(main, saved);
  await stale.getState().pin(main, page);
  expect(open().getState().byThreadKey).toEqual({
    [key]: [page],
    [scopedThreadKey(other)]: [page],
  });
  await first.getState().unpin(main, page);
  expect(open().getState().byThreadKey).toEqual({ [scopedThreadKey(other)]: [page] });
});

it("keeps the last saved state on failed writes and refuses to overwrite unreadable pins", async () => {
  const { storage, store, open } = setup();
  using toast = vi.spyOn(toastManager, "add").mockReturnValue("error");
  const fail = () => {
    throw new Error("storage unavailable");
  };
  using write = vi.spyOn(storage, "setItem").mockImplementationOnce(fail);
  await store.getState().pin(ref, page);
  expect(store.getState().byThreadKey).toEqual({});
  expect(toast).toHaveBeenCalledOnce();
  await store.getState().pin(ref, page);
  write.mockImplementationOnce(fail);
  await store.getState().unpin(ref, page);
  expect(store.getState().byThreadKey[scopedThreadKey(ref)]).toEqual([page]);
  expect(open().getState().byThreadKey).toEqual(store.getState().byThreadKey);
  using read = vi.spyOn(storage, "getItem").mockImplementationOnce(fail);
  await store.getState().unpin(ref, page);
  expect(read).toHaveBeenCalledOnce();
  for (const raw of ["{", JSON.stringify({ state: { byThreadKey: {} }, version: 1 })]) {
    storage.setItem(STORAGE_KEY, raw);
    await store.getState().pin(ref, page);
    expect(storage.getItem(STORAGE_KEY)).toBe(raw);
  }
  expect(toast).toHaveBeenCalledTimes(5);
});

it("rejects unsupported pages and strips URL credentials", async () => {
  const { store } = setup();
  await store.getState().pin(ref, { ...page, url: "about:blank" });
  await store.getState().pin(ref, { ...page, url: "javascript:alert(1)" });
  expect(store.getState().byThreadKey).toEqual({});
  await store.getState().pin(ref, { ...page, url: "https://user:password@example.com/docs#setup" });
  expect(store.getState().byThreadKey[scopedThreadKey(ref)]).toEqual([page]);
});

it("ignores malformed persisted entries and duplicate pins", () => {
  const { storage, store } = setup();
  storage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      state: {
        byThreadKey: {
          [scopedThreadKey(ref)]: [null, page, page, { url: "oops" }],
          broken: "not an array",
        },
      },
      version: 0,
    }),
  );
  store.getState().refresh();
  expect(store.getState().byThreadKey).toEqual({ [scopedThreadKey(ref)]: [page] });
});
