import type { PreviewAnnotationPayload } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { ELEMENT_PICKED_CHANNEL, START_PICK_CHANNEL } from "./GuestProtocol.ts";
import "./PickPreload.ts";

const ipcListeners = vi.hoisted(() => new Map<string, Array<(...args: unknown[]) => void>>());
const ipcSend = vi.hoisted(() => ({ calls: [] as unknown[][] }));
const pageElementContext = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));

vi.mock("electron", () => ({
  ipcRenderer: {
    on: (channel: string, listener: (...args: unknown[]) => void) => {
      ipcListeners.set(channel, [...(ipcListeners.get(channel) ?? []), listener]);
    },
    off: () => {},
    send: (...args: unknown[]) => {
      ipcSend.calls.push(args);
    },
    invoke: async () => undefined,
  },
}));

vi.mock("./PageWorldBridge.ts", () => ({ pageWorld: { elementContext: pageElementContext } }));

const startAnnotation = (): ShadowRoot => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  // jsdom has no popover API.
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
  // jsdom has no adoptedStyleSheets.
  for (const target of [Document.prototype, ShadowRoot.prototype]) {
    if (!("adoptedStyleSheets" in target)) {
      Object.defineProperty(target, "adoptedStyleSheets", { value: [], writable: true });
    }
  }
  using attachShadow = vi.spyOn(Element.prototype, "attachShadow");
  for (const listener of ipcListeners.get(START_PICK_CHANNEL) ?? []) listener({}, undefined, false);
  const shadowRoot = attachShadow.mock.results[0]?.value;
  if (!(shadowRoot instanceof ShadowRoot)) throw new Error("annotation overlay did not start");
  return shadowRoot;
};

function gesture() {
  ipcSend.calls.length = 0;
  using registrations = vi.spyOn(window, "addEventListener");
  startAnnotation();
  const listeners = new Map(registrations.mock.calls.map(([type, listener]) => [type, listener]));
  const fire = (type: string, changes: Record<string, unknown> = {}) => {
    const listener = listeners.get(type);
    if (typeof listener !== "function") throw new Error("Missing " + type);
    listener.call(window, {
      isTrusted: true,
      pointerId: 7,
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 25,
      preventDefault() {},
      stopImmediatePropagation() {},
      ...changes,
    } as unknown as Event);
  };
  return fire;
}

async function captured() {
  await vi.waitFor(() =>
    expect(ipcSend.calls.some(([channel]) => channel === ELEMENT_PICKED_CHANNEL)).toBe(true),
  );
  return ipcSend.calls.find(
    ([channel]) => channel === ELEMENT_PICKED_CHANNEL,
  )?.[1] as PreviewAnnotationPayload;
}

const pickAndAttach = async (element: Element) => {
  document.elementsFromPoint = () => [element];
  const fire = gesture();
  fire("pointermove");
  fire("keydown", { key: "ArrowUp" });
  fire("pointerdown");
  fire("pointerup");
  return (await captured()).elements[0]?.element;
};

it("pins blank content despite pointer jitter, without requiring DOM hit testing", async () => {
  document.elementsFromPoint = () => [];
  const fire = gesture();
  fire("pointerdown");
  fire("pointerup", { clientX: 23, clientY: 27 });
  expect((await captured()).regions[0]?.rect).toEqual({ x: 20, y: 25, width: 1, height: 1 });
});

it("starts on pages that require Trusted Types", () => {
  using _innerHTML = vi.spyOn(Element.prototype, "innerHTML", "set").mockImplementation(() => {
    throw new TypeError("This document requires 'TrustedHTML' assignment.");
  });
  const shadowRoot = startAnnotation();

  expect(shadowRoot.querySelector("div + span")).not.toBeNull();
});

it("keeps a reverse drag a rectangle even over an element and clamps it at the edge", async () => {
  const fire = gesture();
  fire("pointerdown");
  fire("pointermove", { clientX: 3 });
  fire("pointerup", { clientX: -10, clientY: 2 });
  const result = await captured();
  expect(result.regions[0]?.rect).toEqual({ x: 0, y: 2, width: 20, height: 23 });
  expect(result.elements).toEqual([]);
});

it("abandons cancelled, secondary and synthetic gestures and releases Space on blur", () => {
  const fire = gesture();
  fire("pointerdown");
  fire("pointercancel");
  fire("pointerup");
  fire("pointerdown", { isTrusted: false });
  fire("pointerup");
  fire("pointerdown", { button: 2 });
  fire("pointerup");
  fire("keydown", { code: "Space" });
  expect(document.documentElement.hasAttribute("data-t3code-picking")).toBe(false);
  fire("pointerdown");
  fire("pointerup");
  fire("blur");
  expect(document.documentElement.hasAttribute("data-t3code-picking")).toBe(true);
  fire("keydown", { key: "Escape", isComposing: true });
  expect(ipcSend.calls).toEqual([]);
  fire("keydown", { key: "Escape" });
  expect(ipcSend.calls).toEqual([[ELEMENT_PICKED_CHANNEL, null]]);
});

it("walks up and back down the hovered branch without picking the document", async () => {
  const parent = document.body.appendChild(document.createElement("main"));
  const inner = parent.appendChild(document.createElement("button"));
  document.elementsFromPoint = () => [inner, parent];
  const fire = gesture();
  fire("pointermove");
  for (let i = 0; i < 4; i++) fire("keydown", { key: "ArrowUp" });
  fire("keydown", { key: "ArrowDown" });
  fire("pointerdown");
  fire("pointerup");
  expect((await captured()).elements[0]?.element.tagName).toBe("button");
});

it("keeps only the well-typed fields of what the page reports about an element", async () => {
  pageElementContext.mockResolvedValueOnce({
    selector: { toString: () => "#object" },
    htmlPreview: "<button>Pay</button>",
    componentName: 7,
    styles: null,
    stack: [{ functionName: "Checkout", fileName: ["x"], lineNumber: "12", columnNumber: 4 }, 3],
  });
  const card = document.body.appendChild(document.createElement("div"));
  const element = await pickAndAttach(card);
  const frame = { functionName: "Checkout", fileName: null, lineNumber: null, columnNumber: 4 };
  expect(element).toMatchObject({
    selector: null,
    htmlPreview: "<button>Pay</button>",
    componentName: null,
    styles: "",
    source: frame,
    stack: [frame, { functionName: null, fileName: null, lineNumber: null, columnNumber: null }],
  });
});

it("records an opened file's markup without its asset token when element context is unavailable", async () => {
  const token = `eyJ2IjoxfQ.${"c2ln-_".repeat(7)}0`;
  using _restore = { [Symbol.dispose]: () => history.replaceState(null, "", "/") };
  history.replaceState(null, "", `/api/assets/${token}/site/index.html`);
  pageElementContext.mockResolvedValueOnce(null);
  const card = document.body.appendChild(document.createElement("img"));
  card.setAttribute("src", `${location.origin}/api/assets/${token}/site/logo.png`);
  const element = await pickAndAttach(card);
  expect(element).toMatchObject({
    htmlPreview: `<img src="${location.origin}/api/assets/site/logo.png">`,
  });
});

it("records an opened file's page without its signed asset token", async () => {
  const token = `eyJ2IjoxfQ.${"c2ln-_".repeat(7)}0`;
  using _restore = { [Symbol.dispose]: () => history.replaceState(null, "", "/") };
  history.replaceState(null, "", `/api/assets/${token}/site/index.html`);
  const asset = (path: string) => `${location.origin}/api/assets/${token}/site/${path}`;
  const frame = {
    functionName: "render",
    fileName: asset("app.js"),
    lineNumber: 1,
    columnNumber: 2,
  };
  pageElementContext.mockResolvedValueOnce({
    selector: "#card",
    htmlPreview: `<img src="${asset("logo.png")}">`,
    componentName: null,
    styles: `background-image: url("${asset("bg.png")}");`,
    stack: [frame],
  });
  const card = document.body.appendChild(document.createElement("div"));
  const element = await pickAndAttach(card);
  const [, annotation] =
    ipcSend.calls.find(([channel]) => channel === ELEMENT_PICKED_CHANNEL) ?? [];
  const page = (path: string) => `${location.origin}/api/assets/site/${path}`;
  const cleanFrame = { ...frame, fileName: page("app.js") };
  expect((annotation as PreviewAnnotationPayload).pageUrl).toBe(page("index.html"));
  expect(element).toMatchObject({
    pageUrl: page("index.html"),
    htmlPreview: `<img src="${page("logo.png")}">`,
    styles: `background-image: url("${page("bg.png")}");`,
    source: cleanFrame,
    stack: [cleanFrame],
  });
});

it("records a picked selector without the asset token CSS.escape wrote into it", async () => {
  const token = `eyJ2IjoxfQ.${"c2ln-_".repeat(7)}0`;
  const id = (path: string) => `${location.origin}/api/assets/${path}`;
  pageElementContext.mockResolvedValueOnce({
    selector: `#${CSS.escape(id(`${token}/logo.png`))} > [alt="${CSS.escape(`/api/assets/${token}/a`)}"]`,
    htmlPreview: "",
    componentName: null,
    styles: "",
    stack: [],
  });
  const card = document.body.appendChild(document.createElement("div"));
  expect((await pickAndAttach(card))?.selector).toBe(
    `#${CSS.escape(id("logo.png"))} > [alt="${CSS.escape("/api/assets/a")}"]`,
  );
});
