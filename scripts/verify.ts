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

const [tests, data] = await Promise.all([run("Tests", "test"), run("Data", "check:data")]);
// The UI check serves the production build, so it waits for it.
const build = await run("Build", "build");
const results = [
  report(tests, summary(tests.output).find((line) => line.startsWith("Tests")) ?? ""),
  report(build, summary(build.output).at(-1) ?? ""),
  report(data, summary(data.output).at(-1) ?? ""),
];
if (build.ok) {
  const ui = await run("UI", "check:ui");
  results.push(report(ui, summary(ui.output).at(-1) ?? ""));
} else {
  console.log("FAIL UI (not run: the build failed)");
  results.push(false);
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/4 checks passed. Logs: ${LOGS}/`);
process.exitCode = passed === 4 ? 0 : 1;
