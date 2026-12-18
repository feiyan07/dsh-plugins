/**
 * License 授权系统工具（owner: 平台实现 B）。
 *
 * 契约：导出 createLicenseTools(config)，返回宿主 ToolDefinition 数组，
 * 工具名固定为 `office_license`。实现参考 docs/CONTRACT.md。
 *
 * 认证：`x-api-key` 头，base 为 https://license.scutech.com。
 *
 * 强制只读（src/lib/readonly.js）：只提供 user / count / approvals / products / modules。
 * 历史上的 request（提交 License 申请）与 download（下载激活文件到本地）属于写/落盘操作，
 * 已移除；若被点名会返回明确的只读拒绝原因。
 */

import { officeTool, dispatch, result, pick, formatTime } from '../lib/format.js';
import { request, buildQuery, OfficeHttpError, truncate } from '../lib/http.js';
import { blockedActionError } from '../lib/readonly.js';

/** DBackup 产品 UUID：count 查询在未显式指定产品时的默认值。 */
const DEFAULT_PRODUCT_UUID = 'd30931b2-4fae-4793-a02a-a3c33dbf1da8';

/** 当前开放的只读 action（顺序即渲染顺序）。 */
const READ_ACTIONS = ['user', 'count', 'approvals', 'products', 'modules'];

/** 已移除的写 action：保留显式拒绝，便于模型理解而不是误认为拼写错误。 */
const BLOCKED_ACTIONS = new Set(['request', 'download']);

/**
 * 把原始错误统一转换成模型可读的中文 Error（带 HTTP 状态码）。
 * @param {string} action
 * @param {any} error
 * @returns {Error}
 */
function toOfficeError(action, error) {
  if (error instanceof OfficeHttpError) {
    const statusPart = error.status === undefined ? '网络错误/超时' : `HTTP ${error.status}`;
    let hint = '';
    if (error.status === 401) hint = '：认证失败或 token 失效';
    else if (error.status === 403) hint = '：当前账号无该端点权限';
    else if (error.status === 404) hint = '：资源不存在';
    else if (error.status === 409) hint = '：资源当前状态不允许该操作';
    else if (error.status === 400) hint = '：请求参数不完整或不合法';
    else if (error.status >= 500) hint = '：服务器内部错误，请稍后重试';
    const detail = error.status === undefined && error.message
      ? `：${truncate(error.message, 300)}`
      : (error.body ? `（${truncate(error.body, 300)}）` : '');
    return new Error(`[license] ${action} 请求失败（${statusPart}）${hint}${detail}`);
  }
  if (error instanceof Error) {
    // dispatch() 等共享层已经带平台前缀的错误不再重复加前缀。
    if (error.message.startsWith('[license]')) return error;
    return new Error(`[license] ${action} 失败：${error.message}`);
  }
  return new Error(`[license] ${action} 失败：${String(error)}`);
}

/**
 * 紧凑地把对象渲染成一行 `k=v | k=v`。
 * @param {any} row
 * @param {number} [maxKeys]
 * @returns {string}
 */
function compactLine(row, maxKeys = 8) {
  if (row === null || typeof row !== 'object') return String(row);
  const parts = [];
  for (const [key, value] of Object.entries(row)) {
    if (parts.length >= maxKeys) break;
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'object') continue;
    parts.push(`${key}=${String(value)}`);
  }
  return parts.join(' | ');
}

/**
 * 取整数并把列表分页参数限制在合理区间。
 * @param {any} value
 * @param {number} fallback
 * @param {number} max
 * @returns {number}
 */
function clampInt(value, fallback, max) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(num, max);
}

/**
 * 创建 License 平台工具。
 * @param {{baseUrl: string, apiKey: string}} config
 * @returns {object[]}
 */
export function createLicenseTools(config = {}) {
  const baseUrl = String(config.baseUrl ?? 'https://license.scutech.com').replace(/\/+$/, '');
  const headers = {
    'x-api-key': String(config.apiKey ?? ''),
    'Content-Type': 'application/json',
  };
  /**
   * 发 GET 请求并返回 { data, headers }。
   * @param {string} pathname
   * @param {{query?: object, ctx?: any, expect?: 'json'|'none'}} [options]
   */
  async function getJson(pathname, options = {}) {
    const { query, ctx, expect = 'json' } = options;
    if (!headers['x-api-key']) {
      throw new Error('[license] 尚未配置登录凭据（apiKey）。请在办公看板的“初始化/凭据设置”中填写；'
        + '或在插件 config.license / 环境变量 OFFICE_LICENSE_API_KEY 中提供。');
    }
    const url = `${baseUrl}${pathname}${buildQuery(query ?? {})}`;
    const response = await request(url, { headers, expect, allowEmpty: true, signal: ctx?.signal });
    return response;
  }

  /** GET /licenser/userinfo */
  async function userInfo(args, ctx) {
    const { data } = await getJson('/licenser/userinfo', { ctx });
    const user = data ?? {};
    const name = `${user.lastname ?? ''}${user.firstname ?? ''}`.trim();
    const roles = Array.isArray(user.roles) ? user.roles.join(',') : '';
    return result('license', 'user', {
      summary: `${user.uid ?? ''}（${name}）id=${user.id ?? ''} 角色=${roles}`,
      lines: [
        `- 用户：${name || '(未知)'}（${user.uid ?? ''}）id=${user.id ?? ''} 角色=${roles || '无'}`,
        `- 公司=${user.company ?? ''} 部门=${user.department ?? ''} 邮箱=${user.email ?? ''}`,
        `- 授权计数 count=${user.count ?? 0} 2FA=${user.otp_required ? '启用' : '未启用'} 禁用=${user.disabled === true}`,
      ],
      items: [pick(user, {
        id: null, uid: null, firstname: null, lastname: null, email: null,
        company: null, department: null, roles: null, count: null,
        disabled: null, otp_required: null, auth_type: null,
      })],
    });
  }

  /**
   * 授权次数。
   * - 无 host_uuid：GET /licenser/userinfo 的 count 字段（累计生成授权次数，实测可用）。
   * - 有 host_uuid：GET /licenser/count?host_uuid=&product_uuid=&offset=&limit=
   *   （注意：该端点空参会返回 400，必须同时带 host_uuid + product_uuid，实测带参 200）。
   */
  async function count(args, ctx) {
    const hostUuid = typeof args.host_uuid === 'string' ? args.host_uuid.trim() : '';
    if (hostUuid === '') {
      const { data } = await getJson('/licenser/userinfo', { ctx });
      const total = Number.isInteger(data?.count) ? data.count : 0;
      return result('license', 'count', {
        summary: `累计生成授权 ${total} 次`,
        lines: [
          `- 累计生成授权次数 count=${total}（来源 /licenser/userinfo）`,
          '- 未提供 host_uuid；如需按主机查询授权记录，请再传 host_uuid（可选 product_uuid）',
        ],
        items: [{ scope: 'account', count: total, source: '/licenser/userinfo' }],
        note: '按主机维度查询需要 host_uuid；GET /licenser/count 空参返回 HTTP 400，'
          + '带 host_uuid + product_uuid + offset/limit 时实测可用。',
      });
    }

    const productUuid = typeof args.product_uuid === 'string' && args.product_uuid.trim() !== ''
      ? args.product_uuid.trim()
      : DEFAULT_PRODUCT_UUID;
    const offset = clampInt(args.offset, 0, 1_000_000);
    const limit = Math.max(1, clampInt(args.limit, 20, 100));
    const { data } = await getJson('/licenser/count', {
      query: { host_uuid: hostUuid, product_uuid: productUuid, offset, limit },
      ctx,
    });
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const total = Number.isInteger(data?.count) ? data.count : rows.length;
    return result('license', 'count', {
      summary: `主机授权记录 ${total} 条（product=${productUuid}）`,
      lines: [
        `- 主机 host_uuid=${hostUuid} 产品 product_uuid=${productUuid}`,
        `- 授权记录 count=${data?.count ?? rows.length} 试用续期 trial_renew_count=${data?.trial_renew_count ?? 0}`,
        ...rows.slice(0, 10).map((row) => `- ${compactLine(row, 10)}`),
      ],
      items: rows.map((row) => (row !== null && typeof row === 'object' ? row : String(row))),
      total,
    });
  }

  /** GET /licenser/approvals/mine?offset=&limit=&search=&state= */
  async function approvals(args, ctx) {
    const offset = clampInt(args.offset, 0, 1_000_000);
    const limit = Math.max(1, clampInt(args.limit, 20, 100));
    const { data } = await getJson('/licenser/approvals/mine', {
      query: { offset, limit, search: args.search, state: args.state },
      ctx,
    });
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const total = Number.isInteger(data?.total) ? data.total : rows.length;
    const items = rows.map((row) => {
      const item = pick(row, {
        id: null, request_uuid: null, product_uuid: null, product_name: null,
        customer: null, contract: null, state: null, usage: null,
        creation_time: null, updated_time: null, key_file_path: null,
      });
      if (item.creation_time !== undefined) item.creation_time = formatTime(item.creation_time);
      if (item.updated_time !== undefined) item.updated_time = formatTime(item.updated_time);
      return item;
    });
    return result('license', 'approvals', {
      summary: `我的申请 / 审批 ${total} 条`,
      lines: items.length === 0
        ? ['- 暂无申请或审批记录']
        : items.slice(0, 20).map((item) => `- ${compactLine(item, 9)}`),
      items,
      total,
    });
  }

  /** GET /licenser/products 或 /licenser/products/<id> */
  async function products(args, ctx) {
    if (args.product_id !== undefined && args.product_id !== null) {
      const id = Number.parseInt(args.product_id, 10);
      if (!Number.isInteger(id) || id <= 0) throw new Error('product_id 必须是正整数');
      const { data } = await getJson(`/licenser/products/${id}`, { ctx });
      const product = data ?? {};
      const versions = Array.isArray(product.info) ? product.info : [];
      const oems = Array.isArray(product.oem) ? product.oem : [];
      const versionLines = versions.slice(0, 10).map((info) => (
        `- 版本区间 min=${info.min_version ?? ''} max=${info.max_version ?? ''} 属性=${JSON.stringify(info.properties ?? {})}`
      ));
      return result('license', 'products', {
        summary: `${product.name ?? ''}（id=${product.id ?? id}）版本 ${versions.length} 个，OEM ${oems.length} 个`,
        lines: [
          `- 产品：${product.name ?? ''} id=${product.id ?? id} uuid=${product.uuid ?? ''}`,
          ...versionLines,
          ...oems.slice(0, 5).map((oem) => `- OEM：${oem.name ?? ''}（${oem.vendor ?? ''}）id=${oem.id ?? ''}`),
        ],
        items: [{
          id: product.id,
          name: product.name,
          uuid: product.uuid,
          versions: versions.map((info) => pick(info, {
            id: null, min_version: null, max_version: null, properties: null,
          })),
          oem: oems.map((oem) => pick(oem, {
            id: null, name: null, name_internal: null, vendor: null, vendor_id: null,
          })),
        }],
      });
    }

    const { data } = await getJson('/licenser/products', { ctx });
    const rows = Array.isArray(data) ? data : [];
    const items = rows.map((row) => pick(row, { id: null, name: null, uuid: null }));
    return result('license', 'products', {
      summary: `产品 ${items.length} 个`,
      lines: items.map((item) => `- [${item.id}] ${item.name} uuid=${item.uuid}`),
      items,
      total: items.length,
    });
  }

  /** GET /licenser/combo/module_package 与 /licenser/combo/module_set */
  async function modules(args, ctx) {
    const kind = ['all', 'package', 'set'].includes(args.kind) ? args.kind : 'all';
    const offset = clampInt(args.offset, 0, 1_000_000);
    const limit = Math.max(1, clampInt(args.limit, 20, 100));
    const wanted = kind === 'all' ? ['package', 'set'] : [kind];
    const collected = [];
    let serverTotal = 0;
    for (const itemKind of wanted) {
      const endpoint = itemKind === 'package' ? '/licenser/combo/module_package' : '/licenser/combo/module_set';
      const { data } = await getJson(endpoint, { ctx });
      const rows = Array.isArray(data?.rows) ? data.rows : [];
      serverTotal += Number.isInteger(data?.total) ? data.total : rows.length;
      for (const row of rows) {
        collected.push({
          kind: itemKind,
          id: row.id,
          code: row.code,
          name: typeof row.name === 'string' ? row.name.trim() : row.name,
          product_id: row.product_id,
          enable: row.enable,
          protected: row.protected,
          creation_time: formatTime(row.creation_time),
          updated_time: formatTime(row.updated_time),
        });
      }
    }
    const items = collected.slice(offset, offset + limit);
    const note = collected.length > items.length
      ? `共 ${collected.length} 个模块，本次显示第 ${offset + 1}~${offset + items.length} 个；可用 offset/limit 继续翻页`
      : undefined;
    return result('license', 'modules', {
      summary: `模块 ${collected.length} 个，显示 ${items.length} 个`,
      lines: items.map((item) => `- [${item.kind}] ${item.code ?? item.id} ${item.name ?? ''}${item.enable === false ? '（停用）' : ''}`),
      items,
      total: collected.length,
      note,
    });
  }

  const handlers = {
    user: userInfo,
    count,
    approvals,
    products,
    modules,
  };
  const runDispatch = dispatch(handlers, 'license');

  return [officeTool({
    name: 'office_license',
    description:
      '只读查询鼎甲 License 授权系统（https://license.scutech.com）：当前用户、授权次数、'
      + '我的申请/审批、产品目录、模块清单。'
      + '本工具强制只读（READ_ONLY）：不提供 License 申请、激活文件下载等写操作，'
      + '任何创建/修改/删除请求都会在发出前被拒绝。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: READ_ACTIONS,
        description:
          '要执行的操作（全部只读）：user=当前用户信息；'
          + 'count=查授权次数（传 host_uuid 按主机查，否则返回账号级计数）；'
          + 'approvals=我的申请/审批列表；products=产品目录（传 product_id 查单个产品详情）；'
          + 'modules=模块套餐/模块集清单。',
      },
      host_uuid: { type: 'string', description: 'count 用：目标主机 UUID（backupd 主机标识）' },
      product_uuid: { type: 'string', description: `count 用：产品 UUID，默认 DBackup（${DEFAULT_PRODUCT_UUID}）` },
      offset: { type: 'integer', description: '分页偏移，默认 0', minimum: 0 },
      limit: { type: 'integer', description: '每页条数，默认 20，最大 100', minimum: 1, maximum: 100 },
      search: { type: 'string', description: 'approvals 用：搜索关键字' },
      state: { type: 'string', description: 'approvals 用：按审批状态过滤' },
      product_id: { type: 'integer', description: 'products 用：产品 id，传则返回单产品详情', minimum: 1 },
      kind: {
        type: 'string',
        enum: ['all', 'package', 'set'],
        description: 'modules 用：all=套餐+模块集（默认），package=模块套餐，set=模块集',
      },
    },
    execute: async (args, ctx) => {
      if (BLOCKED_ACTIONS.has(args?.action)) {
        throw blockedActionError('license', args.action, READ_ACTIONS);
      }
      try {
        return await runDispatch(args, ctx);
      } catch (error) {
        throw toOfficeError(args?.action, error);
      }
    },
    isConcurrencySafe: () => true,
  })];
}
