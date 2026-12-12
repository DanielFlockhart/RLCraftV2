import { rename } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

// Windows readers may briefly lock the previous generation. Retry only the
// atomic replacement. Keep both files on permanent failure for recovery.
export async function publishPhase3Checkpoint(
  temporary: string,
  destination: string,
  replace = rename,
  delay: (ms: number) => Promise<void> = sleep,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      await replace(temporary, destination);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (
        attempt >= 6 ||
        (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")
      )
        throw error;
      await delay(25 * 2 ** attempt);
    }
  }
}
