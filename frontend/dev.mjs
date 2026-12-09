import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(frontendDir, "..");
const backendDir = path.join(repoRoot, "backend");
const apiUrl = "http://127.0.0.1:8000/openapi.json";
const frontendUrl = "http://127.0.0.1:3000";
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function isReachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

function findPython() {
  const platformPath = process.platform === "win32"
    ? path.join("Scripts", "python.exe")
    : path.join("bin", "python");
  const candidates = [
    path.join(backendDir, ".venv", platformPath),
    path.join(repoRoot, ".venv", platformPath),
  ];
  return candidates.find((candidate) => existsSync(candidate))
    ?? process.env.PYTHON
    ?? (process.platform === "win32" ? "python" : "python3");
}

async function waitForApi(child) {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await isReachable(apiUrl)) return;
    if (child.exitCode !== null) {
      throw new Error(`The API process exited with code ${child.exitCode}.`);
    }
    await sleep(1000);
  }
  throw new Error("The API did not become ready on http://127.0.0.1:8000 within 30 seconds.");
}

let apiProcess;
let nextProcess;
let ownsApiProcess = false;
let shuttingDown = false;

function stopChildren(signal = "SIGTERM") {
  if (shuttingDown) return;
  shuttingDown = true;
  if (nextProcess && nextProcess.exitCode === null) nextProcess.kill(signal);
  if (ownsApiProcess && apiProcess && apiProcess.exitCode === null) apiProcess.kill(signal);
}

process.on("SIGINT", () => stopChildren("SIGINT"));
process.on("SIGTERM", () => stopChildren("SIGTERM"));

try {
  if (!(await isReachable(apiUrl))) {
    const python = findPython();
    console.log(`Starting the API with ${python}...`);
    apiProcess = spawn(
      python,
      ["-m", "uvicorn", "app.main:app", "--reload", "--host", "127.0.0.1", "--port", "8000"],
      { cwd: backendDir, stdio: "inherit" },
    );
    ownsApiProcess = true;
    apiProcess.on("error", (error) => {
      console.error(`Could not start the API: ${error.message}`);
    });
    await waitForApi(apiProcess);
  } else {
    console.log("Using the API already running on http://127.0.0.1:8000.");
  }

  if (await isReachable(frontendUrl)) {
    console.log("The frontend is already running on http://localhost:3000.");
    if (ownsApiProcess) {
      await new Promise((resolve) => apiProcess.once("exit", resolve));
    }
  } else {
    const nextCli = path.join(frontendDir, "node_modules", "next", "dist", "bin", "next");
    nextProcess = spawn(process.execPath, [nextCli, "dev"], {
      cwd: frontendDir,
      stdio: "inherit",
    });
    nextProcess.on("error", (error) => {
      console.error(`Could not start the frontend: ${error.message}`);
      stopChildren();
    });
    const exitCode = await new Promise((resolve) => {
      nextProcess.once("exit", (code) => resolve(code ?? 1));
    });
    stopChildren();
    process.exitCode = exitCode;
  }
} catch (error) {
  stopChildren();
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
