import { describe, expect, it } from "vite-plus/test";
import {
  ComposerContextId,
  type ComposerContextRecord,
  type PreviewAnnotationContextRecord,
} from "@t3tools/contracts";
import { resolvePreviewAnnotationImage } from "./TimelineUserMessageRow.logic";

describe("annotation screenshot matching", () => {
  it("keeps a sibling's crop out of an annotation whose screenshot was removed", () => {
    const record: PreviewAnnotationContextRecord = {
      version: 1,
      kind: "preview-annotation",
      contextId: ComposerContextId.make("preview-first"),
      annotationId: "first",
      label: "First",
      comment: "",
      pageUrl: "https://example.com",
      pageTitle: null,
      targetSummary: "pin",
      styleChanges: [],
    };
    const crop = {
      type: "image" as const,
      id: "crop",
      name: "preview-annotation-second.png",
      mimeType: "image/png",
      sizeBytes: 90,
    };
    const cropContextId = ComposerContextId.make("image-crop");
    const recordsById = new Map<string, ComposerContextRecord>([
      [
        cropContextId,
        {
          version: 1,
          kind: "image",
          contextId: cropContextId,
          label: crop.name,
          attachmentId: crop.id,
          name: crop.name,
          mimeType: crop.mimeType,
          sizeBytes: crop.sizeBytes,
        },
      ],
    ]);
    const input = { record, recordsById, userImages: [crop], legacy: false };
    const second = {
      ...record,
      contextId: ComposerContextId.make("preview-second"),
      annotationId: "second",
    };
    expect(resolvePreviewAnnotationImage(input)).toBeNull();
    expect(resolvePreviewAnnotationImage({ ...input, record: second })).toBeNull();
    expect(
      resolvePreviewAnnotationImage({
        ...input,
        record: { ...second, screenshotContextId: cropContextId },
      }),
    ).toBe(crop);
    expect(resolvePreviewAnnotationImage({ ...input, legacy: true })).toBeNull();
    expect(resolvePreviewAnnotationImage({ ...input, record: second, legacy: true })).toBe(crop);
  });
});
