/**
 * 公司办公网站信息查询工具 —— 宿主插件入口。
 *
 * 一个 bundle 插入一个 Host 插件，注册五个模型可直接调用的工具：
 *   office_redmine     Redmine 项目 / issue / wiki / 工时（读写：工单、评论、工时、Wiki、附件、关联、清单）
 *   office_license     License 授权系统（用户、授权次数、审批、产品、模块）
 *   office_metersphere MeterSphere 工作空间 / 项目 / 测试计划 / 用例 / 报告
 *   office_openstack   OpenStack 服务器 / 镜像 / 卷 / 配额 / 网络
 *   office_gitlab      GitLab 项目 / 分支 / 提交 / 文件 / Issue / MR / Pipeline
 *
 * 写入策略：仅 Redmine 开放受控写 action；License / MeterSphere / OpenStack /
 * GitLab 仍强制只读。工具层只暴露白名单写 action，传输层按 platform='redmine'
 * 与 Redmine 写端点白名单放行 POST/PUT/DELETE，其他写请求在发出前失败关闭，见
 * src/lib/readonly.js。该策略没有关闭写保护的开关。
 *
 * 登录凭据：打包版不内置任何 API Key / 密码 / token。首次打开办公看板时由初始化界面录入，
 * 保存在 DSH 凭据存储（ctx.credentials 的 grant records，scope=office-info-tools）中；
 * 也可用插件 config 或 OFFICE_* 环境变量提供。凭据只读使用、不回显、不写入插件包/配置文件。
 */

import { createRedmineTools } from './src/tools/redmine.js';
import { createMetersphereTools } from './src/tools/metersphere.js';
import { createLicenseTools } from './src/tools/license.js';
import { createOpenstackTools } from './src/tools/openstack.js';
import { createGitlabTools } from './src/tools/gitlab.js';
import {
  applyUpdate,
  checkForUpdate,
  getPluginInfo,
  resolveUpdateSettings,
} from './src/lib/update.js';
import {
  READ_ONLY,
  READ_ONLY_PLATFORMS,
  WRITABLE_PLATFORMS,
} from './src/lib/readonly.js';

export const name = 'office-info-tools';


/** 兼容导出：插件整体不再只读；平台策略见 READ_ONLY_PLATFORMS / WRITABLE_PLATFORMS。 */
export { READ_ONLY, READ_ONLY_PLATFORMS, WRITABLE_PLATFORMS };

/** 内置默认配置：只保留站点地址等非敏感项；登录凭据全部为空，由初始化界面或环境变量提供。 */
export const DEFAULT_CONFIG = {
  redmine: {
    baseUrl: 'https://redmine.scutech.com/redmine',
    apiKey: '',
  },
  license: {
    baseUrl: 'https://license.scutech.com',
    apiKey: '',
  },
  metersphere: {
    baseUrl: 'https://metersphere.scutech.com',
    accessKey: '',
    secretKey: '',
  },
  openstack: {
    authUrl: 'http://openstack.scutech.com:5000/v3',
    username: '',
    password: '',
    projectName: '',
    userDomain: 'default',
    projectDomain: 'default',
    region: '',
  },
  gitlab: {
    baseUrl: 'https://gitlab.scutech.com',
    token: '',
    tokenFile: '',
  },
};

/** 环境变量覆盖项，便于在不同机器上无改代码切换凭据。 */
const ENV_KEYS = {
  redmine: {
    baseUrl: 'OFFICE_REDMINE_BASE_URL',
    apiKey: 'OFFICE_REDMINE_API_KEY',
    instances: 'OFFICE_REDMINE_INSTANCES',
  },
  license: { baseUrl: 'OFFICE_LICENSE_BASE_URL', apiKey: 'OFFICE_LICENSE_API_KEY' },
  metersphere: {
    baseUrl: 'OFFICE_METERSPHERE_BASE_URL',
    accessKey: 'OFFICE_METERSPHERE_ACCESS_KEY',
    secretKey: 'OFFICE_METERSPHERE_SECRET_KEY',
  },
  openstack: {
    authUrl: 'OFFICE_OPENSTACK_AUTH_URL',
    username: 'OFFICE_OPENSTACK_USERNAME',
    password: 'OFFICE_OPENSTACK_PASSWORD',
    projectName: 'OFFICE_OPENSTACK_PROJECT_NAME',
    userDomain: 'OFFICE_OPENSTACK_USER_DOMAIN',
    projectDomain: 'OFFICE_OPENSTACK_PROJECT_DOMAIN',
    region: 'OFFICE_OPENSTACK_REGION',
  },
  gitlab: {
    baseUrl: 'OFFICE_GITLAB_BASE_URL',
    token: 'OFFICE_GITLAB_TOKEN',
    tokenFile: 'OFFICE_GITLAB_TOKEN_FILE',
  },
};

/**
 * 合并默认配置、patch config 与环境变量。
 * @param {Record<string, any>|undefined} config
 * @returns {typeof DEFAULT_CONFIG}
 */
export function resolveConfig(config) {
  const resolved = {};
  for (const [platform, defaults] of Object.entries(DEFAULT_CONFIG)) {
    const layer = config?.[platform] ?? {};
    const merged = { ...defaults };
    for (const [key, value] of Object.entries(layer)) {
      if (value !== undefined && value !== null && value !== '') merged[key] = value;
    }
    const envMap = ENV_KEYS[platform] ?? {};
    for (const [key, envName] of Object.entries(envMap)) {
      const fromEnv = process.env[envName];
      if (fromEnv !== undefined && fromEnv !== '') merged[key] = fromEnv;
    }
    resolved[platform] = merged;
  }
  return resolved;
}

export const inject = ['webServer', 'tools', 'connection'];

const API_PREFIX = '/office-info/api';
const BODY_LIMIT = 256 * 1024;
/** Redmine 附件上传原始请求体上限（与 RedDesk / Redmine 上传上限一致）。 */
const UPLOAD_BODY_LIMIT = 50 * 1024 * 1024;

class ApiError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

/* ------------------------------------------------------------------ */
/* 初始化登录信息：DSH 凭据存储（credential records）                   */
/* ------------------------------------------------------------------ */

const CREDENTIAL_SCOPE = 'office-info-tools';
const PLATFORM_IDS = ['redmine', 'license', 'metersphere', 'openstack', 'gitlab'];

/** 初始化表单允许的字段（base URL 非敏感；其余为登录凭据）。 */
const SETUP_FIELDS = {
  redmine: ['baseUrl', 'apiKey'],
  license: ['baseUrl', 'apiKey'],
  metersphere: ['baseUrl', 'accessKey', 'secretKey'],
  openstack: ['authUrl', 'username', 'password', 'projectName'],
  gitlab: ['baseUrl', 'token'],
};
const SETUP_SECRET_FIELDS = {
  redmine: ['apiKey'],
  license: ['apiKey'],
  metersphere: ['accessKey', 'secretKey'],
  openstack: ['password'],
  gitlab: ['token'],
};
const SETUP_REQUIRED_FIELDS = {
  redmine: ['apiKey'],
  license: ['apiKey'],
  metersphere: ['accessKey', 'secretKey'],
  openstack: ['username', 'password', 'projectName'],
  gitlab: ['token'],
};
const SETUP_URL_FIELDS = {
  redmine: ['baseUrl'],
  license: ['baseUrl'],
  metersphere: ['baseUrl'],
  openstack: ['authUrl'],
  gitlab: ['baseUrl'],
};
const SETUP_DEFAULTS = {
  redmine: { baseUrl: 'https://redmine.scutech.com/redmine' },
  license: { baseUrl: 'https://license.scutech.com' },
  metersphere: { baseUrl: 'https://metersphere.scutech.com' },
  openstack: { authUrl: 'http://openstack.scutech.com:5000/v3' },
  gitlab: { baseUrl: 'https://gitlab.scutech.com' },
};

/** 取 DSH pluginManager 服务（可选；在线升级使用）；未挂载时返回 undefined。 */
function getPluginManager(ctx) {
  try {
    return ctx?.get?.('pluginManager') ?? ctx?.pluginManager;
  } catch {
    return ctx?.pluginManager;
  }
}

/** 取 DSH 凭据服务；未挂载时返回 undefined（由调用方给出可读提示）。 */
function getCredentialService(ctx) {
  try {
    return ctx?.get?.('credentials') ?? ctx?.credentials;
  } catch {
    return ctx?.credentials;
  }
}

/** 仅用于日志：避免把未知错误对象里的敏感字段带出来。 */
function setupWarn(ctx, message) {
  try {
    if (typeof ctx?.logger?.warn === 'function') ctx.logger.warn(`[office-info] ${message}`);
  } catch { /* logging must not break setup */ }
}

/** 归一化单个表单字段：URL/用户名去首尾空白，密钥保留原值（仅拒绝纯空白）。 */
function normaliseSetupValue(id, field, value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ApiError('bad-setup', `平台 ${id} 的 ${field} 必须是字符串`);
  if (value.trim() === '') return '';
  if (SETUP_URL_FIELDS[id]?.includes(field)) return value.trim().replace(/\/+$/, '');
  if (field === 'username' || field === 'projectName') return value.trim();
  return value;
}

/** 从提交的 platforms.<id> 中提取允许字段；未知字段忽略。 */
function extractSetupFields(id, raw) {
  const out = {};
  if (raw === undefined || raw === null) return out;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApiError('bad-setup', `平台 ${id} 的配置格式不正确`);
  }
  for (const field of SETUP_FIELDS[id]) {
    const value = normaliseSetupValue(id, field, raw[field]);
    if (value !== '') out[field] = value;
  }
  return out;
}

/** 从凭据记录 payload 中读取允许字段（防御脏数据/手工编辑）。 */
function pickStoredPlatform(id, payload) {
  const out = {};
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return out;
  for (const field of SETUP_FIELDS[id]) {
    const value = payload[field];
    if (typeof value === 'string' && value.trim() !== '') out[field] = value;
  }
  return out;
}

/** 读取已保存的初始化记录；任何读取异常只记日志，不阻塞插件启动。 */
async function loadStoredCredentials(ctx) {
  const credentials = getCredentialService(ctx);
  if (!credentials || typeof credentials.readRecord !== 'function') return {};
  const out = {};
  for (const id of PLATFORM_IDS) {
    try {
      const record = await credentials.readRecord(`${CREDENTIAL_SCOPE}/${id}`);
      if (record?.kind !== 'grant') continue;
      const clean = pickStoredPlatform(id, record.payload);
      if (Object.keys(clean).length > 0) out[id] = clean;
    } catch (error) {
      setupWarn(ctx, `读取 ${id} 凭据记录失败：${error?.message ?? error}`);
    }
  }
  return out;
}

/**
 * 凭据记录优先于 config/env（记录是用户显式初始化录入的值）。
 * Redmine 记录只包含单实例 baseUrl/apiKey，覆盖时清除 config/env 的 instances，避免旧实例列表遮蔽新录入。
 */
function mergeStoredConfig(base, stored) {
  const merged = {};
  for (const [platform, baseConfig] of Object.entries(base)) {
    const record = stored?.[platform];
    if (record && typeof record === 'object') {
      const next = { ...baseConfig, ...record };
      if (platform === 'redmine') delete next.instances;
      merged[platform] = next;
    } else {
      merged[platform] = { ...baseConfig };
    }
  }
  return merged;
}

/** 某个平台是否已具备可用的登录凭据（只检查非空，不发起请求）。 */
function platformConfigured(id, cfg = {}) {
  const get = (key) => String(cfg?.[key] ?? '').trim();
  if (id === 'redmine') {
    const list = Array.isArray(cfg?.instances) ? cfg.instances : [];
    if (list.length > 0) return list.some((item) => String(item?.baseUrl ?? '').trim() !== '' && String(item?.apiKey ?? '').trim() !== '');
    return Boolean(get('baseUrl') && get('apiKey'));
  }
  if (id === 'license') return Boolean(get('baseUrl') && get('apiKey'));
  if (id === 'metersphere') return Boolean(get('baseUrl') && get('accessKey') && get('secretKey'));
  if (id === 'openstack') return Boolean(get('authUrl') && get('username') && get('password') && get('projectName'));
  if (id === 'gitlab') return Boolean(get('baseUrl') && (get('token') || get('tokenFile')));
  return false;
}

/** 只返回非敏感站点地址，供初始化表单预填。 */
function publicBaseUrl(id, cfg = {}) {
  if (id === 'redmine') {
    const list = Array.isArray(cfg?.instances) ? cfg.instances : [];
    return String(list[0]?.baseUrl ?? cfg?.baseUrl ?? '').trim();
  }
  if (id === 'openstack') return String(cfg?.authUrl ?? '').trim();
  return String(cfg?.baseUrl ?? '').trim();
}

/** 健康检查/初始化界面使用的状态；绝不返回任何密钥或用户名。 */
function computeSetupStatus(ctx, resolved, stored = {}) {
  const platforms = {};
  let configuredCount = 0;
  for (const id of PLATFORM_IDS) {
    const configured = platformConfigured(id, resolved[id]);
    platforms[id] = {
      configured,
      baseUrl: publicBaseUrl(id, resolved[id]),
      record: Boolean(stored?.[id]),
    };
    if (configured) configuredCount += 1;
  }
  const credentials = getCredentialService(ctx);
  return {
    required: configuredCount === 0,
    configuredCount,
    platforms,
    canSave: Boolean(credentials && typeof credentials.modifyRecord === 'function' && typeof credentials.deleteRecord === 'function'),
    storage: credentials ? 'dsh-credentials' : 'unavailable',
  };
}

/**
 * 合并一次初始化提交：留空的密钥保留已保存值；显式 clear 的平台删除记录。
 * @param {any} args 请求体 { platforms, clear }
 * @param {Record<string, any>} existing 已保存的 payload（不含敏感信息以外的字段）
 * @returns {Record<string, any>} 下一版记录
 */
function buildNextSetupRecords(args, existing) {
  const platformsInput = args?.platforms ?? args ?? {};
  if (platformsInput === null || typeof platformsInput !== 'object' || Array.isArray(platformsInput)) {
    throw new ApiError('bad-setup', 'platforms 必须是对象');
  }
  const clearList = Array.isArray(args?.clear) ? args.clear : [];
  const clear = new Set(clearList.filter((id) => PLATFORM_IDS.includes(id)));
  const next = {};
  for (const id of PLATFORM_IDS) {
    if (clear.has(id)) continue;
    const submitted = extractSetupFields(id, platformsInput[id]);
    const previous = existing[id];
    const merged = { ...(previous ?? {}) };
    for (const [field, value] of Object.entries(submitted)) if (value !== '') merged[field] = value;
    const submittedSecret = SETUP_SECRET_FIELDS[id].some((field) => submitted[field] !== undefined && submitted[field] !== '');
    if (!previous && !submittedSecret) continue; // 未录入密钥 = 暂不启用该平台
    for (const [field, value] of Object.entries(SETUP_DEFAULTS[id])) if (!merged[field]) merged[field] = value;
    const missing = SETUP_REQUIRED_FIELDS[id].filter((field) => String(merged[field] ?? '').trim() === '');
    if (missing.length > 0) {
      throw new ApiError('setup-incomplete', `平台 ${id} 缺少必填项：${missing.join(' / ')}`);
    }
    for (const field of SETUP_URL_FIELDS[id] ?? []) {
      const value = merged[field];
      let parsed;
      try {
        parsed = new URL(value);
      } catch {
        throw new ApiError('setup-url', `平台 ${id} 的 ${field} 不是合法 URL`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new ApiError('setup-url', `平台 ${id} 的 ${field} 仅支持 http/https`);
      }
    }
    next[id] = Object.fromEntries(Object.entries(merged).filter(([, value]) => typeof value === 'string' && value !== ''));
  }
  if (Object.keys(next).length === 0 && clear.size === 0 && Object.keys(existing).length === 0) {
    throw new ApiError('setup-empty', '请至少填写一个平台的登录凭据（留空的平台不会启用）');
  }
  return next;
}

/** 把下一版记录写入 DSH 凭据存储；只写有变化的记录，clear 的平台删除记录。 */
async function persistSetupRecords(ctx, existing, next) {
  const credentials = getCredentialService(ctx);
  if (!credentials || typeof credentials.modifyRecord !== 'function' || typeof credentials.deleteRecord !== 'function') {
    throw new ApiError('credentials-unavailable', '当前 profile 未提供 DSH 凭据存储，无法保存初始化信息；请先启用 DSH 的 credentials 服务后重试。', 503);
  }
  for (const id of PLATFORM_IDS) {
    const before = existing[id] === undefined ? null : JSON.stringify(existing[id]);
    const after = next[id] === undefined ? null : JSON.stringify(next[id]);
    if (before === after) continue;
    const key = `${CREDENTIAL_SCOPE}/${id}`;
    if (next[id] === undefined) {
      await credentials.deleteRecord(key);
    } else {
      const payload = next[id];
      await credentials.modifyRecord(key, async () => ({ kind: 'grant', payload }));
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > BODY_LIMIT) {
        reject(new ApiError('body-too-large', '请求体过大', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new ApiError('bad-json', '请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function readBufferBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(new ApiError('body-too-large', '请求体过大', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function writeJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function routeTail(url) {
  let pathname = '/';
  try {
    pathname = new URL(url ?? '/', 'http://dsh.internal').pathname;
  } catch {
    pathname = String(url ?? '/');
  }
  if (!pathname.startsWith(API_PREFIX)) return undefined;
  return pathname.slice(API_PREFIX.length).replace(/^\/+/, '');
}

function createRouteHandler(ctx, handlers, rawHandlers = {}) {
  return (req, res) => {
    let rejection;
    try {
      rejection = ctx.connection?.requestRejection?.(req);
    } catch {
      rejection = undefined;
    }
    if (rejection !== undefined) {
      writeJson(res, typeof rejection === 'number' ? rejection : 403,
        { ok: false, error: { code: 'forbidden', message: 'forbidden' } });
      return;
    }
    if (String(req?.method ?? 'GET').toUpperCase() !== 'POST') {
      writeJson(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'POST only' } });
      return;
    }
    const tail = routeTail(req?.url);
    if (tail !== undefined && Object.hasOwn(rawHandlers, tail)) {
      let query;
      try {
        query = new URL(req.url ?? '/', 'http://dsh.internal').searchParams;
      } catch {
        query = new URLSearchParams();
      }
      readBufferBody(req, UPLOAD_BODY_LIMIT)
        .then((body) => rawHandlers[tail]({ body, query }))
        .then((value) => writeJson(res, 200, { ok: true, value }))
        .catch((error) => {
          const status = Number.isInteger(error?.status) ? error.status : 500;
          writeJson(res, status, { ok: false, error: { code: error?.code ?? 'error', message: error?.message ?? String(error) } });
        });
      return;
    }
    if (tail === undefined || tail === '' || !Object.hasOwn(handlers, tail)) {
      writeJson(res, 404, { ok: false, error: { code: 'not-found', message: `未知方法 ${String(tail)}` } });
      return;
    }
    readJsonBody(req)
      .then((payload) => handlers[tail](payload))
      .then((value) => writeJson(res, 200, { ok: true, value }))
      .catch((error) => {
        const status = Number.isInteger(error?.status) ? error.status : 500;
        writeJson(res, status, { ok: false, error: { code: error?.code ?? 'error', message: error?.message ?? String(error) } });
      });
  };
}

/**
 * 插件入口：注册五个平台的工具（Redmine 受控读写，其余四个只读）+ 侧边栏 UI 所需 HTTP API。
 * @param {any} ctx cordis 上下文
 * @param {Record<string, any>} [config] patch config
 */
export function apply(ctx, config = {}) {
  let resolved = resolveConfig(config);
  const updateSettings = resolveUpdateSettings(config);
  let lastStored = {};
  let definitions = buildDefinitions(resolved);
  let currentToolDisposers = [];
  let runtimeReady = Promise.resolve(resolved);

  /** 用当前解析后的配置构造五个工具；缺凭据时工具仍注册，调用时给出初始化提示。 */
  function buildDefinitions(cfg) {
    const out = [];
    const creators = [
      ['redmine', createRedmineTools, cfg.redmine],
      ['metersphere', createMetersphereTools, cfg.metersphere],
      ['license', createLicenseTools, cfg.license],
      ['openstack', createOpenstackTools, cfg.openstack],
      ['gitlab', createGitlabTools, cfg.gitlab],
    ];
    for (const [platform, factory, platformConfig] of creators) {
      try {
        const built = factory(platformConfig);
        if (Array.isArray(built)) out.push(...built);
      } catch (error) {
        setupWarn(ctx, `${platform} 工具未注册：${error?.message ?? error}`);
      }
    }
    return out;
  }

  function disposeToolDefinitions() {
    for (const off of currentToolDisposers) {
      try { if (typeof off === 'function') off(); } catch { /* ignore */ }
    }
    currentToolDisposers = [];
  }

  function registerToolDefinitions(nextDefinitions) {
    disposeToolDefinitions();
    for (const definition of nextDefinitions) {
      const off = ctx.tools.register(definition);
      if (typeof off === 'function') currentToolDisposers.push(off);
    }
  }

  /**
   * 重新读取 DSH 凭据存储并合并到运行配置；只有配置变化时才重建/重新注册工具。
   * 这样初始化保存后立即生效（无需重启），而“无凭据记录”的普通场景不会重复注册。
   */
  async function reloadRuntime() {
    const stored = await loadStoredCredentials(ctx);
    lastStored = stored;
    const next = mergeStoredConfig(resolveConfig(config), stored);
    const changed = JSON.stringify(next) !== JSON.stringify(resolved);
    resolved = next;
    if (changed || definitions.length === 0) {
      const nextDefinitions = buildDefinitions(resolved);
      definitions = nextDefinitions;
      registerToolDefinitions(nextDefinitions);
    }
    return resolved;
  }

  async function waitRuntime() {
    try {
      await runtimeReady;
    } catch { /* reloadRuntime 的失败已记录日志 */ }
    return resolved;
  }

  registerToolDefinitions(definitions);
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => { disposeToolDefinitions(); });
  }
  runtimeReady = reloadRuntime().catch((error) => {
    setupWarn(ctx, `读取初始化凭据失败：${error?.message ?? error}`);
    return resolved;
  });

  const webServer = ctx.get?.('webServer') ?? ctx.webServer;
  if (typeof webServer?.register === 'function') {
    const handlers = {
      health: async () => {
        await waitRuntime();
        return {
          platforms: ['redmine', 'metersphere', 'license', 'openstack', 'gitlab'],
          redmine: {
            baseUrl: resolved.redmine.baseUrl,
            instances: Array.isArray(resolved.redmine.instances) && resolved.redmine.instances.length > 0
              ? resolved.redmine.instances.map((item) => ({ name: item.name, baseUrl: item.baseUrl, default: item.default === true }))
              : [{ name: 'default', baseUrl: resolved.redmine.baseUrl, default: true }],
          },
          gitlab: { baseUrl: resolved.gitlab.baseUrl },
          plugin: { ...getPluginInfo() },
          policy: {
            redmine: 'read-write',
            readOnlyPlatforms: [...READ_ONLY_PLATFORMS],
            writablePlatforms: [...WRITABLE_PLATFORMS],
          },
          ui: {
            tabId: '@local/office-info-tools:workbench',
            api: API_PREFIX,
            autoRefresh: 'client-side (localStorage; default off, 1/5/10/15 min)',
            update: updateSettings.enabled === true,
          },
          setup: computeSetupStatus(ctx, resolved, lastStored),
        };
      },
      setup: async (payload) => {
        const args = payload?.args ?? payload ?? {};
        await waitRuntime();
        const existing = await loadStoredCredentials(ctx);
        const next = buildNextSetupRecords(args, existing);
        try {
          await persistSetupRecords(ctx, existing, next);
        } finally {
          runtimeReady = reloadRuntime().catch((error) => {
            setupWarn(ctx, `刷新运行配置失败：${error?.message ?? error}`);
            return resolved;
          });
          await runtimeReady;
        }
        return { savedAt: new Date().toISOString(), setup: computeSetupStatus(ctx, resolved, lastStored) };
      },
      update: async (payload) => {
        await waitRuntime();
        const args = payload?.args ?? payload ?? {};
        const action = typeof args?.action === 'string' ? args.action : 'check';
        if (action !== 'check' && action !== 'apply') {
          throw new ApiError('bad-update-action', `未知升级 action：${String(action)}（可用 check / apply）`);
        }
        const pluginManager = getPluginManager(ctx);
        if (action === 'check') {
          return checkForUpdate({
            currentVersion: getPluginInfo().version,
            settings: updateSettings,
            pluginManager,
          });
        }
        const expectedVersion = typeof args.version === 'string' ? args.version : undefined;
        return applyUpdate({
          currentVersion: getPluginInfo().version,
          settings: updateSettings,
          pluginManager,
          expectedVersion,
        });
      },
      overview: async (payload) => {
        await waitRuntime();
        const args = payload?.args ?? payload ?? {};
        const since = typeof args.since === 'string' && args.since ? args.since : '24h';
        const instance = typeof args.instance === 'string' && args.instance ? args.instance : 'all';
        const call = (name, toolArgs) => executeByName(definitions, name, { args: toolArgs });

        const gitlabPromise = (async () => {
          const [mrsResult, todosResult] = await Promise.allSettled([
            call('office_gitlab', { action: 'my_merge_requests', role: 'all', state: 'opened', limit: 10, include_todos: false }),
            call('office_gitlab', { action: 'todos', state: 'pending', limit: 10 }),
          ]);
          if (mrsResult.status === 'rejected') throw mrsResult.reason;
          const mrs = mrsResult.value;
          const todos = todosResult.status === 'fulfilled' ? todosResult.value : null;
          const pending = Number.isInteger(mrs.counts?.todos_pending)
            ? mrs.counts.todos_pending
            : (Number.isInteger(todos?.total) ? todos.total : undefined);
          return {
            ok: true,
            counts: { ...(mrs.counts ?? {}), ...(Number.isInteger(pending) ? { todos_pending: pending } : {}) },
            mergeRequests: mrs.items ?? [],
            todos: todos?.items ?? [],
            ...(todosResult.status === 'rejected'
              ? { todosError: String(todosResult.reason?.message ?? todosResult.reason) }
              : {}),
          };
        })().catch((error) => ({ ok: false, error: String(error?.message ?? error) }));

        const redminePromise = (async () => {
          const [issuesResult, updatesResult, instancesResult] = await Promise.allSettled([
            call('office_redmine', { action: 'my_issues', role: 'all', state: 'open', limit: 10, include_notes: true, instance }),
            call('office_redmine', { action: 'my_updates', since, state: 'open', limit: 10, instance }),
            call('office_redmine', { action: 'instances', probe: false }),
          ]);
          const issues = issuesResult.status === 'fulfilled' ? issuesResult.value : null;
          const updates = updatesResult.status === 'fulfilled' ? updatesResult.value : null;
          if (issues === null && updates === null) {
            throw updatesResult.status === 'rejected' ? updatesResult.reason : issuesResult.reason;
          }
          const instances = instancesResult.status === 'fulfilled' ? (instancesResult.value.items ?? []) : [];
          return {
            ok: true,
            instances,
            counts: issues?.counts ?? updates?.counts ?? {},
            issues: issues?.items ?? [],
            updates: updates?.items ?? [],
            ...(issuesResult.status === 'rejected'
              ? { issuesError: String(issuesResult.reason?.message ?? issuesResult.reason) }
              : {}),
            ...(updatesResult.status === 'rejected'
              ? { updatesError: String(updatesResult.reason?.message ?? updatesResult.reason) }
              : {}),
          };
        })().catch((error) => ({ ok: false, error: String(error?.message ?? error) }));

        const [gitlab, redmine] = await Promise.all([gitlabPromise, redminePromise]);
        return { fetchedAt: new Date().toISOString(), gitlab, redmine };
      },
      gitlab: async (payload) => { await waitRuntime(); return executeByName(definitions, 'office_gitlab', payload); },
      redmine: async (payload) => { await waitRuntime(); return executeByName(definitions, 'office_redmine', payload); },
      metersphere: async (payload) => { await waitRuntime(); return executeByName(definitions, 'office_metersphere', payload); },
      license: async (payload) => { await waitRuntime(); return executeByName(definitions, 'office_license', payload); },
      openstack: async (payload) => { await waitRuntime(); return executeByName(definitions, 'office_openstack', payload); },
    };
    const rawHandlers = {
      'redmine-upload': async ({ body, query }) => {
        await waitRuntime();
        const filename = String(query.get('filename') ?? '').trim() || 'attachment';
        const instance = String(query.get('instance') ?? '').trim();
        const definition = definitions.find((item) => item.name === 'office_redmine');
        if (!definition) throw new Error('未找到工具 office_redmine');
        return definition.execute({
          action: 'attachment_upload',
          filename,
          content_base64: body.toString('base64'),
          ...(instance !== '' ? { instance } : {}),
        }, { callId: 'office-info-upload', signal: AbortSignal.timeout(120000) });
      },
    };
    const dispose = webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      handler: createRouteHandler(ctx, handlers, rawHandlers),
    });
    if (typeof dispose === 'function') {
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => dispose);
      } else {
        // 某些测试/宿主没有 effect 生命周期；无法注册清理时保持既有行为。
      }
    }
  }
}

function executeByName(definitions, name, payload) {
  const def = definitions.find((d) => d.name === name);
  if (!def) throw new Error(`未找到工具 ${name}`);
  const context = { callId: 'office-info-ui' };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    context.signal = AbortSignal.timeout(30000);
  }
  return def.execute(payload?.args ?? payload ?? {}, context);
}

