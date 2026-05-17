import { spawn, spawnSync } from "node:child_process";
import { createServer } from "vite";

const root = process.cwd();

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32"
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

run("pnpm", ["build:main"]);
run("pnpm", ["build:preload"]);

const server = await createServer({
  configFile: "vite.config.ts"
});

await server.listen();

const urls = server.resolvedUrls?.local;
const rendererUrl = urls?.[0] ?? "http://127.0.0.1:5173/";

const electron = spawn("pnpm", ["exec", "electron", "out/main/index.js"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    ELECTRON_RENDERER_URL: rendererUrl
  }
});

async function shutdown(exitCode = 0) {
  await server.close();
  process.exit(exitCode);
}

electron.on("exit", (code) => {
  void shutdown(code ?? 0);
});

process.on("SIGINT", () => {
  electron.kill("SIGINT");
});

process.on("SIGTERM", () => {
  electron.kill("SIGTERM");
});
