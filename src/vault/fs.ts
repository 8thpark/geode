// Integration test helper: a node:fs backed stand in for Obsidian's Vault and DataAdapter, so the
// real adapter code can run against a real filesystem. Not shipped, nothing in the bundle imports
// it.
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DataAdapter, TFile, Vault } from "obsidian";
import { normalizePath } from "./vault.ts";

// nodeVault returns a Vault and DataAdapter both backed by the same temp directory root. Only the
// subset of methods obsidian.ts actually calls is implemented, then cast to the full Obsidian
// interfaces, which is all the real code touches.
export function nodeVault(root: string): { vault: Vault; adapter: DataAdapter } {
  const adapter = {
    exists: async (path: string): Promise<boolean> => {
      try {
        await stat(abs(root, path));
        return true;
      } catch {
        return false;
      }
    },
    mkdir: async (path: string): Promise<void> => {
      await mkdir(abs(root, path), { recursive: true });
    },
    list: async (path: string): Promise<{ files: string[]; folders: string[] }> => {
      const entries = await readdir(abs(root, path), { withFileTypes: true });
      const files: string[] = [];
      const folders: string[] = [];
      for (const entry of entries) {
        if (entry.isDirectory()) {
          folders.push(`${path}/${entry.name}`);
        } else {
          files.push(`${path}/${entry.name}`);
        }
      }
      return { files, folders };
    },
    rmdir: async (path: string): Promise<void> => {
      await rmdir(abs(root, path));
    },
    writeBinary: async (path: string, data: ArrayBuffer): Promise<void> => {
      await writeFile(abs(root, path), Buffer.from(data));
    },
    remove: async (path: string): Promise<void> => {
      await rm(abs(root, path));
    },
    trashSystem: async (): Promise<boolean> => {
      // A temp-dir harness has no desktop trash, exactly like a headless CI host; returning false
      // drives the same trashLocal fallback the real adapter takes there.
      return false;
    },
    trashLocal: async (path: string): Promise<void> => {
      const dest = `.trash/${path}`;
      await mkdir(dirname(abs(root, dest)), { recursive: true });
      await rename(abs(root, path), abs(root, dest));
    },
    rename: async (path: string, newPath: string): Promise<void> => {
      await rename(abs(root, path), abs(root, newPath));
    },
    read: async (path: string): Promise<string> => {
      return readFile(abs(root, path), "utf8");
    },
    write: async (path: string, data: string): Promise<void> => {
      await writeFile(abs(root, path), data);
    },
  } as unknown as DataAdapter;

  const vault = {
    getFiles: (): TFile[] => {
      return walk(root).map((path) => {
        const s = statSync(abs(root, path));
        return { path, stat: { size: s.size, mtime: s.mtimeMs } } as unknown as TFile;
      });
    },
    getFileByPath: (path: string): TFile | null => {
      if (!existsSync(abs(root, path))) {
        return null;
      }
      const s = statSync(abs(root, path));
      return { path, stat: { size: s.size, mtime: s.mtimeMs } } as unknown as TFile;
    },
    readBinary: async (file: TFile): Promise<ArrayBuffer> => {
      const buf = await readFile(abs(root, file.path));
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    },
  } as unknown as Vault;

  return { vault, adapter };
}

// abs joins a vault relative, forward slash path onto the temp root as a real OS path.
function abs(root: string, path: string): string {
  return join(root, ...path.split("/"));
}

// walk returns every file (not directory) under the root as vault relative, forward slash paths,
// excluding dot prefixed entries (.obsidian, staged .geode-tmp writes), mirroring how Obsidian's
// Vault.getFiles() never indexes hidden files.
function walk(root: string, dir = ""): string[] {
  let here = root;
  if (dir !== "") {
    here = abs(root, dir);
  }
  const out: string[] = [];
  for (const entry of readdirSync(here, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    let rel = entry.name;
    if (dir !== "") {
      rel = `${dir}/${entry.name}`;
    }
    if (entry.isDirectory()) {
      out.push(...walk(root, rel));
      continue;
    }
    out.push(normalizePath(rel));
  }

  return out;
}
