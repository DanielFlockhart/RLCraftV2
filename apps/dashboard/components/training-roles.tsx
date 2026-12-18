import Link from "next/link";
import type { trainingStages } from "../lib/training-stages";
import styles from "./training-roles.module.css";

const roles = [
  ["7A", "Learn from examples", "stage=phase4b"],
  ["7B", "Train skill selection", "stage=phase4r"],
  ["8", "Train specialist skills", "section=skills"],
  ["9", "Test a saved agent", "stage=phase9"],
  ["10", "Train for progression", "stage=phase10"],
] as const;

export function TrainingRoles({
  stage,
}: {
  stage: (typeof trainingStages)[number];
}) {
  if (stage.phase < 7 || stage.phase > 10) return null;
  const current = stage.phase === 7 ? stage.code : String(stage.phase);
  return (
    <nav aria-label="Skill training and evaluation" className={styles.roles}>
      {roles.map(([code, label, query]) => (
        <Link
          key={code}
          href={"/?view=training&" + query}
          aria-current={current === code ? "step" : undefined}
          prefetch={false}
        >
          <span>{code}</span>
          {label}
        </Link>
      ))}
    </nav>
  );
}
