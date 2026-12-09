"use client";
import fields from "../../../packages/core/src/goal-world-context.json";

export function GoalWorldInputs({
  context,
  onChange,
}: {
  context: Record<string, number | boolean>;
  onChange?: (key: string, value: number | boolean | undefined) => void;
}) {
  const groups = [
    ...new Set(Object.values(fields).map((field) => field.group)),
  ];
  return (
    <details className="dataset-probabilities">
      <summary>
        World-state inputs (
        {Object.keys(fields).filter((key) => key in context).length} /{" "}
        {Object.keys(fields).length} known)
      </summary>
      <p className="world-help">
        Unknown is different from No.{" "}
        {onChange
          ? "These inputs change the prediction without changing the Minecraft world."
          : "Only supplied observations are marked as known."}
      </p>
      {groups.map((group) => (
        <details
          key={group}
          open={group === "portals" || group === "dimension"}
        >
          <summary>{group.charAt(0).toUpperCase() + group.slice(1)}</summary>
          <div className="form-grid">
            {Object.entries(fields)
              .filter(([, field]) => field.group === group)
              .map(([key, field]) => (
                <label key={key}>
                  {field.label}
                  {field.type === "boolean" ? (
                    <select
                      disabled={!onChange}
                      value={
                        context[key] === undefined
                          ? "unknown"
                          : context[key]
                            ? "yes"
                            : "no"
                      }
                      onChange={(event) =>
                        onChange?.(
                          key,
                          event.target.value === "unknown"
                            ? undefined
                            : event.target.value === "yes",
                        )
                      }
                    >
                      <option value="unknown">Unknown</option>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>
                  ) : (
                    <input
                      disabled={!onChange}
                      type="number"
                      min={"min" in field ? field.min : 0}
                      max={"max" in field ? field.max : undefined}
                      step={1}
                      placeholder="Unknown"
                      value={
                        context[key] === undefined ? "" : Number(context[key])
                      }
                      onChange={(event) =>
                        onChange?.(
                          key,
                          event.target.value === ""
                            ? undefined
                            : Number(event.target.value),
                        )
                      }
                    />
                  )}
                </label>
              ))}
          </div>
        </details>
      ))}
    </details>
  );
}
