/**
 * 插件在线升级：读取 GitHub Release 中的 update.json，并通过 DSH pluginManager
 * 的 updateBundle 更新从 Git 安装的本插件。
 *
 * 安全约束：
 * - 只通过 GET 读取更新清单（复用只读传输层，不发起写请求）；
 * - 清单必须匹配本包名与目录，commit 必须是完整 40 位 SHA，版本必须是合法 SemVer；
 * - 只向配置的仓库/目录执行升级，DSH pluginManager 会再次核对安装来源与目标版本；
 * - 不接触任何公司平台凭据；升级的是本机 DSH profile 中的插件包。
 *
 * @module office-info-tools/update
 */

import { readFileSync } from 'node:fs';
import { request } from './http.js';
import { assertReadOnlyRequest } from './readonly.js';

/** 默认包名；实际以 package.json 为准。 */
export const PLUGIN_NAME = '@local/office-info-tools';

/** 本插件在仓库中的目录与仓库地址（用于默认在线升级目标）。 */
export const DEFAULT_REPOSITORY_URL = 'https://github.com/feiyan07/dsh-plugins';
export const DEFAULT_PACKAGE_PATH = 'plugins/office-info-tools';
export const DEFAULT_MANIFEST_URL = 'https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/updates/office-info-tools.json';

const MANIFEST_TIMEOUT_MS = 15000;
const MAX_NOTES_LENGTH = 4000;
const FULL_COMMIT = /^[0-9a-f]{40}$/i;
const SAFE_TAG = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/** 在线升级相关的可读错误；index.js 的路由会沿用 code/status 返回给客户端。 */
export class UpdateError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [status]
   */
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'UpdateError';
    this.code = code;
    this.status = status;
  }
}

/** 读取本插件 package.json（包名与版本）。 */
let cachedPluginInfo = null;
export function getPluginInfo() {
  if (cachedPluginInfo !== null) return cachedPluginInfo;
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    cachedPluginInfo = {
      name: typeof pkg?.name === 'string' && pkg.name.trim() !== '' ? pkg.name.trim() : PLUGIN_NAME,
      version: typeof pkg?.version === 'string' && pkg.version.trim() !== '' ? pkg.version.trim() : '0.0.0',
    };
  } catch {
    cachedPluginInfo = { name: PLUGIN_NAME, version: '0.0.0' };
  }
  return cachedPluginInfo;
}

/** 归一化 package 子目录路径；拒绝绝对路径、`.`、`..` 与空片段。 */
function normalisePackagePath(raw) {
  const value = String(raw ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (value === '') return '';
  if (!/^[A-Za-z0-9._/-]+$/.test(value)) return null;
  if (value.split('/').some((part) => part === '' || part === '.' || part === '..')) return null;
  return value;
}

function isLoopbackHost(hostname) {
  const host = String(hostname ?? '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

/**
 * 读取在线升级配置：插件 config.update > 环境变量 > 默认值。
 * 默认值指向本仓库 GitHub Release 的 update.json；本地/测试可用环境变量或 config 覆盖。
 * @param {Record<string, any>} [config]
 */
export function resolveUpdateSettings(config) {
  const layer = config && typeof config === 'object' && !Array.isArray(config) && config.update && typeof config.update === 'object'
    ? config.update
    : {};
  const pick = (key, envName, fallback) => {
    const fromConfig = typeof layer[key] === 'string' ? layer[key].trim() : '';
    const fromEnv = typeof process.env[envName] === 'string' ? process.env[envName].trim() : '';
    return fromConfig || fromEnv || fallback;
  };
  return {
    enabled: layer.enabled !== false && process.env.OFFICE_UPDATE_DISABLED !== '1',
    manifestUrl: pick('manifestUrl', 'OFFICE_UPDATE_MANIFEST_URL', DEFAULT_MANIFEST_URL),
    repositoryUrl: pick('repositoryUrl', 'OFFICE_UPDATE_REPOSITORY_URL', DEFAULT_REPOSITORY_URL),
    packagePath: pick('packagePath', 'OFFICE_UPDATE_PACKAGE_PATH', DEFAULT_PACKAGE_PATH),
  };
}

/** 校验并归一化在线升级配置。 */
export function validateUpdateSettings(settings) {
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new UpdateError('update-config', '在线升级配置格式不正确', 500);
  }
  let manifest;
  try {
    manifest = new URL(String(settings.manifestUrl ?? ''));
  } catch {
    throw new UpdateError('update-config', '更新清单地址不是合法 URL', 500);
  }
  if (manifest.username !== '' || manifest.password !== '') {
    throw new UpdateError('update-config', '更新清单地址不能包含用户名或密码', 500);
  }
  if (manifest.protocol !== 'https:' && !(manifest.protocol === 'http:' && isLoopbackHost(manifest.hostname))) {
    throw new UpdateError('update-config', '更新清单地址必须使用 HTTPS（本机测试地址除外）', 500);
  }
  let repository;
  try {
    repository = new URL(String(settings.repositoryUrl ?? ''));
  } catch {
    throw new UpdateError('update-config', '升级仓库地址不是合法 URL', 500);
  }
  if (repository.protocol !== 'https:' || repository.username !== '' || repository.password !== '') {
    throw new UpdateError('update-config', '升级仓库地址必须是不含凭据的 HTTPS 地址', 500);
  }
  const repositoryUrl = repository.href.replace(/\/+$/, '').replace(/\.git$/i, '');
  const packagePath = normalisePackagePath(settings.packagePath);
  if (packagePath === null) {
    throw new UpdateError('update-config', '升级包目录不合法', 500);
  }
  return {
    enabled: settings.enabled !== false,
    manifestUrl: manifest.href,
    repositoryUrl,
    packagePath,
  };
}

function parseSemver(input) {
  const match = SEMVER.exec(String(input ?? '').trim());
  if (match === null) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

/** 校验 SemVer（允许前导 v，忽略构建元数据）。 */
export function isValidSemver(input) {
  return parseSemver(input) !== null;
}

/**
 * 比较两个 SemVer 版本。返回 -1 / 0 / 1；任一非法时返回 null。
 * 规则与 SemVer 2.0 一致：主/次/修订数值比较；预发布低于正式版；数字标识按数值比较。
 */
export function compareSemver(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (left === null || right === null) return null;
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }
  const leftPre = left.prerelease;
  const rightPre = right.prerelease;
  if (leftPre.length === 0 && rightPre.length === 0) return 0;
  if (leftPre.length === 0) return 1;
  if (rightPre.length === 0) return -1;
  const length = Math.max(leftPre.length, rightPre.length);
  for (let index = 0; index < length; index += 1) {
    if (index >= leftPre.length) return -1;
    if (index >= rightPre.length) return 1;
    const l = leftPre[index];
    const r = rightPre[index];
    if (l === r) continue;
    const lNum = /^\d+$/.test(l);
    const rNum = /^\d+$/.test(r);
    if (lNum && rNum) return Number(l) > Number(r) ? 1 : -1;
    if (lNum) return -1;
    if (rNum) return 1;
    return l > r ? 1 : -1;
  }
  return 0;
}

/** latest 是否严格新于 current（任一非法时视为不更新）。 */
export function isNewerVersion(latest, current) {
  const result = compareSemver(latest, current);
  return result !== null && result > 0;
}

function buildReleasePageUrl(repositoryUrl, tag, version) {
  const safeTag = typeof tag === 'string' && SAFE_TAG.test(tag) ? tag : `v${version}`;
  return `${repositoryUrl}/releases/tag/${encodeURIComponent(safeTag)}`;
}

/**
 * 校验 GitHub Release update.json 的字段，返回只包含安全字段的发布信息。
 * @param {any} raw
 * @param {{ settings: ReturnType<typeof validateUpdateSettings>, pluginInfo: ReturnType<typeof getPluginInfo> }} context
 */
export function validateUpdateManifest(raw, { settings, pluginInfo }) {
  const fail = (message) => { throw new UpdateError('update-manifest-invalid', `更新清单无效：${message}`, 502); };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('不是对象');
  if (raw.schema !== 1) fail('不支持的 schema');
  if (typeof raw.name !== 'string' || raw.name !== pluginInfo.name) fail('包名不匹配');
  if (typeof raw.version !== 'string' || !isValidSemver(raw.version)) fail('版本号不是合法 SemVer');
  if (typeof raw.commit !== 'string' || !FULL_COMMIT.test(raw.commit)) fail('commit 必须是完整的 40 位 SHA');
  const manifestPath = normalisePackagePath(raw.path ?? settings.packagePath);
  if (manifestPath === null) fail('path 不合法');
  if (manifestPath !== settings.packagePath) fail('path 与当前升级配置不匹配');
  const version = raw.version.trim().replace(/^v/i, '');
  const tag = typeof raw.tag === 'string' && SAFE_TAG.test(raw.tag) ? raw.tag : `v${version}`;
  const publishedAt = typeof raw.publishedAt === 'string' && !Number.isNaN(Date.parse(raw.publishedAt))
    ? raw.publishedAt
    : null;
  const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, MAX_NOTES_LENGTH) : '';
  return {
    name: raw.name,
    version,
    commit: raw.commit.toLowerCase(),
    path: manifestPath,
    tag,
    publishedAt,
    notes,
    releasePageUrl: buildReleasePageUrl(settings.repositoryUrl, tag, version),
  };
}

/** 组装供 DSH pluginManager 使用的 Git 安装 spec（固定到完整 commit 与包目录）。 */
export function buildGitInstallSpec(settings, manifest) {
  const repo = settings.repositoryUrl.replace(/\/+$/, '').replace(/\.git$/i, '');
  const path = manifest.path === '' ? '' : `&path:/${manifest.path}`;
  return `git+${repo}.git#${manifest.commit}${path}`;
}

/**
 * 从 GitHub Release 资产读取并校验 update.json。
 * @param {ReturnType<typeof validateUpdateSettings>} settings
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function fetchUpdateManifest(settings, { signal } = {}) {
  const normalised = validateUpdateSettings(settings);
  assertReadOnlyRequest('GET', normalised.manifestUrl);
  let response;
  try {
    response = await request(normalised.manifestUrl, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': `office-info-tools/${getPluginInfo().version}`,
      },
      timeoutMs: MANIFEST_TIMEOUT_MS,
      signal,
      expect: 'json',
    });
  } catch (error) {
    throw new UpdateError('update-fetch', `无法获取更新清单：${error?.message ?? String(error)}`, 502);
  }
  return validateUpdateManifest(response.data, {
    settings: normalised,
    pluginInfo: getPluginInfo(),
  });
}

/**
 * 读取当前 profile 中的本插件 bundle 信息。
 * @returns {Promise<{ bundle: any|null, error: string|null }>}
 */
async function readInstalledBundle(pluginManager, name) {
  if (!pluginManager || typeof pluginManager.listBundles !== 'function') {
    return { bundle: null, error: 'manager-unavailable' };
  }
  try {
    const bundles = await pluginManager.listBundles();
    const list = Array.isArray(bundles) ? bundles : [];
    return { bundle: list.find((item) => item?.name === name) ?? null, error: null };
  } catch (error) {
    return { bundle: null, error: 'manager-error' };
  }
}

/**
 * 检查是否有新版本。即使当前安装方式不支持内在线升级，也会返回最新版本信息。
 * @param {object} params
 * @param {string} [params.currentVersion]
 * @param {ReturnType<typeof validateUpdateSettings>} params.settings
 * @param {any} [params.pluginManager] DSH pluginManager service（可选）
 * @param {AbortSignal} [params.signal]
 */
export async function checkForUpdate({ currentVersion, settings, pluginManager, signal }) {
  const normalised = validateUpdateSettings(settings);
  if (normalised.enabled !== true) {
    throw new UpdateError('update-disabled', '在线升级已在配置中关闭', 409);
  }
  const info = getPluginInfo();
  const current = typeof currentVersion === 'string' && currentVersion.trim() !== '' ? currentVersion.trim() : info.version;
  const manifest = await fetchUpdateManifest(normalised, { signal });
  const { bundle, error } = await readInstalledBundle(pluginManager, info.name);
  const updateAvailable = isNewerVersion(manifest.version, current);
  let autoUpdateReason = 'ok';
  if (error === 'manager-unavailable' || error === 'manager-error') autoUpdateReason = 'manager-unavailable';
  else if (bundle === null) autoUpdateReason = 'not-installed';
  else if (typeof pluginManager?.updateBundle !== 'function') autoUpdateReason = 'manager-unavailable';
  else if (bundle.update !== 'git') autoUpdateReason = 'not-git';
  const canSelfUpdate = updateAvailable
    && autoUpdateReason === 'ok'
    && typeof pluginManager?.updateBundle === 'function';
  return {
    currentVersion: current,
    latestVersion: manifest.version,
    updateAvailable,
    canSelfUpdate,
    autoUpdateReason,
    installMode: bundle?.update ?? null,
    release: {
      version: manifest.version,
      tag: manifest.tag,
      publishedAt: manifest.publishedAt,
      notes: manifest.notes,
      pageUrl: manifest.releasePageUrl,
    },
    checkedAt: new Date().toISOString(),
  };
}

/**
 * 通过 DSH pluginManager.updateBundle 把 Git 安装的插件升级到最新版本。
 * 该操作会移除并重新安装本插件，因此调用期间当前插件进程可能被卸载；客户端会再以
 * /health 的 plugin.version 确认升级结果。
 * @param {object} params
 * @param {string} [params.currentVersion]
 * @param {ReturnType<typeof validateUpdateSettings>} params.settings
 * @param {any} params.pluginManager
 * @param {string} [params.expectedVersion] 用户在界面上看到并确认的版本
 * @param {AbortSignal} [params.signal]
 */
export async function applyUpdate({ currentVersion, settings, pluginManager, expectedVersion, signal }) {
  const normalised = validateUpdateSettings(settings);
  if (normalised.enabled !== true) {
    throw new UpdateError('update-disabled', '在线升级已在配置中关闭', 409);
  }
  const info = getPluginInfo();
  const current = typeof currentVersion === 'string' && currentVersion.trim() !== '' ? currentVersion.trim() : info.version;
  const manifest = await fetchUpdateManifest(normalised, { signal });
  if (expectedVersion !== undefined && expectedVersion !== null && String(expectedVersion).trim() !== '') {
    if (String(expectedVersion).trim() !== manifest.version) {
      throw new UpdateError('update-confirm', `升级目标已变化：期望 ${String(expectedVersion).trim()}，最新为 ${manifest.version}；请重新检查更新。`, 409);
    }
  }
  if (!isNewerVersion(manifest.version, current)) {
    throw new UpdateError('update-noop', `当前版本 ${current} 已是最新版本（${manifest.version}），无需升级。`, 409);
  }
  if (!pluginManager || typeof pluginManager.listBundles !== 'function' || typeof pluginManager.updateBundle !== 'function') {
    throw new UpdateError('update-unavailable', '当前 profile 未提供 DSH pluginManager.updateBundle，无法在线升级。', 503);
  }
  let bundle;
  try {
    const bundles = await pluginManager.listBundles();
    bundle = (Array.isArray(bundles) ? bundles : []).find((item) => item?.name === info.name) ?? null;
  } catch (error) {
    throw new UpdateError('update-unavailable', `读取插件安装信息失败：${error?.message ?? String(error)}`, 503);
  }
  if (bundle === null) {
    throw new UpdateError('update-not-installed', '当前 profile 中未找到本插件 bundle，无法在线升级。', 409);
  }
  if (bundle.update !== 'git') {
    throw new UpdateError('update-not-git', '当前插件不是从 Git 仓库安装的（例如本地目录 link 安装），无法使用插件内在线升级；请按 README 从 GitHub 安装。', 409);
  }
  const spec = buildGitInstallSpec(normalised, manifest);
  let rawResult;
  try {
    rawResult = await pluginManager.updateBundle(info.name, manifest.version, { spec });
  } catch (error) {
    throw new UpdateError('update-failed', `在线升级失败：${error?.message ?? String(error)}`, 502);
  }
  const outcome = rawResult?.result ?? rawResult;
  const application = outcome?.application ?? 'failed';
  const updated = application === 'applied' || application === 'restart-required';
  const errorCode = outcome?.error?.code ?? null;
  const errorMessage = outcome?.error?.diagnostic ?? outcome?.error?.code ?? null;
  return {
    updated,
    fromVersion: current,
    toVersion: manifest.version,
    application,
    restartRequired: application === 'restart-required',
    step: rawResult?.step ?? null,
    error: updated
      ? null
      : {
        code: typeof errorCode === 'string' ? errorCode : 'update-failed',
        message: typeof errorMessage === 'string' && errorMessage.trim() !== '' ? errorMessage.slice(0, 1000) : '在线升级未成功，已保留或恢复旧版本。',
      },
    restored: rawResult?.restore?.application ?? null,
  };
}
