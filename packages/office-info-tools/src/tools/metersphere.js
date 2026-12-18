/**
 * MeterSphere 平台工具（owner: 平台实现 A）。
 *
 * 工具名固定为 `office_metersphere`，只读：用户 / 工作空间 / 项目 / 测试计划 /
 * 计划用例 / 计划报告 / 用例 / 执行报告。
 *
 * 认证：AK/SK 签名头（不是 Bearer）
 *   accessKey: <accessKey>
 *   signature: base64(AES-128-CBC(key=secretKey, iv=accessKey, PKCS7(accessKey + "|" + uuid4 + "|" + Date.now())))
 * 每个请求现算签名，避免时间戳过期。
 *
 * 实测要点（2026-10-23）：
 * - 响应包裹为 { success, message, data }；分页字段在 data.listObject / data.itemCount / data.pageCount。
 * - API 模块前缀是 `/api`，功能用例（track）路由实际挂在根路径 `/track/...`（不是 `/api/track/...`）。
 * - 权限不足/接口不存在时工具返回 note，不抛原始异常：
 *   `/api/api/testcase/list/...` 可能 403 PROJECT_API_DEFINITION:READ。
 */

import { createCipheriv, randomUUID } from 'node:crypto';

import { officeTool, dispatch, result, pick, formatTime } from '../lib/format.js';
import { request, truncate, OfficeHttpError } from '../lib/http.js';

/** 单页最大条数。 */
const MAX_LIMIT = 100;
/** 报告检索最多扫描的分页数（每页 size 条），避免超大项目拖慢查询。 */
const REPORT_SCAN_PAGES = 5;
/** 默认工作空间回退值（质量部），仅当用户信息与工作空间列表都拿不到时使用。 */
const FALLBACK_WORKSPACE_ID = 'cdcd74a5-f41c-11eb-af56-0242ac1e0a03';

/**
 * 生成本次请求的 AK/SK 签名头。每个请求现算，uuid 与时间戳都不同。
 * @param {string} accessKey
 * @param {string} secretKey
 * @returns {Record<string, string>}
 */
function signatureHeaders(accessKey, secretKey) {
  const combo = `${accessKey}|${randomUUID()}|${Date.now()}`;
  const cipher = createCipheriv(
    'aes-128-cbc',
    Buffer.from(secretKey, 'utf8'),
    Buffer.from(accessKey, 'utf8'),
  );
  const signature = Buffer.concat([cipher.update(combo, 'utf8'), cipher.final()]).toString('base64');
  return {
    accessKey,
    signature,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

/**
 * 把 MeterSphere 错误转成可读中文说明。
 * @param {unknown} error
 * @returns {string}
 */
function describeError(error) {
  if (error instanceof OfficeHttpError) {
    const status = error.status ?? 0;
    const bodyText = typeof error.body === 'string' ? error.body : '';
    let remoteMessage = '';
    if (bodyText !== '') {
      try {
        const parsed = JSON.parse(bodyText);
        remoteMessage = String(parsed?.message ?? parsed?.error ?? '');
      } catch {
        remoteMessage = bodyText;
      }
    }
    if (status === 403) {
      return `账号权限不足（HTTP 403）${remoteMessage ? `：${remoteMessage}` : ''}`;
    }
    if (status === 404) {
      return `接口不存在（HTTP 404）${remoteMessage ? `：${remoteMessage}` : ''}`;
    }
    if (status === 401) {
      return `认证失败（HTTP 401）${remoteMessage ? `：${remoteMessage}` : ''}`;
    }
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * 解析分页参数。MeterSphere 用 page/size，这里同时兼容 limit/offset。
 * @param {any} args
 * @returns {{page: number, size: number, offset: number, sliceStart: number}}
 */
function pageArgs(args) {
  const rawLimit = Number(args?.limit ?? 20);
  const size = Number.isFinite(rawLimit) ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(rawLimit))) : 20;
  const rawPage = Number(args?.page ?? 1);
  const rawOffset = Number(args?.offset ?? 0);
  if (Number.isFinite(rawOffset) && rawOffset > 0) {
    const offset = Math.trunc(rawOffset);
    return {
      page: Math.floor(offset / size) + 1,
      size,
      offset,
      sliceStart: offset % size,
    };
  }
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
  return { page, size, offset: (page - 1) * size, sliceStart: 0 };
}

/**
 * 从分页包裹里取列表与总数。
 * @param {any} data 已解包后的 data 字段
 * @returns {{list: any[], total: number|undefined, pageCount: number|undefined}}
 */
function unwrapPage(data) {
  const list = Array.isArray(data?.listObject)
    ? data.listObject
    : (Array.isArray(data) ? data : []);
  return {
    list,
    total: Number.isInteger(data?.itemCount) ? data.itemCount : undefined,
    pageCount: Number.isInteger(data?.pageCount) ? data.pageCount : undefined,
  };
}

/**
 * 构造 MeterSphere 工具。
 * @param {{baseUrl: string, accessKey: string, secretKey: string, workspaceId?: string}} config
 * @returns {object[]} 宿主 ToolDefinition 数组
 */
export function createMetersphereTools(config) {
  const baseUrl = String(config?.baseUrl ?? '').replace(/\/+$/, '');
  const accessKey = String(config?.accessKey ?? '');
  const secretKey = String(config?.secretKey ?? '');
  const configWorkspaceId = config?.workspaceId ? String(config.workspaceId) : '';


  /** @type {{at:number, workspaceId:string, list:any[]}|null} */
  let projectCache = null;

  /**
   * 发请求并按 { success, message, data } 解包；success=false 时抛错。
   * @param {string} path 以 `/` 开头的路径（含 /api 或 /track 前缀）
   * @param {object} [options]
   * @param {'GET'|'POST'} [options.method]
   * @param {any} [options.json]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<{data: any, raw: any, status: number}>}
   */
  async function call(path, { method = 'GET', json, signal } = {}) {
    if (baseUrl === '' || accessKey === '' || secretKey === '') {
      throw new Error('[metersphere] 尚未配置登录凭据（baseUrl/accessKey/secretKey）。请在办公看板的“初始化/凭据设置”中填写；'
        + '或在插件 config.metersphere / 环境变量 OFFICE_METERSPHERE_* 中提供。');
    }
    const url = `${baseUrl}${path}`;
    const headers = signatureHeaders(accessKey, secretKey);
    const response = await request(url, {
      method,
      headers,
      json: method === 'POST' ? (json ?? {}) : undefined,
      signal,
      timeoutMs: 45000,
    });
    const payload = response.data ?? {};
    if (payload !== null && typeof payload === 'object' && payload.success === false) {
      throw new OfficeHttpError(
        `MeterSphere 接口返回失败：${payload.message ?? '未知错误'}（${method} ${path}）`,
        { status: response.status, url, method, body: JSON.stringify(payload).slice(0, 2000) },
      );
    }
    return { data: payload?.data, raw: payload, status: response.status };
  }

  /**
   * 解析工作空间 id：显式参数 > 配置 > 当前用户 lastWorkspaceId > 工作空间列表首个。
   * @param {any} args
   * @param {AbortSignal} [signal]
   * @returns {Promise<string>}
   */
  async function resolveWorkspaceId(args, signal) {
    const explicit = args?.workspace_id ?? args?.workspace;
    if (explicit !== undefined && String(explicit).trim() !== '') return String(explicit).trim();
    if (configWorkspaceId !== '') return configWorkspaceId;
    try {
      const { data } = await call('/api/user/info', { signal });
      const last = data?.lastWorkspaceId;
      if (typeof last === 'string' && last !== '') return last;
    } catch {
      // 忽略：下面用工作空间列表兜底
    }
    try {
      const { data } = await call('/api/workspace/list/userworkspace', { signal });
      const first = Array.isArray(data) ? data[0] : data;
      if (first?.id) return String(first.id);
    } catch {
      // 忽略：使用内置默认工作空间
    }
    return FALLBACK_WORKSPACE_ID;
  }

  /**
   * 拉取工作空间下全部项目（带 60 秒缓存）。
   * @param {any} args
   * @param {AbortSignal} [signal]
   * @returns {Promise<{workspaceId: string, list: any[]}>}
   */
  async function loadProjects(args, signal) {
    const workspaceId = await resolveWorkspaceId(args, signal);
    const now = Date.now();
    if (projectCache !== null && projectCache.workspaceId === workspaceId && now - projectCache.at < 60_000) {
      return { workspaceId, list: projectCache.list };
    }
    const { data } = await call(`/api/project/listAll/${encodeURIComponent(workspaceId)}`, { signal });
    const list = Array.isArray(data) ? data : [];
    projectCache = { at: now, workspaceId, list };
    return { workspaceId, list };
  }

  /**
   * 解析项目 id：接受 UUID，也接受项目名称（模糊匹配）。
   * @param {any} args
   * @param {AbortSignal} [signal]
   * @returns {Promise<string|undefined>}
   */
  async function resolveProjectId(args, signal) {
    const raw = args?.project_id ?? args?.project;
    if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
    const value = String(raw).trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
      return value;
    }
    const { list } = await loadProjects(args, signal);
    const lower = value.toLowerCase();
    const exact = list.filter((project) => String(project?.name ?? '').toLowerCase() === lower);
    const partial = list.filter((project) => String(project?.name ?? '').toLowerCase().includes(lower));
    const matched = exact.length > 0 ? exact : partial;
    if (matched.length === 1) return String(matched[0].id);
    const names = list.map((project) => project?.name).filter(Boolean).join('、');
    if (matched.length === 0) {
      throw new Error(`[metersphere] 找不到项目「${value}」；当前工作空间可用项目：${names || '（无）'}`);
    }
    throw new Error(
      `[metersphere] 项目名「${value}」匹配到 ${matched.length} 个：${matched.map((project) => project.name).join('、')}；请改用 project_id（UUID）`,
    );
  }

  /**
   * 当前用户信息（并用 /api/system/version 自检签名）。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function user(args, ctx) {
    const info = await call('/api/user/info', { signal: ctx?.signal });
    const data = info.data ?? {};
    let version;
    let versionError;
    try {
      const versionResponse = await call('/api/system/version', { signal: ctx?.signal });
      version = versionResponse.data;
    } catch (error) {
      versionError = describeError(error);
    }
    const noteParts = [];
    if (versionError !== undefined) noteParts.push(`平台版本查询失败：${versionError}`);
    if (data.lastWorkspaceId) noteParts.push(`默认工作空间 id=${data.lastWorkspaceId}`);
    return result('metersphere', 'user', {
      summary: `${data.name ?? data.id ?? '?'}${version ? `（MeterSphere ${version}）` : ''}`,
      lines: [
        `- id=${data.id ?? '?'} 姓名=${data.name ?? '?'} 邮箱=${data.email ?? '-'}`,
        `- 来源=${data.source ?? '-'} 状态=${data.status ?? '-'} 语言=${data.language ?? '-'}`,
        `- 平台版本=${version ?? '未知'} 默认工作空间=${data.lastWorkspaceId ?? '-'}`,
      ],
      items: [{
        id: data.id,
        name: data.name,
        email: data.email,
        source: data.source,
        status: data.status,
        language: data.language,
        lastWorkspaceId: data.lastWorkspaceId,
        lastProjectId: data.lastProjectId,
        version,
      }],
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 当前用户可访问的工作空间列表。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function workspaces(args, ctx) {
    const { data } = await call('/api/workspace/list/userworkspace', { signal: ctx?.signal });
    const list = Array.isArray(data) ? data : [];
    const items = list.map((workspace) => ({
      ...pick(workspace, { id: null, name: null, description: null }),
      createTime: formatTime(workspace.createTime),
      updateTime: formatTime(workspace.updateTime),
    }));
    return result('metersphere', 'workspaces', {
      summary: '当前用户可访问的工作空间',
      lines: list.map((workspace) => `- ${workspace.id} ${workspace.name}${workspace.description ? `（${truncate(workspace.description, 60)}）` : ''}`),
      items,
      total: list.length,
      note: 'projects / test_plans 等 action 需要 workspace_id；不传时按当前用户默认工作空间。',
    });
  }

  /**
   * 工作空间下的项目列表（支持 keyword 过滤与分页）。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function projects(args, ctx) {
    const { workspaceId, list } = await loadProjects(args, ctx?.signal);
    const keyword = String(args?.keyword ?? '').trim().toLowerCase();
    const filtered = keyword === ''
      ? list
      : list.filter((project) => String(project?.name ?? '').toLowerCase().includes(keyword)
        || String(project?.id ?? '').toLowerCase().includes(keyword));
    const { offset, size, sliceStart } = pageArgs(args);
    const visible = filtered.slice(sliceStart, sliceStart + size);
    const items = visible.map((project) => ({
      ...pick(project, {
        id: null,
        name: null,
        description: null,
        workspaceId: null,
        platform: null,
        redmineId: null,
        createUserName: null,
      }),
      createTime: formatTime(project.createTime),
      updateTime: formatTime(project.updateTime),
    }));
    return result('metersphere', 'projects', {
      summary: `工作空间 ${workspaceId} 的项目（返回 ${visible.length} 个）`,
      lines: visible.map((project) => {
        const extra = [
          project.platform ? `平台=${project.platform}` : '',
          project.redmineId ? `Redmine#${project.redmineId}` : '',
          project.createUserName ? `创建人=${project.createUserName}` : '',
        ].filter(Boolean).join(' ');
        return `- ${project.id} ${project.name}${extra ? ` | ${extra}` : ''}`;
      }),
      items,
      total: filtered.length,
      note: `项目列表接口一次返回全部项目（当前 ${list.length} 个），keyword/limit/offset 由工具端处理；test_plans 等 action 的 project 参数可传项目名或 UUID。`,
    });
  }

  /**
   * 测试计划列表。
   * 优先用 /track/test/plan/list（带用例数等统计），404 时回退 /api/test/plan/list/all。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function testPlans(args, ctx) {
    const projectId = await resolveProjectId(args, ctx?.signal);
    const keyword = String(args?.keyword ?? '').trim();
    const { page, size, sliceStart } = pageArgs(args);
    const body = {};
    if (projectId !== undefined) body.projectId = projectId;
    if (keyword !== '') body.name = keyword;

    let source = '/track/test/plan/list';
    let response;
    try {
      response = await call(`${source}/${page}/${size}`, { method: 'POST', json: body, signal: ctx?.signal });
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || ![403, 404].includes(error.status)) throw error;
      source = '/api/test/plan/list/all';
      body.projectId = projectId;
      response = await call(`${source}/${page}/${size}`, { method: 'POST', json: body, signal: ctx?.signal });
    }
    const { list, total, pageCount } = unwrapPage(response.data);
    const visible = list.slice(sliceStart, sliceStart + size);
    const items = visible.map((plan) => ({
      ...pick(plan, {
        id: null,
        name: null,
        status: null,
        stage: null,
        description: null,
        projectId: null,
        projectName: null,
        creator: null,
        nodePath: null,
        testPlanTestCaseCount: null,
        testPlanApiCaseCount: null,
        testPlanApiScenarioCount: null,
        passRate: null,
        testRate: null,
        passed: null,
        tested: null,
        total: null,
        reportId: null,
      }),
      createTime: formatTime(plan.createTime),
      updateTime: formatTime(plan.updateTime),
      plannedStartTime: formatTime(plan.plannedStartTime),
      plannedEndTime: formatTime(plan.plannedEndTime),
      actualEndTime: formatTime(plan.actualEndTime),
    }));
    const noteParts = [];
    if (projectId === undefined) noteParts.push('未指定 project，返回当前工作空间全部项目的测试计划，结果可能较多');
    if (Number.isInteger(total) && Number.isInteger(pageCount) && page < pageCount) {
      noteParts.push(`分页：第 ${page}/${pageCount} 页，共 ${total} 条；用 page 或 offset 翻页（limit≤${MAX_LIMIT}）`);
    }
    if (source !== '/track/test/plan/list') noteParts.push(`track 计划接口受限，已回退 ${source}`);
    if (list.length === 0) noteParts.push('没有匹配的测试计划（接口返回空列表）。');
    return result('metersphere', 'test_plans', {
      summary: `${projectId ? '项目内' : '工作空间内'}测试计划（本页 ${visible.length} 条）`,
      lines: visible.map((plan) => {
        const counts = plan.testPlanTestCaseCount !== undefined && plan.testPlanTestCaseCount !== null
          ? ` 功能用例=${plan.testPlanTestCaseCount}` : '';
        return `- ${plan.id} ${truncate(plan.name ?? '', 70)} | 状态=${plan.status ?? '?'}${counts} | 项目=${plan.projectName ?? plan.projectId ?? '?'} | 创建人=${plan.creator ?? plan.createUser ?? '?'} | 创建=${formatTime(plan.createTime) ?? '-'}`;
      }),
      items,
      total,
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 测试计划下的用例（功能用例，track 路由）。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function planCases(args, ctx) {
    const planId = String(args?.plan_id ?? '').trim();
    if (planId === '') {
      throw new Error('[metersphere] plan_cases action 需要 plan_id（计划 UUID，可从 test_plans 获取）');
    }
    let projectId = await resolveProjectId(args, ctx?.signal);
    let plan;
    try {
      const response = await call(`/track/test/plan/get/${encodeURIComponent(planId)}`, { signal: ctx?.signal });
      plan = response.data;
      if (projectId === undefined && plan?.projectId) projectId = String(plan.projectId);
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || ![403, 404].includes(error.status)) throw error;
    }
    if (projectId === undefined) {
      throw new Error('[metersphere] plan_cases 需要 project（项目名或 UUID）以解析计划所属项目；也可先调用 test_plans');
    }
    const { page, size, sliceStart } = pageArgs(args);
    const body = { planId, projectId };
    const keyword = String(args?.keyword ?? '').trim();
    if (keyword !== '') body.name = keyword;

    let list = [];
    let total;
    let note;
    try {
      const response = await call(`/track/test/plan/case/list/${page}/${size}`, {
        method: 'POST',
        json: body,
        signal: ctx?.signal,
      });
      const unwrapped = unwrapPage(response.data);
      list = unwrapped.list;
      total = unwrapped.total;
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || ![403, 404].includes(error.status)) throw error;
      // 降级：GET 变体返回计划用例数组（无分页）。
      try {
        const response = await call(`/track/test/plan/case/list/${encodeURIComponent(planId)}`, { signal: ctx?.signal });
        const fallback = Array.isArray(response.data) ? response.data : [];
        list = fallback;
        total = fallback.length;
        note = `计划用例列表接口受限（${describeError(error)}），已回退 GET /track/test/plan/case/list/<planId>。`;
      } catch (fallbackError) {
        return result('metersphere', 'plan_cases', {
          summary: `计划 ${planId} 的用例查询受限`,
          lines: [`- 计划=${plan?.name ?? planId}`, '- 未能获取计划用例（接口不可用或账号无权限）'],
          items: [],
          note: `计划用例接口不可用：${describeError(error)}；降级也失败：${describeError(fallbackError)}`,
        });
      }
    }
    const visible = list.slice(sliceStart, sliceStart + size);
    const items = visible.map((testCase) => ({
      ...pick(testCase, {
        id: null,
        caseId: null,
        num: null,
        customNum: null,
        name: null,
        priority: null,
        status: null,
        caseStatus: null,
        lastExecuteResult: null,
        executor: null,
        maintainer: null,
        nodePath: null,
        reviewStatus: null,
        projectId: null,
        projectName: null,
        planId: null,
      }),
      createTime: formatTime(testCase.createTime),
      updateTime: formatTime(testCase.updateTime),
      lastExecuteTime: formatTime(testCase.lastExecuteTime),
    }));
    const noteParts = [];
    if (note !== undefined) noteParts.push(note);
    if (list.length === 0) noteParts.push('该计划未关联功能用例（接口返回空列表）。');
    if (Number.isInteger(total) && total > list.length && list.length === size) {
      noteParts.push(`分页：共 ${total} 条，可用 page/offset 翻页（limit≤${MAX_LIMIT}）`);
    }
    return result('metersphere', 'plan_cases', {
      summary: `计划「${plan?.name ?? planId}」的用例（本页 ${visible.length} 条）`,
      lines: [
        `- 计划=${plan?.name ?? planId} 状态=${plan?.status ?? '?'} 项目=${plan?.projectName ?? projectId}`,
        ...visible.map((testCase) => `- #${testCase.num ?? testCase.customNum ?? '?'} ${truncate(testCase.name ?? '', 80)} | 优先级=${testCase.priority ?? '-'} | 状态=${testCase.caseStatus ?? testCase.status ?? '-'} | 执行人=${testCase.executor ?? '-'} | 路径=${testCase.nodePath ?? '-'}`),
      ],
      items,
      total,
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 测试计划的执行报告（track 计划报告列表按项目拉取后按 testPlanId 过滤）。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function planReport(args, ctx) {
    const planId = String(args?.plan_id ?? '').trim();
    if (planId === '') {
      throw new Error('[metersphere] plan_report action 需要 plan_id（计划 UUID，可从 test_plans 获取）');
    }
    let plan;
    let projectId = await resolveProjectId(args, ctx?.signal);
    try {
      const response = await call(`/track/test/plan/get/${encodeURIComponent(planId)}`, { signal: ctx?.signal });
      plan = response.data;
      if (projectId === undefined && plan?.projectId) projectId = String(plan.projectId);
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || ![403, 404].includes(error.status)) throw error;
    }
    const noteParts = [];
    let reports = [];
    if (projectId === undefined) {
      noteParts.push('未能解析计划所属项目，无法查询执行报告；请传 project（项目名或 UUID）。');
    } else {
      try {
        for (let page = 1; page <= REPORT_SCAN_PAGES; page += 1) {
          const response = await call(`/track/test/plan/report/list/${page}/${MAX_LIMIT}`, {
            method: 'POST',
            json: { projectId },
            signal: ctx?.signal,
          });
          const unwrapped = unwrapPage(response.data);
          reports.push(...unwrapped.list.filter((report) => String(report?.testPlanId ?? '') === planId));
          if (Number.isInteger(unwrapped.pageCount) && page >= unwrapped.pageCount) break;
          if (Number.isInteger(unwrapped.total) && page * MAX_LIMIT >= unwrapped.total) break;
        }
      } catch (error) {
        if (!(error instanceof OfficeHttpError) || ![403, 404].includes(error.status)) throw error;
        noteParts.push(`计划报告列表接口不可用：${describeError(error)}`);
      }
    }
    reports.sort((a, b) => Number(b?.createTime ?? 0) - Number(a?.createTime ?? 0));
    const latest = reports[0];
    let latestStatus;
    if (latest?.id) {
      try {
        const statusResponse = await call(`/track/test/plan/report/status/${encodeURIComponent(latest.id)}`, { signal: ctx?.signal });
        latestStatus = statusResponse.data;
      } catch {
        // 状态接口失败不影响报告列表结果
      }
    }
    if (reports.length === 0 && noteParts.length === 0) {
      noteParts.push('该计划暂无可查询的执行报告（可能从未执行或只执行了接口/场景用例）。');
    }
    const planSummary = plan === null || plan === undefined ? null : {
      ...pick(plan, {
        id: null,
        name: null,
        status: null,
        stage: null,
        description: null,
        projectId: null,
        projectName: null,
        creator: null,
        nodePath: null,
        reportId: null,
      }),
      createTime: formatTime(plan.createTime),
      plannedStartTime: formatTime(plan.plannedStartTime),
      plannedEndTime: formatTime(plan.plannedEndTime),
      actualEndTime: formatTime(plan.actualEndTime),
    };
    const items = [{
      plan: planSummary,
      reportCount: reports.length,
      latestStatus: latestStatus ?? latest?.status,
      reports: reports.map((report) => ({
        id: report.id,
        name: report.name,
        status: report.status,
        passRate: report.passRate,
        triggerMode: report.triggerMode,
        creator: report.creator,
        createTime: formatTime(report.createTime),
        endTime: formatTime(report.endTime),
      })),
    }];
    return result('metersphere', 'plan_report', {
      summary: `计划「${plan?.name ?? planId}」执行报告${latestStatus ? `，最新状态=${latestStatus}` : ''}`,
      lines: [
        `- 计划=${plan?.name ?? planId} 状态=${plan?.status ?? '?'} 项目=${plan?.projectName ?? projectId ?? '?'}`,
        `- 报告数=${reports.length}${latestStatus ? ` 最新执行状态=${latestStatus}` : ''}`,
        ...reports.slice(0, 20).map((report) => `- ${formatTime(report.createTime) ?? '-'} ${truncate(report.name ?? '', 70)} | 状态=${report.status ?? '?'} | 通过率=${typeof report.passRate === 'number' ? `${(report.passRate * 100).toFixed(1)}%` : '-'} | 触发=${report.triggerMode ?? '-'} | 执行人=${report.creator ?? '-'}`),
      ],
      items,
      total: reports.length,
      note: noteParts.length > 0 ? noteParts.join('；') : '报告详情接口在本环境未开放，此处仅返回计划信息、报告列表与最新执行状态。',
    });
  }

  /**
   * 用例列表：优先功能用例（track），受限时回退接口用例（/api/api/testcase/list）。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function testCases(args, ctx) {
    const projectId = await resolveProjectId(args, ctx?.signal);
    if (projectId === undefined) {
      throw new Error('[metersphere] test_cases action 需要 project（项目名或 UUID，可从 projects action 获取）');
    }
    const { page, size, sliceStart } = pageArgs(args);
    const keyword = String(args?.keyword ?? '').trim();

    /** @type {{source: string, list: any[], total?: number, note?: string}} */
    let resultSet;
    try {
      const body = { projectId };
      if (keyword !== '') body.name = keyword;
      const response = await call(`/track/test/case/list/${page}/${size}`, {
        method: 'POST',
        json: body,
        signal: ctx?.signal,
      });
      const unwrapped = unwrapPage(response.data);
      resultSet = { source: '功能用例（track）', list: unwrapped.list, total: unwrapped.total };
    } catch (trackError) {
      if (!(trackError instanceof OfficeHttpError) || ![403, 404].includes(trackError.status)) throw trackError;
      // 回退：接口用例列表（双 api 前缀）。
      try {
        const response = await call(`/api/api/testcase/list/${page}/${size}`, {
          method: 'POST',
          json: { projectId },
          signal: ctx?.signal,
        });
        const unwrapped = unwrapPage(response.data);
        resultSet = {
          source: '接口用例（api）',
          list: unwrapped.list,
          total: unwrapped.total,
          note: `功能用例接口不可用（${describeError(trackError)}），已回退接口用例列表。`,
        };
      } catch (apiError) {
        return result('metersphere', 'test_cases', {
          summary: '用例查询受限',
          lines: [
            '- 功能用例接口不可用，接口用例接口同样不可用',
            `- 功能用例：${describeError(trackError)}`,
            `- 接口用例：${describeError(apiError)}`,
          ],
          items: [],
          note: '当前账号缺少 PROJECT_TRACK_CASE:READ / PROJECT_API_DEFINITION:READ 等权限，或用例接口在本环境不可用；可改用 test_plans / plan_cases 查询计划维度数据。',
        });
      }
    }

    const visible = resultSet.list.slice(sliceStart, sliceStart + size);
    const items = visible.map((testCase) => ({
      ...pick(testCase, {
        id: null,
        num: null,
        customNum: null,
        name: null,
        type: null,
        method: null,
        priority: null,
        status: null,
        reviewStatus: null,
        maintainer: null,
        nodePath: null,
        projectId: null,
        projectName: null,
        tags: null,
      }),
      createTime: formatTime(testCase.createTime),
      updateTime: formatTime(testCase.updateTime),
    }));
    const noteParts = [];
    if (resultSet.note !== undefined) noteParts.push(resultSet.note);
    if (resultSet.list.length === 0) noteParts.push('接口返回空列表（该项目下可能没有该类型用例）。');
    if (Number.isInteger(resultSet.total) && resultSet.total > resultSet.list.length && resultSet.list.length === size) {
      noteParts.push(`分页：共 ${resultSet.total} 条，可用 page/offset 翻页（limit≤${MAX_LIMIT}）`);
    }
    return result('metersphere', 'test_cases', {
      summary: `${resultSet.source}（本页 ${visible.length} 条）`,
      lines: visible.map((testCase) => `- #${testCase.num ?? testCase.customNum ?? '?'} ${truncate(testCase.name ?? '', 80)} | 优先级=${testCase.priority ?? '-'} | 状态=${testCase.status ?? testCase.caseStatus ?? '-'} | 维护人=${testCase.maintainer ?? '-'} | 路径=${testCase.nodePath ?? '-'}`),
      items,
      total: resultSet.total,
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 执行报告：按 report_id 查状态，或按项目/计划列执行报告。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function report(args, ctx) {
    const reportId = String(args?.report_id ?? '').trim();
    let projectId = await resolveProjectId(args, ctx?.signal);
    const planId = String(args?.plan_id ?? '').trim();

    // 1) 指定 report_id：优先查执行状态，若同时能确定项目则附带报告元信息。
    if (reportId !== '') {
      const noteParts = [];
      let status;
      try {
        const response = await call(`/track/test/plan/report/status/${encodeURIComponent(reportId)}`, { signal: ctx?.signal });
        status = response.data;
      } catch (error) {
        if (!(error instanceof OfficeHttpError) || ![403, 404].includes(error.status)) throw error;
        noteParts.push(`报告状态接口不可用：${describeError(error)}`);
      }
      let meta;
      if (projectId !== undefined) {
        try {
          for (let page = 1; page <= REPORT_SCAN_PAGES; page += 1) {
            const response = await call(`/track/test/plan/report/list/${page}/${MAX_LIMIT}`, {
              method: 'POST',
              json: { projectId },
              signal: ctx?.signal,
            });
            const unwrapped = unwrapPage(response.data);
            meta = unwrapped.list.find((row) => String(row?.id ?? '') === reportId);
            if (meta !== undefined) break;
            if (Number.isInteger(unwrapped.pageCount) && page >= unwrapped.pageCount) break;
            if (Number.isInteger(unwrapped.total) && page * MAX_LIMIT >= unwrapped.total) break;
          }
        } catch (error) {
          if (!(error instanceof OfficeHttpError) || ![403, 404].includes(error.status)) throw error;
          noteParts.push(`报告列表接口不可用：${describeError(error)}`);
        }
      } else {
        noteParts.push('未指定 project，无法附带报告名称/计划等元信息（报告列表按项目查询）。');
      }
      if (meta === undefined && status === undefined) {
        return result('metersphere', 'report', {
          summary: `报告 ${reportId} 查询受限`,
          lines: [`- report_id=${reportId}`, '- 未能获取报告状态或元信息（接口不可用或账号无权限）'],
          items: [],
          note: noteParts.join('；') || '报告接口不可用。',
        });
      }
      return result('metersphere', 'report', {
        summary: `报告 ${truncate(meta?.name ?? reportId, 70)}${status ? `，状态=${status}` : ''}`,
        lines: [
          `- report_id=${reportId} 状态=${status ?? meta?.status ?? '?'}`,
          meta ? `- 名称=${truncate(meta.name ?? '', 80)} 计划=${meta.testPlanName ?? meta.testPlanId ?? '?'}` : `- report_id=${reportId}`,
          meta ? `- 通过率=${typeof meta.passRate === 'number' ? `${(meta.passRate * 100).toFixed(1)}%` : '-'} 触发=${meta.triggerMode ?? '-'} 执行人=${meta.creator ?? '-'} 创建=${formatTime(meta.createTime) ?? '-'}` : '',
        ].filter(Boolean),
        items: [{
          report: meta === undefined ? null : {
            ...pick(meta, {
              id: null,
              name: null,
              testPlanId: null,
              testPlanName: null,
              status: null,
              triggerMode: null,
              creator: null,
              passRate: null,
            }),
            createTime: formatTime(meta.createTime),
            endTime: formatTime(meta.endTime),
          },
          status: status ?? meta?.status,
        }],
        note: noteParts.length > 0 ? noteParts.join('；') : undefined,
      });
    }

    // 2) 列执行报告（按项目，可选 plan_id 客户端过滤）。
    if (projectId === undefined) {
      throw new Error('[metersphere] report action 需要 project（项目名或 UUID）或 report_id；可从 projects action 获取项目');
    }
    const noteParts = [];
    const allReports = [];
    let total;
    try {
      for (let page = 1; page <= REPORT_SCAN_PAGES; page += 1) {
        const response = await call(`/track/test/plan/report/list/${page}/${MAX_LIMIT}`, {
          method: 'POST',
          json: { projectId },
          signal: ctx?.signal,
        });
        const unwrapped = unwrapPage(response.data);
        allReports.push(...unwrapped.list);
        total = unwrapped.total;
        if (Number.isInteger(unwrapped.pageCount) && page >= unwrapped.pageCount) break;
        if (Number.isInteger(unwrapped.total) && page * MAX_LIMIT >= unwrapped.total) break;
      }
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || ![403, 404].includes(error.status)) throw error;
      return result('metersphere', 'report', {
        summary: '执行报告查询受限',
        lines: [`- 项目=${projectId}`, `- 报告列表接口不可用：${describeError(error)}`],
        items: [],
        note: '执行报告列表接口不可用或当前账号缺少 PROJECT_TRACK_REPORT:READ 权限；可改用 plan_report 查单个计划。',
      });
    }
    const filtered = planId === ''
      ? allReports
      : allReports.filter((row) => String(row?.testPlanId ?? '') === planId);
    filtered.sort((a, b) => Number(b?.createTime ?? 0) - Number(a?.createTime ?? 0));
    const { offset, size, sliceStart } = pageArgs(args);
    const visible = filtered.slice(sliceStart, sliceStart + size);
    if (planId !== '') noteParts.push('plan_id 过滤由工具端完成（列表接口不支持按计划过滤）。');
    if (Number.isInteger(total) && total > allReports.length) {
      noteParts.push(`只扫描了前 ${REPORT_SCAN_PAGES} 页，可能有遗漏（报告总数 ${total}）。`);
    }
    if (visible.length === 0) noteParts.push('该项目暂无执行报告（或指定计划没有报告）。');
    const items = visible.map((row) => ({
      ...pick(row, {
        id: null,
        name: null,
        testPlanId: null,
        testPlanName: null,
        status: null,
        triggerMode: null,
        creator: null,
        passRate: null,
      }),
      createTime: formatTime(row.createTime),
      endTime: formatTime(row.endTime),
    }));
    return result('metersphere', 'report', {
      summary: `项目执行报告${planId ? `（计划 ${planId}）` : ''}（本页 ${visible.length} 条）`,
      lines: visible.map((row) => `- ${formatTime(row.createTime) ?? '-'} ${truncate(row.name ?? '', 70)} | 状态=${row.status ?? '?'} | 通过率=${typeof row.passRate === 'number' ? `${(row.passRate * 100).toFixed(1)}%` : '-'} | 计划=${truncate(row.testPlanName ?? row.testPlanId ?? '', 40)} | 执行人=${row.creator ?? '-'}`),
      items,
      total: filtered.length,
      note: noteParts.length > 0 ? noteParts.join('；') : '报告详情接口在本环境不可用，此处返回执行报告列表；单报告状态可用 report_id 查询。',
    });
  }

  const description = [
    '只读查询公司 MeterSphere（https://metersphere.scutech.com，v2.10）的用户、工作空间、项目、测试计划、计划用例、计划报告、用例与执行报告。',
    '认证方式为 AK/SK 签名（工具内部处理，无需传凭据）。参数 action 必填，取值与语义：',
    'user=当前用户与平台版本；',
    'workspaces=当前用户可访问的工作空间；',
    'projects=工作空间下项目列表（workspace_id 可选，keyword 过滤，分页）；',
    'test_plans=测试计划列表（project 可选传项目名或 UUID；keyword 匹配计划名；分页）；',
    'plan_cases=测试计划下的功能用例（plan_id 必填，可从 test_plans 获取；project 可选；分页）；',
    'plan_report=测试计划的执行报告与最新执行状态（plan_id 必填；project 可选）；',
    'test_cases=项目用例列表（project 必填；优先功能用例，受限时回退接口用例，权限不足时返回 note 而非报错；分页）；',
    'report=执行报告列表（project 必填，plan_id/report_id 可选：report_id 查单报告状态，plan_id 客户端过滤）。',
    '返回 {platform, action, summary?, lines?, items?, total?, note?}：lines 为中文紧凑行，note 说明权限受限、空数据或分页提示。',
  ].join('');

  return [officeTool({
    name: 'office_metersphere',
    description,
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['user', 'workspaces', 'projects', 'test_plans', 'plan_cases', 'plan_report', 'test_cases', 'report'],
        description: '要执行的操作：user / workspaces / projects / test_plans / plan_cases / plan_report / test_cases / report',
      },
      workspace_id: {
        type: 'string',
        description: '工作空间 UUID；可省略，默认取当前用户 lastWorkspaceId（质量部 cdcd74a5-f41c-11eb-af56-0242ac1e0a03）',
      },
      project: {
        type: 'string',
        description: '项目 UUID 或项目名称（工具会自动解析，如 "DBackup"）；test_cases/report 必填，其余 action 可选',
      },
      project_id: {
        type: 'string',
        description: '项目 UUID（与 project 等价，优先使用；如 DBackup=cdcd8dff-f41c-11eb-af56-0242ac1e0a03）',
      },
      plan_id: {
        type: 'string',
        description: '测试计划 UUID；plan_cases/plan_report 必填，report 可选用于过滤；从 test_plans action 获取',
      },
      report_id: {
        type: 'string',
        description: '执行报告 UUID；仅 action=report 时可选，传入后查询该报告的元信息与执行状态',
      },
      keyword: {
        type: 'string',
        description: '关键字过滤：projects 匹配项目名、test_plans 匹配计划名、test_cases/plan_cases 匹配用例名',
      },
      page: { type: 'integer', description: '页码，从 1 开始，默认 1' },
      limit: { type: 'integer', description: '每页条数，默认 20，最大 100' },
      offset: { type: 'integer', description: '偏移量（与 page 二选一，优先 offset）；默认 0' },
    },
    execute: dispatch({
      user,
      workspaces,
      projects,
      test_plans: testPlans,
      plan_cases: planCases,
      plan_report: planReport,
      test_cases: testCases,
      report,
    }, 'metersphere'),
    isConcurrencySafe: () => true,
    callTitle: (args) => `MeterSphere: ${args?.action ?? 'query'}`,
  })];
}
