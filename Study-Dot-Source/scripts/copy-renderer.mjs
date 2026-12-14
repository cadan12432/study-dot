import { cp, mkdir, rm } from "node:fs/promises";

await rm("dist/renderer/index.html", { force: true });
await mkdir("dist/renderer", { recursive: true });
await cp("src/renderer/index.html", "dist/renderer/index.html");
