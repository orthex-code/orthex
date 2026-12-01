/**
 * "Open folder" for the live agent in the browser: reads the text files of a folder the holder picks
 * (<input webkitdirectory>) into memory. Nothing is uploaded. Dependency, VCS and build folders, binaries,
 * big files and anything past the total cap are skipped.
 */
export const MAX_FILE_BYTES = 200 * 1024;
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024;

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", ".turbo", ".cache", "coverage", "out", "target", "vendor", "__pycache__", ".venv"]);
const BINARY_EXT =
  /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|psd|svgz|mp3|mp4|mov|webm|wav|ogg|flac|zip|gz|tgz|bz2|xz|7z|rar|jar|exe|dll|so|dylib|bin|wasm|pdf|docx?|xlsx?|pptx?|woff2?|ttf|otf|eot|sqlite|db|class|o|a|pyc)$/i;

/** Whether a file (path relative to the folder, byte size, bytes kept so far) goes into the workspace. */
export function keepFile(path: string, size: number, total: number): boolean {
  const parts = path.split("/");
  if (parts.slice(0, -1).some((d) => SKIP_DIRS.has(d))) return false;
  if (BINARY_EXT.test(path)) return false;
  if (size > MAX_FILE_BYTES) return false;
  return total + size <= MAX_TOTAL_BYTES;
}

export type LoadedFolder = {
  /** The folder's own name (first segment of webkitRelativePath). */
  name: string;
  files: Record<string, string>;
  skipped: number;
  /** True when the total cap stopped the load early. */
  truncated: boolean;
};

/** Reads the picked folder's text files; paths are relative to the folder itself. */
export async function readFolder(list: ArrayLike<File>): Promise<LoadedFolder> {
  const files: Record<string, string> = {};
  let name = "";
  let total = 0;
  let skipped = 0;
  let truncated = false;
  const all = Array.from(list).sort((a, b) => a.webkitRelativePath.localeCompare(b.webkitRelativePath));
  for (const file of all) {
    const full = (file.webkitRelativePath || file.name).replace(/\\/g, "/");
    const slash = full.indexOf("/");
    if (!name) name = slash > 0 ? full.slice(0, slash) : "";
    const rel = slash > 0 ? full.slice(slash + 1) : full;
    if (!keepFile(rel, file.size, total)) {
      skipped++;
      if (total + file.size > MAX_TOTAL_BYTES && file.size <= MAX_FILE_BYTES) truncated = true;
      continue;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      // Locked or changed since it was picked (NotReadableError): skip it, keep the rest.
      skipped++;
      continue;
    }
    // A NUL near the start means binary content with a text-like name.
    if (text.slice(0, 8000).includes("\0")) {
      skipped++;
      continue;
    }
    files[rel] = text;
    total += file.size;
  }
  return { name, files, skipped, truncated };
}
