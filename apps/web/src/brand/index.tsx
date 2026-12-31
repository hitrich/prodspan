import { useGaze, useHelpers } from "../helpers/companions";
import "./mascot.css";

/** The crest, orbit and light are modeled together. Only the face moves independently. */
export function SpanMascot() {
  return (
    <span className="span-mascot" aria-hidden="true">
      <span className="span-turn">
        <span className="span-face">
          <i />
          <i />
        </span>
      </span>
    </span>
  );
}

export function Brand({ still }: { still: boolean }) {
  const ref = useGaze<HTMLSpanElement>(still);
  return (
    <span ref={ref} className="brand text-ink-primary" data-still={still}>
      <SpanMascot />
      <strong>ProdSpan</strong>
    </span>
  );
}

export function WorkspaceBrand() {
  const { still } = useHelpers();
  return <Brand still={still} />;
}
