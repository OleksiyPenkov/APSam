export function isAgyTerminal(address, terminalList, paneList) {
  const term = terminalList?.find((t) => t.address === address);
  const fgName = term?.foreground?.name;
  if (fgName) return /^agy(\.exe)?$/i.test(fgName);
  if (term?.program?.key === "antigravity" || term?.report?.app === "antigravity" || term?.status?.app === "antigravity") {
    return true;
  }
  const pane = paneList?.find((p) => p.terminal === address);
  return Boolean(pane?.program?.key === "antigravity" || pane?.app === "antigravity");
}

export function resolveCtrlCAction(focus, terminalList, paneList) {
  if (!focus || !focus.terminal) return { type: "noop" };
  if (focus.selection) return { type: "copy" };
  if (isAgyTerminal(focus.terminal, terminalList, paneList)) return { type: "noop" };
  return { type: "forward", terminal: focus.terminal };
}
