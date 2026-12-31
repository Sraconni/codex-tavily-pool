import { createContext, useContext, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Dialog, Slot, Switch as SwitchPrimitive, Tooltip } from "radix-ui";
import type { KubaiIconComponent, KubaiIconProps } from "kubai-icons-react/line";
import { cn } from "@/lib/utils";
import * as K from "../icons";
import type { Dictionary } from "@/i18n/zh-CN";
import { useLocale } from "@/i18n";

export const AnimateIcons = createContext(true);
export type IconType = KubaiIconComponent;

export function Icon({
  icon: Glyph,
  size = 17,
  trigger = "auto",
  hover,
  ...props
}: KubaiIconProps & { icon: IconType }) {
  const animate = useContext(AnimateIcons);
  return (
    <Glyph {...props} size={size} hover={animate ? hover : undefined} trigger={animate ? trigger : "none"} />
  );
}

// Kubai's controlled hover lets a result icon play once when it appears,
// even without pointer input. Leave it still while reading the message.
export function FeedbackIcon({
  icon,
  className,
  size = 16,
}: {
  icon: IconType;
  className?: string;
  size?: number;
}) {
  const animate = useContext(AnimateIcons);
  const [highlight, setHighlight] = useState(false);
  useEffect(() => {
    if (!animate) return;
    const frame = requestAnimationFrame(() => setHighlight(true));
    const end = window.setTimeout(() => setHighlight(false), 620);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(end);
    };
  }, [animate, icon]);
  return <Icon icon={icon} size={size} className={className} trigger="none" hover={highlight} />;
}

// shadcn/ui, New York. The smaller controls and type follow the Windows app shell.
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:shrink-0 active:enabled:translate-y-px",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover shadow-2xs",
        destructive: "bg-destructive text-white hover:brightness-95",
        outline: "bg-background text-foreground border border-border hover:bg-accent shadow-2xs",
        ghost: "hover:bg-accent text-secondary-foreground",
        link: "text-primary hover:underline underline-offset-4",
        remove: "text-danger hover:bg-danger-soft",
      },
      size: {
        default: "h-9 px-3.5 text-[13px]",
        sm: "h-8 px-3 text-[12px]",
        icon: "size-9",
        "icon-sm": "size-8",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
export function Button({
  asChild,
  className,
  variant,
  size,
  type = "button",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      type={type}
      data-slot="button"
      data-kubai-trigger=""
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      {...props}
      data-slot="switch"
      className={cn(
        "switch inline-flex h-[19px] w-[33px] shrink-0 items-center rounded-full p-0.5 transition-colors data-[state=checked]:bg-primary data-[state=unchecked]:bg-switch disabled:opacity-50",
        className,
      )}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block size-[15px] rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-[14px] dark:data-[state=checked]:bg-primary-foreground" />
    </SwitchPrimitive.Root>
  );
}

export function Tip({
  text,
  children,
  side = "top",
}: {
  text: string;
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
}) {
  if (!text) return children;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content sideOffset={6} side={side} collisionPadding={9} className="tooltip">
          {text}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function IconButton({
  label,
  icon,
  className,
  spin,
  ...props
}: ComponentProps<typeof Button> & { label: string; icon: IconType; spin?: boolean }) {
  return (
    <Tip text={label}>
      <Button variant="ghost" size="icon-sm" aria-label={label} className={className} {...props}>
        <Icon icon={icon} size={17} className={spin ? "spin" : ""} trigger={spin ? "none" : "auto"} />
      </Button>
    </Tip>
  );
}

export function Modal({
  title,
  intro,
  children,
  onDismiss,
  locked,
  wide = false,
  className,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
  onDismiss: () => void;
  locked?: boolean;
  wide?: boolean;
  className?: string;
}) {
  const t = useLocale();
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !locked) onDismiss();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className={cn("dialog-content", wide && "wide", className)}
          onOpenAutoFocus={(event) => {
            const first = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
              "[data-initial-focus]",
            );
            if (first) {
              event.preventDefault();
              first.focus();
              if (first instanceof HTMLInputElement) first.select();
            }
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button
                aria-label={t.dismiss}
                size="icon-sm"
                variant="ghost"
                className="-mr-1.5"
                disabled={locked}
              >
                <Icon icon={K.X} />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="dialog-intro">{intro}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Label = { [K in keyof Dictionary]: Dictionary[K] extends string ? K : never }[keyof Dictionary];
export function Flag({ label, tone }: { label: Label; tone: string }) {
  const t = useLocale();
  return (
    <span className={cn("flag", tone)}>
      <i className="status-dot" />
      {t[label]}
    </span>
  );
}

export function Note({
  children,
  tone = "muted",
  icon,
  className,
}: {
  children: ReactNode;
  tone?: string;
  icon?: IconType;
  className?: string;
}) {
  return (
    <div className={cn("note", tone, className)} role={tone === "danger" ? "alert" : "status"}>
      {icon || tone === "muted" ? (
        <Icon icon={icon ?? K.Info} trigger="none" size={16} />
      ) : (
        <FeedbackIcon icon={tone === "green" ? K.CircleCheck : K.CircleAlert} />
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Avatar({
  icon,
  tone = "blue",
  className,
}: {
  icon: IconType;
  tone?: string;
  className?: string;
}) {
  return (
    <span className={cn("avatar", tone, className)}>
      <Icon icon={icon} size={18} />
    </span>
  );
}

export function PageHeader({
  children,
  title,
  count,
}: {
  children?: ReactNode;
  title: string;
  count?: string | number;
}) {
  return (
    <header className="page-header">
      <div className="flex items-center gap-2.5">
        <h1>{title}</h1>
        {count !== undefined && <span className="count">{count}</span>}
      </div>
      {children && <div className="header-actions">{children}</div>}
    </header>
  );
}
