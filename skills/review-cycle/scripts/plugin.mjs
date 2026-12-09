import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const configDir = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
export const providers = {
  codex: {key: 'codex@openai-codex', bridge: 'codex-companion.mjs', session: 'CODEX_COMPANION_SESSION_ID'},
  grok: {key: 'grok-build@xai-grok-build', bridge: 'grok-bridge.mjs', session: 'GROK_CC_SESSION_ID'},
};
export function requireThat(condition, reason) {
  if (!condition) throw new Error(reason);
}
export const digest = value => createHash('sha256').update(value).digest('hex');
export const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export function pluginFor(provider, workspace) {
  const {key, bridge} = providers[provider];
  let enabled;
  for (const file of [path.join(configDir, 'settings.json'), ...['settings.json', 'settings.local.json'].map(
    name => path.join(workspace, '.claude', name))]) {
    if (!fs.existsSync(file)) continue;
    const value = readJson(file).enabledPlugins?.[key];
    if (value !== undefined) enabled = value;
  }
  if (enabled === false) return null;
  requireThat(enabled === true, 'plugin-enablement-unknown');
  const registry = readJson(path.join(configDir, 'plugins/installed_plugins.json'));
  const entries = registry.plugins[key];
  requireThat(Array.isArray(entries), 'installation-missing');
  for (const scope of ['local', 'project', 'user']) {
    const matches = entries.filter(entry => {
      if (entry.scope !== scope) return false;
      if (scope === 'user') return true;
      if (!entry.projectPath) return false;
      try { return fs.realpathSync(entry.projectPath) === workspace; }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    });
    if (matches.length === 0) continue;
    requireThat(matches.length === 1, 'ambiguous-installation');
    const entry = matches[0];
    const root = fs.realpathSync(entry.installPath);
    const manifest = readJson(path.join(root, '.claude-plugin/plugin.json'));
    requireThat(manifest.version && manifest.version === entry.version && manifest.name === key.split('@')[0],
      'manifest-mismatch');
    return {root, version: entry.version, entry: path.join(root, 'scripts', bridge)};
  }
  throw new Error('installation-missing');
}
export function workspaceFor(cwd, requireGit = false) {
  const result = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {encoding: 'utf8'});
  if (requireGit) requireThat(result.status === 0, 'git-workspace-required');
  return fs.realpathSync(result.status === 0 ? result.stdout.trimEnd() : cwd);
}
export function defaultNamespace(provider) {
  return path.join(configDir, 'plugins/data', providers[provider].key.replace('@', '-'));
}
