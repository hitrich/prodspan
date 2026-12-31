import { BuildVsDistSplitBar as Split, type BuildVsDistSplitBarProps } from "@prodspan/ui";

// The API returns whole percentage points. Use the exact complement, so a second
// rounded value cannot introduce a gap in the split or the text alternative.
export function BuildVsDistSplitBar({
  product,
  compact,
  ...props
}: Omit<BuildVsDistSplitBarProps, "productWeightPct" | "distributionWeightPct"> & {
  product: number;
  compact?: boolean;
}) {
  return (
    <Split
      productWeightPct={product}
      distributionWeightPct={100 - product}
      size={compact ? "xs" : undefined}
      {...props}
    />
  );
}
