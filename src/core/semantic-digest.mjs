import crypto from "node:crypto";

export function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function semanticDigest(value) {
  return sha256(canonicalJson(value));
}
