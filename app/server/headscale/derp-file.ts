import { createHash, randomUUID } from "node:crypto";
import { constants, access, lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { parseDocument, type Document } from "yaml";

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
