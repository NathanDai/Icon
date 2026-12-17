import { spawnSync } from "node:child_process";
import {
  chmodSync, constants, copyFileSync, lstatSync, mkdtempSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const registryPath = process.env.PPG_INSTALLED_PLUGINS ??
  join(homedir(), ".claude", "plugins", "installed_plugins.json");
const patchDir = resolve(process.env.PPG_PATCH_DIR ??
  fileURLToPath(new URL("../patches/", import.meta.url)));
const manifestPath = join(patchDir, "manifest.json");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

function parseArgs(args) {
  const command = args[0] && !args[0].startsWith("-") ? args.shift() : "check";
  const allowed = command === "check" ? ["--json"] : ["--json", "--dry-run"];
  if (!["check", "apply", "baseline"].includes(command) || args.some((arg) => !allowed.includes(arg))) {
    throw new Error("用法 node scripts/patch_guard.mjs [check|apply|baseline] [--json] [--dry-run（仅 apply 和 baseline）]");
  }
  return { command, dryRun: args.includes("--dry-run") };
}

function validBaselineVersion(version) {
  if (typeof version !== "string") return false;
  const match = /^(\d+\.\d+\.\d+)(?:-([0-9a-z.-]+))?(?:\+([0-9a-z.-]+))?$/i.exec(version);
  if (!match) return false;
  const [, core, prerelease, build] = match;
  return [core, prerelease].every((part) =>
    !part || part.split(".").every((id) => id && !/^0\d+$/.test(id))) &&
    (!build || build.split(".").every(Boolean));
}

function readManifest() {
  const original = readFileSync(manifestPath);
  const manifest = JSON.parse(original.toString("utf8"));
  const { plugins, patches } = manifest ?? {};
  if (!plugins || typeof plugins !== "object" || Array.isArray(plugins)) {
    throw new Error("manifest.json 缺少插件基线 plugins 对象");
  }
  for (const [plugin, metadata] of Object.entries(plugins)) {
    if (!validBaselineVersion(metadata?.baselineVersion)) {
      throw new Error(`${plugin} 的 baselineVersion 缺失或格式无效`);
    }
  }
  if (!Array.isArray(patches) || patches.length === 0) {
    throw new Error("manifest.json 必须包含补丁条目");
  }
  const ids = new Set();
  for (const patch of patches) {
    if (!patch || !["id", "plugin", "file", "description"].every((key) =>
      typeof patch[key] === "string" && patch[key].trim()) || ids.has(patch.id)) {
      throw new Error("补丁清单字段缺失或 ID 重复");
    }
    if (!Object.hasOwn(plugins, patch.plugin)) {
      throw new Error(`${patch.id} 引用了未声明基线的插件 ${patch.plugin}`);
    }
    if (!patch.file.startsWith("scripts/") || !patch.file.split("/").every((part) =>
      part !== "." && part !== ".." && /^[a-zA-Z0-9._-]+$/.test(part))) {
      throw new Error(`${patch.id} 的文件路径必须位于 scripts/ 内`);
    }
    const valid = patch.type === "text"
      ? [patch.before, patch.after].every((value) => typeof value === "string" && value.length) &&
        patch.before !== patch.after
      : patch.type === "diff" && typeof patch.diff === "string" &&
        /^[a-zA-Z0-9._-]+\.diff$/.test(patch.diff);
    if (!valid) throw new Error(`${patch.id} 的补丁数据无效`);
    ids.add(patch.id);
  }
  return { manifest, original };
}

function regularFile(file) {
  const stat = lstatSync(file);
  if (!stat.isFile()) throw new Error(`${file} 必须是普通文件`);
  return stat;
}

function patchProcess(target, diff, args) {
  const result = spawnSync("/usr/bin/patch", [
    "--force", "--silent", "--fuzz=0", "--get=0", "-p0", "-r", "/dev/null",
    ...args, "--", basename(target)
  ], { cwd: dirname(target), input: diff, maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (![0, 1].includes(result.status)) {
    throw new Error(`patch 执行异常（${result.signal ?? result.status}）`);
  }
  return result;
}

function matchCount(contents, anchor) {
  const index = contents.indexOf(anchor);
  if (index === -1) return 0;
  return contents.indexOf(anchor, index + 1) === -1 ? 1 : 2;
}

function classify(patch, target, contents, diff) {
  if (patch.type === "diff") {
    if (patchProcess(target, diff, ["--dry-run", "--reverse"]).status === 0) return "applied";
    return patchProcess(target, diff, ["--dry-run"]).status === 0 ? "missing" : "drift";
  }
  const before = matchCount(contents, patch.before);
  const after = matchCount(contents, patch.after);
  if (after === 1 && before === 0) return "applied";
  if (before === 1 && after === 0) return "missing";
  return "drift";
}

function inspect(patch, plugins, baselineVersion) {
  const { id, plugin, file, description } = patch;
  const result = {
    id, plugin, file, description, version: null, baselineVersion, versionMatch: false,
    installPath: null, status: "drift"
  };
  let target;
  try {
    if (!Object.hasOwn(plugins, plugin)) throw new Error("插件未登记");
    const entries = plugins[plugin];
    if (!Array.isArray(entries) || entries.length !== 1) {
      throw new Error("插件登记必须有且仅有一条记录");
    }
    const { version, installPath } = entries[0] ?? {};
    result.version = typeof version === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(version)
      ? version : null;
    result.versionMatch = result.version === baselineVersion;
    result.installPath = typeof installPath === "string" ? installPath : null;
    if (!result.version || !result.installPath || !isAbsolute(installPath)) {
      throw new Error("插件登记的 version 或 installPath 无效");
    }
    const root = realpathSync(installPath);
    const registeredFile = join(root, file);
    regularFile(registeredFile);
    const resolvedFile = realpathSync(registeredFile);
    if (!resolvedFile.startsWith(root + sep)) throw new Error("文件位于插件目录外");
    target = resolvedFile;
    const diff = patch.type === "diff" ? readFileSync(join(patchDir, patch.diff), "utf8") : undefined;
    if (diff !== undefined && !/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m.test(diff)) {
      throw new Error("统一 diff 缺少补丁块");
    }
    result.status = classify(patch, target, readFileSync(target), diff);
    return { patch, target, diff, result };
  } catch (error) {
    result.detail = error.message;
    return { patch, target, result };
  }
}

function scan(manifest) {
  const plugins = readJson(registryPath)?.plugins;
  if (!plugins || typeof plugins !== "object" || Array.isArray(plugins)) {
    throw new Error("插件登记缺少 plugins 对象");
  }
  return manifest.patches.map((patch) =>
    inspect(patch, plugins, manifest.plugins[patch.plugin].baselineVersion));
}

function replaceFile(file, expected, contents) {
  const { mode } = regularFile(file);
  const temporary = mkdtempSync(join(dirname(file), ".ppg-"));
  try {
    const staged = join(temporary, basename(file));
    writeFileSync(staged, contents);
    chmodSync(staged, mode & 0o777);
    if (!readFileSync(file).equals(expected)) throw new Error("文件在应用期间发生变化");
    renameSync(staged, file);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function patchedContents({ patch, target, diff }, contents) {
  if (patch.type === "diff") {
    const applied = patchProcess(target, diff, ["-o", "-"]);
    if (applied.status !== 0) throw new Error("正向补丁应用失败");
    return applied.stdout;
  }
  const index = contents.indexOf(patch.before);
  return Buffer.concat([
    contents.subarray(0, index),
    Buffer.from(patch.after),
    contents.subarray(index + Buffer.byteLength(patch.before))
  ]);
}

function applyFile(entries) {
  const { target, result: { version } } = entries[0];
  const backup = `${target}.orig-${version}`;
  let written;
  let original;
  let id;
  try {
    for (const entry of entries) {
      id = entry.patch.id;
      regularFile(target);
      const contents = readFileSync(target);
      if (written && !written.equals(contents)) throw new Error("文件在应用期间发生变化");
      const status = classify(entry.patch, target, contents, entry.diff);
      if (status === "applied") continue;
      if (status === "drift") throw new Error("补丁在应用前发生漂移");
      const updated = patchedContents(entry, contents);
      if (!original) {
        original = contents;
        try {
          copyFileSync(target, backup, constants.COPYFILE_EXCL);
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
        regularFile(backup);
      }
      replaceFile(target, contents, updated);
      written = updated;
    }
    if (written && target.endsWith(".mjs")) {
      id = entries.map((entry) => entry.patch.id).join(", ");
      const syntax = spawnSync(process.execPath, ["--check", target], { cwd: dirname(target) });
      if (syntax.error) throw syntax.error;
      if (syntax.status !== 0) throw new Error(`node --check 失败（${syntax.signal ?? syntax.status}）`);
    }
  } catch (error) {
    if (!written) throw new Error(`${id} ${target}：${error.message}`);
    try {
      replaceFile(target, written, original);
    } catch (restoreError) {
      throw new Error(`${id} ${target}：${error.message}，恢复失败（${restoreError.message}）`);
    }
    throw new Error(`${id} ${target}：${error.message}，已恢复到本次 apply 修改前的内容`);
  }
}

function updateBaseline(manifest, original, results, changes, dryRun) {
  const pending = results.filter(({ status }) => status !== "applied");
  if (pending.length) {
    const details = pending.map(({ id, status }) => `${id} ${status}`).join(", ");
    throw new Error(`拒绝更新基线，所有补丁必须为 applied（${details}）`);
  }
  for (const { plugin, to } of changes) {
    if (!validBaselineVersion(to)) throw new Error(`${plugin} 的安装版本 ${to} 不能作为基线`);
    manifest.plugins[plugin].baselineVersion = to;
  }
  if (!dryRun && changes.length) {
    replaceFile(manifestPath, original, JSON.stringify(manifest, null, 2) + "\n");
  }
}

function main(args) {
  const results = [];
  const errors = [];
  const warnings = [];
  const report = { results, errors, warnings };
  const json = args.includes("--json");
  try {
    const { command, dryRun } = parseArgs(args);
    const { manifest, original } = readManifest();
    let entries = scan(manifest);
    if (command === "apply") {
      const groups = Map.groupBy(entries.filter((entry) => entry.target), (entry) => entry.target);
      const plan = [...groups.values()]
        .filter((group) => !group.some(({ result }) => result.status === "drift"))
        .map((group) => group.filter(({ result }) => result.status === "missing").sort((a, b) =>
          Number(b.patch.type === "diff") - Number(a.patch.type === "diff")))
        .filter((group) => group.length > 0);
      if (dryRun) {
        report.planned = plan.flat().map(({ result }) => result.id);
      } else {
        for (const group of plan) {
          try {
            applyFile(group);
          } catch (error) {
            errors.push(error.message);
          }
        }
        entries = scan(manifest);
      }
    }
    results.push(...entries.map(({ result }) => result));
    const changes = new Map();
    for (const { plugin, version, baselineVersion, versionMatch } of results) {
      if (!version || versionMatch || changes.has(plugin)) continue;
      changes.set(plugin, { plugin, from: baselineVersion, to: version });
      warnings.push(`${plugin} 插件已从基线 ${baselineVersion} 升级到 ${version}`);
    }
    if (command === "baseline") {
      report.dryRun = dryRun;
      const baselineChanges = [...changes.values()];
      updateBaseline(manifest, original, results, baselineChanges, dryRun);
      report.baselineChanges = baselineChanges;
    }
  } catch (error) {
    errors.push(error.message);
  }
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const warning of warnings) console.log(`警告 ${warning}`);
    for (const result of results) {
      const { id, plugin, file, version, baselineVersion, versionMatch, installPath, status, detail } = result;
      console.log(`${status} ${id} ${plugin} ${version ?? "-"} ${installPath ?? "-"} ${file}` +
        ` baselineVersion=${baselineVersion} versionMatch=${versionMatch}` +
        (detail ? `（${detail}）` : ""));
    }
    if (report.planned) console.log(`拟应用补丁 ${report.planned.join(", ") || "无"}`);
    if (report.baselineChanges) {
      const updates = report.baselineChanges.map(({ plugin, from, to }) => `${plugin} ${from} → ${to}`);
      console.log(updates.length ? `${report.dryRun ? "拟更新" : "已更新"}基线 ${updates.join(", ")}` : "无需更新基线");
    }
    for (const error of errors) console.error(error);
  }
  if (errors.length || results.some(({ status }) => status === "drift")) return 2;
  return results.some(({ status }) => status === "missing") ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
