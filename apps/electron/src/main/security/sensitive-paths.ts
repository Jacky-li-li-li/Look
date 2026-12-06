import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getLookDir } from "@look/shared/look-storage";

/**
 * Collapse firmlinks / intermediate symlinks so lexical and realpath forms of
 * the same directory compare equal (e.g. macOS `/var` vs `/private/var`).
 * Existing paths use realpath; missing paths realpath the nearest ancestor and
 * rejoin the remainder so not-yet-created targets still canonicalize.
 */
export function canonicalizePath(input: string): string {
	const resolved = path.resolve(input);
	try {
		return fs.realpathSync(resolved);
	} catch {
		const parts: string[] = [];
		let ancestor = resolved;
		while (true) {
			parts.unshift(path.basename(ancestor));
			const parent = path.dirname(ancestor);
			if (parent === ancestor) {
				return resolved;
			}
			try {
				return path.join(fs.realpathSync(parent), ...parts);
			} catch {
				ancestor = parent;
			}
		}
	}
}

function resolveHomeDir(): string {
	const home = os.homedir() || process.env.HOME || process.env.USERPROFILE || "";
	return home ? canonicalizePath(home) : "";
}

function samePath(a: string, b: string): boolean {
	return canonicalizePath(a) === canonicalizePath(b);
}

/** Whether `resolved` is the user home directory itself (not a child of it). */
export function isHomeDirectory(resolved: string): boolean {
	const home = resolveHomeDir();
	return Boolean(home) && samePath(resolved, home);
}

/** macOS ~/Library dirs the renderer must not write into. */
const LIBRARY_BLOCKED_SEGMENTS = [
	"LaunchAgents",
	"LaunchDaemons",
	"Preferences",
	"Keychains",
	"Application Support",
	"Containers",
	"Group Containers",
	"Caches",
	"WebKit",
];

/** Both sides must already be canonical (realpath / canonicalizePath). */
function isInside(root: string, resolved: string): boolean {
	if (resolved === root) return true;
	const rel = path.relative(root, resolved);
	return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Whether a resolved absolute path hits a sensitive area (read and write).
 * Lexical and realpath forms are equivalent: both sides are canonicalized so
 * macOS `/var` vs `/private/var` (and any symlink prefix) cannot bypass the
 * home / LOOK_HOME / Library checks.
 */
export function isSensitivePath(input: string): boolean {
	const home = resolveHomeDir();
	if (!home) return false;

	const resolved = canonicalizePath(input);
	const lookDirRaw = getLookDir();
	const lookDir = lookDirRaw ? canonicalizePath(lookDirRaw) : "";

	if (lookDir && isInside(lookDir, resolved)) {
		const relLook = path.relative(lookDir, resolved);
		const first = relLook.split(path.sep)[0] ?? "";
		return first !== "shared";
	}

	if (isInside(home, resolved)) {
		const rel = path.relative(home, resolved);
		const first = rel.split(path.sep)[0] ?? "";
		if (first.startsWith(".")) return true;
	}

	if (process.platform === "darwin") {
		const libraryDir = path.join(home, "Library");
		if (isInside(libraryDir, resolved)) {
			const relLib = path.relative(libraryDir, resolved);
			const first = relLib.split(path.sep)[0] ?? "";
			if (LIBRARY_BLOCKED_SEGMENTS.includes(first)) return true;
		}
	}

	return false;
}

/**
 * Walk a directory and report whether any descendant (lexical path or
 * realpath) is sensitive or is the home directory itself. Used by
 * shared:import so copying a parent tree cannot smuggle ~/.ssh (or a
 * symlink to a sensitive path) into shared/. The starting directory is
 * not re-checked; callers must already have rejected a sensitive or
 * home-root source.
 *
 * Dangling symlinks are not skipped: the link target is resolved and checked
 * the same way as a live realpath.
 */
export async function containsSensitiveImportPath(dir: string): Promise<boolean> {
	const home = resolveHomeDir();
	const visited = new Set<string>();

	const forbidden = (candidate: string): boolean =>
		isSensitivePath(candidate) || (Boolean(home) && samePath(candidate, home));

	const walk = async (current: string): Promise<boolean> => {
		let realCurrent = current;
		try {
			realCurrent = await fs.promises.realpath(current);
		} catch {
			return false;
		}
		if (visited.has(realCurrent)) return false;
		visited.add(realCurrent);

		let entries: fs.Dirent[];
		try {
			entries = await fs.promises.readdir(current, { withFileTypes: true });
		} catch {
			return false;
		}

		for (const entry of entries) {
			const full = path.join(current, entry.name);
			if (forbidden(full)) return true;
			let real = full;
			try {
				real = await fs.promises.realpath(full);
			} catch {
				// Dangling / unreadable symlink: still inspect the link target.
				if (entry.isSymbolicLink()) {
					try {
						const linkTarget = await fs.promises.readlink(full);
						const resolvedTarget = path.resolve(path.dirname(full), linkTarget);
						if (forbidden(resolvedTarget)) return true;
					} catch {
						// ignore unreadable link
					}
				}
				continue;
			}
			if (forbidden(real)) return true;
			const targetStat = await fs.promises.stat(real).catch(() => null);
			if (targetStat?.isDirectory() && (await walk(real))) return true;
		}
		return false;
	};

	return walk(dir);
}
