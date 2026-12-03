"use client";

import { Info } from "lucide-react";
import { Popover as P } from "radix-ui";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { surface } from "./styles";

/**
 * Small ⓘ that explains something in plain words. Opens on hover (mouse), on
 * tap (touch) and on Enter/Space (keyboard), so it works on every device,
 * unlike a hover-only tooltip.
 */
export function InfoTip({
  title,
  about,
  read,
  label,
  className,
}: {
  title: string;
  about: string;
  read?: string;
  /** Accessible name for the button, e.g. "What is RSI?". */
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const hoverOpen = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hoverClose = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    closeTimer.current = window.setTimeout(() => setOpen(false), 120);
  };
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "pointer-events-auto inline-flex size-4 shrink-0 items-center justify-center rounded-full text-fg-subtle hover:text-fg focus-visible:text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none [&_svg]:size-3",
            className,
          )}
        >
          <Info aria-hidden="true" />
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
          className={cn(surface.floating, "z-50 w-72 p-3 text-cell leading-relaxed")}
        >
          <p className="mb-1 font-medium text-fg">{title}</p>
          <p className="text-fg-muted">{about}</p>
          {read && (
            <p className="mt-2 text-fg-muted">
              <span className="font-medium text-fg">How to read it: </span>
              {read}
            </p>
          )}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
