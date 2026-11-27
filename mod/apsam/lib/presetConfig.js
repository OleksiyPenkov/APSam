import { isDefaultPreset } from './paths.js';

const PRESETS_KEY = 'modelPresets';
const ROLES_KEY = 'modelRoles';
const THINKING_KEY = 'defaultThinkingLevel';
const YAML_SYMBOLS = '{}[]&*!|>\'"%@`,?';
const RESERVED_WORDS = ['null', 'true', 'false', '~', 'yes', 'no'];
const CRLF = '\r\n';

class YamlError extends Error {}

function splitLines(text) {
  return String(text ?? '').split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

function leading(line) {
  return /^[ \t]*/.exec(line)[0];
}

function isBlank(line) {
  return line.trim() === '';
}

function isComment(line) {
  return line.trimStart().startsWith('#');
}

function readQuoted(text, lineNo) {
  const quote = text[0];
  let value = '';
  let i = 1;
  while (i < text.length) {
    const ch = text[i];
    if (quote === "'" && ch === "'") {
      if (text[i + 1] === "'") {
        value += "'";
        i += 2;
        continue;
      }
      return { value, rest: text.slice(i + 1) };
    }
    if (quote === '"' && ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1];
      value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
      i += 2;
      continue;
    }
    if (quote === '"' && ch === '"') return { value, rest: text.slice(i + 1) };
    value += ch;
    i += 1;
  }
  throw new YamlError(`Line ${lineNo}: unclosed quote`);
}

function parseScalar(raw, lineNo) {
  const text = raw.trim();
  if (text === '') return { value: '', flowEmpty: false };
  if (text[0] === "'" || text[0] === '"') {
    const { value, rest } = readQuoted(text, lineNo);
    const tail = rest.trim();
    if (tail !== '' && !tail.startsWith('#')) throw new YamlError(`Line ${lineNo}: text after a quoted value`);
    return { value, flowEmpty: false };
  }
  if (text.startsWith('#')) return { value: '', flowEmpty: false };
  const cut = text.indexOf(' #');
  const value = (cut >= 0 ? text.slice(0, cut) : text).trimEnd();
  if (value === '{}') return { value: '', flowEmpty: true };
  if (YAML_SYMBOLS.includes(value[0])) throw new YamlError(`Line ${lineNo}: unsupported YAML value "${value}"`);
  return { value, flowEmpty: false };
}

function splitKeyValue(text, lineNo) {
  if (text.startsWith('-')) throw new YamlError(`Line ${lineNo}: a list item is not allowed here`);
  if (text[0] === "'" || text[0] === '"') {
    const { value, rest } = readQuoted(text, lineNo);
    if (!rest.startsWith(':')) throw new YamlError(`Line ${lineNo}: expected ":" after the key`);
    return { key: value, raw: rest.slice(1) };
  }
  const match = /:(?= |$)/.exec(text);
  if (!match || match.index === 0) throw new YamlError(`Line ${lineNo}: expected "key: value"`);
  return { key: text.slice(0, match.index).trim(), raw: text.slice(match.index + 1) };
}

function tryKey(line, lineNo) {
  try {
    return splitKeyValue(line, lineNo);
  } catch {
    return null;
  }
}

function findTopKey(lines, key) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isBlank(line) || isComment(line) || leading(line) !== '') continue;
    if (tryKey(line, i + 1)?.key === key) return i;
  }
  return -1;
}

function blockEnd(lines, header) {
  let last = header;
  for (let i = header + 1; i < lines.length; i++) {
    const line = lines[i];
    if (isBlank(line)) continue;
    if (leading(line) !== '') {
      last = i;
      continue;
    }
    if (line.startsWith('#')) continue;
    break;
  }
  return last;
}

function parseBlock(lines, from, to) {
  const presets = [];
  let current = null;
  let mode = 'body';
  let presetIndent = -1;
  let bodyIndent = -1;
  let roleIndent = -1;

  for (let i = from; i <= to; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    if (isBlank(line)) continue;
    const ws = leading(line);
    if (ws.includes('\t')) throw new YamlError(`Line ${lineNo}: Tab in indent`);
    const indent = ws.length;

    if (isComment(line)) {
      if (mode === 'extra' && indent > bodyIndent) current.extra.push(line.slice(bodyIndent));
      continue;
    }
    if (presetIndent === -1) presetIndent = indent;
    if (indent < presetIndent) throw new YamlError(`Line ${lineNo}: bad indent`);

    if (indent === presetIndent) {
      const { key, raw } = splitKeyValue(line.slice(indent), lineNo);
      const scalar = parseScalar(raw, lineNo);
      if (scalar.flowEmpty || scalar.value !== '') throw new YamlError(`Line ${lineNo}: preset "${key}" must be a map`);
      current = { name: key, roles: [], defaultThinking: '', extra: [], hidden: key.toLowerCase() === 'default' };
      presets.push(current);
      mode = 'body';
      continue;
    }

    if (bodyIndent === -1) bodyIndent = indent;
    if (indent < bodyIndent) throw new YamlError(`Line ${lineNo}: bad indent`);

    if (indent === bodyIndent) {
      const { key, raw } = splitKeyValue(line.slice(indent), lineNo);
      if (key === ROLES_KEY) {
        const scalar = parseScalar(raw, lineNo);
        if (!scalar.flowEmpty && scalar.value !== '') throw new YamlError(`Line ${lineNo}: ${ROLES_KEY} must be a map`);
        mode = scalar.flowEmpty ? 'body' : 'roles';
      } else if (key === THINKING_KEY) {
        current.defaultThinking = parseScalar(raw, lineNo).value;
        mode = 'body';
      } else {
        current.extra.push(line.slice(bodyIndent));
        mode = 'extra';
      }
      continue;
    }

    if (mode === 'roles') {
      if (roleIndent === -1) roleIndent = indent;
      if (indent !== roleIndent) throw new YamlError(`Line ${lineNo}: bad role indent`);
      const { key, raw } = splitKeyValue(line.slice(indent), lineNo);
      const scalar = parseScalar(raw, lineNo);
      if (scalar.flowEmpty) throw new YamlError(`Line ${lineNo}: role "${key}" has no model`);
      current.roles.push({ role: key, value: scalar.value });
    } else if (mode === 'extra') {
      current.extra.push(line.slice(bodyIndent));
    } else {
      throw new YamlError(`Line ${lineNo}: unexpected indent`);
    }
  }
  return presets;
}

export function parsePresets(configText) {
  const lines = splitLines(configText);
  const header = findTopKey(lines, PRESETS_KEY);
  if (header < 0) return { presets: [], editable: true, problem: '' };
  try {
    const scalar = parseScalar(splitKeyValue(lines[header], header + 1).raw, header + 1);
    if (scalar.flowEmpty) return { presets: [], editable: true, problem: '' };
    if (scalar.value !== '') throw new YamlError(`Line ${header + 1}: ${PRESETS_KEY} must be a map`);
    return { presets: parseBlock(lines, header + 1, blockEnd(lines, header)), editable: true, problem: '' };
  } catch (error) {
    if (!(error instanceof YamlError)) throw error;
    return { presets: [], editable: false, problem: error.message };
  }
}

export function globalRoleNames(configText) {
  const lines = splitLines(configText);
  const header = findTopKey(lines, ROLES_KEY);
  if (header < 0) return [];
  const names = [];
  let childIndent = -1;
  for (let i = header + 1; i <= blockEnd(lines, header); i++) {
    const line = lines[i];
    if (isBlank(line) || isComment(line)) continue;
    const indent = leading(line).length;
    if (childIndent === -1) childIndent = indent;
    if (indent !== childIndent) continue;
    const kv = tryKey(line.slice(indent), i + 1);
    if (kv) names.push(kv.key);
  }
  return names;
}

export function listPresets(configText) {
  const names = parsePresets(configText)
    .presets.filter((preset) => !preset.hidden && !isDefaultPreset(preset.name))
    .map((preset) => preset.name)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return ['default', ...names];
}

export function yamlScalar(value) {
  const text = String(value);
  const needsQuotes =
    text === '' ||
    text !== text.trim() ||
    text.includes(': ') ||
    text.includes(' #') ||
    text.endsWith(':') ||
    YAML_SYMBOLS.includes(text[0]) ||
    text[0] === '-' ||
    text[0] === '#' ||
    /[\r\n\t]/.test(text) ||
    RESERVED_WORDS.includes(text.toLowerCase());
  if (!needsQuotes) return text;
  const escaped = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

export function buildPresetOverlay(configText, preset) {
  if (isDefaultPreset(preset)) return '';
  const name = String(preset).trim();
  const match = parsePresets(configText).presets.find((item) => item.name === name);
  if (!match) return '';
  const out = ['modelRoles:'];
  for (const { role, value } of match.roles) out.push(`  ${yamlScalar(role)}: ${yamlScalar(value)}`);
  const own = new Set(match.roles.map(({ role }) => role.toLowerCase()));
  for (const role of globalRoleNames(configText)) {
    if (!own.has(role.toLowerCase())) out.push(`  ${yamlScalar(role)}: null`);
  }
  if (match.defaultThinking !== '') out.push(`${THINKING_KEY}: ${yamlScalar(match.defaultThinking)}`);
  out.push(...match.extra);
  return out.map((line) => line + CRLF).join('');
}
