import {
  COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type PreviewAnnotationPayload,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { PaperclipIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";
import {
  type ComposerImageAttachment,
  composerTargetKey,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { prepareImageForAttachment, readFileAsDataUrl } from "~/lib/imageCompression";
import { observeResize } from "~/lib/observeResize";
import { randomUUID } from "~/lib/utils";
import { useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { useThreadShell } from "~/state/entities";
import {
  classifyComposerAttachmentFile,
  normalizeComposerImageFileMimeType,
  readComposerImageBytes,
} from "../chat/composerAttachmentFiles";
import { countPreparingComposerImages } from "../chat/preparingComposerImages";
import { InlineCommentComposer } from "../chat/InlineCommentComposer";
import { CentralTrashCanIcon } from "../Icons";
import { Button } from "../ui/button";

export type AnnotationReview = {
  annotation: PreviewAnnotationPayload;
  crop: ComposerImageAttachment | null;
  cropFailed: boolean;
};

async function prepareReviewImage(source: File): Promise<ComposerImageAttachment | null> {
  const result = await prepareImageForAttachment(
    normalizeComposerImageFileMimeType(source),
    PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  );
  if (!result.ok) return null;
  const file = result.file;
  await readComposerImageBytes(file);
  return {
    type: "image",
    id: randomUUID(),
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: await readFileAsDataUrl(file),
    file,
  };
}

export function PreviewAnnotationComposer({
  review,
  sourceChanged,
  threadRef,
  tabId,
  zoomFactor,
  canSend,
  onSubmit,
  onCancel,
}: {
  review: AnnotationReview;
  sourceChanged: boolean;
  threadRef: ScopedThreadRef;
  tabId: string;
  zoomFactor: number;
  canSend: boolean;
  onSubmit: (
    annotation: PreviewAnnotationPayload,
    images: ComposerImageAttachment[],
    send: boolean,
  ) => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  const { annotation, crop } = review;
  const [images, setImages] = useState<ComposerImageAttachment[]>(crop ? [crop] : []);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(0);
  const [dragging, setDragging] = useState(false);
  const pending = useRef(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const shell = useThreadShell(threadRef);
  const draftProjectId = useComposerDraftStore((s) => s.getDraftThreadByRef(threadRef)?.projectId);
  const speech = useTextFieldSpeech({
    environmentId: threadRef.environmentId,
    projectId: shell?.projectId ?? draftProjectId,
    ownerKey: annotation.id,
    text: comment,
    textareaRef: textarea,
    onTextChange: setComment,
  });
  const content = useBrowserSurfaceStore((s) => s.byTabId[tabId]?.content ?? null);
  const scale = zoomFactor * (content?.scale ?? 1);
  const region = annotation.regions[0]?.rect;
  const target = region ?? annotation.elements[0]?.rect;
  const x = (target?.x ?? 0) * scale + (content?.x ?? 0) - (content?.scrollLeft ?? 0);
  const y = (target?.y ?? 0) * scale + (content?.y ?? 0) - (content?.scrollTop ?? 0);
  const width = (target?.width ?? 1) * scale;
  const height = (target?.height ?? 1) * scale;
  const point = region?.width === 1 && region.height === 1;
  const anchorX = x + width;
  const anchorY = y + height;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the measured note inside the browser slot as the field or attachments grow
  useLayoutEffect(() => {
    const outer = layer.current;
    const note = card.current;
    if (!outer || !note) return;
    const place = () => {
      const left =
        anchorX + 8 + note.offsetWidth <= outer.clientWidth
          ? anchorX + 8
          : anchorX - note.offsetWidth;
      const top =
        anchorY + 8 + note.offsetHeight <= outer.clientHeight
          ? anchorY + 8
          : anchorY - note.offsetHeight - 8;
      note.style.left = `${Math.max(4, Math.min(outer.clientWidth - note.offsetWidth - 4, left))}px`;
      note.style.top = `${Math.max(4, Math.min(outer.clientHeight - note.offsetHeight - 4, top))}px`;
    };
    place();
    return observeResize([outer, note], place);
  }, [anchorX, anchorY]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- transfer keyboard input from the Electron guest to this new note
  useLayoutEffect(() => {
    textarea.current?.focus({ preventScroll: true });
  }, []);

  const capacityError = gt("You can attach up to {max} files per message.", {
    max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  });
  const addFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setError(null);
    const accepted = files.filter((file) => classifyComposerAttachmentFile(file) === "image");
    if (accepted.length !== files.length)
      setError(gt("Choose a GIF, HEIC, HEIF, JPEG, PNG, or WebP image."));
    if (images.length + pending.current + accepted.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      setError(capacityError);
      return;
    }
    pending.current += accepted.length;
    setPreparing(pending.current);
    for (const source of accepted) {
      const image = await prepareReviewImage(source).catch(() => null);
      if (image) setImages((old) => [...old, image]);
      else setError(gt("Could not attach {name}.", { name: source.name }));
      pending.current--;
      setPreparing(pending.current);
    }
  };
  const submit = (text: string, send: boolean) => {
    if (pending.current) return;
    const draft = useComposerDraftStore.getState().getComposerDraft(threadRef);
    const count =
      (draft?.images.length ?? 0) +
      (draft?.files.length ?? 0) +
      countPreparingComposerImages(composerTargetKey(threadRef));
    if (count + images.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      setError(capacityError);
      return;
    }
    const referenceImageIds = images
      .filter((image) => image.id !== annotation.id)
      .map((image) => image.id);
    onSubmit(
      {
        ...annotation,
        comment: text.trim(),
        ...(referenceImageIds.length ? { referenceImageIds } : {}),
        screenshot: images.some((image) => image.id === annotation.id)
          ? annotation.screenshot
          : null,
      },
      images,
      send,
    );
  };
  return (
    <div ref={layer} className="pointer-events-auto absolute inset-0 z-40 overflow-hidden">
      <div
        hidden={sourceChanged}
        aria-hidden="true"
        className={
          point
            ? "pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-primary shadow"
            : "pointer-events-none absolute rounded-xs border-2 border-primary bg-primary/5"
        }
        style={point ? { left: x, top: y } : { left: x, top: y, width, height }}
      />
      <div
        ref={card}
        role="dialog"
        aria-label={gt("Browser annotation")}
        className="absolute flex max-h-[calc(100%-8px)] w-[min(24rem,calc(100%-8px))] flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-lg data-[dragging=true]:ring-2 data-[dragging=true]:ring-ring"
        data-dragging={dragging}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (!files.some((file) => classifyComposerAttachmentFile(file) === "image")) return;
          e.preventDefault();
          e.stopPropagation();
          void addFiles(files);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "copy";
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
          textarea.current?.focus({ preventScroll: true });
          void addFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <InlineCommentComposer
          speech={speech}
          field={{
            ref: textarea,
            value: comment,
            "aria-label": gt("Annotation comment"),
            placeholder: gt("Add a comment…"),
            "aria-description": canSend
              ? gt("Enter adds to the draft. Command/Ctrl+Enter sends the draft.")
              : gt("Enter adds to the draft."),
            onChange: (e) => setComment(e.currentTarget.value),
          }}
          maximumCommentLength={COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS}
          onSubmit={(text) => submit(text, false)}
          onSend={canSend ? (text) => submit(text, true) : undefined}
          onCancel={onCancel}
          disabled={preparing > 0}
          error={
            error ??
            (review.cropFailed
              ? gt("Screenshot unavailable. You can still add this annotation.")
              : null)
          }
          leading={
            <>
              <input
                ref={picker}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,.heic,.heif"
                multiple
                hidden
                onChange={(e) => {
                  const files = Array.from(e.currentTarget.files ?? []);
                  e.currentTarget.value = "";
                  textarea.current?.focus({ preventScroll: true });
                  void addFiles(files);
                }}
              />
              <Button
                variant="ghost-muted"
                size="icon-sm-pill"
                aria-label={gt("Attach images")}
                title={gt("Attach images")}
                onClick={() => picker.current?.click()}
              >
                <PaperclipIcon />
              </Button>
            </>
          }
        >
          {sourceChanged && (
            <p className="mb-1 truncate px-1.5 text-xs text-muted-foreground">
              {annotation.pageUrl}
            </p>
          )}
          {images.length > 0 && (
            <div className="mb-1 flex gap-3 overflow-x-auto overscroll-x-contain px-1.5 py-2 [&::-webkit-scrollbar]:h-(--app-scrollbar-width)">
              {images.map((image) => {
                const label = image.id === crop?.id ? gt("Annotation screenshot") : image.name;
                return (
                  <div key={image.id} className="relative shrink-0">
                    <img
                      src={image.previewUrl}
                      alt={label}
                      className="h-12 max-w-28 min-w-12 rounded-md border border-border bg-muted object-contain"
                    />
                    <Button
                      variant="attachment-remove"
                      size="icon-micro"
                      className="absolute -end-1 -top-1"
                      aria-label={gt("Remove {name}", { name: label })}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setImages((current) => current.filter((item) => item.id !== image.id));
                        textarea.current?.focus({ preventScroll: true });
                      }}
                    >
                      <CentralTrashCanIcon aria-hidden="true" className="size-3.5" />
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          {preparing > 0 && (
            <span role="status" className="px-1 text-xs text-muted-foreground">
              {gt("Preparing images…")}
            </span>
          )}
        </InlineCommentComposer>
      </div>
    </div>
  );
}
