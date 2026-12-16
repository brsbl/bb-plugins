import type { Ref } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { COARSE_POINTER_HEADER_ICON_BUTTON_CLASS } from "./components/ui/coarse-pointer-sizing";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";

export const HEADER_ICON_BUTTON_CLASS = [
  "inline-flex shrink-0 cursor-pointer items-center justify-center text-muted-foreground hover:bg-state-hover hover:text-foreground",
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
  "aria-pressed:bg-state-active aria-pressed:text-foreground",
  COARSE_POINTER_HEADER_ICON_BUTTON_CLASS,
].join(" ");

export function HeaderButton({ icon, label, disabled, pressed, buttonRef, onClick }: {
  icon: string;
  label: string;
  disabled?: boolean;
  pressed?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={buttonRef}
          type="button"
          aria-label={label}
          aria-pressed={pressed}
          disabled={disabled}
          // Keep the note selection for Send to agent.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClick}
          className={HEADER_ICON_BUTTON_CLASS}
        >
          <Icon name={icon} fallback="MoreHorizontal" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
