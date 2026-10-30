import { spawn } from "node:child_process";
import process from "node:process";

const npmCli = process.env.npm_execpath;

if (!npmCli) {
  console.error("Start dit script via `npm run dev`.");
  process.exit(1);
}

const services = [
  { name: "API", cwd: new URL("../api/", import.meta.url) },
  { name: "Web", cwd: new URL("../web/", import.meta.url) },
];

const children = services.map(({ name, cwd }) => {
  const child = spawn(process.execPath, [npmCli, "run", "dev"], {
    cwd,
    stdio: "inherit",
  });

  child.on("error", (error) => {
    console.error(`${name} kon niet worden gestart:`, error);
    shutdown(1);
  });
  child.on("close", (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 1);
    }
  });

  return child;
});

let shuttingDown = false;

function shutdown(exitCode, signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = exitCode;

  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill(signal);
    }
  }
}

process.on("SIGINT", () => shutdown(130, "SIGINT"));
process.on("SIGTERM", () => shutdown(143, "SIGTERM"));
