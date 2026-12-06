import { openOverlay } from "herdr";
import { normalizeMachine } from "./lib/remote.js";
import { resolveRemoteFilePath } from "./lib/fileTransfer.js";

export async function handleLink(click) {
  const machine = normalizeMachine(click?.source?.machine);
  if (!machine || click?.link?.kind !== "file") return "pass";
  const raw = String(click.link.raw ?? "");
  const cwd = String(click.source?.cwd ?? "");
  const remotePath = resolveRemoteFilePath(raw, cwd) ?? raw;
  openOverlay({
    mod: "apsam",
    kind: "dialog",
    modal: true,
    width: 560,
    height: 376,
    props: { view: "download", machine, remotePath, cwd },
  });
  return "handled";
}
