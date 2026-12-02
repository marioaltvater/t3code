import { describe, expect, it } from "vite-plus/test";
import { ComposerContextId, type PreviewAnnotationContextRecord } from "@t3tools/contracts";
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
    const input = {
      record,
      recordsById: new Map(),
      userImages: [crop],
      previewImages: [crop],
      annotationRecordIds: ["preview-first", "preview-second"],
    };
    expect(resolvePreviewAnnotationImage(input)).toBeNull();
    expect(
      resolvePreviewAnnotationImage({
        ...input,
        record: {
          ...record,
          contextId: ComposerContextId.make("preview-second"),
          annotationId: "second",
        },
      }),
    ).toBe(crop);
  });
});
