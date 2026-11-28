import { isDefaultPreset, DEFAULT_PRESET, folderName } from './paths.js';

const DOT = ' · ';

function presetLabel(preset) {
  return isDefaultPreset(preset) ? DEFAULT_PRESET : String(preset).trim();
}

export function ompArgv(preset, overlayPath) {
  return isDefaultPreset(preset) ? ['omp'] : ['omp', '--config', overlayPath];
}

export function agyArgv({ preset, presetDir, model, settingsFile }) {
  const argv = ['agy'];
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

function isLocalId(id) {
  return typeof id === 'string' && id !== '' && !id.includes('/');
}

export function activeSpace(spaceList, focus) {
  const list = spaceList ?? [];
  if (focus?.space) {
    const match = list.find((s) => s.id === focus.space);
    if (match) return match;
  }
  return list.find((s) => s.active) ?? null;
}

export function focusedLocalSpace(spaceList, focus) {
  const current = activeSpace(spaceList, focus);
  return current && !current.machine ? current : null;
}

export function localSpaceFolders(spaceList) {
  return (spaceList ?? []).filter((s) => !s.machine).map((s) => s.folder);
}

export function resolveLaunchTarget(target, localSpace) {
  if (target === 'tab' || target === 'right' || target === 'down') return localSpace ? target : 'space';
  return 'space';
}

export function launchCommand({ target, folder, argv, localSpace }) {
  const effective = resolveLaunchTarget(target, localSpace);
  if (effective === 'space') {
    return { command: 'space.new', args: { name: folderName(folder), folder, argv, machine: '', focus: true } };
  }
  if (effective === 'tab') {
    return { command: 'tab.new', args: { space: localSpace.id, folder, argv, focus: true } };
  }
  return { command: 'terminal.open', args: { argv, folder, place: effective } };
}

export function findNewPane(beforeIds, panes) {
  return panes.find((p) => !beforeIds.has(p.pane) && isLocalId(p.pane) && isLocalId(p.terminal)) ?? null;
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
