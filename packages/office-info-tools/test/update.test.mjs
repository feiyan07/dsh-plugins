#!/usr/bin/env node
/**
 * 在线升级自测（离线，不访问真实平台/GitHub）：
 * - SemVer 比较与 update.json 校验；
 * - /office-info/api/update 的 check/apply 路由（本地 mock manifest + mock pluginManager）；
 * - Git 安装 vs link 安装、manager 不可用、版本确认、鉴权等分支。
 *
 * 运行：node test/update.test.mjs
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { apply } from '../index.js';
import {
  buildGitInstallSpec,
  compareSemver,
  getPluginInfo,
  isNewerVersion,
  validateUpdateManifest,
  validateUpdateSettings,
} from '../src/lib/update.js';

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`  ✔ ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`  ✘ ${name} — ${error?.message ?? error}`);
  }
}

const info = getPluginInfo();
const currentVersion = info.version;
const latestVersion = `${Number(String(currentVersion).split('.')[0]) + 1}.0.0`;
const commit = '0123456789abcdef0123456789abcdef01234567';
const packagePath = 'packages/office-info-tools';
const repoUrl = 'https://github.com/feiyan07/dsh-plugins';

let manifestPayload = {
  schema: 1,
  name: info.name,
  version: latestVersion,
  tag: `v${latestVersion}`,
  commit,
  path: packagePath,
  publishedAt: '2026-12-18T07:00:00Z',
  notes: '在线升级测试版本\n包含在线升级与问题链接。',
};
let manifestStatus = 200;

const manifestServer = createServer((req, res) => {
  if (req.url !== '/update.json') {
    res.statusCode = 404;
    res.end('not found');
    return;
  }
  res.statusCode = manifestStatus;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(manifestPayload));
});
await new Promise((resolve) => manifestServer.listen(0, '127.0.0.1', resolve));
const manifestPort = manifestServer.address().port;

const updateConfig = {
  update: {
    manifestUrl: `http://127.0.0.1:${manifestPort}/update.json`,
    repositoryUrl: repoUrl,
    packagePath,
  },
};

const tools = new Map();
let handler;
let rejectAuth = false;
let managerAvailable = true;
let managerListError = null;
let updateBundleError = null;
let updateBundleResult = null;
let bundles = [];
const updateCalls = [];
const pluginManager = {
  async listBundles() {
    if (managerListError !== null) throw managerListError;
    return bundles;
  },
  async updateBundle(name, version, options) {
    updateCalls.push({ name, version, options });
    if (updateBundleError !== null) throw updateBundleError;
    if (updateBundleResult !== null) return updateBundleResult;
    return {
      from: currentVersion,
      to: version,
      step: 'install',
      result: {
        changed: true,
        application: 'applied',
        stage: 'install',
        target: options?.spec,
      },
    };
  },
};
const ctx = {
  tools: {
    register(def) {
      tools.set(def.name, def);
      return () => tools.delete(def.name);
    },
  },
  effect(fn) {
    const off = fn();
    return () => { if (typeof off === 'function') off(); };
  },
  get(key) {
    if (key === 'webServer') return ctx.webServer;
    if (key === 'connection') return ctx.connection;
    if (key === 'pluginManager') return managerAvailable ? pluginManager : undefined;
    return undefined;
  },
  connection: {
    requestRejection() { return rejectAuth ? 401 : undefined; },
  },
  webServer: {
    register({ handler: h }) { handler = h; return () => {}; },
  },
};

apply(ctx, updateConfig);
assert.equal(typeof handler, 'function', '应注册 /office-info/api 路由');

const apiServer = createServer(handler);
await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
const apiBase = `http://127.0.0.1:${apiServer.address().port}/office-info/api`;

async function hostPost(path, args = {}) {
  const response = await fetch(`${apiBase}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ args }),
  });
  let json = null;
  try { json = await response.json(); } catch { json = null; }
  return { status: response.status, json };
}

function gitBundle(overrides = {}) {
  return {
    name: info.name,
    version: currentVersion,
    update: 'git',
    source: `github:feiyan07/dsh-plugins#${commit}&path:/${packagePath}`,
    enabled: true,
    installed: true,
    removability: { removable: true },
    rows: [],
    overrides: [],
    ...overrides,
  };
}

try {
  await check('SemVer 比较：主/次/修订、预发布与非法值', async () => {
    assert.equal(compareSemver('1.7.0', '1.7.0'), 0);
    assert.equal(compareSemver('1.8.0', '1.7.9'), 1);
    assert.equal(compareSemver('1.7.0', '1.7.0-rc.1'), 1, '正式版高于预发布');
    assert.equal(compareSemver('1.7.0-rc.2', '1.7.0-rc.1'), 1);
    assert.equal(compareSemver('1.7.0-rc.1', '1.7.0'), -1);
    assert.equal(compareSemver('not-semver', '1.7.0'), null);
    assert.equal(isNewerVersion('2.0.0', '1.9.9'), true);
    assert.equal(isNewerVersion('1.7.0', '1.7.0'), false);
    return `${currentVersion} → ${latestVersion}`;
  });

  await check('update.json 校验与 Git spec 组装', async () => {
    const settings = validateUpdateSettings(updateConfig.update);
    const manifest = validateUpdateManifest(manifestPayload, { settings, pluginInfo: info });
    assert.equal(manifest.commit, commit);
    assert.equal(manifest.releasePageUrl, `${repoUrl}/releases/tag/v${latestVersion}`);
    assert.equal(
      buildGitInstallSpec(settings, manifest),
      `git+${repoUrl}.git#${commit}&path:/${packagePath}`,
    );
    assert.throws(
      () => validateUpdateManifest({ ...manifestPayload, commit: 'abc' }, { settings, pluginInfo: info }),
      /40 位 SHA/,
    );
    assert.throws(
      () => validateUpdateManifest({ ...manifestPayload, name: '@other/plugin' }, { settings, pluginInfo: info }),
      /包名不匹配/,
    );
    assert.throws(
      () => validateUpdateManifest({ ...manifestPayload, path: 'packages/other' }, { settings, pluginInfo: info }),
      /path 与当前升级配置不匹配/,
    );
    return `commit=${commit.slice(0, 8)}…`;
  });

  await check('health：返回插件版本与升级可用标记', async () => {
    bundles = [gitBundle()];
    const { status, json } = await hostPost('health');
    assert.equal(status, 200);
    assert.equal(json?.ok, true, json?.error?.message ?? '');
    assert.equal(json.value.plugin.name, info.name);
    assert.equal(json.value.plugin.version, currentVersion);
    assert.equal(json.value.ui.update, true);
    return `plugin=${json.value.plugin.name}@${json.value.plugin.version}`;
  });

  await check('check：Git 安装且可升级', async () => {
    bundles = [gitBundle()];
    managerAvailable = true;
    const { status, json } = await hostPost('update', { action: 'check' });
    assert.equal(status, 200);
    assert.equal(json?.ok, true, json?.error?.message ?? '');
    const value = json.value;
    assert.equal(value.currentVersion, currentVersion);
    assert.equal(value.latestVersion, latestVersion);
    assert.equal(value.updateAvailable, true);
    assert.equal(value.canSelfUpdate, true);
    assert.equal(value.autoUpdateReason, 'ok');
    assert.equal(value.installMode, 'git');
    assert.equal(value.release.pageUrl, `${repoUrl}/releases/tag/v${latestVersion}`);
    assert.equal(value.release.notes, manifestPayload.notes);
    assert.ok(!JSON.stringify(value).includes('token'), 'check 响应不应包含凭据');
    return `v${value.currentVersion} → v${value.latestVersion}, canSelfUpdate=true`;
  });

  await check('check：本地 link 安装 → 可检查但不可内升级', async () => {
    bundles = [gitBundle({ update: undefined, source: 'link:/home/user/.dsh/plugins/office-info-tools' })];
    const { status, json } = await hostPost('update', { action: 'check' });
    assert.equal(status, 200);
    assert.equal(json?.ok, true, json?.error?.message ?? '');
    assert.equal(json.value.updateAvailable, true);
    assert.equal(json.value.canSelfUpdate, false);
    assert.equal(json.value.autoUpdateReason, 'not-git');
    return 'canSelfUpdate=false（not-git）';
  });

  await check('check：pluginManager 不可用 → 可检查但不可内升级', async () => {
    bundles = [gitBundle()];
    managerAvailable = false;
    const { status, json } = await hostPost('update', { action: 'check' });
    assert.equal(status, 200);
    assert.equal(json?.ok, true, json?.error?.message ?? '');
    assert.equal(json.value.canSelfUpdate, false);
    assert.equal(json.value.autoUpdateReason, 'manager-unavailable');
    managerAvailable = true;
    return 'canSelfUpdate=false（manager-unavailable）';
  });

  await check('check：已是最新版本', async () => {
    bundles = [gitBundle({ version: latestVersion })];
    manifestPayload = { ...manifestPayload, version: currentVersion, tag: `v${currentVersion}` };
    const { status, json } = await hostPost('update', { action: 'check' });
    assert.equal(status, 200);
    assert.equal(json?.ok, true, json?.error?.message ?? '');
    assert.equal(json.value.updateAvailable, false);
    assert.equal(json.value.latestVersion, currentVersion);
    manifestPayload = { ...manifestPayload, version: latestVersion, tag: `v${latestVersion}` };
    bundles = [gitBundle()];
    return 'updateAvailable=false';
  });

  await check('apply：Git 安装升级调用 updateBundle 且使用固定 commit spec', async () => {
    bundles = [gitBundle()];
    updateCalls.length = 0;
    const { status, json } = await hostPost('update', { action: 'apply', version: latestVersion });
    assert.equal(status, 200);
    assert.equal(json?.ok, true, json?.error?.message ?? '');
    assert.equal(json.value.updated, true);
    assert.equal(json.value.fromVersion, currentVersion);
    assert.equal(json.value.toVersion, latestVersion);
    assert.equal(json.value.application, 'applied');
    assert.equal(updateCalls.length, 1);
    assert.equal(updateCalls[0].name, info.name);
    assert.equal(updateCalls[0].version, latestVersion);
    assert.equal(updateCalls[0].options.spec, `git+${repoUrl}.git#${commit}&path:/${packagePath}`);
    return `updateBundle(${info.name}@${latestVersion})`;
  });

  await check('apply：目标版本变化（expectedVersion 不匹配）→ 409，不调用 updateBundle', async () => {
    bundles = [gitBundle()];
    updateCalls.length = 0;
    const { status, json } = await hostPost('update', { action: 'apply', version: '0.0.1' });
    assert.equal(status, 409);
    assert.equal(json?.ok, false);
    assert.equal(json?.error?.code, 'update-confirm');
    assert.equal(updateCalls.length, 0);
    return 'update-confirm';
  });

  await check('apply：本地 link 安装 → 409，不调用 updateBundle', async () => {
    bundles = [gitBundle({ update: undefined, source: 'link:/tmp/plugin' })];
    updateCalls.length = 0;
    const { status, json } = await hostPost('update', { action: 'apply', version: latestVersion });
    assert.equal(status, 409);
    assert.equal(json?.ok, false);
    assert.equal(json?.error?.code, 'update-not-git');
    assert.equal(updateCalls.length, 0);
    bundles = [gitBundle()];
    return 'update-not-git';
  });

  await check('apply：updateBundle 抛错 → 502 可读错误', async () => {
    bundles = [gitBundle()];
    updateBundleError = new Error('network down');
    const { status, json } = await hostPost('update', { action: 'apply', version: latestVersion });
    updateBundleError = null;
    assert.equal(status, 502);
    assert.equal(json?.ok, false);
    assert.equal(json?.error?.code, 'update-failed');
    assert.match(json?.error?.message ?? '', /network down/);
    return 'update-failed';
  });

  await check('apply：updateBundle 返回失败结果 → updated=false 且带 error', async () => {
    bundles = [gitBundle()];
    updateBundleResult = {
      from: currentVersion,
      to: latestVersion,
      step: 'install',
      result: {
        changed: false,
        application: 'failed',
        stage: 'install',
        error: { code: 'not-bundle', diagnostic: 'target declares no bundle' },
      },
    };
    const { status, json } = await hostPost('update', { action: 'apply', version: latestVersion });
    updateBundleResult = null;
    assert.equal(status, 200);
    assert.equal(json?.ok, true, json?.error?.message ?? '');
    assert.equal(json.value.updated, false);
    assert.equal(json.value.error.code, 'not-bundle');
    assert.match(json.value.error.message, /no bundle/);
    return 'updated=false';
  });

  await check('update.json 非法 → 502，且不调用 updateBundle', async () => {
    bundles = [gitBundle()];
    updateCalls.length = 0;
    manifestPayload = { ...manifestPayload, commit: 'bad' };
    const { status, json } = await hostPost('update', { action: 'check' });
    manifestPayload = { ...manifestPayload, commit };
    assert.equal(status, 502);
    assert.equal(json?.ok, false);
    assert.equal(json?.error?.code, 'update-manifest-invalid');
    assert.equal(updateCalls.length, 0);
    return 'update-manifest-invalid';
  });

  await check('鉴权：未授权请求被拒绝', async () => {
    rejectAuth = true;
    const { status, json } = await hostPost('update', { action: 'check' });
    rejectAuth = false;
    assert.equal(status, 401);
    assert.equal(json?.ok, false);
    assert.equal(json?.error?.code, 'forbidden');
    return '401 forbidden';
  });

  await check('请求校验：未知 action、非 POST', async () => {
    const badAction = await hostPost('update', { action: 'purge' });
    assert.equal(badAction.status, 400);
    assert.equal(badAction.json?.error?.code, 'bad-update-action');
    const response = await fetch(`${apiBase}/update`, { method: 'GET' });
    assert.equal(response.status, 405);
    return 'bad action 400 / GET 405';
  });
} finally {
  await new Promise((resolve) => apiServer.close(resolve));
  await new Promise((resolve) => manifestServer.close(resolve));
}

const failed = results.filter((item) => !item.ok);
console.log(`\n结果：${results.length - failed.length} 通过，${failed.length} 失败`);
if (failed.length > 0) process.exit(1);
