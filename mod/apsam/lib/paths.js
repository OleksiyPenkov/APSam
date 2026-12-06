export const DEFAULT_PRESET = 'default';

export function isDefaultPreset(name) {
  const clean = String(name ?? '').trim();
  return clean === '' || clean.toLowerCase() === DEFAULT_PRESET;
}

const INVALID_CHARS = /[<>|*?"\u0000-\u001f]/;

export function normalizeFolder(input) {
  let path = String(input ?? '').trim();
  if (path.length >= 2 && path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1).trim();
  if (path === '') return null;
  path = path.replace(/\//g, '\\');
  if (INVALID_CHARS.test(path)) return null;

  const drive = /^([A-Za-z]:)(\\.*)?$/.exec(path);
  if (drive) {
    const rest = (drive[2] ?? '').replace(/\\+$/, '');
    return rest === '' ? drive[1] + '\\' : drive[1] + rest;
  }
  const unc = /^\\\\[^\\]+\\[^\\]+/.exec(path);
  if (unc) return path.replace(/\\+$/, '');
  return null;
}

export function folderName(folder) {
  const path = String(folder ?? '').replace(/[\\/]+$/, '');
  const last = path.split(/[\\/]/).pop() ?? '';
  if (/^[A-Za-z]:$/.test(path) || last === '') return path;
  return last;
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK64 = 0xffffffffffffffffn;

export function utf8Bytes(text) {
  const bytes = [];
  for (const ch of String(text)) {
    const cp = ch.codePointAt(0);
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return bytes;
}

export function fnv1a64Hex(text) {
  let hash = FNV_OFFSET;
  for (const byte of utf8Bytes(text)) hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & MASK64;
  return hash.toString(16).padStart(16, '0');
}

export function joinPath(...parts) {
  return parts
    .map((part, index) => {
      let text = String(part);
      if (index > 0) text = text.replace(/^[\\/]+/, '');
      if (index < parts.length - 1) text = text.replace(/[\\/]+$/, '');
      return text;
    })
    .filter((text) => text !== '')
    .join('\\');
}
