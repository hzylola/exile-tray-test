#!/usr/bin/env node
import { stdin, stdout } from "node:process";

const mode = process.argv[2] ?? "ok";
let buffer = "";

if (mode === "exit") {
  process.exit(7);
}

stdin.setEncoding("utf8");
stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline).replace(/\r$/, "");
    buffer = buffer.slice(newline + 1);
    if (line === "QUIT") process.exit(0);
    if (line === "PING") {
      stdout.write("OK 0 {\"pong\":true}\n");
    } else if (mode === "hang") {
      newline = buffer.indexOf("\n");
      continue;
    } else if (line === "BINTEST" || line.startsWith("BINTEST ")) {
      const size = line === "BINTEST" ? 8 : Math.max(8, Number(line.slice(8)) || 8);
      const payload = Buffer.alloc(size);
      const seed = [0x0a, 0x0d, 0x1a, 0x00, 0xff, 0x0a, 0x0d, 0x1a];
      for (let i = 0; i < payload.length; i++) payload[i] = seed[i % seed.length] ^ (i & 0xff);
      if (size === 8) Buffer.from(seed).copy(payload);
      stdout.write(`OK ${payload.length} {"bintest":true}\n`);
      if (mode === "chunked" || mode === "chunked-large") {
        const step = mode === "chunked-large" ? 997 : 1;
        for (let offset = 0; offset < payload.length; offset += step) {
          stdout.write(payload.subarray(offset, Math.min(payload.length, offset + step)));
        }
      } else {
        stdout.write(payload);
      }
    } else {
      stdout.write("ERR unknown\n");
    }
    newline = buffer.indexOf("\n");
  }
});
