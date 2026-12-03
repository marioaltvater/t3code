import { useGT } from "gt-react";
import { CentralTrashCanIcon } from "../Icons";
import { Button } from "../ui/button";

export function AttachmentRemoveButton({
  name,
  size = "icon-xs",
  className,
  onRemove,
}: {
  name: string;
  size?: "icon-micro" | "icon-xs";
  className?: string;
  onRemove: () => void;
}) {
  const gt = useGT();
  const label = gt("Remove {name}", { name });
  return (
    <Button
      variant="attachment-remove"
      size={size}
      className={className}
      aria-label={label}
      title={label}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onRemove}
    >
      <CentralTrashCanIcon aria-hidden="true" className="size-3.5" />
    </Button>
  );
}
