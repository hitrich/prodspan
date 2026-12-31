import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { Slot, Slottable } from "@radix-ui/react-slot";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cx } from "./utils";

/** @deprecated use `ButtonFinish`. */
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonFinish = "polished" | "smoked" | "cobalt" | "enamel" | "graphite" | "ghost";
export type ButtonSize = "sm" | "md" | "lg" | "xl";
export type ButtonElement = HTMLElement;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Material and intent. Default "graphite". */
  finish?: ButtonFinish;
  /** @deprecated use `finish` (primary → polished, secondary → graphite, quiet → ghost, danger → enamel). `finish` wins. */
  variant?: ButtonVariant;
  /** Height 30, 36, 44 or 52 px. */
  size?: ButtonSize;
  /** Centred spinner over the hidden label (keeps the width), sets aria-busy and ignores presses. */
  loading?: boolean;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  asChild?: boolean;
  /** No press travel, for dense toolbars. */
  static?: boolean;
}

const variantFinish: Record<ButtonVariant, ButtonFinish> = {
  primary: "polished",
  secondary: "graphite",
  quiet: "ghost",
  danger: "enamel"
};

export const Button = React.forwardRef<ButtonElement, ButtonProps>(function Button(
  {
    finish,
    variant,
    size = "md",
    loading = false,
    leadingIcon,
    trailingIcon,
    asChild = false,
    static: isStatic = false,
    className,
    type,
    children,
    onClickCapture,
    ...props
  },
  ref
) {
  const Comp = asChild ? Slot : "button";
  // capture phase, so a loading part also swallows the press before an asChild element's own onClick
  const handleClickCapture = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onClickCapture?.(event);
  };
  return (
    <Comp
      ref={ref as React.ForwardedRef<HTMLButtonElement>}
      className={cx("chrome-button", className)}
      data-finish={finish ?? (variant ? variantFinish[variant] : "graphite")}
      data-variant={variant}
      data-size={size}
      data-static={isStatic || undefined}
      data-loading={loading || undefined}
      type={asChild ? undefined : type ?? "button"}
      {...props}
      aria-busy={loading || props["aria-busy"] || undefined}
      onClickCapture={handleClickCapture}
    >
      {loading ? <span className="chrome-button__spinner" aria-hidden="true" /> : null}
      {leadingIcon ? <span className="chrome-button__icon" aria-hidden="true">{leadingIcon}</span> : null}
      {asChild ? <Slottable>{children}</Slottable> : children}
      {trailingIcon ? <span className="chrome-button__icon" aria-hidden="true">{trailingIcon}</span> : null}
    </Comp>
  );
});

export interface IconButtonProps extends ButtonProps {
  "aria-label": string;
}

export const IconButton = React.forwardRef<ButtonElement, IconButtonProps>(function IconButton(
  { className, ...props },
  ref
) {
  return <Button ref={ref} className={cx("chrome-icon-button", className)} {...props} />;
});

export interface SurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  /** "ink" = card, "edge" = top-lit card (once per screen), "chrome" = floating chrome-rimmed panel. */
  finish?: "ink" | "edge" | "chrome";
}

export const Surface = React.forwardRef<HTMLDivElement, SurfaceProps>(function Surface(
  { finish = "ink", className, ...props },
  ref
) {
  return <div ref={ref} className={cx("chrome-surface", className)} data-finish={finish} {...props} />;
});

export interface AvatarProps extends React.HTMLAttributes<HTMLSpanElement> {
  name: string;
  src?: string;
  /** 24, 32 or 40 px. */
  size?: "sm" | "md" | "lg";
}

export const Avatar = React.forwardRef<HTMLSpanElement, AvatarProps>(function Avatar(
  { name, src, size = "md", className, ...props },
  ref
) {
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return (
    <span ref={ref} className={cx("chrome-avatar", className)} data-size={size} {...props}>
      {src ? <img src={src} alt={name} /> : <span aria-hidden="true">{initials}</span>}
      {!src ? <span className="chrome-avatar__name">{name}</span> : null}
    </span>
  );
});

/** Text affixes ("orbital-ops/", "ms") render as a recessed segment; icons sit inline. */
function affixKind(node: React.ReactNode) {
  return typeof node === "string" || typeof node === "number" ? "text" : "icon";
}

export interface TextFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: string;
  hint?: React.ReactNode;
  error?: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}

export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { id: providedId, label, hint, error, leading, trailing, className, ...props },
  ref
) {
  const generatedId = React.useId();
  const id = providedId ?? generatedId;
  const descriptionId = hint || error ? `${id}-description` : undefined;
  return (
    <div className={cx("chrome-field", className)}>
      {label ? <label className="chrome-field__label" htmlFor={id}>{label}</label> : null}
      <span className="chrome-field__control" data-invalid={error ? "true" : undefined}>
        {leading ? <span className="chrome-field__affix" data-kind={affixKind(leading)}>{leading}</span> : null}
        <input ref={ref} id={id} aria-describedby={descriptionId} aria-invalid={Boolean(error)} {...props} />
        {trailing ? <span className="chrome-field__affix" data-kind={affixKind(trailing)}>{trailing}</span> : null}
      </span>
      {error ? <span id={descriptionId} className="chrome-field__message" data-error>{error}</span> : null}
      {!error && hint ? <span id={descriptionId} className="chrome-field__message">{hint}</span> : null}
    </div>
  );
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** "new" (cobalt) and "bad" (enamel) are the design names; "accent" and "danger" are their 0.1 aliases. */
  tone?: "neutral" | "new" | "bad" | "success" | "warning" | "accent" | "danger";
}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { tone = "neutral", className, ...props },
  ref
) {
  return <span ref={ref} className={cx("chrome-badge", className)} data-tone={tone} {...props} />;
});

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: number;
  max?: number;
  /** A short cobalt run sweeping the groove, for work with no known end. */
  indeterminate?: boolean;
}

export const Progress = React.forwardRef<HTMLDivElement, ProgressProps>(function Progress(
  { value = 0, max = 100, indeterminate = false, className, ...props },
  ref
) {
  const bounded = Math.max(0, Math.min(value, max));
  const percentage = max > 0 ? (bounded / max) * 100 : 0;
  return (
    <div
      ref={ref}
      className={cx("chrome-progress", className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={indeterminate ? undefined : bounded}
      data-indeterminate={indeterminate || undefined}
      {...props}
    >
      <span style={indeterminate ? undefined : { width: `${percentage}%` }} />
    </div>
  );
});

export const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(function Checkbox({ className, children, ...props }, ref) {
  return (
    <label className="chrome-choice-label">
      {/* the check and the mixed dash are drawn by CSS from data-state */}
      <CheckboxPrimitive.Root ref={ref} className={cx("chrome-checkbox", className)} {...props} />
      {children ? <span>{children}</span> : null}
    </label>
  );
});

const RadioRoot = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>
>(function RadioRoot({ className, ...props }, ref) {
  return <RadioGroupPrimitive.Root ref={ref} className={cx("chrome-radio-group", className)} {...props} />;
});

const RadioItem = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>
>(function RadioItem({ className, children, ...props }, ref) {
  return (
    <label className="chrome-choice-label">
      <RadioGroupPrimitive.Item ref={ref} className={cx("chrome-radio", className)} {...props}>
        <RadioGroupPrimitive.Indicator className="chrome-radio__indicator" />
      </RadioGroupPrimitive.Item>
      {children ? <span>{children}</span> : null}
    </label>
  );
});

export const RadioGroup = { Root: RadioRoot, Item: RadioItem };

export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(function Switch({ className, ...props }, ref) {
  return (
    <SwitchPrimitive.Root ref={ref} className={cx("chrome-switch", className)} {...props}>
      <SwitchPrimitive.Thumb className="chrome-switch__thumb" />
    </SwitchPrimitive.Root>
  );
});

export interface SliderProps extends React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> {
  thumbLabels?: string[];
}

export const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  SliderProps
>(function Slider({ className, thumbLabels, "aria-label": ariaLabel, "aria-labelledby": ariaLabelledBy, "aria-describedby": ariaDescribedBy, ...props }, ref) {
  const values = props.value ?? props.defaultValue ?? [0];
  return (
    <SliderPrimitive.Root
      ref={ref}
      className={cx("chrome-slider", className)}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      {...props}
    >
      <SliderPrimitive.Track className="chrome-slider__track">
        <SliderPrimitive.Range className="chrome-slider__range" />
      </SliderPrimitive.Track>
      {values.map((_, index) => (
        <SliderPrimitive.Thumb
          className="chrome-slider__thumb"
          key={index}
          aria-label={thumbLabels?.[index] ?? (values.length > 1 && ariaLabel ? `${ariaLabel} ${index + 1}` : ariaLabel)}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={ariaDescribedBy}
        />
      ))}
    </SliderPrimitive.Root>
  );
});

const useIsoLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/** Internal (not exported from the package): one ref callback that feeds a local ref and the forwarded one. */
function setRefValue<T>(target: React.Ref<T> | undefined, node: T | null) {
  if (typeof target === "function") target(node);
  else if (target) (target as React.MutableRefObject<T | null>).current = node;
}

export function useMergedRef<T>(forwardedRef: React.ForwardedRef<T>, localRef: React.MutableRefObject<T | null>) {
  return React.useCallback(
    (node: T | null) => {
      setRefValue(localRef, node);
      setRefValue(forwardedRef, node);
    },
    [forwardedRef, localRef]
  );
}

interface SlidingIndicatorOptions {
  /** The selected item, relative to the container. */
  selected: string;
  /** Every item, so a label that changes width moves the indicator too. */
  items: string;
  /** Attributes whose change means the selection moved. */
  attributes: string[];
  place: (indicator: HTMLElement, item: HTMLElement, offset: { x: number; y: number }) => void;
}

/** The item's layout offset inside the container (transform-free when the container is its offset parent). */
function offsetWithin(item: HTMLElement, container: HTMLElement) {
  if (item.offsetParent === container) return { x: item.offsetLeft, y: item.offsetTop };
  const box = container.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  return {
    x: rect.left - box.left - container.clientLeft + container.scrollLeft,
    y: rect.top - box.top - container.clientTop + container.scrollTop
  };
}

/**
 * Internal: slides one indicator element to the selected item. It reads the selection from the DOM (Radix and
 * aria-pressed state), so it follows clicks, keyboard moves, controlled values, resizes and font loads without any
 * new props. The container gets data-chrome-indicator="measured" once placed and "ready" a frame later; CSS only
 * hides the per-item marker and turns transitions on under those states, so without JS (or with no layout, as in
 * jsdom) the static marker stays.
 */
export function useSlidingIndicator(
  containerRef: React.RefObject<HTMLElement | null>,
  indicatorRef: React.RefObject<HTMLElement | null>,
  { selected, items, attributes, place }: SlidingIndicatorOptions
) {
  const placeRef = React.useRef(place);
  // the latest placement callback, read by the observers below (updated before they run)
  useIsoLayoutEffect(() => {
    placeRef.current = place;
  });
  const attributeKey = attributes.join(" ");
  useIsoLayoutEffect(() => {
    const container = containerRef.current;
    const indicator = indicatorRef.current;
    if (!container || !indicator || typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return;
    let frame = 0;
    const resize = new ResizeObserver(() => update());
    function update() {
      if (!container || !indicator) return;
      container.querySelectorAll<HTMLElement>(items).forEach((item) => resize.observe(item));
      const item = container.querySelector<HTMLElement>(selected);
      if (!item || item.offsetWidth === 0) {
        cancelAnimationFrame(frame);
        delete container.dataset.chromeIndicator;
        return;
      }
      placeRef.current(indicator, item, offsetWithin(item, container));
      if (!container.dataset.chromeIndicator) {
        container.dataset.chromeIndicator = "measured";
        frame = requestAnimationFrame(() => {
          if (container.dataset.chromeIndicator) container.dataset.chromeIndicator = "ready";
        });
      }
    }
    const mutation = new MutationObserver(update);
    mutation.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: attributeKey.split(" ") });
    resize.observe(container);
    update();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutation.disconnect();
      delete container.dataset.chromeIndicator;
    };
  }, [containerRef, indicatorRef, selected, items, attributeKey]);
}

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(function TabsList({ className, children, ...props }, ref) {
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const indicatorRef = React.useRef<HTMLSpanElement | null>(null);
  const setRef = useMergedRef(ref, listRef);
  useSlidingIndicator(listRef, indicatorRef, {
    // horizontal lists only; a vertical list keeps the per-trigger marker
    selected: ':scope:not([aria-orientation="vertical"]) [role="tab"][data-state="active"]',
    items: '[role="tab"]',
    attributes: ["data-state", "aria-orientation"],
    place: (indicator, tab, offset) => {
      // the same 4px insets as the static marker, which sits inside the trigger's focus-ring padding
      indicator.style.setProperty("--chrome-tabs-x", `${offset.x + 4}px`);
      indicator.style.setProperty("--chrome-tabs-w", `${Math.max(0, tab.offsetWidth - 8)}`);
    }
  });
  return (
    <TabsPrimitive.List ref={setRef} className={cx("chrome-tabs__list", className)} {...props}>
      {children}
      <span ref={indicatorRef} className="chrome-tabs__indicator" aria-hidden="true" />
    </TabsPrimitive.List>
  );
});

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(function TabsTrigger({ className, ...props }, ref) {
  return <TabsPrimitive.Trigger ref={ref} className={cx("chrome-tabs__trigger", className)} {...props} />;
});

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(function TabsContent({ className, ...props }, ref) {
  return <TabsPrimitive.Content ref={ref} className={cx("chrome-tabs__content", className)} {...props} />;
});

export const Tabs = { Root: TabsPrimitive.Root, List: TabsList, Trigger: TabsTrigger, Content: TabsContent };
