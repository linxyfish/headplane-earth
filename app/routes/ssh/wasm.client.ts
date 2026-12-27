export interface TailnetConfig {
  controlURL: string;
  authKey: string;
  hostname: string;
  wasmUrl: string;
  wasmHelperUrl: string;
  onPanic: (error: string) => void;
  onJoining: () => boolean;
}

// The build doesn't include Browser SSH, or a proxy doesn't serve its files.
export class MissingWasmError extends Error {}

let goHelper: Promise<void> | null = null;
let prepared: { url: string; module: Promise<WebAssembly.Module> } | undefined;

// Share the download and compilation, never the Go instance or a login.
export function prepareSSH(url: string): Promise<WebAssembly.Module> {
  if (prepared?.url === url) return prepared.module;
  const module = fetch(url).then((response) => {
    if (!response.ok) throw new MissingWasmError();
    return WebAssembly.compileStreaming(response);
  });
  prepared = { url, module };
  void module.catch(() => {
    if (prepared?.module === module) prepared = undefined;
  });
  return module;
}

function loadGoHelper(url: string): Promise<void> {
  if (typeof globalThis.Go !== "undefined") {
    return Promise.resolve();
  }

  goHelper ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.crossOrigin = "anonymous";
    // A proxy may answer with an HTML page, which loads but defines nothing.
    script.onload = () =>
      typeof globalThis.Go === "undefined" ? reject(new MissingWasmError()) : resolve();
    script.onerror = () => reject(new MissingWasmError());
    document.head.appendChild(script);
  });

  return goHelper;
}

/**
 * Boots the Tailscale WASM node and resolves once it has joined the Tailnet.
 * Rejects if the pre-auth key is refused or the Go runtime panics.
 */
export async function connectTailnet(config: TailnetConfig): Promise<IPN> {
  const [module] = await Promise.all([
    prepareSSH(config.wasmUrl),
    loadGoHelper(config.wasmHelperUrl),
  ]);
  const go = new Go();
  const instance = await WebAssembly.instantiate(module, go.importObject);
  if (!config.onJoining()) throw new DOMException("SSH cancelled", "AbortError");

  // The Go process parks on a channel forever, so returning means it died.
  go.run(instance).then(() => config.onPanic("Unexpected shutdown"));

  const ipn = newIPN({
    controlURL: config.controlURL,
    authKey: config.authKey,
    hostname: config.hostname,
  });

  let loginStarted = false;

  return new Promise((resolve, reject) => {
    ipn.run({
      notifyState: (state) => {
        if (state === "Running") resolve(ipn);

        // The backend parks at NeedsLogin until login starts. With an auth key
        // set this consumes it rather than opening an interactive flow.
        if (state === "NeedsLogin" && !loginStarted) {
          loginStarted = true;
          ipn.login();
        }
      },
      notifyNetMap: () => {},
      // Only reached when the auth key was refused and the node wants a human.
      notifyBrowseToURL: () => reject(new Error("Headscale rejected the auth key")),
      notifyPanicRecover: (error) => reject(new Error(error)),
    });
  });
}
