import { readdirSync, readFileSync, rmSync } from "node:fs";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });

await build({
  entryPoints: [
    "src/hooks/aclp.ts",
    "src/hooks/aclp-hook.ts",
    "src/hooks/runtime.ts",
  ],
  outdir: "dist/bin",
  bundle: true,
  splitting: true,
  chunkNames: "chunk-[hash]",
  platform: "node",
  format: "esm",
  target: "node22",
  legalComments: "none",
  logLevel: "warning",
});

const IMPORT =
  /(?:^|[;\s])(?:import|export)\b[^"'`;]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

const errors: string[] = [];

for (const name of readdirSync("dist/bin").filter((n) => n.endsWith(".js"))) {
  const content = readFileSync(`dist/bin/${name}`, "utf8");

  for (const match of content.matchAll(IMPORT)) {
    const spec = match[1] ?? match[2] ?? "";

    if (!spec.startsWith("node:") && !spec.startsWith("./")) {
      errors.push(`dist/bin/${name} imports ${spec}; bundle it into dist/bin.`);
    }
  }
}

const manifest: unknown = JSON.parse(readFileSync("package.json", "utf8"));
const manifestVersion =
  typeof manifest === "object" && manifest !== null && "version" in manifest
    ? manifest.version
    : undefined;
const versionSource = readFileSync("src/hooks/version.ts", "utf8");
const declared = /export const VERSION = "([^"]+)";/.exec(versionSource)?.[1];

if (declared === undefined || declared !== manifestVersion) {
  errors.push(
    `src/hooks/version.ts VERSION (${declared ?? "missing"}) must equal package.json version (${String(manifestVersion)}).`,
  );
}

if (errors.length > 0) {
  throw new Error(errors.join("\n"));
}
