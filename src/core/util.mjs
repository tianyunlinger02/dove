// Small helpers several modules share.

export function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function sameKeys(value, keys) {
  return plainObject(value) && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}

/** The first `limit` characters, with an ellipsis when cut; "" for nothing. */
export function clip(text, limit) {
  if (text == null) return "";
  const characters = Array.from(String(text));
  return characters.length > limit ? `${characters.slice(0, limit).join("")}…` : characters.join("");
}

export function lstatOrNull(fsOps, targetPath) {
  try {
    return fsOps.lstatSync(targetPath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

const CHUNK_BYTES = 8192;

// Read only the needed head or tail window through Node's descriptor API.
function readBytes(file, stat, fsOps, maxBytes, tail) {
  const size = stat.size;
  const length = Math.min(size, maxBytes);
  const start = tail ? size - length : 0;
  const bytes = Buffer.alloc(length);
  const fd = fsOps.openSync(file, "r");
  try {
    let count = 0;
    while (count < length) {
      const read = fsOps.readSync(fd, bytes, count, Math.min(CHUNK_BYTES, length - count), start + count);
      if (!read) break;
      count += read;
    }
    return bytes.subarray(0, count);
  } finally {
    fsOps.closeSync(fd);
  }
}

/**
 * A research record (following links, as after moving a folder to another
 * disk): { text, truncated, mtime, birthtime }, or null when it cannot be read.
 * Keeps the first `maxBytes`, or with `tail` the last ones (for appended notes).
 */
export function readRecord(file, fsOps, maxBytes = 64 * 1024, tail = false) {
  try {
    const stat = fsOps.statSync(file);
    if (!stat.isFile()) return null;
    let window = readBytes(file, stat, fsOps, maxBytes, tail);
    const truncated = stat.size > window.length;
    if (tail && truncated) {
      let start = 0;
      while (start < window.length && (window[start] & 0xc0) === 0x80) start += 1;
      window = window.subarray(start);
    }
    const birth = stat.birthtimeMs > 0 ? stat.birthtimeMs : null;
    return { text: new TextDecoder("utf-8").decode(window, { stream: truncated && !tail }), truncated, mtime: stat.mtimeMs ?? null, birthtime: birth };
  } catch {
    return null;
  }
}

/** A whole record's text, or null. */
export function readRecordText(file, fsOps) {
  return readRecord(file, fsOps, Infinity)?.text ?? null;
}
