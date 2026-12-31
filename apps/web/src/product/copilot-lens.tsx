import { KeyHint, Select } from "@loreanai/chrome-ui";
import { ListFilter } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Mascot, useExpertHelper, useExpertProfile } from "../helpers/companions";
import { crew } from "../helpers/crew";

export const lenses: Record<string, string> = {
  auto: "Auto",
  cpo_skeptic: "Product risks",
  discovery_coach: "Customer discovery",
  competitive_strategist: "Competitive analysis",
  outcome_auditor: "Results and targets",
  unit_economics_cfo: "Costs and margins",
  spec_eval_architect: "Specs and quality checks",
  gtm_launch_director: "Launch strategy",
};
const purposes: Record<string, string> = {
  auto: "Choose a lens per question",
  cpo_skeptic: "Weigh product risks",
  discovery_coach: "Find needs in feedback",
  competitive_strategist: "Compare rival moves",
  outcome_auditor: "Check goals after launch",
  unit_economics_cfo: "Model costs and gross margin",
  spec_eval_architect: "Define a release test",
  gtm_launch_director: "Review demand and spend",
};

function LensOption({ lens, name, archive }: { lens: string; name: string; archive: boolean }) {
  const id = useExpertHelper(lens);
  return (
    <Select.Item value={lens} textValue={name}>
      {!archive && <Mascot id={id} />}
      <span className="ps-lens-caption">
        <strong>{name}</strong>
        <span>
          {!archive && <b>{crew[id].name} · </b>}
          {purposes[lens]}
        </span>
      </span>
    </Select.Item>
  );
}

// Use a different instance for history. Filtering the archive must leave the
// current thread's reasoning lens (and any question in progress) untouched.
export function LensPicker({
  lens,
  change,
  archive = false,
}: {
  lens: string;
  change: (key: string) => void;
  archive?: boolean;
}) {
  const member = useExpertProfile(lens);
  // Radix focuses the checked item even on a pointer open. Keep that item's
  // checkmark, but reserve the additional focus ring for keyboard navigation.
  const [keyboard, setKeyboard] = useState(false);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // The listbox lives in a body portal. Match Radix's accessibility-tree
  // boundary for keyboard navigation and release it before focus returns.
  useEffect(() => {
    if (!open) return;
    const shell = trigger.current?.closest<HTMLElement>(".prodspan");
    if (!shell || shell.inert) return;
    shell.inert = true;
    return () => {
      shell.inert = false;
    };
  }, [open]);
  const label = archive ? "Filter conversation lens" : "Expert lens";
  const current = lenses[lens] || "All lenses";
  return (
    <Select.Root
      open={open}
      onOpenChange={setOpen}
      value={lens || "all"}
      onValueChange={(value) => change(value === "all" ? "" : value)}
    >
      <Select.Trigger
        ref={trigger}
        className={"ps-lens-trigger" + (archive ? " ps-archive-lens" : "")}
        value={lens}
        aria-label={label}
        aria-description={archive ? current : member.name + " · " + current}
        aria-keyshortcuts={archive ? undefined : "Meta+Shift+L Control+Shift+L"}
        onKeyDown={() => setKeyboard(true)}
        onPointerDown={() => setKeyboard(false)}
      >
        {archive && <ListFilter aria-hidden size={15} />}
        <Select.Value>
          <span className="ps-lens-caption">
            <strong>{archive ? current : member.name}</strong>
            {!archive && (
              <span>
                {lens === "auto" ? (
                  <>
                    Auto<span className="ps-scope-separator">·</span>
                    {member.specialty}
                  </>
                ) : (
                  current
                )}
              </span>
            )}
          </span>
        </Select.Value>
      </Select.Trigger>
      <Select.Content
        aria-label={archive ? "Conversation lenses" : "Reasoning lenses"}
        className="ps-lens-menu"
        align={archive ? "end" : "start"}
        alignOffset={archive ? 0 : -56}
        collisionPadding={16}
        data-keyboard={keyboard}
        onPointerMove={() => keyboard && setKeyboard(false)}
        onEscapeKeyDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          setKeyboard(true);
          event.stopPropagation();
        }}
      >
        {archive ? (
          <Select.Item value="all" textValue="All lenses">
            <ListFilter aria-hidden size={16} />
            All lenses
          </Select.Item>
        ) : (
          <div className="ps-lens-menu-title" aria-hidden="true">
            Reasoning lens
            <KeyHint
              keys={
                typeof navigator !== "undefined" && /Mac/.test(navigator.platform)
                  ? ["⌘", "⇧", "L"]
                  : ["Ctrl", "Shift", "L"]
              }
            />
          </div>
        )}
        {Object.entries(lenses).map(([key, name]) => (
          <LensOption key={key} lens={key} name={name} archive={archive} />
        ))}
      </Select.Content>
    </Select.Root>
  );
}
