import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const problems = [];

function readText(name) {
  try {
    return readFileSync(resolve(root, name), "utf8");
  } catch (error) {
    problems.push(`Missing or unreadable ${name}: ${error.message}`);
    return null;
  }
}

function readJson(name) {
  const text = readText(name);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    problems.push(`Invalid JSON in ${name}: ${error.message}`);
    return null;
  }
}

const manifest = readJson("manifest.json");
const pkg = readJson("package.json");
const versions = readJson("versions.json");

if (manifest) {
  const requiredStrings = ["id", "name", "version", "minAppVersion", "description", "author"];
  for (const key of requiredStrings) {
    if (typeof manifest[key] !== "string" || manifest[key].trim() === "") {
      problems.push(`manifest.json: "${key}" must be a non-empty string`);
    }
  }
  if (manifest.id !== "graph-node-weight") {
    problems.push(`manifest.json: unexpected id "${manifest.id}"`);
  }
  if (pkg && manifest.version !== pkg.version) {
    problems.push(`Version mismatch: manifest ${manifest.version} vs package ${pkg.version}`);
  }
  if (versions && versions[manifest.version] !== manifest.minAppVersion) {
    problems.push(`versions.json: expected "${manifest.version}": "${manifest.minAppVersion}"`);
  }
}

if (pkg && pkg.main !== "main.js") {
  problems.push(`package.json: "main" should be "main.js" (got ${JSON.stringify(pkg.main)})`);
}

for (const asset of ["main.js", "styles.css"]) {
  const path = resolve(root, asset);
  try {
    const size = statSync(path).size;
    if (size === 0) problems.push(`${asset} is empty`);
    else console.log(`ok ${asset} (${(size / 1024).toFixed(1)} kB)`);
  } catch {
    problems.push(`Missing build artifact ${asset}. Run "npm run build" first.`);
  }
}

try {
  const bundle = readFileSync(resolve(root, "main.js"), "utf8");
  if (!bundle.includes('require("obsidian")')) {
    problems.push('main.js does not require("obsidian") externally — check esbuild externals');
  }
  if (/\bmodule\.exports\s*=\s*require\("obsidian"\)/.test(bundle)) {
    problems.push("main.js appears to bundle obsidian instead of externalizing it");
  }
  const plugin = bundle.match(/class\s+\w+\s+extends\s+\w+\s*\{[\s\S]{0,200}?onload\(\)/);
  if (!plugin) {
    // Minified class names vary; a weaker but useful sanity check for the plugin entry.
    if (!/onload\(\)\{/.test(bundle)) problems.push("main.js does not look like a plugin bundle (no onload)");
  }
} catch {
  // Missing main.js is already reported above.
}

if (problems.length > 0) {
  console.error("Build verification failed:");
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}
console.log(`Build verification passed for ${manifest.name} v${manifest.version}.`);
