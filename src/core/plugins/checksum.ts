import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

export function sha256Buffer(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export async function verifySha256(path: string, expected: string): Promise<boolean> {
  const actual = await sha256File(path);
  return actual === expected.trim().toLowerCase();
}
