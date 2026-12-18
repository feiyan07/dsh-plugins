/**
 * OpenStack 平台工具（owner: 平台实现 B）。
 *
 * 契约：导出 createOpenstackTools(config)，返回宿主 ToolDefinition 数组，
 * 工具名固定为 `office_openstack`。实现参考 docs/CONTRACT.md。
 *
 * 认证：Keystone v3 密码换 token（POST {authUrl}/auth/tokens，属于只读换票），
 * 从响应头 `X-Subject-Token` 取 token，从 `token.catalog` 解析各服务地址。
 *
 * 强制只读（src/lib/readonly.js）：只提供 servers / server / images / flavors /
 * volumes / quotas / networks。历史上的虚拟机生命周期与删除 action
 * （start / stop / reboot / suspend / resume / pause / unpause / delete_server）
 * 会修改线上状态，已移除；若被点名会返回明确的只读拒绝原因。
 */

import { officeTool, dispatch, result, pick, formatTime } from '../lib/format.js';
import { request, buildQuery, OfficeHttpError, truncate } from '../lib/http.js';
import { blockedActionError } from '../lib/readonly.js';

/** catalog 里各服务对应的 service type（按优先级）。 */
const SERVICE_TYPES = {
  compute: ['compute'],
  image: ['image'],
  // 只用 cinder v3：catalog 里同时存在 volume(v1)/volumev2，v1 的 /volumes/detail 实测 404
  volume: ['volumev3', 'cinderv3'],
  network: ['network'],
};

/** 当前开放的只读 action（顺序即渲染顺序）。 */
const READ_ACTIONS = ['servers', 'server', 'images', 'flavors', 'volumes', 'quotas', 'networks'];

/** 已移除的写 action：保留显式拒绝，便于模型理解而不是误认为拼写错误。 */
const BLOCKED_ACTIONS = new Set([
  'start', 'stop', 'reboot', 'suspend', 'resume', 'pause', 'unpause', 'delete_server',
]);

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
      ? `：${truncate(error.message, 400)}`
      : (error.body ? `（${truncate(error.body, 400)}）` : '');
    return new Error(`[openstack] ${action} 请求失败（${statusPart}）${hint}${detail}`);
  }
  if (error instanceof Error) {
    // dispatch() 等共享层已经带平台前缀的错误不再重复加前缀。
    if (error.message.startsWith('[openstack]')) return error;
    return new Error(`[openstack] ${action} 失败：${error.message}`);
  }
  return new Error(`[openstack] ${action} 失败：${String(error)}`);
}

/**
 * 取整数并把分页参数限制在合理区间。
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
 * 统一分页参数：limit 默认 20、最大 100；offset 默认 0。
 * @param {object} args
 * @returns {{limit:number, offset:number, fetchLimit:number}}
 */
function pageArgs(args) {
  const limit = Math.max(1, clampInt(args.limit, 20, 100));
  const offset = clampInt(args.offset, 0, 1_000_000);
  // OpenStack 多数列表接口只有 limit/marker，没有 offset：多取一些再本地切分。
  const fetchLimit = Math.min(offset + limit, 100);
  return { limit, offset, fetchLimit };
}

/**
 * 展开 server.addresses 为 "网络:IP" 列表。
 * @param {Record<string, any[]>} addresses
 * @returns {string[]}
 */
function flattenIps(addresses) {
  if (addresses === null || typeof addresses !== 'object') return [];
  const out = [];
  for (const [network, list] of Object.entries(addresses)) {
    if (!Array.isArray(list)) continue;
    for (const address of list) {
      if (address?.addr) out.push(`${network}:${address.addr}`);
    }
  }
  return out;
}

/**
 * 把 nova server 对象压缩成结构化 item。
 * @param {any} server
 * @param {boolean} [detailed]
 * @returns {object}
 */
function serverItem(server, detailed = false) {
  const item = pick(server, {
    id: null, name: null, status: null,
    created: null, updated: null,
  });
  const ips = flattenIps(server?.addresses);
  if (ips.length > 0) item.ip = ips.join(',');
  if (server?.flavor?.id) item.flavor = server.flavor.id;
  if (server?.image?.id) item.image = server.image.id;
  item.created = formatTime(server?.created);
  item.updated = formatTime(server?.updated);

  if (detailed) {
    item.vmState = server?.['OS-EXT-STS:vm_state'];
    item.taskState = server?.['OS-EXT-STS:task_state'];
    item.powerState = server?.['OS-EXT-STS:power_state'];
    item.keyName = server?.key_name;
    item.host = server?.['OS-EXT-SRV-ATTR:host'];
    item.addresses = server?.addresses;
    item.metadata = server?.metadata;
    item.securityGroups = Array.isArray(server?.security_groups)
      ? server.security_groups.map((group) => group?.name).filter(Boolean)
      : undefined;
    item.volumes = Array.isArray(server?.['os-extended-volumes:volumes_attached'])
      ? server['os-extended-volumes:volumes_attached'].map((volume) => volume?.id).filter(Boolean)
      : undefined;
  }

  // 去掉空值，保证 items 紧凑
  for (const [key, value] of Object.entries(item)) {
    if (value === undefined || value === null || value === '') delete item[key];
  }
  return item;
}

/**
 * 一行紧凑渲染 item。
 * @param {object} item
 * @returns {string}
 */
function itemLine(item) {
  return `- ${Object.entries(item)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
    .join(' | ')}`;
}

/**
 * 创建 OpenStack 平台工具。
 * @param {{authUrl:string, username:string, password:string, projectName:string,
 *          userDomain?:string, projectDomain?:string, region?:string}} config
 * @returns {object[]}
 */
export function createOpenstackTools(config = {}) {
  const authUrl = String(config.authUrl ?? 'http://openstack.scutech.com:5000/v3').replace(/\/+$/, '');
  const region = typeof config.region === 'string' ? config.region.trim() : '';

  /** @type {{token:string, expiresAt:number, projectId:string|undefined, catalog:any[]}|null} */
  let session = null;

  /**
   * Keystone 密码认证，缓存 token 直到临近过期。
   * @param {any} ctx
   * @returns {Promise<{token:string, expiresAt:number, projectId:string|undefined, catalog:any[]}>}
   */
  async function login(ctx) {
    if (session !== null && Date.now() < session.expiresAt - 60_000) return session;

    if (!authUrl || !String(config.username ?? '').trim() || !String(config.password ?? '') || !String(config.projectName ?? '').trim()) {
      throw new Error('[openstack] 尚未配置登录凭据（authUrl/username/password/projectName）。请在办公看板的“初始化/凭据设置”中填写；'
        + '或在插件 config.openstack / 环境变量 OFFICE_OPENSTACK_* 中提供。');
    }
    const body = {
      auth: {
        identity: {
          methods: ['password'],
          password: {
            user: {
              name: String(config.username ?? ''),
              domain: { name: String(config.userDomain ?? 'default') },
              password: String(config.password ?? ''),
            },
          },
        },
        scope: {
          project: {
            name: String(config.projectName ?? ''),
            domain: { name: String(config.projectDomain ?? 'default') },
          },
        },
      },
    };

    let response;
    try {
      response = await request(`${authUrl}/auth/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        json: body,
        signal: ctx?.signal,
      });
    } catch (error) {
      if (error instanceof OfficeHttpError) {
        throw new Error(
          `Keystone 认证失败（HTTP ${error.status ?? '?'}）：请检查 authUrl / 用户名 / 密码 / 项目名 / 域是否正确`
          + (error.body ? `；服务端返回：${truncate(error.body, 200)}` : ''),
        );
      }
      throw error;
    }

    const token = response.headers.get('x-subject-token');
    if (typeof token !== 'string' || token === '') {
      throw new Error('Keystone 认证成功但响应缺少 X-Subject-Token 头');
    }
    const tokenInfo = response.data?.token ?? {};
    const expiresAt = Number.isFinite(Date.parse(tokenInfo.expires_at ?? ''))
      ? Date.parse(tokenInfo.expires_at)
      : Date.now() + 3_600_000;

    session = {
      token,
      expiresAt,
      projectId: tokenInfo.project?.id,
      catalog: Array.isArray(tokenInfo.catalog) ? tokenInfo.catalog : [],
    };
    return session;
  }

  /**
   * 从 catalog 解析服务端点，优先 public 接口。
   * @param {any[]} catalog
   * @param {keyof SERVICE_TYPES} service
   * @returns {string|undefined}
   */
  function resolveEndpoint(catalog, service) {
    for (const type of SERVICE_TYPES[service]) {
      const services = catalog.filter((entry) => entry?.type === type);
      for (const entry of services) {
        let endpoints = Array.isArray(entry.endpoints) ? entry.endpoints : [];
        if (region !== '') {
          const byRegion = endpoints.filter((endpoint) => endpoint?.region === region || endpoint?.region_id === region);
          if (byRegion.length > 0) endpoints = byRegion;
        }
        for (const interfaceName of ['public', 'internal', 'admin']) {
          const endpoint = endpoints.find((candidate) => candidate?.interface === interfaceName && typeof candidate.url === 'string');
          if (endpoint !== undefined) return endpoint.url.replace(/\/+$/, '');
        }
      }
    }
    return undefined;
  }

  /**
   * 调用 OpenStack REST API；401 时清缓存重登一次。
   * @param {keyof SERVICE_TYPES} service
   * @param {string} pathname
   * @param {{method?:string, json?:any, expect?:'json'|'none', retryOn401?:boolean}} [options]
   * @param {any} [ctx]
   * @returns {Promise<{status:number, headers:Headers, data:any, text:string}>}
   */
  async function apiCall(service, pathname, options = {}, ctx) {
    const current = await login(ctx);
    const endpoint = resolveEndpoint(current.catalog, service);
    if (endpoint === undefined) {
      throw new Error(`Keystone catalog 中找不到 ${service} 服务端点（检查项目权限或 region 配置）`);
    }

    const { method = 'GET', json, expect = 'json', retryOn401 = true } = options;
    const url = `${endpoint}${pathname}`;
    const headers = { 'X-Auth-Token': current.token };
    if (json !== undefined) headers['Content-Type'] = 'application/json';

    try {
      return await request(url, {
        method,
        headers,
        json,
        expect,
        allowEmpty: true,
        signal: ctx?.signal,
      });
    } catch (error) {
      if (error instanceof OfficeHttpError && error.status === 401 && retryOn401) {
        session = null;
        return apiCall(service, pathname, { ...options, retryOn401: false }, ctx);
      }
      throw error;
    }
  }

  /**
   * 按 id 或名称定位服务器：先 GET /servers/<id>，404 再按名称在 /servers/detail 里匹配。
   * @param {any} serverArg
   * @param {any} ctx
   * @returns {Promise<any>} nova server 对象
   */
  async function resolveServer(serverArg, ctx) {
    const query = typeof serverArg === 'string' ? serverArg.trim() : '';
    if (query === '') {
      throw new Error('该操作需要 server（服务器 id 或名称）');
    }

    let byIdError;
    try {
      const { data } = await apiCall('compute', `/servers/${encodeURIComponent(query)}`, {}, ctx);
      if (data?.server) return data.server;
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || error.status !== 404) throw error;
      byIdError = error;
    }

    // 404：按名称查（nova 的 name 过滤是前缀/正则式，先在服务端过滤）
    const match = (servers) => {
      const exact = servers.filter((server) => server?.name === query);
      return exact.length > 0
        ? exact
        : servers.filter((server) => String(server?.name ?? '').includes(query));
    };

    let fuzzy = [];
    try {
      const { data } = await apiCall('compute', `/servers/detail${buildQuery({ name: query, limit: 100 })}`, {}, ctx);
      fuzzy = match(Array.isArray(data?.servers) ? data.servers : []);
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || error.status !== 400) throw error;
    }

    // 服务端 name 过滤是前缀匹配，非前缀子串可能查不到：再拉一页本地匹配兜底
    if (fuzzy.length === 0) {
      const { data } = await apiCall('compute', `/servers/detail${buildQuery({ limit: 100 })}`, {}, ctx);
      fuzzy = match(Array.isArray(data?.servers) ? data.servers : []);
    }

    if (fuzzy.length === 1) return fuzzy[0];
    if (fuzzy.length === 0) {
      throw new Error(
        `服务器不存在：${query}（按 id 查询亦未找到${byIdError?.status ? `，HTTP ${byIdError.status}` : ''}）`,
      );
    }
    const candidates = fuzzy.map((server) => `${server.name}（${server.id}）`).join('、');
    throw new Error(`服务器名称「${query}」匹配到 ${fuzzy.length} 台，请改用唯一 id：${candidates}`);
  }

  /** action=servers：GET {nova}/servers/detail?limit= */
  async function listServers(args, ctx) {
    const { limit, offset, fetchLimit } = pageArgs(args);
    const { data } = await apiCall('compute', `/servers/detail${buildQuery({
      limit: fetchLimit,
      name: args.name,
      status: args.status,
    })}`, {}, ctx);
    const all = Array.isArray(data?.servers) ? data.servers : [];
    const items = all.slice(offset, offset + limit).map((server) => serverItem(server));
    return result('openstack', 'servers', {
      summary: `服务器 ${items.length} 台`,
      lines: items.length === 0 ? ['- 没有匹配的服务器'] : items.map(itemLine),
      items,
      total: items.length,
      note: all.length >= fetchLimit && fetchLimit === 100 ? '服务端返回已达单页上限 100，可能有更多结果，请用 name/status 过滤' : undefined,
    });
  }

  /** action=server：查看单台服务器详情（id 或名称） */
  async function showServer(args, ctx) {
    const server = await resolveServer(args.server, ctx);
    const item = serverItem(server, true);
    return result('openstack', 'server', {
      summary: `${item.name}（${item.id}）状态=${item.status ?? ''}`,
      lines: [itemLine(item)],
      items: [item],
    });
  }

  /** action=images：GET {glance}/v2/images?limit= */
  async function listImages(args, ctx) {
    const { limit, offset, fetchLimit } = pageArgs(args);
    const { data } = await apiCall('image', `/v2/images${buildQuery({
      limit: fetchLimit,
      name: args.name,
      status: args.status,
    })}`, {}, ctx);
    const all = Array.isArray(data?.images) ? data.images : [];
    const items = all.slice(offset, offset + limit).map((image) => {
      const item = pick(image, {
        id: null, name: null, status: null, size: null,
        disk_format: null, container_format: null, visibility: null,
        protected: null, owner: null,
      });
      const created = formatTime(image?.created_at);
      if (created !== undefined) item.created = created;
      return item;
    });
    return result('openstack', 'images', {
      summary: `镜像 ${items.length} 个`,
      lines: items.length === 0 ? ['- 没有匹配的镜像'] : items.map(itemLine),
      items,
      total: items.length,
    });
  }

  /** action=flavors：GET {nova}/flavors/detail（名称过滤在本地做） */
  async function listFlavors(args, ctx) {
    const { limit, offset } = pageArgs(args);
    const { data } = await apiCall('compute', '/flavors/detail', {}, ctx);
    let all = Array.isArray(data?.flavors) ? data.flavors : [];
    const name = typeof args.name === 'string' ? args.name.trim() : '';
    if (name !== '') {
      all = all.filter((flavor) => String(flavor?.name ?? '').includes(name) || String(flavor?.id ?? '') === name);
    }
    const items = all.slice(offset, offset + limit).map((flavor) => {
      const item = pick(flavor, {
        id: null, name: null, vcpus: null, ram: null, disk: null,
        swap: null, ephemeral: null, rxtx_factor: null,
      });
      const isPublic = flavor?.['os-flavor-access:is_public'];
      if (isPublic !== undefined) item.is_public = isPublic;
      return item;
    });
    return result('openstack', 'flavors', {
      summary: `规格 ${items.length} 个`,
      lines: items.length === 0 ? ['- 没有匹配的规格'] : items.map(itemLine),
      items,
      total: items.length,
    });
  }

  /** action=volumes：GET {cinder}/volumes/detail?limit= */
  async function listVolumes(args, ctx) {
    const { limit, offset, fetchLimit } = pageArgs(args);
    const { data } = await apiCall('volume', `/volumes/detail${buildQuery({
      limit: fetchLimit,
      name: args.name,
      status: args.status,
    })}`, {}, ctx);
    const all = Array.isArray(data?.volumes) ? data.volumes : [];
    const items = all.slice(offset, offset + limit).map((volume) => {
      const item = pick(volume, {
        id: null, name: null, status: null, size: null,
        volume_type: null, availability_zone: null, bootable: null,
      });
      const created = formatTime(volume?.created_at);
      if (created !== undefined) item.created = created;
      const attachments = Array.isArray(volume?.attachments) ? volume.attachments : [];
      if (attachments.length > 0) {
        item.attached_to = attachments
          .map((attachment) => `${attachment?.server_id ?? ''}${attachment?.device ? `@${attachment.device}` : ''}`)
          .filter((text) => text !== '');
      }
      return item;
    });
    return result('openstack', 'volumes', {
      summary: `云硬盘 ${items.length} 块`,
      lines: items.length === 0 ? ['- 没有匹配的云硬盘'] : items.map(itemLine),
      items,
      total: items.length,
    });
  }

  /** action=quotas：GET {nova}/os-quota-sets/<projectId>?usage=true */
  async function showQuotas(args, ctx) {
    const current = await login(ctx);
    const projectId = typeof args.project_id === 'string' && args.project_id.trim() !== ''
      ? args.project_id.trim()
      : current.projectId;
    if (typeof projectId !== 'string' || projectId === '') {
      throw new Error('无法确定项目 id：token 中没有 project.id，请显式传 project_id');
    }
    const { data } = await apiCall('compute', `/os-quota-sets/${encodeURIComponent(projectId)}?usage=true`, {}, ctx);
    const quotaSet = data?.quota_set ?? {};
    const items = Object.entries(quotaSet)
      .filter(([resource]) => resource !== 'id')
      .map(([resource, value]) => {
        if (value !== null && typeof value === 'object') {
          return { resource, in_use: value.in_use, reserved: value.reserved, limit: value.limit };
        }
        return { resource, limit: value };
      })
      .map((item) => {
        for (const [key, value] of Object.entries(item)) {
          if (value === undefined || value === null) delete item[key];
        }
        return item;
      });
    return result('openstack', 'quotas', {
      summary: `项目 ${projectId} 配额 ${items.length} 项`,
      lines: items.length === 0 ? ['- 配额列表为空'] : items.map(itemLine),
      items,
      total: items.length,
      note: 'limit=-1 表示不限制',
    });
  }

  /** action=networks：GET {neutron}/v2.0/networks?limit= */
  async function listNetworks(args, ctx) {
    const { limit, offset, fetchLimit } = pageArgs(args);
    const { data } = await apiCall('network', `/v2.0/networks${buildQuery({
      limit: fetchLimit,
      name: args.name,
      status: args.status,
    })}`, {}, ctx);
    const all = Array.isArray(data?.networks) ? data.networks : [];
    const items = all.slice(offset, offset + limit).map((network) => pick(network, {
      id: null, name: null, status: null, shared: null,
      admin_state_up: null, subnets: null, tenant_id: null,
      'provider:network_type': null, 'provider:physical_network': null,
      'router:external': null,
    }));
    return result('openstack', 'networks', {
      summary: `网络 ${items.length} 个`,
      lines: items.length === 0 ? ['- 没有匹配的网络'] : items.map(itemLine),
      items,
      total: items.length,
    });
  }

  const handlers = {
    servers: listServers,
    server: showServer,
    images: listImages,
    flavors: listFlavors,
    volumes: listVolumes,
    quotas: showQuotas,
    networks: listNetworks,
  };
  const runDispatch = dispatch(handlers, 'openstack');

  return [officeTool({
    name: 'office_openstack',
    description:
      '只读查询公司 OpenStack（Keystone v3 密码认证）：虚拟机列表/详情、镜像、规格、云硬盘、'
      + '配额、网络。'
      + '本工具强制只读（READ_ONLY）：不提供开机、关机、重启、挂起、恢复、暂停、删除等'
      + '变更虚拟机状态的写操作，任何这类请求都会在发出前被拒绝。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: READ_ACTIONS,
        description:
          '要执行的操作（全部只读）：servers=虚拟机列表；server=虚拟机详情；images=镜像；'
          + 'flavors=规格；volumes=云硬盘；quotas=配额；networks=网络。',
      },
      server: { type: 'string', description: '服务器 id 或名称；仅 action=server 必填' },
      limit: { type: 'integer', description: '列表返回条数，默认 20，最大 100', minimum: 1, maximum: 100 },
      offset: { type: 'integer', description: '列表偏移，默认 0（本地分页）', minimum: 0 },
      name: { type: 'string', description: '列表过滤：按名称（部分匹配；servers/images/volumes/networks 支持服务端过滤）' },
      status: { type: 'string', description: '列表过滤：按状态，如 ACTIVE / SHUTOFF / available' },
      project_id: { type: 'string', description: 'quotas 用：项目 id，默认当前 token 的 project.id' },
    },
    execute: async (args, ctx) => {
      if (BLOCKED_ACTIONS.has(args?.action)) {
        throw blockedActionError('openstack', args.action, READ_ACTIONS);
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
