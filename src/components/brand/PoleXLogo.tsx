import emblemLight from "@/assets/pole-x-pro-emblem.png";
import emblemDark from "@/assets/pole-x-pro-emblem-dark.png";
import { cn } from "@/lib/utils";

type PoleXLogoProps = {
  variant?: "full" | "compact" | "mark";
  size?: "md" | "lg";
  inverse?: boolean;
  className?: string;
  emblemClassName?: string;
};

function Emblem({ inverse, className }: { inverse: boolean; className?: string }) {
  if (inverse) {
    return (
      <img
        src={emblemDark}
        alt=""
        width={251}
        height={571}
        decoding="async"
        className={cn("h-14 w-auto shrink-0 object-contain", className)}
      />
    );
  }
  return (
    <>
      <img
        src={emblemLight}
        alt=""
        width={244}
        height={546}
        decoding="async"
        className={cn("h-14 w-auto shrink-0 object-contain dark:hidden", className)}
      />
      <img
        src={emblemDark}
        alt=""
        width={251}
        height={571}
        decoding="async"
        className={cn("hidden h-14 w-auto shrink-0 object-contain dark:block", className)}
      />
    </>
  );
}

export function PoleXLogo({
  variant = "full",
  size = "md",
  inverse = false,
  className,
  emblemClassName,
}: PoleXLogoProps) {
  if (variant === "mark") {
    return (
      <span
        role="img"
        aria-label="POLE X PRO — Distribution, Transmission and Communication"
        className={cn("inline-flex", className)}
      >
        <Emblem inverse={inverse} className={cn("h-10", emblemClassName)} />
      </span>
    );
  }

  const compact = variant === "compact";
  const large = size === "lg" && !compact;

  return (
    <div
      role="img"
      aria-label="POLE X PRO — Distribution, Transmission and Communication"
      className={cn("inline-flex min-w-0 items-center", compact ? "gap-2" : "gap-3", className)}
    >
      <Emblem
        inverse={inverse}
        className={cn(compact ? "h-7" : large ? "h-20" : "h-14", emblemClassName)}
      />
      <div className="min-w-0" aria-hidden="true">
        <div
          className={cn(
            "flex items-baseline font-display font-extrabold leading-none tracking-[0.035em]",
            compact ? "gap-1 text-[11px]" : large ? "gap-2 text-[28px]" : "gap-1.5 text-[19px]",
            inverse ? "text-sidebar-foreground" : "text-foreground",
          )}
        >
          <span>POLE</span>
          <span className="text-brand">X</span>
          <span>PRO</span>
        </div>
        {compact ? (
          <div className="mt-1 flex w-full gap-1">
            <span className="h-0.5 flex-1 bg-division-distribution" />
            <span className="h-0.5 flex-1 bg-division-transmission" />
            <span className="h-0.5 flex-1 bg-division-communication" />
          </div>
        ) : (
          <div
            className={cn(
              "mt-1.5 flex items-center whitespace-nowrap font-mono font-medium uppercase",
              large ? "gap-2 text-[8px] tracking-[0.11em]" : "gap-1 text-[6.5px] tracking-[0.075em]",
              inverse ? "text-sidebar-foreground/60" : "text-muted-foreground",
            )}
          >
            <span>Distribution</span>
            <span className="text-brand">/</span>
            <span>Transmission</span>
            <span className="text-brand">/</span>
            <span>Communication</span>
          </div>
        )}
      </div>
    </div>
  );
}
