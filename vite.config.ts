import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { cn } from "cn/vite";
import { defineConfig, type UserConfig } from "vite";

import { terminalFonts } from "./app/routes/ssh/assets";
import { headplaneDevServer } from "./runtime/vite-plugin";

const PROD_ENTRY = "./app/server/main.ts";
const DEV_ENTRY = "./app/server/app.ts";
const REACT_ROUTER_SSR_NO_EXTERNAL = ["@react-router/node", "react-router"];

// Derive version: HEADPLANE_VERSION env > git describe > package.json
const isNext = process.env.IMAGE_TAG?.includes("next");
let VERSION: string;
if (process.env.HEADPLANE_VERSION) {
  VERSION = process.env.HEADPLANE_VERSION;
} else {
  try {
    const describe = execSync("git describe --tags", { encoding: "utf-8" })
      .trim()
      .replace(/^v/, "");
    const tag = execSync("git describe --tags --abbrev=0", { encoding: "utf-8" })
      .trim()
      .replace(/^v/, "");
    VERSION = describe === tag ? tag : `${tag}-dev+${describe.split("-").pop()}`;
  } catch {
    const pkg = await readFile("package.json", "utf-8");
    VERSION = JSON.parse(pkg).version;
  }
}

if (!VERSION) {
  throw new Error("Unable to determine version");
}

export default defineConfig(async ({ command }): Promise<UserConfig> => {
  // Some distributions omit Browser SSH. Hash the actual bytes, independently
  // of release tags, so unchanged assets survive upgrades in the browser cache.
  const sshAssets: Record<string, string> = {};
  const sources = new Map<string, Buffer>();
  if (
    command === "build" &&
    existsSync("public/hp_ssh.wasm") &&
    existsSync("public/wasm_exec.js")
  ) {
    for (const file of ["hp_ssh.wasm", "wasm_exec.js", ...terminalFonts.map((font) => font.file)]) {
      const bytes = await readFile("public/" + file);
      sshAssets[file] = createHash("sha256").update(bytes).digest("hex").slice(0, 20);
      sources.set(file, bytes);
    }
  }
  const ssrNoExternal = command === "build" ? true : REACT_ROUTER_SSR_NO_EXTERNAL;

  return {
    // Relative imports let one build run under any configured path.
    base: command === "build" ? "./" : undefined,
    plugins: [
      headplaneDevServer({
        entry: DEV_ENTRY,
        publicDir: new URL("./public", import.meta.url).pathname,
      }),
      {
        name: "headplane:compress-ssh",
        apply: "build",
        generateBundle() {
          if (this.environment.name !== "client") return;
          for (const [file, bytes] of sources) {
            this.emitFile({
              type: "asset",
              fileName: file + "." + sshAssets[file] + ".gz",
              source: gzipSync(bytes),
            });
          }
        },
      },
      reactRouter(),
      tailwindcss(),
      cn({
        content: ["app/**/*.{ts,tsx}"],
        css: "app/tailwind.css",
        out: "app/utils/cn-tables.ts",
      }),
    ],
    server: {
      host: "0.0.0.0",
      port: 3000,
    },
    resolve: {
      tsconfigPaths: true,
    },
    build: {
      target: "baseline-widely-available",
      sourcemap: true,
    },
    environments: {
      client: {
        build: {
          rollupOptions:
            command === "build"
              ? {
                  // Exclude WASM from the client since it fetches from the server
                  external: [/\.wasm(\?url)?$/],
                }
              : undefined,
        },
      },
      ssr: {
        resolve: {
          noExternal: ssrNoExternal,
        },
        build: {
          rollupOptions:
            command === "build"
              ? {
                  // Override the SSR build entry so React Router emits the
                  // production bootstrap (`app/server/main.ts`) as
                  // `build/server/index.js`. It transitively imports the
                  // SSR entry, which pulls in the React Router server build
                  // via the virtual module `virtual:react-router/server-build`.
                  input: PROD_ENTRY,
                  external: [],
                }
              : undefined,
        },
      },
    },
    ssr: {
      noExternal: ssrNoExternal,
    },
    define: {
      __SSH_ASSETS__: JSON.stringify(sshAssets),
      __VERSION__: JSON.stringify(isNext ? `${VERSION}-next` : VERSION),
    },
  };
});
