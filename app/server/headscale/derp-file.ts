import { createHash, randomUUID } from "node:crypto";
import { constants, access, lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { Document, parseDocument } from "yaml";

import { ActionError } from "~/server/web/actions";

// Only append a new region file in the mounted config directory. Never use a
// browser-supplied path or edit an operator's existing map or ACL.
export interface FileConfig {
  path?: string;
  access: "rw" | "ro" | "no";
  document?: Document;
  config: unknown;
  writeQueue: Promise<void>;
}
export function filePolicy(config: FileConfig) {
  const mode = config.document?.getIn(["policy", "mode"]);
  return mode === "file" || (mode === undefined && !config.document?.has("policy"));
}
export async function fileRevision(config: FileConfig, remoteDir?: string) {
  if (config.access !== "rw" || !config.path || !config.document || !filePolicy(config))
    return null;
  const dir = remoteDir ?? dirname(config.path);
  if (!isAbsolute(dir)) return null;
  try {
    await access(dirname(config.path), constants.W_OK);
    const info = await lstat(config.path);
    if (!info.isFile() || info.nlink !== 1) return null;
    const text = await readFile(config.path, "utf8");
    const doc = parseDocument(text);
    const contents = doc.toJSON();
    const paths = contents?.derp?.paths ?? [];
    if (
      doc.errors.length ||
      !isDeepStrictEqual(contents, config.config) ||
      (contents?.derp !== undefined &&
        (!contents.derp || typeof contents.derp !== "object" || Array.isArray(contents.derp))) ||
      !Array.isArray(paths) ||
      !paths.every((p) => typeof p === "string")
    )
      return null;
    return {
      text,
      info,
      doc,
      dir,
      paths: paths as string[],
      revision: createHash("sha256").update(dir).update("\0").update(text).digest("hex"),
    };
  } catch {
    return null;
  }
}

// Preserve owner and mode. Compare the source again before each atomic replace,
// including rollback, so a concurrent edit isn't silently overwritten.
async function replace(
  path: string,
  info: { uid: number; gid: number; mode: number },
  before: string,
  after: string,
) {
  const tmp = path + "." + randomUUID() + ".tmp";
  const f = await open(tmp, "wx", 0o600);
  try {
    await f.writeFile(after);
    const created = await f.stat();
    if (created.uid !== info.uid || created.gid !== info.gid) await f.chown(info.uid, info.gid);
    await f.chmod(info.mode & 0o777);
    await f.sync();
    if ((await readFile(path, "utf8")) !== before)
      throw new ActionError("Configuration changed. Refresh before publishing.", 409);
    await rename(tmp, path);
  } finally {
    await f.close();
    await unlink(tmp).catch(() => undefined);
  }
}

export interface FileAddition {
  region: number;
  yaml: string;
  revision: string;
  remoteDir?: string;
  restart: () => Promise<boolean>;
  visible: () => Promise<boolean>;
}
export const OFFICIAL_DERP_URL = "https://controlplane.tailscale.com/derpmap/default";

export function isOfficialDerpUrl(raw: string) {
  try {
    const parsed = new URL(raw.trim());
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === "controlplane.tailscale.com" &&
      (parsed.port === "" || parsed.port === "443") &&
      parsed.pathname === "/derpmap/default" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

export type OfficialDerpReason = "unmounted" | "readonly" | "changed" | "malformed";

export interface OfficialDerpState {
  enabled: boolean | null;
  customUrls: number;
  hasPaths: boolean;
  hasEmbedded: boolean;
  writable: boolean;
  revision: string | null;
  reason: OfficialDerpReason | null;
}

export interface OfficialSourceUpdate {
  enabled: boolean;
  revision: string;
  hasPolicyRegions: boolean;
  restart?: () => Promise<boolean>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function inspectDerpConfig(contents: unknown) {
  if (contents !== undefined && contents !== null && !isPlainObject(contents)) return null;
  const derp = contents?.derp;
  if (derp !== undefined && derp !== null && !isPlainObject(derp)) return null;
  const rawUrls = derp?.urls;
  let urls: string[];
  if (rawUrls === undefined || rawUrls === null) {
    urls = [OFFICIAL_DERP_URL];
  } else if (Array.isArray(rawUrls) && rawUrls.every((u): u is string => typeof u === "string")) {
    urls = rawUrls;
  } else {
    return null;
  }
  const rawPaths = derp?.paths;
  const hasPaths =
    Array.isArray(rawPaths) &&
    rawPaths.some((entry) => typeof entry === "string" && entry.trim().length > 0);
  const server = derp?.server;
  const hasEmbedded =
    isPlainObject(server) &&
    (server.enabled === true || server.enabled === "true") &&
    server.add_region_to_map !== false &&
    server.add_region_to_map !== "false";
  return {
    enabled: urls.some(isOfficialDerpUrl),
    customUrls: urls.filter((u) => !isOfficialDerpUrl(u)),
    hasPaths,
    hasEmbedded,
  };
}

async function writeDirect(path: string, before: string, after: string) {
  if ((await readFile(path, "utf8")) !== before)
    throw new ActionError("Configuration changed. Refresh before updating.", 409);
  const f = await open(path, "r+");
  try {
    await f.truncate(0);
    await f.writeFile(after);
    await f.sync();
  } finally {
    await f.close();
  }
}

async function writeConfigText(
  path: string,
  info: { uid: number; gid: number; mode: number },
  before: string,
  after: string,
  dirWritable: boolean,
) {
  if (dirWritable) {
    try {
      await replace(path, info, before, after);
      return;
    } catch (error) {
      if (error instanceof ActionError) throw error;
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "EBUSY" && code !== "EXDEV") throw error;
    }
  }
  await writeDirect(path, before, after);
}

async function readOfficialSource(config: FileConfig) {
  if (config.access === "no" || !config.path || !config.document) {
    return {
      state: {
        enabled: null,
        customUrls: 0,
        hasPaths: false,
        hasEmbedded: false,
        writable: false,
        revision: null,
        reason: "unmounted" as const,
      },
      editable: null,
    };
  }
  const memory = inspectDerpConfig(config.config);
  if (config.access !== "rw") {
    return {
      state: memory
        ? {
            enabled: memory.enabled,
            customUrls: memory.customUrls.length,
            hasPaths: memory.hasPaths,
            hasEmbedded: memory.hasEmbedded,
            writable: false,
            revision: null,
            reason: "readonly" as const,
          }
        : {
            enabled: null,
            customUrls: 0,
            hasPaths: false,
            hasEmbedded: false,
            writable: false,
            revision: null,
            reason: "malformed" as const,
          },
      editable: null,
    };
  }
  try {
    const info = await lstat(config.path);
    if (!info.isFile() || info.nlink !== 1) {
      return {
        state: {
          enabled: memory?.enabled ?? null,
          customUrls: memory?.customUrls.length ?? 0,
          hasPaths: memory?.hasPaths ?? false,
          hasEmbedded: memory?.hasEmbedded ?? false,
          writable: false,
          revision: null,
          reason: "readonly" as const,
        },
        editable: null,
      };
    }
    const text = await readFile(config.path, "utf8");
    const doc = parseDocument(text);
    const contents = doc.toJSON();
    if (doc.errors.length || !isDeepStrictEqual(contents, config.config)) {
      return {
        state: {
          enabled: memory?.enabled ?? null,
          customUrls: memory?.customUrls.length ?? 0,
          hasPaths: memory?.hasPaths ?? false,
          hasEmbedded: memory?.hasEmbedded ?? false,
          writable: false,
          revision: null,
          reason: "changed" as const,
        },
        editable: null,
      };
    }
    const inspected = inspectDerpConfig(contents);
    if (!inspected) {
      return {
        state: {
          enabled: null,
          customUrls: 0,
          hasPaths: false,
          hasEmbedded: false,
          writable: false,
          revision: null,
          reason: "malformed" as const,
        },
        editable: null,
      };
    }
    const dirWritable = await access(dirname(config.path), constants.W_OK).then(
      () => true,
      () => false,
    );
    const fileWritable =
      dirWritable ||
      (await access(config.path, constants.W_OK).then(
        () => true,
        () => false,
      ));
    if (!fileWritable) {
      return {
        state: {
          enabled: inspected.enabled,
          customUrls: inspected.customUrls.length,
          hasPaths: inspected.hasPaths,
          hasEmbedded: inspected.hasEmbedded,
          writable: false,
          revision: null,
          reason: "readonly" as const,
        },
        editable: null,
      };
    }
    const revision = createHash("sha256").update("official-derp\0").update(text).digest("hex");
    return {
      state: {
        enabled: inspected.enabled,
        customUrls: inspected.customUrls.length,
        hasPaths: inspected.hasPaths,
        hasEmbedded: inspected.hasEmbedded,
        writable: true,
        revision,
        reason: null,
      },
      editable: {
        text,
        info,
        doc,
        dirWritable,
        revision,
        ...inspected,
      },
    };
  } catch {
    return {
      state: {
        enabled: memory?.enabled ?? null,
        customUrls: memory?.customUrls.length ?? 0,
        hasPaths: memory?.hasPaths ?? false,
        hasEmbedded: memory?.hasEmbedded ?? false,
        writable: false,
        revision: null,
        reason: "readonly" as const,
      },
      editable: null,
    };
  }
}

export async function officialDerpState(config: FileConfig): Promise<OfficialDerpState> {
  return (await readOfficialSource(config)).state;
}

export async function setOfficialDerpSource(
  config: FileConfig,
  input: OfficialSourceUpdate,
): Promise<{ restarted: boolean }> {
  const write = config.writeQueue.then(async () => {
    const { editable } = await readOfficialSource(config);
    const path = config.path;
    if (!editable || !path || editable.revision !== input.revision)
      throw new ActionError("Configuration changed. Refresh before updating.", 409);
    if (editable.enabled === input.enabled) throw new ActionError("No changes to save.", 400);
    if (
      !input.enabled &&
      !editable.hasEmbedded &&
      !editable.hasPaths &&
      editable.customUrls.length === 0 &&
      !input.hasPolicyRegions
    ) {
      throw new ActionError(
        "Configure at least one custom or embedded DERP region before disabling the official source, or Headscale cannot start.",
        400,
      );
    }
    const { text, info, doc, dirWritable, customUrls } = editable;
    const nextUrls = input.enabled ? [OFFICIAL_DERP_URL, ...customUrls] : [...customUrls];
    const currentJson = doc.toJSON();
    const expected = isPlainObject(currentJson) ? { ...currentJson } : {};
    const existingDerp = isPlainObject(expected.derp) ? expected.derp : {};
    expected.derp = { ...existingDerp, urls: nextUrls };
    let next: string;
    try {
      if (!isPlainObject(currentJson)) {
        const fresh = new Document({ derp: { urls: nextUrls } });
        fresh.commentBefore = doc.commentBefore;
        fresh.comment = doc.comment;
        next = fresh.toString();
      } else {
        if (doc.get("derp") === null) {
          doc.set("derp", { urls: nextUrls });
        } else {
          doc.setIn(["derp", "urls"], nextUrls);
        }
        next = doc.toString();
      }
    } catch {
      throw new ActionError("Unable to update derp.urls safely.", 409);
    }
    const parsed = parseDocument(next);
    if (parsed.errors.length || !isDeepStrictEqual(parsed.toJSON(), expected))
      throw new ActionError("Unable to preserve the existing configuration.", 409);
    try {
      await writeConfigText(path, info, text, next, dirWritable);
    } catch (error) {
      if (error instanceof ActionError) throw error;
      throw new ActionError(
        "Could not save derp.urls. Check write permissions on the Headscale configuration.",
        500,
      );
    }
    if (!input.restart) {
      config.document = parsed;
      config.config = parsed.toJSON();
      return { restarted: false };
    }
    const healthy = await input.restart().catch(() => false);
    if (healthy) {
      config.document = parsed;
      config.config = parsed.toJSON();
      return { restarted: true };
    }
    try {
      await writeConfigText(path, info, next, text, dirWritable);
    } catch {
      config.access = "ro";
      throw new ActionError(
        "Automatic rollback failed. Check derp.urls and restart Headplane after recovery.",
        502,
      );
    }
    const restored = await input.restart().catch(() => false);
    if (!restored)
      throw new ActionError(
        "Configuration restored. Headscale health is unknown. Check the service logs.",
        502,
      );
    throw new ActionError(
      "Headscale did not become healthy after updating derp.urls. Restored the previous configuration. Check that at least one custom DERP region is valid.",
      502,
    );
  });
  config.writeQueue = write.then(
    () => undefined,
    () => undefined,
  );
  return write;
}

export async function addRegionFile(config: FileConfig, input: FileAddition) {
  // Share the DNS/OIDC write queue through restart and recovery.
  const write = config.writeQueue.then(async () => {
    const current = await fileRevision(config, input.remoteDir);
    const path = config.path;
    if (!current || !path || current.revision !== input.revision)
      throw new ActionError("Configuration changed. Refresh before publishing.", 409);
    const { text, info, doc, paths, dir } = current;
    const name = "headplane-derp-" + input.region + ".yaml";
    const local = join(dirname(path), name);
    const remote = join(dir, name);
    if (paths.includes(remote))
      throw new ActionError("Region file already configured. Check derp.paths.", 409);
    const expected = doc.toJSON();
    expected.derp = { ...expected.derp, paths: [...paths, remote] };
    try {
      doc.setIn(["derp", "paths"], [...paths, remote]);
    } catch {
      throw new ActionError("Unable to update derp.paths safely.", 409);
    }
    const next = doc.toString();
    const parsed = parseDocument(next);
    if (parsed.errors.length || !isDeepStrictEqual(parsed.toJSON(), expected))
      throw new ActionError("Unable to preserve the existing configuration.", 409);
    const file = await open(local, "wx", 0o644).catch(() => {
      throw new ActionError(
        "Cannot create the region file. Check for an existing file or read-only directory.",
        409,
      );
    });
    try {
      try {
        await file.writeFile(input.yaml);
        await file.sync();
      } finally {
        await file.close();
      }
      await replace(path, info, text, next);
    } catch (error) {
      if ((await readFile(local, "utf8").catch(() => null)) === input.yaml)
        await unlink(local).catch(() => undefined);
      if (error instanceof ActionError) throw error;
      throw new ActionError(
        "Could not save derp.paths. Mount the whole configuration directory with write access.",
        500,
      );
    }
    const healthy = await input.restart().catch(() => false);
    if (healthy && (await input.visible().catch(() => false))) {
      config.document = parsed;
      config.config = parsed.toJSON();
      return;
    }
    try {
      await replace(path, info, next, text);
    } catch {
      config.access = "ro";
      throw new ActionError(
        "Automatic rollback failed. Check derp.paths and restart Headplane after recovery.",
        502,
      );
    }
    const restored = await input.restart().catch(() => false);
    if (!restored)
      throw new ActionError(
        "Configuration restored. Headscale health is unknown. Check the service logs.",
        502,
      );
    if ((await readFile(local, "utf8").catch(() => null)) === input.yaml)
      await unlink(local).catch(() => undefined);
    throw new ActionError(
      "Region was not confirmed. Restored the previous configuration. Check shared mounts and Headscale logs.",
      502,
    );
  });
  config.writeQueue = write.catch(() => undefined);
  await write;
}
