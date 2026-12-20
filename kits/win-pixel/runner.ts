import { execFile } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const scriptDir = resolve(dirname(fileURLToPath(import.meta.url)), "scripts");

export interface WindowsPixelOptions {
  sta?: boolean;
  timeoutMs?: number;
}

export async function runWindowsPixelScript(
  script: string,
  args: string[],
  options: WindowsPixelOptions = {},
): Promise<string> {
  const executable = process.env.ACP_POWERSHELL ?? "powershell.exe";
  const scriptPath = resolve(scriptDir, script);
  const fullArgs = [
    ...(options.sta ? ["-Sta"] : []),
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    ...args,
  ];
  const { stdout } = await execFileAsync(executable, fullArgs, {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    timeout: options.timeoutMs ?? 30_000,
  });
  return stdout;
}
