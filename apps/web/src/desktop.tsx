// Only the bundled workspace has a private, in-process origin. A team opened in
// the same desktop app loads its own web build with normal public links.
export const desktop = process.env.NEXT_PUBLIC_PRODSPAN_DESKTOP === "1";

export function connectTeam() {
  if (desktop) location.assign("/_connect-team");
}

export function TeamAccess({ children }: { children: string }) {
  return (
    <span className="muted">
      {children}{" "}
      <button type="button" className="text-link" onClick={connectTeam}>
        Connect to a team…
      </button>
    </span>
  );
}
