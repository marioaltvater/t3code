import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH, type AssistantCitation } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  use,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

import { useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { QuoteIcon } from "lucide-react";

import { ComposerContextActionsContext } from "../composerContextActions";
import { InlineCommentComposer } from "./InlineCommentComposer";
import type { VoiceInputPersistentDraft } from "~/speech/useEnvironmentSpeechInput";
import { Button } from "../ui/button";
import { assistantCitationCommentChanged } from "./assistantCitationCommentDismissal";

/** Lets the popover settle the editor's draft when the popover itself is dismissed. */
export type AssistantCitationCommentEditorHandle = {
  /** False when nothing is being dictated; otherwise `settle` gets the comment once it is transcribed. */
  finish: (settle: (comment: string) => void) => boolean;
  /** Cancels any active dictation when the popover itself is dismissed via Escape. */
  cancelDictation: () => void;
  /** True when the comment has unsaved changes, after asking whether to discard them. */
  confirmDiscard: () => boolean;
};

export type AssistantCitationSpeechTarget = {
  readonly ownerKey: string;
  readonly label?: string | null | undefined;
  readonly persistentDraft?: VoiceInputPersistentDraft | undefined;
};

export function AssistantCitationCommentEditor({
  citation,
  inputRef,
  speechTarget,
  onSubmit,
  onSubmitAndSend,
  onCancel,
  onDraftChange,
  onVoiceSetupOpenChange,
  editorRef,
}: {
  citation: AssistantCitation;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  speechTarget?: AssistantCitationSpeechTarget | undefined;
  onSubmit: (comment: string) => boolean;
  onSubmitAndSend?: (comment: string) => boolean;
  onCancel: () => void;
  onDraftChange?: (comment: string) => void;
  onVoiceSetupOpenChange?: (open: boolean) => void;
  editorRef?: Ref<AssistantCitationCommentEditorHandle>;
}) {
  const gt = useGT();
  const [comment, setComment] = useState(citation.comment ?? "");
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const localInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = inputRef ?? localInputRef;
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount state so a queued dictation callback does not dispatch into an editor that already closed during a thread switch
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const { environmentId, projectId } = use(ComposerContextActionsContext);
  const updateComment = (text: string) => {
    setComment(text);
    onDraftChange?.(text);
  };
  const speech = useTextFieldSpeech({
    environmentId: environmentId ?? citation.environmentId,
    projectId,
    ownerKey:
      speechTarget?.ownerKey ??
      JSON.stringify([
        "citation",
        environmentId,
        citation.threadId,
        citation.messageId,
        citation.start,
        citation.end,
      ]),
    label: speechTarget?.label,
    persistentDraft: speechTarget?.persistentDraft,
    text: comment,
    textareaRef,
    onTextChange: updateComment,
  });
  const setupOpen = speech.setup.open;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the citation popover open while the voice setup dialog owns focus
  useEffect(() => {
    onVoiceSetupOpenChange?.(setupOpen);
    return () => onVoiceSetupOpenChange?.(false);
  }, [onVoiceSetupOpenChange, setupOpen]);
  // Asking to discard revokes any Save or Send queued before the transcript arrives.
  const submissionVersion = useRef(0);
  const submitAfterDictation = (submit: (text: string) => void) => {
    const version = submissionVersion.current;
    speech.submitAfterDictation((text) => {
      if (mountedRef.current && submissionVersion.current === version) submit(text);
    });
  };
  const confirmDiscard = () => {
    if (!assistantCitationCommentChanged(comment, citation.comment)) return false;
    submissionVersion.current++;
    flushSync(() => setConfirmingDiscard(true));
    keepEditingRef.current?.focus();
    return true;
  };
  const discard = () => {
    speech.cancel();
    onCancel();
  };
  const cancel = () => {
    if (!confirmDiscard()) discard();
  };
  // The textarea keeps its caret and selection while blurred, so focusing it resumes exactly there.
  const keepEditing = () => {
    flushSync(() => setConfirmingDiscard(false));
    textareaRef.current?.focus();
  };
  useImperativeHandle(editorRef, () => ({
    finish: (settle) => {
      if (confirmingDiscard) return true;
      if (!speech.blocksSubmission || speech.preparing) return false;
      submitAfterDictation(settle);
      return true;
    },
    cancelDictation: () => speech.cancel(),
    confirmDiscard,
  }));
  return (
    <div
      data-citation-comment-editor="true"
      className="flex max-h-(--available-height) flex-col"
      onKeyDownCapture={(event) => {
        if (!confirmingDiscard || event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        keepEditing();
      }}
    >
      <div className="flex min-h-0 flex-col" inert={confirmingDiscard}>
        <InlineCommentComposer
          disabled={confirmingDiscard}
          speech={{ ...speech, submitAfterDictation }}
          field={{
            ref: textareaRef,
            value: comment,
            "aria-label": gt`Comment on selected text`,
            "aria-description": gt`Enter to save the citation comment; Command/Ctrl+Enter to save and send; Shift+Enter for a new line.`,
            placeholder: gt`Add an optional comment...`,
            onChange: (event) => updateComment(event.currentTarget.value),
          }}
          maximumCommentLength={ASSISTANT_CITATION_MAX_COMMENT_LENGTH}
          onSubmit={onSubmit}
          onSend={onSubmitAndSend ?? onSubmit}
          onCancel={cancel}
        >
          <blockquote className="mb-1 flex min-w-0 items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">
            <QuoteIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate" dir="auto">
              {citation.text}
            </span>
          </blockquote>
        </InlineCommentComposer>
      </div>
      {confirmingDiscard ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="destructive-outline" size="xs" onClick={discard}>
            <T>Discard</T>
          </Button>
          <Button ref={keepEditingRef} size="xs" onClick={keepEditing}>
            <T>Keep editing</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
