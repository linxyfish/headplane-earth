// Run from the Headplane checkout. Optional preset values are public in the exported HTML.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import tailwind from "@tailwindcss/vite";
import { build } from "vite";

const [output, url = "", hostname = "", wan = "", proxyIp = ""] = process.argv.slice(2);
if (!output)
  throw new Error(
    "Supply an output directory, then optionally Headscale URL, relay hostname, WAN and proxy IPv4",
  );
const initial = {
  hostname,
  wan,
  proxyIp,
  protocol: proxyIp ? "http" : "https",
  port: "443",
  proxyPort: "8443",
  stunPort: "3478",
  region: "900",
  offline: true,
};
const entry = path.resolve("app/mikrotik-tool.tsx");
const source = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { SetupForm } from '~/routes/settings/auth-keys/dialogs/mikrotik-setup';
import { LocaleContext } from '~/utils/i18n';
import '~/tailwind.css';
const router = createMemoryRouter([{id:'layout/app', path:'/', element:<SetupForm fixedMode="derp" authKey={null} url={${JSON.stringify(url)}} initial={${JSON.stringify(initial)}}/>}]);
createRoot(document.getElementById('root')).render(<LocaleContext.Provider value="zh-CN"><RouterProvider router={router}/></LocaleContext.Provider>);`;
const result = await build({
  configFile: false,
  plugins: [
    tailwind(),
    {
      name: "mikrotik-tool",
      resolveId(id) {
        if (id === entry) return entry;
      },
      load(id) {
        if (id === entry) return source;
      },
    },
  ],
  define: { "process.env.NODE_ENV": '"production"' },
  resolve: { alias: { "~": path.resolve("app") } },
  build: { write: false, lib: { entry, name: "MikroTikTool", formats: ["iife"] } },
});
const files = [result].flat().flatMap((build) => build.output);
const js = files.find((file) => file.type === "chunk").code;
const css = files.find((file) => file.fileName.endsWith(".css")).source;
await mkdir(output, { recursive: true });
await writeFile(
  path.join(output, "derp.html"),
  `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:">
<title>MikroTik DERP 脚本定制</title><style>${css}
body{background:var(--hp-subtle);padding:clamp(12px,3vw,40px) 12px}main{max-width:640px;margin:auto;border-radius:18px;background:var(--hp-surface);padding:clamp(16px,4vw,34px);border:1px solid var(--hp-line)}header{border-bottom:1px solid var(--hp-line);padding-bottom:20px;margin-bottom:18px}header small{letter-spacing:.09em;font-weight:600;color:var(--hp-accent)}h1{font-size:23px;font-weight:650;margin:8px 0}header p{font-size:14px;line-height:1.65;color:var(--hp-muted)}
</style></head><body><main><header><small>ROUTEROS 7.24+　 /　 DERPER v1.102.5</small><h1>MikroTik DERP 脚本定制</h1><p>离线生成新装脚本与区域 YAML。已有 hp-derper 的路由器请保留原容器和数据，避免重复导入。公网始终使用 HTTPS。</p></header><div id="root"></div></main><script>${js.replaceAll("</script", "<\\/script")}</script></body></html>`,
);
