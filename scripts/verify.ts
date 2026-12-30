/** npm run verify - runs the four checks and prints one PASS or FAIL line for each. Exits non-zero if any fails. */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const LOGS = ".cache/verify";
mkdirSync(LOGS, { recursive: true });

function run(name: string, script: string): Promise<{ name: string; ok: boolean; seconds: number; output: string }> {
  const started = Date.now();
  return new Promise((resolve) => {
    let output = "";
    const child = spawn("npm", ["run", "--silent", script], { env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" } });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => (output += String(error)));
    child.on("close", (code) => {
      writeFileSync(`${LOGS}/${script.replace(":", "-")}.log`, output);
      resolve({ name, ok: code === 0, seconds: (Date.now() - started) / 1000, output });
    });
  });
}

const summary = (output: string) => output.trim().split("\n").map((line) => line.trim()).filter(Boolean);
const report = (result: Awaited<ReturnType<typeof run>>, detail: string) => {
  console.log(`${result.ok ? "PASS" : "FAIL"} ${result.name} (${result.seconds.toFixed(0)} s) ${detail}`);
  if (!result.ok) console.log(summary(result.output).slice(-25).map((line) => `     ${line}`).join("\n"));
  return result.ok;
};

// Nothing here depends on anything else, except the UI check: it serves the production build, so it waits for it.
const tests = run("Tests", "test");
const data = run("Data", "check:data");
const build = run("Build", "build");
const ui = build.then((result) => (result.ok ? run("UI", "check:ui") : null));
const last = (output: string) => summary(output).at(-1) ?? "";
const [testsDone, buildDone, dataDone, uiDone] = await Promise.all([tests, build, data, ui]);
const results = [
  report(testsDone, summary(testsDone.output).find((line) => line.startsWith("Tests")) ?? ""),
  report(buildDone, last(buildDone.output)),
  report(dataDone, last(dataDone.output)),
  uiDone ? report(uiDone, last(uiDone.output)) : (console.log("FAIL UI (not run: the build failed)"), false),
];
const passed = results.filter(Boolean).length;
console.log(`${passed}/4 checks passed. Logs: ${LOGS}/`);
process.exitCode = passed === 4 ? 0 : 1;
