import os from "node:os";
import path from "node:path";

export function findDshHome() {
  return (process.env.DSH_HOME || "").trim() || path.join(os.homedir(), ".dsh");
}
