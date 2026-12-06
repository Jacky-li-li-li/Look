import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getLookDir } from "@look/shared/look-storage";

function resolveHomeDir(): string {
	return os.homedir() || process.env.HOME || process.env.USERPROFILE || "";
}

function samePath(a: string, b: string): boolean {
	return path.resolve(a) === path.resolve(b);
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

function isInside(root: string, resolved: string): boolean {
	if (resolved === root) return true;
	const rel = path.relative(root, resolved);
	return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Whether a resolved absolute path hits a sensitive area (read and write).
 * `resolved` should be the path.resolve() lexical form; for existing paths
 * callers may pass the realpath result to re-check symlink escapes.
 */
export function isSensitivePath(resolved: string): boolean {
	const home = os.homedir();
	if (!home) return false;

	const lookDir = getLookDir();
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
