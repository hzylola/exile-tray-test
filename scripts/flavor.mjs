import { readFileSync } from "node:fs";
import { join } from "node:path";

export function loadFlavor(root) {
  const choice = JSON.parse(readFileSync(join(root, "flavor.json"), "utf8"));
  const id = choice.flavor;
  if (id !== "stable" && id !== "test") throw new Error("flavor.json must choose stable or test.");
  const identity = JSON.parse(readFileSync(join(root, "flavors", `${id}.json`), "utf8"));
  if (identity.id !== id) throw new Error(`flavors/${id}.json does not match flavor.json.`);
  return identity;
}
