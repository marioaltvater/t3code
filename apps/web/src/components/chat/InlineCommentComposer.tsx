import { CornerDownLeftIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useId, useRef, type ComponentProps, type ReactNode } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";
import { TextFieldSpeechControls, type TextFieldSpeech } from "~/speech/useTextFieldSpeech";

export function InlineCommentComposer({
  field,
  speech,
  maximumCommentLength,
  onSubmit,
  onSend,
  onCancel,
  disabled,
  leading,
  children,
  error,
}: {
  field: ComponentProps<"textarea"> & { value: string };
  speech: TextFieldSpeech;
  maximumCommentLength: number;
  onSubmit: (text: string) => void;
  onSend?: ((text: string) => void) | undefined;
  onCancel: () => void;
  disabled?: boolean;
  leading?: ReactNode;
  children?: ReactNode;
  error?: ReactNode;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const errorId = useId();
  const saveButton = useRef<HTMLButtonElement>(null);
  const tooLong = field.value.length > maximumCommentLength;
  const cannotSave = disabled || speech.preparing || (tooLong && !speech.blocksSubmission);
  const submit = (action?: (text: string) => void) => {
    if (!action || cannotSave) return;
    speech.submitAfterDictation((text) => {
      if (text.length <= maximumCommentLength) action(text);
    });
  };
  return (
    <div
      className="flex min-h-0 min-w-0 flex-col p-2"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          if (speech.state.phase !== "idle") speech.cancel();
          else onCancel();
        }
      }}
    >
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        {children}
        <textarea
          {...field}
          readOnly={speech.freezesEditor}
          rows={1}
          dir={textDirection(field.value)}
          aria-invalid={tooLong || undefined}
          aria-describedby={tooLong ? errorId : undefined}
          className={
            speech.preview && speech.freezesEditor && !field.value
              ? "sr-only"
              : "field-sizing-content block max-h-[min(12rem,32dvh)] min-h-7 w-full resize-none overflow-y-auto overscroll-contain bg-transparent px-1.5 py-1 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
          }
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            // A plain Cite field has always supported Tab then Enter to save. Shift+Tab from Save reaches Cancel.
            if (
              event.key === "Tab" &&
              !event.shiftKey &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              !leading &&
              !speech.available &&
              speech.state.phase === "idle" &&
              !cannotSave
            ) {
              event.preventDefault();
              saveButton.current?.focus();
              return;
            }
            if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (!event.repeat) submit(event.ctrlKey || event.metaKey ? onSend : onSubmit);
          }}
        />
      </div>
      {tooLong || error ? (
        <p id={errorId} role="status" className="px-1.5 py-1 text-xs text-destructive">
          {tooLong
            ? gt`Comments can contain up to ${{ count: maximumCommentLength.toLocaleString(locale) }} characters.`
            : error}
        </p>
      ) : null}
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {leading}
        <TextFieldSpeechControls speech={speech} />
        <div className="ms-auto flex items-center gap-1">
          <Button
            type="button"
            variant="ghost-muted"
            size="sm-pill"
            title={gt`Cancel (Esc)`}
            onPointerDown={(event) => event.preventDefault()}
            onClick={onCancel}
          >
            {gt`Cancel`}
          </Button>
          <Button
            ref={saveButton}
            type="button"
            variant="inverted"
            size="sm-pill"
            disabled={cannotSave}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => submit(onSubmit)}
          >
            {gt({ context: "verb, saves the comment" })`Save`}
            <CornerDownLeftIcon aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
