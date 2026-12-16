import type { ReactElement, Ref } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";

export const HEADER_ICON_BUTTON_CLASS = [
  "inline-flex shrink-0 cursor-pointer items-center justify-center text-muted-foreground hover:bg-state-hover hover:text-foreground",
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
  "aria-pressed:bg-state-active aria-pressed:text-foreground",
  "size-7 rounded p-0 [&_[data-icon-root]]:size-4",
].join(" ");

// The SDK's minimum supported icon set has neither the link nor upload glyph.
export function LinkIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d="M12 6l2-2a4.25 4.25 0 0 1 6 6l-3 3a4.25 4.25 0 0 1-6 0M12 18l-2 2a4.25 4.25 0 0 1-6-6l3-3a4.25 4.25 0 0 1 6 0" />
    </svg>
  );
}

export function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 15V3m-5 5 5-5 5 5M4 15v4q0 2 2 2h12q2 0 2-2v-4" />
    </svg>
  );
}

export function HeaderButton({ icon, label, disabled, pressed, buttonRef, onClick }: {
  icon: string | ReactElement;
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
          // Keep the note selection for Share with Agent.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClick}
          className={HEADER_ICON_BUTTON_CLASS}
        >
          {typeof icon === "string" ? <Icon name={icon} fallback="MoreHorizontal" className="size-4" aria-hidden /> : icon}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
