/** Keep the preview in the same order and scope as the rows being edited. */
export function SettingBreakdown({
  label,
  groups,
  values,
  focused,
  names,
}: {
  label: string;
  groups: Record<string, string>;
  values: string[];
  focused?: number;
  names?: string[];
}) {
  return (
    <figure aria-label={label} className="ps-setting-breakdown">
      <div aria-hidden="true">
        {values.map((key, i) => (
          <i
            key={i}
            data-state={Object.keys(groups).indexOf(key)}
            data-focused={focused === i}
            title={names?.[i] ? names[i] + " · " + groups[key] : undefined}
          />
        ))}
      </div>
      <figcaption>
        {Object.entries(groups).map(([key, name], i) => (
          <span key={key} data-state={i}>
            <b>{values.filter((v) => v === key).length}</b> {name}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
