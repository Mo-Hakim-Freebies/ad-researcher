import Link from "next/link";
import { cn, initials } from "@/lib/utils";

/* Micro label — the system's metadata voice: small, semibold, muted. */
/**
 * The name of a box, sized to be read first. MicroLabel is for the quiet
 * captions inside one — a box whose title is the same weight as its footnotes
 * gives the eye nowhere to land.
 */
export function CardTitle({
  children,
  className,
  as: Tag = "h2",
}: {
  children: React.ReactNode;
  className?: string;
  as?: "h2" | "h3" | "span";
}) {
  return (
    <Tag
      className={cn(
        "font-display text-[17px] font-bold leading-tight tracking-tight text-ink",
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function MicroLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-faint",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function SectionHeading({
  label,
  title,
  action,
  className,
}: {
  label?: string;
  title: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-end justify-between gap-4", className)}>
      <div>
        {label ? <MicroLabel>{label}</MicroLabel> : null}
        <h2 className="mt-1 font-display text-2xl font-medium tracking-tight text-ink">
          {title}
        </h2>
      </div>
      {action}
    </div>
  );
}

export function Card({
  children,
  className,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      className={cn(
        "rounded-card border border-line bg-paper-raised shadow-card",
        className,
      )}
    >
      {children}
    </div>
  );
}

type ButtonProps = {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
} & React.ButtonHTMLAttributes<HTMLButtonElement>;

const buttonBase =
  "inline-flex items-center justify-center gap-2 font-semibold transition-all disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap";

const buttonVariants = {
  // Lime fill, ink label — the accent never carries text weight itself.
  primary:
    "rounded-full bg-forest text-ink shadow-[0_1px_2px_rgba(34,34,34,0.08)] hover:bg-forest-deep hover:shadow-[0_4px_12px_rgba(127,255,0,0.45)]",
  secondary:
    "rounded-full border border-line-strong bg-paper text-ink hover:border-ink/30 hover:bg-paper-raised",
  ghost: "rounded-full text-ink-soft hover:bg-paper-sunken hover:text-ink",
  danger: "rounded-full bg-clay text-paper-raised hover:opacity-90",
};

const buttonSizes = {
  sm: "px-3.5 py-1.5 text-[13px]",
  md: "px-5 py-2.5 text-sm",
};

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      className={cn(buttonBase, buttonVariants[variant], buttonSizes[size], className)}
      {...props}
    />
  );
}

export function LinkButton({
  variant = "primary",
  size = "md",
  className,
  href,
  children,
}: {
  variant?: keyof typeof buttonVariants;
  size?: keyof typeof buttonSizes;
  className?: string;
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cn(buttonBase, buttonVariants[variant], buttonSizes[size], className)}
    >
      {children}
    </Link>
  );
}

export type ChipTone = "forest" | "ochre" | "clay" | "slate" | "gold" | "neutral";

const chipTones: Record<ChipTone, string> = {
  forest: "bg-forest-tint text-ink",
  ochre: "bg-ochre-tint text-ochre",
  clay: "bg-clay-tint text-clay",
  slate: "bg-slate-tint text-slate",
  gold: "bg-gold-tint text-gold",
  neutral: "bg-paper-sunken text-ink-soft",
};

export function Chip({
  tone = "neutral",
  children,
  className,
}: {
  tone?: ChipTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
        chipTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Dot({ tone = "neutral" }: { tone?: ChipTone }) {
  const colors: Record<ChipTone, string> = {
    forest: "bg-forest",
    ochre: "bg-ochre",
    clay: "bg-clay",
    slate: "bg-slate",
    gold: "bg-gold",
    neutral: "bg-ink-faint",
  };
  return <span className={cn("inline-block size-1.5 rounded-full", colors[tone])} />;
}

export function ProgressBar({
  value,
  tone = "forest",
  grow = false,
  className,
}: {
  value: number; // 0..1
  tone?: "forest" | "ochre" | "clay" | "gold";
  /** Fill up from empty when it first appears (globals.css: .bar-grow). Opt-in. */
  grow?: boolean;
  className?: string;
}) {
  const fill = {
    forest: "bg-forest",
    ochre: "bg-ochre",
    clay: "bg-clay",
    gold: "bg-gold",
  }[tone];
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-paper-deep", className)}>
      <div
        className={cn("h-full rounded-full transition-all duration-700", fill, grow && "bar-grow")}
        style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }}
      />
    </div>
  );
}

export function Avatar({
  name,
  className,
}: {
  name: string | null | undefined;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-forest-tint font-mono text-[11px] font-medium text-ink",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

export function EmptyState({
  title,
  hint,
  action,
  className,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-card border border-dashed border-line-strong px-6 py-12 text-center",
        className,
      )}
    >
      <p className="font-display text-lg font-medium text-ink-soft">{title}</p>
      {hint ? <p className="mt-1.5 max-w-sm text-sm text-ink-faint">{hint}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

/* Ball-in-court badge for a task/client */
export function OwnerBadge({
  state,
  className,
}: {
  state: "client" | "agency" | "done";
  className?: string;
}) {
  if (state === "done")
    return (
      <Chip tone="forest" className={className}>
        <Dot tone="forest" /> Done
      </Chip>
    );
  if (state === "client")
    return (
      <Chip tone="ochre" className={className}>
        <Dot tone="ochre" /> Your turn
      </Chip>
    );
  return (
    <Chip tone="slate" className={className}>
      <Dot tone="slate" /> With us
    </Chip>
  );
}

/* Admin-side owner badge (agency perspective wording) */
export function OwnerBadgeAdmin({
  state,
  className,
}: {
  state: "client" | "agency" | "done";
  className?: string;
}) {
  if (state === "done")
    return (
      <Chip tone="forest" className={className}>
        Done
      </Chip>
    );
  if (state === "client")
    return (
      <Chip tone="ochre" className={className}>
        On client
      </Chip>
    );
  return (
    <Chip tone="slate" className={className}>
      On us
    </Chip>
  );
}

export const inputClass =
  "w-full rounded-field border border-line-strong bg-paper-raised px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-forest focus:outline-none";

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(inputClass, props.className)} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(inputClass, "min-h-24", props.className)} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(inputClass, "appearance-none", props.className)} />;
}

export function FieldLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("mb-1.5 block text-[13px] font-medium text-ink-soft", className)}>
      {children}
    </label>
  );
}
