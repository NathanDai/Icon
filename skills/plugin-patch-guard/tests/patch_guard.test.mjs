import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(new URL("../scripts/patch_guard.mjs", import.meta.url));
const plugin = "grok-build@xai-grok-build";
const codex = "codex@openai-codex";
const version = "0.2.1";
const text = {
  id: "A", plugin, file: "scripts/lib/sample.mjs", type: "text", description: "文本夹具",
  before: 'const mode = "old";', after: 'const mode = "new";'
};
const diff = {
  id: "B", plugin, file: text.file, type: "diff", description: "diff 夹具", diff: "sample.diff"
};
const diffData = [
  "--- lib/sample.mjs",
  "+++ lib/sample.mjs",
  "@@ -2,3 +2,3 @@",
  " const top = 1;",
  "-const worker = 0;",
  "+const worker = 1;",
  " const bottom = 2;",
  ""
].join("\n");
const beforeDiff = "\nconst top = 1;\nconst worker = 0;\nconst bottom = 2;\n";
const afterDiff = beforeDiff.replace("worker = 0", "worker = 1");

function guardFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "ppg-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const patchDir = join(root, "patches");
  const manifest = join(patchDir, "manifest.json");
  const registry = join(root, "installed_plugins.json");
  const register = (entries) => writeFileSync(registry, JSON.stringify({ plugins: entries }));
  mkdirSync(patchDir);

  function invoke(...args) {
    const run = spawnSync(process.execPath, [guard, ...args], {
      cwd: root,
      env: { ...process.env, PPG_INSTALLED_PLUGINS: registry, PPG_PATCH_DIR: patchDir },
      encoding: "utf8"
    });
    assert.ifError(run.error);
    assert.equal(run.signal, null);
    return run;
  }

  return {
    root, patchDir, manifest, register, invoke,
    run(...args) {
      const run = invoke(...args, "--json");
      const report = JSON.parse(run.stdout);
      return { code: run.status, ...report };
    }
  };
}

function fixture(t, {
  patches = [text], contents = text.before + "\n", registered = true,
  plugins = { [plugin]: { baselineVersion: version } }, installedVersion = version
} = {}) {
  const f = guardFixture(t);
  const installPath = join(f.root, "plugin with spaces");
  const target = join(installPath, text.file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(f.manifest, JSON.stringify({ plugins, patches }));
  writeFileSync(join(f.patchDir, diff.diff), diffData);
  if (contents !== null) writeFileSync(target, contents);
  f.register(registered ? { [plugin]: [{ version: installedVersion, installPath }] } : {});
  return {
    ...f, installPath, target, backup: `${target}.orig-${installedVersion}`,
    read: (file = target) => readFileSync(file, "utf8"),
    list: () => readdirSync(dirname(target))
  };
}

test("默认 check 报告已打补丁和登记信息", (t) => {
  const f = fixture(t, { contents: text.after });
  const result = f.run();
  assert.equal(result.code, 0);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.results, [{
    id: text.id, plugin, file: text.file, description: text.description, version,
    baselineVersion: version, versionMatch: true, installPath: f.installPath, status: "applied"
  }]);
  assert.deepEqual(f.list(), ["sample.mjs"]);
});

test("缺失退出 1，试打无写入，apply 后退出 0 并保留原件", (t) => {
  const f = fixture(t);
  assert.equal(f.run("check").code, 1);
  const preview = f.run("apply", "--dry-run");
  assert.equal(preview.code, 1);
  assert.deepEqual(preview.planned, ["A"]);
  assert.equal(f.read(), text.before + "\n");
  assert.deepEqual(f.list(), ["sample.mjs"]);
  const result = f.run("apply");
  assert.equal(result.code, 0);
  assert.equal(result.results[0].status, "applied");
  assert.equal(f.read(), text.after + "\n");
  assert.equal(f.read(f.backup), text.before + "\n");
  assert.equal(f.run("check").code, 0);
});

test("升级后仍按锚点和 diff 判定，apply 按安装版本备份且保留基线", (t) => {
  const installedVersion = "0.3.0";
  const contents = text.before + "\n" + afterDiff;
  const f = fixture(t, { installedVersion, patches: [text, diff], contents });
  const original = f.read(f.manifest);
  const warning = `${plugin} 插件已从基线 ${version} 升级到 ${installedVersion}`;
  const check = f.run("check");
  assert.equal(check.code, 1);
  assert.deepEqual(check.results.map(({ status }) => status), ["missing", "applied"]);
  for (const result of check.results) {
    assert.equal(result.version, installedVersion);
    assert.equal(result.baselineVersion, version);
    assert.equal(result.versionMatch, false);
  }
  assert.deepEqual(check.warnings, [warning]);
  const plain = f.invoke("check");
  assert.equal(plain.status, 1);
  assert.ok(plain.stdout.includes(`警告 ${warning}`));
  assert.match(plain.stdout, /baselineVersion=0\.2\.1 versionMatch=false/);
  assert.deepEqual(f.run("apply", "--dry-run").planned, ["A"]);
  assert.equal(f.read(), contents);
  assert.deepEqual(f.list(), ["sample.mjs"]);
  const applied = f.run("apply");
  assert.equal(applied.code, 0);
  assert.deepEqual(applied.warnings, [warning]);
  assert.equal(f.read(f.backup), contents);
  assert.deepEqual(f.list(), ["sample.mjs", "sample.mjs.orig-0.3.0"]);
  assert.equal(f.read(f.manifest), original);
  const after = f.run("check");
  assert.equal(after.code, 0);
  assert.deepEqual(after.results.map(({ status }) => status), ["applied", "applied"]);
  assert.ok(after.results.every(({ versionMatch }) => versionMatch === false));
  assert.deepEqual(after.warnings, [warning]);
});

test("清单拒绝缺失或格式非法的基线版本", (t) => {
  for (const baselineVersion of [undefined, null, 1, "", "latest", "1.2", "01.2.3", "1.2.3-01", "1.2.3+x..y"]) {
    const f = fixture(t, { plugins: { [plugin]: { baselineVersion } } });
    const result = f.run("apply");
    assert.equal(result.code, 2);
    assert.match(result.errors[0], /baselineVersion/);
    assert.deepEqual(result.results, []);
    assert.equal(f.read(), text.before + "\n");
    assert.deepEqual(f.list(), ["sample.mjs"]);
  }
});

test("清单拒绝补丁引用未声明基线的插件", (t) => {
  const f = fixture(t, { plugins: {} });
  const result = f.run("check");
  assert.equal(result.code, 2);
  assert.match(result.errors[0], /A.*未声明基线.*grok-build/);
});

function upgradedPair(t, contents) {
  const plugins = { [plugin]: { baselineVersion: version }, [codex]: { baselineVersion: "1.0.6" } };
  const patches = [text, { ...text, plugin: codex, id: "C" }];
  const f = fixture(t, { plugins, patches, contents });
  const codexPath = join(dirname(f.installPath), "codex");
  const codexFile = join(codexPath, text.file);
  mkdirSync(dirname(codexFile), { recursive: true });
  writeFileSync(codexFile, text.after);
  f.register({
    [plugin]: [{ version: "0.3.0", installPath: f.installPath }],
    [codex]: [{ version: "1.0.7-rc.1+build.02", installPath: codexPath }]
  });
  return { ...f, codexFile, patches };
}

test("baseline 预览不写，全部 applied 后一次更新两项基线，再次执行无变化", (t) => {
  const f = upgradedPair(t, text.after);
  const original = f.read(f.manifest);
  const changes = [
    { plugin, from: version, to: "0.3.0" },
    { plugin: codex, from: "1.0.6", to: "1.0.7-rc.1+build.02" }
  ];
  const preview = f.run("baseline", "--dry-run");
  assert.equal(preview.code, 0);
  assert.equal(preview.dryRun, true);
  assert.deepEqual(preview.baselineChanges, changes);
  assert.equal(f.read(f.manifest), original);
  const result = f.run("baseline");
  assert.equal(result.code, 0);
  assert.equal(result.dryRun, false);
  assert.deepEqual(result.baselineChanges, changes);
  assert.deepEqual(JSON.parse(f.read(f.manifest)), {
    plugins: { [plugin]: { baselineVersion: "0.3.0" }, [codex]: { baselineVersion: "1.0.7-rc.1+build.02" } },
    patches: f.patches
  });
  const check = f.run("check");
  assert.equal(check.code, 0);
  assert.deepEqual(check.warnings, []);
  assert.deepEqual(check.results.map(({ versionMatch }) => versionMatch), [true, true]);
  assert.deepEqual(f.run("baseline").baselineChanges, []);
  assert.equal(f.read(), text.after);
  assert.equal(f.read(f.codexFile), text.after);
  assert.deepEqual(f.list(), ["sample.mjs"]);
});

for (const [status, contents] of [["missing", text.before], ["drift", "const unknown = 1;"]]) {
  test(`存在 ${status} 时 baseline 及预览均拒绝，其他插件也不更新`, (t) => {
    const f = upgradedPair(t, contents);
    const original = f.read(f.manifest);
    for (const args of [["--dry-run"], []]) {
      const result = f.run("baseline", ...args);
      assert.equal(result.code, 2);
      assert.deepEqual(result.results.map((entry) => entry.status), [status, "applied"]);
      assert.match(result.errors[0], new RegExp(`拒绝更新基线.*A ${status}`));
      assert.equal(f.read(f.manifest), original);
      assert.equal(f.read(), contents);
      assert.equal(f.read(f.codexFile), text.after);
      assert.deepEqual(f.list(), ["sample.mjs"]);
    }
  });
}

test("版本一致但有 missing 时 baseline 预览仍拒绝", (t) => {
  const f = fixture(t);
  const original = f.read(f.manifest);
  const result = f.run("baseline", "--dry-run");
  assert.equal(result.code, 2);
  assert.equal(result.dryRun, true);
  assert.equal(result.results[0].versionMatch, true);
  assert.deepEqual(result.warnings, []);
  assert.match(result.errors[0], /A missing/);
  assert.equal(f.read(f.manifest), original);
});

test("安装版本不能作为有效基线时拒绝写入清单", (t) => {
  const f = fixture(t, { installedVersion: "latest", contents: text.after });
  const original = f.read(f.manifest);
  const result = f.run("baseline");
  assert.equal(result.code, 2);
  assert.match(result.errors[0], /不能作为基线/);
  assert.equal(f.read(f.manifest), original);
});

test("文本漂移和重复锚点都不写文件", (t) => {
  const contents = [text.before, text.before, text.after, ""].join("\n");
  const f = fixture(t, { contents });
  const result = f.run("apply");
  assert.equal(result.code, 2);
  assert.equal(result.results[0].status, "drift");
  assert.equal(f.read(), contents);
  assert.deepEqual(f.list(), ["sample.mjs"]);
});

test("漂移文件不动，独立文件的缺失补丁仍可应用", (t) => {
  const second = { ...text, id: "A2", file: "scripts/lib/second.mjs" };
  const f = fixture(t, { patches: [text, second], contents: "const other = true;\n" });
  const otherFile = join(f.installPath, second.file);
  writeFileSync(otherFile, text.before + "\n");
  const result = f.run("apply");
  assert.equal(result.code, 2);
  assert.deepEqual(result.results.map(({ status }) => status), ["drift", "applied"]);
  assert.equal(f.read(), "const other = true;\n");
  assert.equal(f.read(otherFile), text.after + "\n");
  assert.deepEqual(f.list(), ["sample.mjs", "second.mjs", `second.mjs.orig-${version}`]);
});

test("语法检查失败时回滚本次对同一文件的全部修改并退出 2", (t) => {
  const contents = text.before + "\n" + beforeDiff;
  const f = fixture(t, { patches: [{ ...text, after: "const = ;" }, diff], contents });
  const result = f.run("apply");
  assert.equal(result.code, 2);
  assert.deepEqual(result.results.map(({ status }) => status), ["missing", "missing"]);
  assert.match(result.errors[0], /node --check.*已恢复到本次 apply 修改前/);
  assert.equal(f.read(), contents);
  assert.equal(f.read(f.backup), contents);
});

test("已有版本备份不会覆盖", (t) => {
  const f = fixture(t);
  const backupContents = "// existing backup\n" + text.before + "\n";
  writeFileSync(f.backup, backupContents);
  assert.equal(f.run("apply").code, 0);
  assert.equal(f.read(f.backup), backupContents);
  assert.equal(f.read(), text.after + "\n");
});

test("语法失败时保留同版本已打的补丁，已有备份保持不变", (t) => {
  const contents = text.before + "\n" + afterDiff;
  const backupContents = text.before + "\n" + beforeDiff;
  const f = fixture(t, { patches: [{ ...text, after: "const = ;" }, diff], contents });
  writeFileSync(f.backup, backupContents);
  const result = f.run("apply");
  assert.equal(result.code, 2);
  assert.match(result.errors[0], /node --check/);
  assert.deepEqual(readFileSync(f.backup), Buffer.from(backupContents));
  assert.deepEqual(readFileSync(f.target), Buffer.from(contents));
  assert.deepEqual(result.results.map(({ status }) => status), ["missing", "applied"]);
});

for (const [status, code, contents] of [
  ["applied", 0, afterDiff],
  ["missing", 1, beforeDiff],
  ["drift", 2, beforeDiff.replace("worker = 0", "worker = 9")]
]) {
  test(`统一 diff 判定为 ${status}`, (t) => {
    const f = fixture(t, { patches: [diff], contents });
    const result = f.run("check");
    assert.equal(result.code, code);
    assert.equal(result.results[0].status, status);
    assert.equal(f.read(), contents);
    assert.deepEqual(f.list(), ["sample.mjs"]);
    if (status === "drift") {
      assert.equal(f.run("apply").code, 2);
      assert.equal(f.read(), contents);
      assert.deepEqual(f.list(), ["sample.mjs"]);
    }
  });
}

test("同一文件先规划 diff 再规划文本补丁，两种补丁可一并恢复", (t) => {
  const contents = text.before + "\n" + beforeDiff;
  const f = fixture(t, { patches: [text, diff], contents });
  const preview = f.run("apply", "--dry-run");
  assert.deepEqual(preview.planned, ["B", "A"]);
  const result = f.run("apply");
  assert.equal(result.code, 0);
  assert.deepEqual(result.results.map(({ status }) => status), ["applied", "applied"]);
  assert.equal(f.read(), text.after + "\n" + afterDiff);
  assert.equal(f.read(f.backup), contents);
});

test("同文件有漂移时跳过该文件的缺失补丁", (t) => {
  const contents = text.before + "\n" + beforeDiff.replace("worker = 0", "worker = 9");
  const f = fixture(t, { patches: [text, diff], contents, installedVersion: "0.3.0" });
  assert.deepEqual(f.run("apply", "--dry-run").planned, []);
  const result = f.run("apply");
  assert.equal(result.code, 2);
  assert.deepEqual(result.results.map(({ status }) => status), ["missing", "drift"]);
  assert.deepEqual(result.results.map(({ versionMatch }) => versionMatch), [false, false]);
  assert.equal(f.read(), contents);
  assert.deepEqual(f.list(), ["sample.mjs"]);
});

test("插件未登记时退出 2", (t) => {
  const f = fixture(t, { registered: false });
  const result = f.run("check");
  assert.equal(result.code, 2);
  assert.match(result.results[0].detail, /未登记/);
});

test("安装版本字段非法时报告登记异常，不误报升级", (t) => {
  const f = fixture(t, { installedVersion: "../invalid" });
  const result = f.run("check");
  assert.equal(result.code, 2);
  assert.equal(result.results[0].baselineVersion, version);
  assert.equal(result.results[0].versionMatch, false);
  assert.match(result.results[0].detail, /登记.*无效/);
  assert.deepEqual(result.warnings, []);
});

test("登记有歧义时退出 2", (t) => {
  const f = fixture(t);
  f.register({ [plugin]: [
    { version, installPath: f.installPath },
    { version: "0.3.0", installPath: f.installPath }
  ] });
  const result = f.run("check");
  assert.equal(result.code, 2);
  assert.match(result.results[0].detail, /有且仅有一条/);
});

test("文件缺失时退出 2", (t) => {
  const f = fixture(t, { contents: null });
  const result = f.run("check");
  assert.equal(result.code, 2);
  assert.match(result.results[0].detail, /ENOENT/);
});

function snapshotFixture(t) {
  const f = guardFixture(t);
  const patchDir = fileURLToPath(new URL("../patches/", import.meta.url));
  const snapshots = fileURLToPath(new URL("./fixtures/", import.meta.url));
  for (const file of ["manifest.json", "git.diff", "grok-bridge.diff", "grok.diff", "state.diff"]) {
    copyFileSync(join(patchDir, file), join(f.patchDir, file));
  }

  const plugins = {};
  const targets = new Set();
  for (const [id, name, version, files] of [
    [codex, "codex", "1.0.6", ["codex-companion.mjs", "lib/codex.mjs"]],
    [plugin, "grok-build", "0.2.1", ["grok-bridge.mjs", "lib/git.mjs", "lib/grok.mjs", "lib/state.mjs"]]
  ]) {
    const installPath = join(f.root, name);
    plugins[id] = [{ version, installPath }];
    for (const file of files) {
      const target = join(installPath, "scripts", file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(snapshots, name, "scripts", file), target);
      targets.add(target);
    }
  }
  f.register(plugins);
  return { ...f, plugins, targets };
}

function assertRealPatches(report, code, status) {
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings, []);
  assert.equal(report.code, code);
  assert.deepEqual(report.results.map(({ id }) => id).sort(), ["A1", "A2", "A3", "A4", "A5", "B1", "B2", "B3", "B4"]);
  for (const result of report.results) {
    assert.equal(result.status, status, result.id);
    assert.equal(result.versionMatch, true, result.id);
  }
}

test("真实清单和四份 diff 在未打补丁的快照上全部应用，六个文件均通过语法检查", (t) => {
  const f = snapshotFixture(t);
  assertRealPatches(f.run("check"), 1, "missing");
  assertRealPatches(f.run("apply"), 0, "applied");
  for (const target of f.targets) {
    const syntax = spawnSync(process.execPath, ["--check", target], { encoding: "utf8" });
    assert.ifError(syntax.error);
    assert.equal(syntax.status, 0, syntax.stderr);
  }
  assertRealPatches(f.run("check"), 0, "applied");
});

function patchSnapshots(f, skipId) {
  const { patches } = JSON.parse(readFileSync(f.manifest, "utf8"));
  // 直接用系统 patch 和字符串替换准备样本，独立于 guard 的 apply。
  for (const patch of patches) {
    if (patch.id === skipId) continue;
    const target = join(f.plugins[patch.plugin][0].installPath, patch.file);
    assert.ok(f.targets.has(target), patch.id);
    if (patch.type === "diff") {
      const run = spawnSync("/usr/bin/patch", ["--force", "--fuzz=0", "-p0", "--", target], {
        cwd: f.root, input: readFileSync(join(f.patchDir, patch.diff)), encoding: "utf8"
      });
      assert.ifError(run.error);
      assert.equal(run.status, 0, `${patch.id} ${run.stdout} ${run.stderr}`);
    } else {
      const contents = readFileSync(target, "utf8");
      assert.ok(contents.includes(patch.before), patch.id);
      writeFileSync(target, contents.replace(patch.before, patch.after));
    }
  }
}

test("独立构造的已打补丁插件树通过真实清单 check", (t) => {
  const f = snapshotFixture(t);
  patchSnapshots(f);
  assertRealPatches(f.run("check"), 0, "applied");
});

test("已有八项补丁的快照只补 A5，保留 B1、A4、run 权限和原备份", (t) => {
  const f = snapshotFixture(t);
  const bridge = join(f.plugins[plugin][0].installPath, "scripts/grok-bridge.mjs");
  const backup = `${bridge}.orig-${version}`;
  const original = readFileSync(bridge);
  writeFileSync(backup, original);
  patchSnapshots(f, "A5");
  assert.match(readFileSync(bridge, "utf8"), /agent: "explore",/);
  const preview = f.run("apply", "--dry-run");
  assert.equal(preview.code, 1);
  assert.deepEqual(preview.planned, ["A5"]);
  assertRealPatches(f.run("apply"), 0, "applied");
  const after = readFileSync(bridge, "utf8");
  assert.match(after, /runHeadlessAgent\(context\.repoRoot, \{\s+sessionId,\s+prompt,\s+agent: "general-purpose",/);
  assert.doesNotMatch(after, /agent: "explore"|permissionMode:/);
  assert.match(after, /alwaysApprove: true,\s+sandbox: undefined,/);
  assert.match(after, /sandbox: write \? undefined : "read-only",/);
  assert.deepEqual(readFileSync(backup), original);
  assertRealPatches(f.run("check"), 0, "applied");
  assert.deepEqual(f.run("apply", "--dry-run").planned, []);
});
