import { toJsonValue } from './http.js';

/**
 * 共享的工具定义与结果渲染工具。
 *
 * 约定：
 * - 每个平台的工具都通过 `officeTool()` 创建，参数用紧凑式 spec（required 写在属性上），
 *   由 `params()` 编译成宿主 ToolDefinition 需要的对象根 JSON Schema。
 * - execute 必须返回纯 JSON 对象：{ platform, action, summary, lines?, items?, total?, note? }。
 * - 结果渲染统一走 `renderOfficeResult()`，保证模型看到紧凑、可读的中文摘要。
 */

/**
 * 把紧凑参数 spec 编译成对象根 JSON Schema。
 * @param {Record<string, {required?: true, [k: string]: any}>} spec
 * @returns {{type:'object', additionalProperties:false, properties:Record<string,any>, required?:string[]}}
 */
export function params(spec) {
  const properties = {};
  const required = [];
  for (const [key, value] of Object.entries(spec)) {
    const { required: isRequired, ...rest } = value;
    properties[key] = rest;
    if (isRequired === true) required.push(key);
  }
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

/**
 * 创建宿主工具定义。原生 ToolDefinition 使用对象根 JSON Schema，
 * 返回值统一为可序列化的普通对象。
 * @param {object} options
 * @param {string} options.name 工具名（全局唯一）
 * @param {string} options.description 模型可见描述
 * @param {Record<string, any>} options.parameters 紧凑参数 spec
 * @param {(args: any, ctx: any) => Promise<any>} options.execute
 * @param {(args: any) => boolean} [options.isConcurrencySafe]
 * @param {(args: any) => string} [options.callTitle] 调用卡片标题
 * @param {(args: any) => string} [options.callKind] 调用卡片类型（默认 fetch）
 * @returns {object} ToolDefinition
 */
export function officeTool(options) {
  const { name, description, parameters, execute, isConcurrencySafe, callTitle, callKind } = options;
  return {
    name,
    description,
    parameters: params(parameters),
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(_args, value) {
        return [{ type: 'text', text: renderOfficeResult(value) }];
      },
    },
    execute,
    ...(typeof isConcurrencySafe === 'function' ? { isConcurrencySafe } : {}),
    presentCall(args) {
      const title = typeof callTitle === 'function'
        ? callTitle(args)
        : `${name}: ${args?.action ?? 'query'}`;
      return { card: 'generic', title, kind: typeof callKind === 'function' ? callKind(args) : 'fetch', rawInput: args };
    },
  };
}

/**
 * 渲染统一结果对象。
 * lines 优先；否则把 items 逐条紧凑渲染。note 单独成段。
 * @param {any} value
 * @returns {string}
 */
export function renderOfficeResult(value) {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  const { platform = 'office', action = 'query', summary, lines, items, total, note, counts } = value;
  const head = `[${platform}] ${action}${summary ? ` — ${summary}` : ''}`;
  const body = [];

  if (counts !== null && typeof counts === 'object' && !Array.isArray(counts)) {
    const parts = Object.entries(counts)
      .filter(([, count]) => count !== undefined && count !== null)
      .map(([key, count]) => `${key}=${count}`);
    if (parts.length > 0) body.push(`统计：${parts.join(' / ')}`);
  }

  if (Array.isArray(lines) && lines.length > 0) {
    body.push(...lines.map((line) => String(line)));
  } else if (Array.isArray(items) && items.length > 0) {
    for (const item of items) body.push(renderItem(item));
  }

  const countLine = Number.isInteger(total) ? `（共 ${total} 条）` : '';
  const headLine = countLine === '' ? head : `${head}${countLine}`;
  const sections = [headLine];
  if (body.length > 0) sections.push(body.join('\n'));
  if (typeof note === 'string' && note.trim() !== '') sections.push(`说明：${note}`);
  return sections.join('\n\n');
}

/**
 * 单条 item 的紧凑渲染：标量字段拼成 `key=value`，过长值截断。
 * @param {any} item
 * @returns {string}
 */
export function renderItem(item) {
  if (item === null || typeof item !== 'object') return String(item);
  const parts = [];
  for (const [key, value] of Object.entries(item)) {
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'object') {
      parts.push(`${key}=${compactJson(value)}`);
    } else {
      parts.push(`${key}=${String(value)}`);
    }
  }
  return `- ${parts.join(' | ')}`;
}

/**
 * 单行紧凑 JSON，超长截断。
 * @param {unknown} value
 * @param {number} [max]
 * @returns {string}
 */
export function compactJson(value, max = 120) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) return '';
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/**
 * 从对象里挑选字段，用于压缩平台返回的庞大 payload。
 * @param {any} source
 * @param {Record<string, string|null>} mapping 输出字段 -> 源字段；值为 null 时取同名
 * @returns {Record<string, any>}
 */
export function pick(source, mapping) {
  const out = {};
  if (source === null || typeof source !== 'object') return out;
  for (const [outKey, sourceKey] of Object.entries(mapping)) {
    const value = source[sourceKey === null ? outKey : sourceKey];
    if (value !== undefined && value !== null && value !== '') out[outKey] = value;
  }
  return out;
}

/**
 * 把 ISO/时间戳统一成 `YYYY-MM-DD HH:mm` 的本地时间文本。
 * @param {string|number|undefined|null} value
 * @returns {string|undefined}
 */
export function formatTime(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 按 action 分派到处理函数，统一未知 action 的错误。
 * @param {Record<string, (args:any, ctx:any) => Promise<any>>} handlers
 * @param {string} platform
 * @returns {(args:any, ctx:any) => Promise<any>}
 */
export function dispatch(handlers, platform) {
  return async (args, ctx) => {
    const action = args?.action;
    const handler = handlers[action];
    if (typeof handler !== 'function') {
      throw new Error(`[${platform}] 不支持的 action：${String(action)}；可用值：${Object.keys(handlers).join(' / ')}`);
    }
    return handler(args, ctx);
  };
}

/**
 * 工具结果构建器：保证返回结构一致。
 * @param {string} platform
 * @param {string} action
 * @param {object} payload
 * @returns {object}
 */
export function result(platform, action, payload = {}) {
  const { summary, lines, items, total, note, counts, meta } = payload;
  const out = { platform, action };
  if (summary !== undefined) out.summary = String(summary);
  if (counts !== null && typeof counts === 'object' && !Array.isArray(counts)) {
    out.counts = counts;
  }
  if (meta !== null && typeof meta === 'object' && !Array.isArray(meta)) {
    out.meta = toJsonValue(meta);
  }
  if (Array.isArray(lines)) out.lines = lines.map((line) => String(line));
  if (Array.isArray(items)) {
    out.items = items.map((item) => (item === null || typeof item !== 'object' ? String(item) : item));
  }
  if (Number.isInteger(total)) out.total = total;
  if (typeof note === 'string' && note !== '') out.note = note;
  // 统一清理 undefined / 非有限数 / 函数等，保证返回值是可严格校验的 lossless JSON。
  return toJsonValue(out);
}
