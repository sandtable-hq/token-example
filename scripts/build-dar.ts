// Builds the token's DAR from a checkout of OpenZeppelin's canton-contracts and copies it into dars/,
// where the three app specs name it. Until OpenZeppelin publishes releases.
//
//   node scripts/build-dar.ts <path to canton-contracts>
//
// It builds the three CIP-112 packages in the order they depend on each other, types, utils, then the
// token, each with `DAML_PACKAGE=<package> dpm build`, which uses the SDK the library pins. It needs
// dpm and Java 21. The token's DAR bundles the other two, so it is the only one copied.

import { execFileSync } from "node:child_process";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const PACKAGES = ["token-cip112-types-v1", "token-cip112-utils", "token-cip112-v1"] as const;
const DAR = "openzeppelin-token-cip112-v1-0.1.0.dar";

const library = process.argv[2];
if (library === undefined) {
  console.error("Usage: node scripts/build-dar.ts <path to a checkout of github.com/OpenZeppelin/canton-contracts>");
  process.exit(2);
}
const root = resolve(library);
try {
  await stat(join(root, "multi-package.yaml"));
} catch {
  console.error(`error: ${root} is not a checkout of canton-contracts: it has no multi-package.yaml`);
  process.exit(1);
}

for (const name of PACKAGES) {
  console.log(`Building ${name} ...`);
  try {
    execFileSync("dpm", ["build"], { cwd: root, env: { ...process.env, DAML_PACKAGE: `packages/token/${name}` }, stdio: "inherit" });
  } catch {
    console.error(`error: dpm could not build ${name}. It needs dpm and Java 21, and the SDK the library pins: try \`dpm install\` in ${root}`);
    process.exit(1);
  }
}

const target = join(import.meta.dirname, "..", "dars");
await mkdir(target, { recursive: true });
await copyFile(join(root, "packages", "token", "token-cip112-v1", ".daml", "dist", DAR), join(target, DAR));
console.log(`Copied ${DAR} into ${target}`);
