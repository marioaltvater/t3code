// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- This isolated Electron preload does not run inside an Effect runtime.
import { ipcRenderer } from "electron";
import {
  matchesKeybindingShortcut,
  preserveShortcutInTextField,
} from "@t3tools/shared/keybindingMatching";
import type {
  KeybindingShortcut,
  DesktopPreviewAnnotationTheme,
  PickedElementPayload,
  PickedElementStackFrame,
  PreviewAnnotationPayload,
  PreviewAnnotationPoint,
  PreviewAnnotationRect,
} from "@t3tools/contracts";

import { createAnnotationIdSource } from "./AnnotationIds.ts";
import { pageWorld } from "./PageWorldBridge.ts";
import { pickElementAtPoint } from "./PickTarget.ts";
import { withoutPreviewAssetToken } from "./PreviewAssetUrl.ts";
import { installRecordingCursor } from "./RecordingCursor.ts";
import { DEFAULT_RECORDING_INPUT_OPTIONS } from "./RecordingInput.ts";
import {
  ANNOTATION_CAPTURED_CHANNEL,
  ANNOTATION_THEME_CHANNEL,
  CANCEL_PICK_CHANNEL,
  ELEMENT_PICKED_CHANNEL,
  HUMAN_INPUT_CHANNEL,
  POINTER_DOWN_HOST_CHANNEL,
  PAGE_UNHANDLED_SHORTCUT_CHANNEL,
  PAGE_SHORTCUTS_CHANNEL,
  RECORDING_CURSOR_CHANNEL,
  RECORDING_POINTER_CHANNEL,
  RECORDING_KEY_CHANNEL,
  RECORDING_INPUT_CHANNEL,
  RECORDING_CONTROLLER_CHANNEL,
  START_PICK_CHANNEL,
  THUMB_PRESS_CHANNEL,
} from "./GuestProtocol.ts";
const OVERLAY_ATTRIBUTE = "data-t3code-annotation-ui";
const ELEMENT_CONTEXT_TIMEOUT_MS = 400;
const DRAG_THRESHOLD = 5;

let recordingCursor: ReturnType<typeof installRecordingCursor> | null = null;
ipcRenderer.on(
  RECORDING_CURSOR_CHANNEL,
  (_event, active: unknown, inputOptions: unknown, controller: unknown) => {
    if (active === true) {
      const options =
        typeof inputOptions === "object" && inputOptions !== null
          ? {
              showKeyPresses:
                "showKeyPresses" in inputOptions && inputOptions.showKeyPresses === true,
              showMousePresses:
                "showMousePresses" in inputOptions && inputOptions.showMousePresses === true,
            }
          : DEFAULT_RECORDING_INPUT_OPTIONS;
      recordingCursor ??= installRecordingCursor(document, window, options, (input) =>
        ipcRenderer.send(RECORDING_INPUT_CHANNEL, input),
      );
      recordingCursor.setTheme(annotationTheme);
      if (controller === "agent" || controller === "human" || controller === "none")
        recordingCursor.setController(controller);
    } else {
      recordingCursor?.dispose();
      recordingCursor = null;
    }
  },
);
ipcRenderer.on(RECORDING_CONTROLLER_CHANNEL, (_event, controller: unknown, point: unknown) => {
  const humanPoint =
    typeof point === "object" &&
    point !== null &&
    "x" in point &&
    typeof point.x === "number" &&
    Number.isFinite(point.x) &&
    "y" in point &&
    typeof point.y === "number" &&
    Number.isFinite(point.y)
      ? { x: point.x, y: point.y }
      : undefined;
  if (controller === "agent" || controller === "human" || controller === "none")
    recordingCursor?.setController(controller, humanPoint);
});
ipcRenderer.on(RECORDING_KEY_CHANNEL, (_event, input: unknown) => {
  if (
    typeof input !== "object" ||
    input === null ||
    !("key" in input) ||
    typeof input.key !== "string"
  )
    return;
  recordingCursor?.keyPress({
    key: input.key,
    metaKey: "metaKey" in input && input.metaKey === true,
    ctrlKey: "ctrlKey" in input && input.ctrlKey === true,
    altKey: "altKey" in input && input.altKey === true,
    shiftKey: "shiftKey" in input && input.shiftKey === true,
  });
});
ipcRenderer.on(RECORDING_POINTER_CHANNEL, (_event, point: unknown) => {
  if (
    typeof point === "object" &&
    point !== null &&
    "x" in point &&
    typeof point.x === "number" &&
    Number.isFinite(point.x) &&
    "y" in point &&
    typeof point.y === "number" &&
    Number.isFinite(point.y)
  )
    recordingCursor?.move(
      { x: point.x, y: point.y },
      "phase" in point && point.phase === "click" ? "click" : "move",
    );
});

interface AnnotationSession {
  teardown: (notifyMain: boolean) => void;
  setColor: (color: string) => void;
}

let activeSession: AnnotationSession | null = null;
let annotationTheme: DesktopPreviewAnnotationTheme | null = null;

const reportHumanPointerInput = (event: PointerEvent): void => {
  if (!event.isTrusted) return;
  // The guest does not always take focus on a click, so the host's webview
  // `focus` event can't be relied on to dismiss open menus and popovers.
  ipcRenderer.sendToHost(POINTER_DOWN_HOST_CHANNEL);
  ipcRenderer.send(HUMAN_INPUT_CHANNEL, {
    kind: "pointer",
    x: event.clientX,
    y: event.clientY,
    button: event.button,
  });
};

const reportHumanKeyInput = (event: KeyboardEvent): void => {
  if (!event.isTrusted) return;
  ipcRenderer.send(HUMAN_INPUT_CHANNEL, {
    kind: "key",
    key: event.key,
    code: event.code,
  });
};

window.addEventListener("pointerdown", reportHumanPointerInput, true);
window.addEventListener("keydown", reportHumanKeyInput, true);

let pageShortcuts: ReadonlyArray<KeybindingShortcut> = [];
let shortcutPlatform = "";
ipcRenderer.on(
  PAGE_SHORTCUTS_CHANNEL,
  (_event, shortcuts: ReadonlyArray<KeybindingShortcut>, platform: string) => {
    pageShortcuts = shortcuts;
    shortcutPlatform = platform;
  },
);

// Capture runs before a page can stop the event; the task delay lets every page
// listener call preventDefault before the host is told the key went unhandled.
const reportUnhandledShortcut = (event: KeyboardEvent): void => {
  if (!event.isTrusted || event.repeat || event.isComposing || event.keyCode === 229) return;
  if (
    !pageShortcuts.some((shortcut) => matchesKeybindingShortcut(event, shortcut, shortcutPlatform))
  )
    return;
  if (
    preserveShortcutInTextField(event) &&
    event
      .composedPath()
      .some(
        (target) =>
          target instanceof HTMLElement &&
          (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"]')),
      )
  )
    return;
  setTimeout(() => {
    if (event.defaultPrevented) return;
    ipcRenderer.send(PAGE_UNHANDLED_SHORTCUT_CHANNEL, {
      key: event.key,
      code: event.code,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    });
  }, 0);
};

window.addEventListener("keydown", reportUnhandledShortcut, true);

let replayedThumbPress: { readonly x: number; readonly y: number } | null = null;
ipcRenderer.on(
  THUMB_PRESS_CHANNEL,
  (_event, phase: unknown, x: unknown, y: unknown, button: unknown) => {
    if (phase !== "down" && phase !== "up") return;
    if (typeof x !== "number" || typeof y !== "number" || typeof button !== "number") return;
    // Main reports presses inside a frame in that frame's coordinates.
    const inFrame = document.querySelector("iframe:hover, frame:hover, object:hover, embed:hover");
    if (phase === "up") {
      const pressed = replayedThumbPress;
      replayedThumbPress = null;
      // A replayed press is always released, at its own point if the release lands in a frame.
      if (pressed) recordingCursor?.press(inFrame ? pressed : { x, y }, "up");
      return;
    }
    if (inFrame) return;
    replayedThumbPress = { x, y };
    ipcRenderer.sendToHost(POINTER_DOWN_HOST_CHANNEL);
    ipcRenderer.send(HUMAN_INPUT_CHANNEL, { kind: "pointer", x, y, button });
    recordingCursor?.press({ x, y }, "down");
  },
);

const nextId = createAnnotationIdSource();

const normalizeRect = (
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): PreviewAnnotationRect => ({
  x: Math.min(startX, endX),
  y: Math.min(startY, endY),
  width: Math.abs(endX - startX),
  height: Math.abs(endY - startY),
});

function isAnnotationNode(element: Element): boolean {
  return element instanceof Element && element.closest(`[${OVERLAY_ATTRIBUTE}]`) !== null;
}

function pickFromPoint(clientX: number, clientY: number): Element | null {
  return pickElementAtPoint(
    document,
    clientX,
    clientY,
    (element) =>
      isAnnotationNode(element) ||
      element === document.documentElement ||
      element === document.body,
  );
}

function describeRawElement(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const id = element.id ? `#${element.id}` : "";
  const classes =
    element instanceof HTMLElement && typeof element.className === "string"
      ? element.className
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((name) => `.${name}`)
          .join("")
      : "";
  return `${tag}${id}${classes}`;
}

function visibleElementRect(element: Element): PreviewAnnotationRect {
  const rect = element.getBoundingClientRect();
  let left = Math.max(0, rect.left);
  let top = Math.max(0, rect.top);
  let right = Math.min(window.innerWidth, rect.right);
  let bottom = Math.min(window.innerHeight, rect.bottom);
  if (getComputedStyle(element).position !== "fixed") {
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor === document.body || ancestor === document.documentElement) break;
      const style = getComputedStyle(ancestor);
      const bounds = ancestor.getBoundingClientRect();
      const clipLeft = bounds.left + ancestor.clientLeft;
      const clipTop = bounds.top + ancestor.clientTop;
      if (style.overflowX && style.overflowX !== "visible") {
        left = Math.max(left, clipLeft);
        right = Math.min(right, clipLeft + ancestor.clientWidth);
      }
      if (style.overflowY && style.overflowY !== "visible") {
        top = Math.max(top, clipTop);
        bottom = Math.min(bottom, clipTop + ancestor.clientHeight);
      }
    }
  }
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

const pageField = (source: unknown, key: string): unknown =>
  typeof source === "object" && source !== null ? Reflect.get(source, key) : undefined;
const pageString = (source: unknown, key: string): string | null => {
  const value = pageField(source, key);
  return typeof value === "string" ? value : null;
};
// Script URLs, computed `url(...)` values and markup can hold an opened file's asset address.
const pageText = (source: unknown, key: string): string | null => {
  const value = pageString(source, key);
  return value === null ? null : withoutPreviewAssetToken(value, location.origin);
};
const pageNumber = (source: unknown, key: string): number | null => {
  const value = pageField(source, key);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const toStackFrame = (frame: unknown): PickedElementStackFrame => ({
  functionName: pageString(frame, "functionName"),
  fileName: pageText(frame, "fileName"),
  lineNumber: pageNumber(frame, "lineNumber"),
  columnNumber: pageNumber(frame, "columnNumber"),
});

/** React-internals lookups can remain pending forever; bound them so submit cannot stall the overlay. */
function withCaptureTimeout<A>(promise: Promise<A>, millis: number): Promise<A | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), millis);
    }),
  ]).finally(() => clearTimeout(timer));
}

const HTML_PREVIEW_MAX_CHARS = 500;

/** Preserve the tag, HTML, and crop rect when React context lookup fails or stalls. */
async function captureElement(element: Element): Promise<PickedElementPayload> {
  const base = {
    pageUrl: withoutPreviewAssetToken(location.href, location.origin),
    pageTitle: document.title?.trim() || null,
    tagName: element.tagName.toLowerCase(),
    pickedAt: new Date().toISOString(),
  };
  try {
    const context: unknown = await withCaptureTimeout(
      Promise.resolve(pageWorld.elementContext(element)),
      ELEMENT_CONTEXT_TIMEOUT_MS,
    );
    if (typeof context === "object" && context !== null) {
      const frames = pageField(context, "stack");
      const stack = Array.isArray(frames) ? frames.map(toStackFrame) : [];
      return {
        ...base,
        selector: pageText(context, "selector"),
        htmlPreview: pageText(context, "htmlPreview") ?? "",
        componentName: pageString(context, "componentName"),
        source: stack[0] ?? null,
        stack,
        styles: pageText(context, "styles") ?? "",
      };
    }
  } catch {}
  const html = withoutPreviewAssetToken(element.outerHTML, location.origin);
  const before = html.charCodeAt(HTML_PREVIEW_MAX_CHARS - 1);
  const after = html.charCodeAt(HTML_PREVIEW_MAX_CHARS);
  const splitPair = before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
  return {
    ...base,
    selector: null,
    htmlPreview: html.slice(0, splitPair ? HTML_PREVIEW_MAX_CHARS - 1 : HTML_PREVIEW_MAX_CHARS),
    componentName: null,
    source: null,
    stack: [],
    styles: "",
  };
}

function startAnnotation(): void {
  activeSession?.teardown(false);
  const previousFocus = document.activeElement;
  const events = new AbortController();
  const capture = { capture: true, signal: events.signal };
  const host = document.createElement("div");
  host.setAttribute(OVERLAY_ATTRIBUTE, "");
  host.tabIndex = -1;
  host.popover = "manual";
  host.style.cssText =
    "position:fixed;inset:0;margin:0;width:100%;height:100%;padding:0;border:0;outline:0;background:transparent;overflow:hidden;pointer-events:none;color-scheme:normal";
  const shadow = host.attachShadow({ mode: "closed" });
  const outline = shadow.appendChild(document.createElement("div"));
  outline.style.cssText =
    "position:fixed;box-sizing:border-box;border:2px solid var(--mark);background:color-mix(in srgb,var(--mark) 7%,transparent);pointer-events:none";
  const label = shadow.appendChild(document.createElement("span"));
  label.style.cssText =
    "position:fixed;max-width:80vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 6px;border-radius:4px;background:#18181b;color:white;font:12px system-ui;pointer-events:none";
  const sheet = new CSSStyleSheet();
  // Frames have their own event targets. During targeting the top document owns the gesture.
  sheet.replaceSync(
    `[data-t3code-picking],[data-t3code-picking] * { cursor:crosshair !important } [data-t3code-picking] :is(iframe,frame,object,embed) { pointer-events:none !important } [${OVERLAY_ATTRIBUTE}]::backdrop {display:none}`,
  );
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  document.documentElement.appendChild(host);
  host.showPopover();
  host.focus({ preventScroll: true });

  let point: PreviewAnnotationPoint | null = null;
  let element: Element | null = null;
  let depth = 0;
  let press: { id: number; start: PreviewAnnotationPoint; dragged: boolean } | null = null;
  let passing = false;
  let capturing = false;
  const setColor = (color: string) => host.style.setProperty("--mark", color);
  setColor(annotationTheme?.primary ?? "#2563eb");
  const hideMark = () => {
    outline.hidden = true;
    label.hidden = true;
  };
  const draw = (rect: PreviewAnnotationRect, target: Element | null) => {
    Object.assign(outline.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      borderStyle: target ? "solid" : "dashed",
    });
    outline.hidden = false;
    label.hidden = !target;
    if (target) {
      label.textContent = describeRawElement(target);
      label.style.left = `${Math.max(0, Math.min(rect.x, window.innerWidth - label.offsetWidth))}px`;
      label.style.top = `${Math.max(0, rect.y - label.offsetHeight)}px`;
    }
  };
  const hover = () => {
    hideMark();
    element = null;
    if (!point || depth === 0 || passing || capturing) return;
    element = pickFromPoint(point.x, point.y);
    let reached = element ? 1 : 0;
    while (element && reached < depth) {
      const parent: Element | null =
        element.parentElement ??
        (element.getRootNode() instanceof ShadowRoot
          ? (element.getRootNode() as ShadowRoot).host
          : null);
      if (!parent || parent === document.body || parent === document.documentElement) break;
      element = parent;
      reached++;
    }
    depth = reached;
    if (element) draw(visibleElementRect(element), element);
  };
  const resetPress = () => {
    const id = press?.id;
    press = null;
    if (id !== undefined && host.hasPointerCapture?.(id)) host.releasePointerCapture(id);
    hideMark();
  };
  const passThrough = (enabled: boolean) => {
    passing = enabled;
    document.documentElement.toggleAttribute("data-t3code-picking", !enabled);
    resetPress();
    if (!enabled) hover();
  };
  passThrough(false);
  const teardown = (notifyMain: boolean) => {
    events.abort();
    resetPress();
    document.documentElement.removeAttribute("data-t3code-picking");
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((style) => style !== sheet);
    const restore = document.activeElement === host || document.activeElement === document.body;
    host.remove();
    if (restore && previousFocus instanceof HTMLElement && previousFocus.isConnected)
      previousFocus.focus({ preventScroll: true });
    activeSession = null;
    if (notifyMain) ipcRenderer.send(ELEMENT_PICKED_CHANNEL, null);
  };
  const position = (event: PointerEvent) => ({
    x: Math.max(0, Math.min(window.innerWidth - 1, event.clientX)),
    y: Math.max(0, Math.min(window.innerHeight - 1, event.clientY)),
  });
  const updateDrag = (at: PreviewAnnotationPoint) => {
    if (!press) return;
    const { start } = press;
    press.dragged ||= Math.hypot(at.x - start.x, at.y - start.y) >= DRAG_THRESHOLD;
    if (press.dragged) draw(normalizeRect(start.x, start.y, at.x, at.y), null);
  };
  const pick = async (rect: PreviewAnnotationRect, target: Element | null, isPin: boolean) => {
    capturing = true;
    hideMark();
    const pageUrl = withoutPreviewAssetToken(location.href, location.origin);
    const viewport = {
      x: window.scrollX,
      y: window.scrollY,
      width: window.innerWidth,
      height: window.innerHeight,
    };
    const context = target ? await captureElement(target).catch(() => null) : null;
    if (events.signal.aborted) return;
    const annotation: PreviewAnnotationPayload = {
      id: nextId("annotation"),
      pageUrl,
      pageTitle: document.title.trim() || null,
      comment: "",
      createdAt: new Date().toISOString(),
      elements:
        context && target
          ? [
              {
                id: nextId("element"),
                element: context,
                rect: isPin ? visibleElementRect(target) : rect,
              },
            ]
          : [],
      regions: !isPin && context ? [] : [{ id: nextId("region"), rect }],
      strokes: [],
      styleChanges: [],
      screenshot: null,
      viewport,
    };
    const padding = isPin ? 72 : 16;
    // capturePage reads the composited frame. Wait for the selection chrome to leave that frame.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!events.signal.aborted)
          ipcRenderer.send(
            ELEMENT_PICKED_CHANNEL,
            annotation,
            {
              x: rect.x - padding,
              y: rect.y - padding,
              width: rect.width + 2 * padding,
              height: rect.height + 2 * padding,
            },
            window.devicePixelRatio,
          );
      }),
    );
  };
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isTrusted || passing || event.button !== 0 || event.isPrimary === false) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (capturing || press) return;
      point = position(event);
      hover();
      press = { id: event.pointerId, start: point, dragged: false };
      host.setPointerCapture?.(event.pointerId);
    },
    capture,
  );
  window.addEventListener(
    "pointermove",
    (event) => {
      if (!event.isTrusted || passing || capturing) return;
      point = position(event);
      if (!press) hover();
      else if (press.id === event.pointerId) updateDrag(point);
    },
    capture,
  );
  window.addEventListener(
    "pointerup",
    (event) => {
      if (!event.isTrusted || passing || !press || event.pointerId !== press.id) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const end = position(event);
      updateDrag(end);
      const { start, dragged } = press;
      const target = dragged ? null : element;
      const bounds = target
        ? visibleElementRect(target)
        : normalizeRect(start.x, start.y, end.x, end.y);
      const rect =
        dragged || target
          ? { ...bounds, width: Math.max(1, bounds.width), height: Math.max(1, bounds.height) }
          : { ...start, width: 1, height: 1 };
      resetPress();
      const isPin = !dragged && !target;
      void pick(rect, isPin ? pickFromPoint(start.x, start.y) : target, isPin);
    },
    capture,
  );
  for (const type of ["pointercancel", "lostpointercapture"] as const)
    window.addEventListener(
      type,
      (event) => {
        if (press?.id === event.pointerId) resetPress();
      },
      capture,
    );
  window.addEventListener(
    "click",
    (event) => {
      if (passing || !event.isTrusted) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    capture,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !event.isTrusted ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      )
        return;
      if (event.key === "Escape") {
        teardown(true);
      } else if (event.code === "Space" && (!passing || event.repeat) && !capturing) {
        if (!event.repeat) passThrough(true);
      } else if (
        !passing &&
        !press &&
        !capturing &&
        (event.key === "ArrowUp" || event.key === "ArrowDown")
      ) {
        if (point) {
          depth = Math.max(0, depth + (event.key === "ArrowUp" ? 1 : -1));
          hover();
        }
      } else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    capture,
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (!event.isTrusted || !passing || event.code !== "Space") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      host.focus({ preventScroll: true });
      passThrough(false);
    },
    capture,
  );
  window.addEventListener(
    "blur",
    () => {
      if (passing) passThrough(false);
      else resetPress();
    },
    { signal: events.signal },
  );
  const layoutChanged = () => {
    if (capturing) {
      teardown(true);
      return;
    }
    resetPress();
    hover();
  };
  window.addEventListener("scroll", layoutChanged, capture);
  window.addEventListener("resize", layoutChanged, capture);
  activeSession = { teardown, setColor };
}

ipcRenderer.on(START_PICK_CHANNEL, (_event, theme?: DesktopPreviewAnnotationTheme) => {
  if (theme) annotationTheme = theme;
  startAnnotation();
});
ipcRenderer.on(ANNOTATION_THEME_CHANNEL, (_event, theme: DesktopPreviewAnnotationTheme) => {
  annotationTheme = theme;
  recordingCursor?.setTheme(theme);
  activeSession?.setColor(theme.primary);
});
ipcRenderer.on(ANNOTATION_CAPTURED_CHANNEL, () => activeSession?.teardown(false));
ipcRenderer.on(CANCEL_PICK_CHANNEL, () => activeSession?.teardown(false));
