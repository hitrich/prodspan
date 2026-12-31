import { Code2, Megaphone } from "lucide-react";

export interface BuildVsDistSplitBarProps {
  productWeightPct: number;
  distributionWeightPct: number;
  primaryMotion?: string;
  bottleneckVerdict?: string;
  rationaleTooltip?: string;
  size?: "xs" | "sm";
  showLegend?: boolean;
  className?: string;
}

const names: Record<string, string> = {
  clip_farming_ugc: "Short-form video and UGC",
  paid_performance: "Paid acquisition",
  plg_viral_loop: "Product-led growth",
  devrel_oss_clg: "Developer relations",
  founder_build_in_public: "Founder-led launch",
  programmatic_seo_geo: "Search and discovery",
  outbound_enterprise: "Enterprise outbound",
};
function describe(key?: string) {
  return key ? (names[key] ?? key.replaceAll("_", " ")) : "";
}

export function BuildVsDistSplitBar({
  productWeightPct: product,
  distributionWeightPct: distribution,
  primaryMotion,
  bottleneckVerdict,
  rationaleTooltip,
  size,
  showLegend = true,
  className = "",
}: BuildVsDistSplitBarProps) {
  if (
    !Number.isInteger(product) ||
    !Number.isInteger(distribution) ||
    product < 0 ||
    distribution < 0 ||
    product + distribution !== 100
  )
    return <span className="ps-gtm-split-empty">Split unavailable</span>;
  const context = [describe(primaryMotion), describe(bottleneckVerdict)].filter(Boolean).join(" · ");
  const name =
    product + "% product, " + distribution + "% distribution" + (context ? " (" + context + ")" : "");
  return (
    <div
      className={"ps-gtm-split " + className}
      role="group"
      aria-label={"Build vs distribution split, " + name}
      title={rationaleTooltip ?? name}
      data-size={size}
    >
      {showLegend && (
        <div className="ps-gtm-split-labels" aria-hidden="true">
          <span>
            <Code2 size={13} />
            <span className="ps-gtm-split-word">Product </span>
            <strong>{product}%</strong>
          </span>
          <span>
            <Megaphone size={13} />
            <span className="ps-gtm-split-word">Distribution </span>
            <strong>{distribution}%</strong>
          </span>
        </div>
      )}
      <div
        className="ps-gtm-split-track"
        aria-hidden="true"
        style={{
          gridTemplateColumns: product + "fr " + distribution + "fr",
          columnGap: product && distribution ? 2 : 0,
        }}
      >
        <span />
        <span />
      </div>
      {context && <span className="ps-gtm-split-context">{context}</span>}
    </div>
  );
}
