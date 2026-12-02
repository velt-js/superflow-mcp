// Builds and publishes one npm package: `node scripts/publish.mjs <prod|staging> [--dry-run]`.
//
//   prod     @usesuperflow/mcp, public, with provenance (CI: push to main, publish.yml)
//   staging  @usesuperflow/mcp-staging, restricted to the usesuperflow npm org, no provenance
//            (npm refuses provenance for a private package) (CI: push to staging)
//
// Steps: pick the version (nothing released yet: package.json's version; else the higher of
// package.json's version and the latest release patch + 1, where the latest release is the
// higher of what npm reports and the highest <tagPrefix><version> tag on origin), write the target's name,
// version, publishConfig and description into package.json, build with SUPERFLOW_MCP_TARGET,
// check that dist holds this target's origin and no other, then `npm publish` (or
// `npm publish --dry-run`). Writes `name` and `version` to $GITHUB_OUTPUT when it is set.
// package.json is put back afterwards, so a local dry run leaves the tree clean (dist/ then
// holds this target's build).
//
// Credentials: CI publishes with npm trusted publishing (the job's GitHub OIDC token,
// id-token: write, npm 11.5.1 or later), so no npm token is stored. NODE_AUTH_TOKEN still
// works for a publish from anywhere else. With OIDC the job has no npm login, so `npm view` of
// the private staging package is a 404: the release tags are the version record CI can read.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { distProblems, higherVersion, latestTaggedVersion, packageJsonFor, pickVersion } from "./lib/release.mjs";
import { TARGETS, resolveTarget } from "./lib/targets.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PACKAGE_JSON = join(ROOT, "package.json");
const DIST = join(ROOT, "dist");
const USAGE = "Usage: node scripts/publish.mjs <prod|staging> [--dry-run]";

function fail(message) {
  process.stderr.write(`publish: ${message}\n`);
  process.exit(1);
}

function log(message) {
  process.stderr.write(`publish: ${message}\n`);
}

/** The latest published version of `name`, or null when npm has none (a 404). */
function latestPublished(name) {
  const result = spawnSync("npm", ["view", name, "version", "--json"], { cwd: ROOT, encoding: "utf8", shell: process.platform === "win32" });
  if (result.status === 0) {
    const text = result.stdout.trim();
    if (!text) return null;
    const value = JSON.parse(text);
    return Array.isArray(value) ? String(value.at(-1)) : String(value);
  }
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  // A private package CI cannot read (no npm login under OIDC) is a 404 too: the release tags
  // then give the version, and a version that exists still fails on npm's side, never silently.
  if (/E404|404 Not Found|is not in this registry/i.test(output)) return null;
  throw new Error(`npm view ${name} failed:\n${output.trim()}`);
}

/** The highest <prefix><version> tag on origin, or null when there is none. */
function latestTagged(prefix) {
  const result = spawnSync("git", ["ls-remote", "--tags", "origin", `refs/tags/${prefix}*`], { cwd: ROOT, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ls-remote --tags origin failed:\n${`${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim()}`);
  }
  const names = result.stdout.split("\n").map((line) => line.split("\t")[1] ?? "").filter(Boolean);
  return latestTaggedVersion(names, prefix);
}

function readDist() {
  const files = {};
  for (const entry of readdirSync(DIST)) {
    if (/\.(?:c?js|mjs)$/.test(entry)) files[entry] = readFileSync(join(DIST, entry), "utf8");
  }
  return files;
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const positional = args.filter((arg) => !arg.startsWith("--"));
  if (positional.length !== 1 || args.some((arg) => arg.startsWith("--") && arg !== "--dry-run")) fail(USAGE);
  let targetName;
  try {
    targetName = resolveTarget(positional[0]);
  } catch (error) {
    fail(`${error.message}\n${USAGE}`);
  }
  const target = TARGETS[targetName];
  const hasOidc = Boolean(process.env.ACTIONS_ID_TOKEN_REQUEST_URL && process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
  if (!dryRun && !hasOidc && !process.env.NODE_AUTH_TOKEN?.trim()) {
    fail("No npm credential. CI publishes with trusted publishing (the job needs id-token: write); elsewhere set NODE_AUTH_TOKEN, or add --dry-run.");
  }

  const original = readFileSync(PACKAGE_JSON, "utf8");
  const pkg = JSON.parse(original);
  try {
    const published = latestPublished(target.npmPackage);
    const tagged = latestTagged(target.tagPrefix);
    const latest = higherVersion(published, tagged);
    const version = pickVersion(pkg.version, latest);
    log(`${target.npmPackage}: npm reports ${published ?? "none"}, latest ${target.tagPrefix} tag ${tagged ?? "none"}, package.json ${pkg.version}, publishing ${version}${dryRun ? " (dry run)" : ""}.`);

    writeFileSync(PACKAGE_JSON, `${JSON.stringify(packageJsonFor(pkg, targetName, version), null, 2)}\n`);

    execFileSync("pnpm", ["run", "build"], {
      cwd: ROOT,
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, SUPERFLOW_MCP_TARGET: targetName },
      shell: process.platform === "win32",
    });

    const problems = distProblems(readDist(), targetName);
    if (problems.length) throw new Error(`The ${targetName} build is wrong:\n  ${problems.join("\n  ")}`);
    log(`dist holds the ${targetName} origin ${target.origin} and no other.`);

    const publishArgs = ["publish", "--access", target.access];
    // Provenance needs the GitHub OIDC token (id-token: write); a dry run never makes one.
    // Trusted publishing on a public repo adds provenance by itself; the flag keeps it explicit.
    if (target.provenance && !dryRun) publishArgs.push("--provenance");
    if (dryRun) publishArgs.push("--dry-run");
    log(`npm ${publishArgs.join(" ")}`);
    execFileSync("npm", publishArgs, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });

    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `name=${target.npmPackage}\nversion=${version}\n`);
    }
    log(`${dryRun ? "Dry run done" : "Published"}: ${target.npmPackage}@${version}`);
  } finally {
    writeFileSync(PACKAGE_JSON, original);
  }
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
