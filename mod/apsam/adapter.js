import { exec, readTextFile, writeTextFile, appHome, home, checking } from "herdr";
import { joinPath } from "./lib/paths.js";
import { agyReport } from "./lib/quota.js";

export function dataRoot() {
  return joinPath(appHome(), "apsam");
}

export function homePath(...parts) {
  return joinPath(home(), ...parts);
}

export function readText(path) {
  return readTextFile(path);
}

export async function writeText(path, text) {
  const current = await readTextFile(path);
  if (current === text) return;
  await writeTextFile(path, text, current);
}

export async function execCmd(cmd, args, timeoutMs = 30000) {
  if (checking()) return { code: -1, stdout: "", stderr: "not run during herdr-app check" };
  return exec(cmd, args, { timeout: timeoutMs });
}

export async function ompUsage(fresh) {
  if (fresh) await execCmd("omp", ["usage", "invalidate"]);
  const result = await execCmd("omp", ["usage", "--json"], 60000);
  if (result.code !== 0) throw new Error(result.stderr.trim() || `omp usage exited with ${result.code}`);
  return JSON.parse(result.stdout);
}

export async function agyQuotaReport(now) {
  const text = await readText(homePath(".gemini", "antigravity-cli", "dashboard-quota.json"));
  if (text === null) return null;
  try {
    return agyReport(JSON.parse(text), now);
  } catch {
    return { provider: "agy", limits: [], error: "Antigravity quota state could not be read." };
  }
}
