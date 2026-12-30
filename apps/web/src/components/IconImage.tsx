import { cn } from "~/lib/utils";

/** An icon image chosen on this device; the alt is empty because a label sits beside it. */
export function IconImage(props: {
  readonly src: string;
  readonly className?: string | undefined;
}) {
  return (
    <img
      src={props.src}
      alt=""
      draggable={false}
      className={cn("size-3.5 shrink-0 rounded-sm object-contain", props.className)}
    />
  );
}
