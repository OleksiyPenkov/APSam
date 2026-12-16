import { isDefaultPreset, DEFAULT_PRESET, folderName, normalizeFolder } from './paths.js';
import { normalizeMachine, machineKey } from './remote.js';

const DOT = ' · ';

function presetLabel(preset) {
  return isDefaultPreset(preset) ? DEFAULT_PRESET : String(preset).trim();
}

export function ompArgv(preset, overlayPath) {
  return isDefaultPreset(preset) ? ['omp'] : ['omp', '--config', overlayPath];
}

export function agyArgv({ preset, presetDir, model, settingsFile, projectId = '' }) {
  const argv = ['agy'];
  const project = String(projectId ?? '').trim();
  if (project !== '') argv.push('--project', project);
  if (!isDefaultPreset(preset)) argv.push('--add-dir', presetDir);
  const settings = String(settingsFile ?? '').trim();
  if (settings !== '') argv.push('--settings', settings);
  else if (!isDefaultPreset(model)) argv.push('--model', String(model).trim());
  return argv;
}

function agyLabel(choice, modelLabel) {
  const label = String(modelLabel ?? '').trim();
  if (label !== '') return label;
  const config = choice.agyConfig;
  return config?.mode === 'single' && !isDefaultPreset(config.model) ? String(config.model).trim() : '';
}

export function paneLabel(choice, modelLabel) {
  const base = `${choice.agent}/${presetLabel(choice.preset)}`;
  if (choice.agent !== 'agy') return base;
  const label = agyLabel(choice, modelLabel);
  return label === '' ? base : base + DOT + label;
}

export function pillText(entry, modelLabel) {
  const base = entry.agent + DOT + presetLabel(entry.preset);
  if (entry.agent !== 'agy') return base;
  const label = String(modelLabel ?? '').trim();
  return label === '' ? base : base + DOT + label;
}

export function listedPreset(presets, name) {
  const target = String(name ?? '').trim().toLowerCase();
  return presets.find((p) => p.toLowerCase() === target) ?? DEFAULT_PRESET;
}

export function isHomeFolderInput(text) {
  const raw = String(text ?? '').trim();
  return raw === '' || raw === '~';
}

export function resolveLaunchFolder(folderText, browserCurrent, homeFolder) {
  if (isHomeFolderInput(folderText)) return normalizeFolder(homeFolder) ?? '';
  return normalizeFolder(browserCurrent || folderText) ?? '';
}

function matchesMachineId(id, machine) {
  if (typeof id !== 'string' || id === '') return false;
  const m = normalizeMachine(machine);
  if (!m) return !id.includes('/');
  return id.startsWith(`${m}/`) && id.length > m.length + 1;
}

export function activeSpace(spaceList, focus) {
  const list = spaceList ?? [];
  if (focus?.space) {
    const match = list.find((s) => s.id === focus.space);
    if (match) return match;
  }
  return list.find((s) => s.active) ?? null;
}

export function focusedSpaceForMachine(spaceList, focus, machine) {
  const current = activeSpace(spaceList, focus);
  if (!current) return null;
  return machineKey(current.machine) === machineKey(machine) ? current : null;
}

export function focusedLocalSpace(spaceList, focus) {
  return focusedSpaceForMachine(spaceList, focus, null);
}

export function resolveLaunchTarget(target, matchingSpace) {
  if (target === 'tab' || target === 'right' || target === 'down') return matchingSpace ? target : 'space';
  return 'space';
}

export function launchCommand({ target, folder, argv, machine = null, localSpace = null, matchingSpace = undefined, spaceName = '' }) {
  const m = normalizeMachine(machine);
  const targetSpace = matchingSpace !== undefined ? matchingSpace : (m === null ? localSpace : null);
  const effective = resolveLaunchTarget(target, targetSpace);
  if (effective === 'space') {
    const name = String(spaceName ?? '').trim() || folderName(folder);
    return { command: 'space.new', args: { name, folder, argv, machine: m ?? '', focus: true } };
  }
  if (effective === 'tab') {
    return { command: 'tab.new', args: { space: targetSpace.id, folder, argv, focus: true } };
  }
  return { command: 'terminal.open', args: { argv, folder, place: effective } };
}

export function findNewPane(beforeIds, panes, machine = null) {
  return panes.find((p) => !beforeIds.has(p.pane) && matchesMachineId(p.pane, machine) && matchesMachineId(p.terminal, machine)) ?? null;
}

export function createLaunchLock() {
  let running = false;
  return {
    busy: () => running,
    async run(task) {
      if (running) throw new Error('Another launch is running');
      running = true;
      try {
        return await task();
      } finally {
        running = false;
      }
    },
  };
}
