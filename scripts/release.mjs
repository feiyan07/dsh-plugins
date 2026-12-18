#!/usr/bin/env node
/**
 * 构建 office-info-tools 的 GitHub Release 产物：
 * - 白名单复制运行时文件到 dist/office-info-tools-<version>/；
 * - 校验默认配置无凭据、cordis.patch.yml 的 config 为空；
 * - 生成 tar.gz / zip / manifest / SHA256SUMS；
 * - 生成在线升级清单 dist/update.json（供插件检查更新使用）。
 *
 * 用法：node scripts/release.mjs
 * 版本号来自 packages/office-info-tools/package.json；推送 v<version> 标签时运行。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageDir = path.join(root, 'packages', 'office-info-tools');
const packageJson = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
const version = String(packageJson.version);
const folderName = `office-info-tools-${version}`;
const distDir = path.join(root, 'dist');
const pkgDir = path.join(distDir, folderName);
const tarPath = path.join(distDir, `${folderName}.tar.gz`);
const zipPath = path.join(distDir, `${folderName}.zip`);
const manifestPath = path.join(distDir, `${folderName}.manifest.json`);
const sumsPath = path.join(distDir, 'SHA256SUMS');
const updatePath = path.join(distDir, 'update.json');

function fail(message) {
  console.error(`\n[release] 失败：${message}`);
  process.exit(1);
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function runGit(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return '';
  }
}

function listFiles(dir, base = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base === '' ? entry.name : `${base}/${entry.name}`;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(abs, rel));
    else if (entry.isFile()) out.push({ rel, abs });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

/* 1. 标签与版本一致性 */
const refName = String(process.env.GITHUB_REF_NAME ?? '').trim();
if (refName !== '' && refName !== `v${version}`) {
  fail(`标签 ${refName} 与 package.json 版本 ${version} 不一致（应为 v${version}）`);
}
const tag = refName !== '' ? refName : `v${version}`;

/* 2. 校验默认配置、patch、README */
const { DEFAULT_CONFIG } = await import(pathToFileURL(path.join(packageDir, 'index.js')).href);
const secretPaths = [
  ['redmine', 'apiKey'],
  ['license', 'apiKey'],
  ['metersphere', 'accessKey'],
  ['metersphere', 'secretKey'],
  ['openstack', 'username'],
  ['openstack', 'password'],
  ['openstack', 'projectName'],
  ['gitlab', 'token'],
  ['gitlab', 'tokenFile'],
];
for (const [platform, field] of secretPaths) {
  const value = DEFAULT_CONFIG?.[platform]?.[field];
  if (typeof value !== 'string' || value !== '') {
    fail(`DEFAULT_CONFIG.${platform}.${field} 必须为空（当前非空）`);
  }
}
if (DEFAULT_CONFIG?.redmine?.instances !== undefined) fail('DEFAULT_CONFIG.redmine.instances 不应内置');
const patchText = readFileSync(path.join(packageDir, 'cordis.patch.yml'), 'utf8');
if (!/config:\s*\{\s*\}/.test(patchText)) fail('cordis.patch.yml 的 config 应为空对象 {}');
if (/^\s*(apiKey|password|token|accessKey|secretKey)\s*:\s*['"]?[^'"#\s]/m.test(patchText.replace(/^\s*#.*$/gm, ''))) {
  fail('cordis.patch.yml 非注释部分疑似包含凭据字段');
}
const packageReadme = path.join(packageDir, 'README.md');
if (!existsSync(packageReadme)) fail('缺少 packages/office-info-tools/README.md');
const readme = readFileSync(packageReadme, 'utf8');
if (!readme.includes('初始化登录信息') || !readme.includes('DSH 凭据存储')) {
  fail('包内 README 缺少初始化/凭据存储说明');
}

/* 3. 白名单复制运行时文件 */
rmSync(pkgDir, { recursive: true, force: true });
rmSync(tarPath, { force: true });
rmSync(zipPath, { force: true });
mkdirSync(pkgDir, { recursive: true });
for (const file of ['package.json', 'index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md']) {
  cpSync(path.join(packageDir, file), path.join(pkgDir, file));
}
for (const dir of ['src', 'locale']) {
  cpSync(path.join(packageDir, dir), path.join(pkgDir, dir), { recursive: true });
}

/* 4. 包内容与敏感信息扫描 */
const packedFiles = listFiles(pkgDir);
const relPaths = packedFiles.map((file) => file.rel);
for (const forbiddenPath of ['test/', 'scripts/', 'dist/', 'credentials.local.json', '.git/', '.github/']) {
  if (relPaths.some((rel) => rel.startsWith(forbiddenPath) || rel.includes(forbiddenPath))) {
    fail(`包内不应包含 ${forbiddenPath}`);
  }
}
for (const required of ['README.md', 'index.js', 'client.js', 'package.json', 'cordis.patch.yml']) {
  if (!relPaths.includes(required)) fail(`包内缺少 ${required}`);
}
const textExt = new Set(['.js', '.mjs', '.json', '.yml', '.yaml', '.md', '.svg', '.txt', '.html', '.css']);
const secretPatterns = [/github_pat_[A-Za-z0-9_]+/g, /ghp_[A-Za-z0-9]{20,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----/g];
for (const file of packedFiles) {
  if (!textExt.has(path.extname(file.rel))) continue;
  const text = readFileSync(file.abs, 'utf8');
  for (const pattern of secretPatterns) {
    if (pattern.test(text)) fail(`包内 ${file.rel} 命中疑似凭据模式`);
  }
}
const packedIndex = readFileSync(path.join(pkgDir, 'index.js'), 'utf8');
const defaultsSection = packedIndex.slice(packedIndex.indexOf('export const DEFAULT_CONFIG'), packedIndex.indexOf('/** 环境变量覆盖项'));
for (const [platform, field] of secretPaths) {
  const re = new RegExp(`${field}:\\s*'([^']*)'`, 'g');
  for (const match of defaultsSection.matchAll(re)) {
    if (match[1] !== '') fail(`打包后 DEFAULT_CONFIG 含非空 ${platform}.${field}`);
  }
}
if (packageJson.dependencies && Object.keys(packageJson.dependencies).length > 0) fail('发布包不应包含 dependencies');
if (packageJson.scripts && Object.keys(packageJson.scripts).length > 0) fail('发布包 package.json 不应包含 scripts');

/* 5. 归档与清单 */
const manifestFiles = packedFiles.map((file) => {
  const stat = statSync(file.abs);
  return { path: file.rel, bytes: stat.size, sha256: sha256(file.abs) };
});
execFileSync('tar', ['-czf', tarPath, '-C', distDir, folderName]);
execFileSync('zip', ['-qr', zipPath, folderName], { cwd: distDir });

const archives = [tarPath, zipPath].map((file) => {
  const stat = statSync(file);
  return { file: path.basename(file), bytes: stat.size, sha256: sha256(file) };
});
const manifest = {
  name: packageJson.name,
  version,
  generatedAt: new Date().toISOString(),
  packageDir: folderName,
  files: manifestFiles,
  archives,
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

/* 6. 在线升级清单 update.json */
const rawCommit = String(process.env.GITHUB_SHA ?? '').trim() || runGit(['rev-parse', 'HEAD']);
const commit = rawCommit === '' ? '' : (runGit(['rev-parse', `${rawCommit}^{commit}`]) || rawCommit);
if (!/^[0-9a-f]{40}$/i.test(commit)) fail('无法确定 40 位 Git commit SHA（设置 GITHUB_SHA 或运行于 Git 仓库中）');
let changelog = '';
try { changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'); } catch { /* optional */ }
function changelogSection(text, wanted) {
  const lines = String(text).split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^##\s+\[?v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)\]?/.exec(lines[i]);
    if (match !== null && match[1] === wanted) { start = i + 1; break; }
  }
  if (start === -1) return '';
  const body = [];
  for (let i = start; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join('\n').trim();
}
const notes = (String(process.env.RELEASE_NOTES ?? '').trim() || changelogSection(changelog, version)).slice(0, 4000);
const update = {
  schema: 1,
  name: packageJson.name,
  version,
  tag,
  commit: commit.toLowerCase(),
  path: packageJson.repository?.directory ?? 'packages/office-info-tools',
  repository: String(packageJson.repository?.url ?? '').replace(/\.git$/, ''),
  publishedAt: new Date().toISOString(),
  notes,
};
writeFileSync(updatePath, JSON.stringify(update, null, 2) + '\n');

const archiveSums = [...archives.map((item) => `${item.sha256}  ${item.file}`),
  `${sha256(manifestPath)}  ${path.basename(manifestPath)}`,
  `${sha256(updatePath)}  ${path.basename(updatePath)}`].join('\n') + '\n';
writeFileSync(sumsPath, archiveSums);

console.log(`[release] ${packageJson.name}@${version}`);
console.log(`[release] 目录：${path.relative(root, pkgDir)}（${packedFiles.length} 个文件）`);
for (const item of archives) {
  console.log(`[release] 归档：${item.file}（${item.bytes} bytes） sha256=${item.sha256}`);
}
console.log(`[release] 升级清单：${path.relative(root, updatePath)}（tag=${update.tag}, commit=${update.commit.slice(0, 12)}…）`);
console.log('[release] 凭据扫描：通过');
