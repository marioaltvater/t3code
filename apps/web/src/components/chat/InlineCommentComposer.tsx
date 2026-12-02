import { CornerDownLeftIcon, XIcon } from "lucide-react";
import { useGT } from "gt-react";
import type { ComponentProps, ReactNode } from "react";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";
import { TextFieldSpeechControls, type TextFieldSpeech } from "~/speech/useTextFieldSpeech";

export function InlineCommentComposer({
  field,
  speech,
  submitLabel,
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
  submitLabel: string;
  onSubmit: () => void;
  onSend?: (() => void) | undefined;
  onCancel: () => void;
  disabled?: boolean;
  leading?: ReactNode;
  children?: ReactNode;
  error?: ReactNode;
}) {
  const gt = useGT();
  return (
    <div
      className="p-2"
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
      {children}
      <textarea
        {...field}
        readOnly={speech.freezesEditor}
        rows={1}
        dir={textDirection(field.value)}
        className="field-sizing-content block max-h-32 min-h-7 w-full resize-none bg-transparent px-1.5 py-1 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
        onKeyDown={(event) => {
          if (
            event.key !== "Enter" ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229
          )
            return;
          event.preventDefault();
          if (disabled || speech.preparing || event.repeat) return;
          if (event.ctrlKey || event.metaKey) onSend?.();
          else onSubmit();
        }}
      />
      {error ? (
        <p role="status" className="px-1.5 py-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {leading}
        <div className="flex-1" />
        <TextFieldSpeechControls speech={speech} />
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-sm-pill"
          tabIndex={-1}
          aria-label={gt("Cancel")}
          title={gt("Cancel (Esc)")}
          onPointerDown={(e) => e.preventDefault()}
          onClick={onCancel}
        >
          <XIcon />
        </Button>
        <Button
          type="button"
          variant="inverted"
          size="sm-pill"
          disabled={disabled || speech.preparing}
          title={submitLabel}
          onPointerDown={(e) => e.preventDefault()}
          onClick={onSubmit}
        >
          {submitLabel}
          <CornerDownLeftIcon aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
