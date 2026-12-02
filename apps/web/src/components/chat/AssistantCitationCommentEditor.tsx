import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH, type AssistantCitation } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  use,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from "react";

import { useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { QuoteIcon } from "lucide-react";

import { ComposerContextActionsContext } from "../composerContextActions";
import { InlineCommentComposer } from "./InlineCommentComposer";

/** Lets the popover finish a running dictation, instead of discarding it, when it is dismissed. */
export type AssistantCitationCommentDictation = {
  /** False when nothing is being dictated; otherwise `settle` gets the comment once it is transcribed. */
  finish: (settle: (comment: string) => void) => boolean;
};

export function AssistantCitationCommentEditor({
  citation,
  inputRef,
  onSubmit,
  onSubmitAndSend,
  onCancel,
  onDraftChange,
  onVoiceSetupOpenChange,
  dictationRef,
}: {
  citation: AssistantCitation;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  onSubmit: (comment: string) => boolean;
  onSubmitAndSend?: (comment: string) => boolean;
  onCancel: () => void;
  onDraftChange?: (comment: string) => void;
  onVoiceSetupOpenChange?: (open: boolean) => void;
  dictationRef?: Ref<AssistantCitationCommentDictation>;
}) {
  const gt = useGT();
  const [comment, setComment] = useState(citation.comment ?? "");
  const localInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = inputRef ?? localInputRef;
  const { environmentId, projectId } = use(ComposerContextActionsContext);
  const updateComment = (text: string) => {
    setComment(text);
    onDraftChange?.(text);
  };
  const speech = useTextFieldSpeech({
    environmentId: environmentId ?? citation.environmentId,
    projectId,
    ownerKey: JSON.stringify([
      "citation",
      environmentId,
      citation.threadId,
      citation.messageId,
      citation.start,
      citation.end,
    ]),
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
  useImperativeHandle(dictationRef, () => ({
    finish: (settle) => {
      if (!speech.blocksSubmission || speech.preparing) return false;
      speech.submitAfterDictation(settle);
      return true;
    },
  }));
  const commentTooLong = comment.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH;
  const submit = () => {
    speech.submitAfterDictation((text) => {
      if (text.length <= ASSISTANT_CITATION_MAX_COMMENT_LENGTH) onSubmit(text);
    });
  };
  const submitAndSend = () => {
    speech.submitAfterDictation((text) => {
      if (text.length <= ASSISTANT_CITATION_MAX_COMMENT_LENGTH) (onSubmitAndSend ?? onSubmit)(text);
    });
  };

  return (
    <div data-citation-comment-editor="true">
      <InlineCommentComposer
        speech={speech}
        field={{
          ref: textareaRef,
          value: comment,
          "aria-label": gt("Comment on selected text"),
          "aria-description": gt(
            "Enter to save the citation comment; Command/Ctrl+Enter to save and send; Shift+Enter for a new line.",
          ),
          "aria-invalid": commentTooLong || undefined,
          placeholder: gt("Add an optional comment..."),
          onChange: (event) => updateComment(event.currentTarget.value),
        }}
        submitLabel={
          commentTooLong
            ? gt("Shorten comment")
            : gt("Save", { $context: "verb, saves the comment" })
        }
        disabled={commentTooLong && !speech.blocksSubmission}
        onSubmit={submit}
        onSend={submitAndSend}
        onCancel={onCancel}
        error={
          commentTooLong && (
            <T>
              Comments can contain up to{" "}
              <Var>{ASSISTANT_CITATION_MAX_COMMENT_LENGTH.toLocaleString()}</Var> characters.
            </T>
          )
        }
      >
        <blockquote className="mb-1 flex min-w-0 items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">
          <QuoteIcon aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate" dir="auto">
            {citation.text}
          </span>
        </blockquote>
      </InlineCommentComposer>
    </div>
  );
}
