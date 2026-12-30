export function checkerStatusLabel(input: {
  pluginStatus?: string | null;
  actionType?: string | null;
  running: boolean;
}): string {
  if (input.pluginStatus === "removed") return "Removed";
  if (input.pluginStatus === "disabled") return "Disabled";
  if (input.actionType === "already-running" || (input.running && input.actionType !== "leave-idle")) return "Running";
  if (input.actionType === "leave-idle") return "Left running while the game is closed";
  if (input.actionType === "start") return "Starting";
  if (input.actionType === "disabled") return "Disabled";
  if (input.actionType === "missing") return "Not installed";
  if (input.running) return "Running";
  return "Idle";
}

export function checkerNeedsInstaller(input: {
  pluginStatus?: string | null;
  actionType?: string | null;
  running: boolean;
  path: string | null;
}): boolean {
  if (input.pluginStatus === "disabled" || input.pluginStatus === "removed") return false;
  if (input.running) return false;
  return !input.path || input.actionType === "missing";
}
