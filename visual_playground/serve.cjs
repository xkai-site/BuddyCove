'use strict';

const { createServer } = require('node:http');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { lstatSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { readFile } = require('node:fs/promises');

const base = '/visual_playground/';
const notesName = 'session-notes.json';
const assets = new Map([
  ['index.html', 'text/html'],
  ['playground.css', 'text/css'],
  ...['session-jsonl', 'branch-diagram', 'session-overview', 'workspace-browser', 'builtin-workspace', 'playground']
    .map(name => [`${name}.js`, 'text/javascript']),
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function entries(directory) {
  return readdirSync(directory, { withFileTypes: true });
}

function projects(root) {
  return entries(root).filter(entry => entry.isDirectory()).map(entry => entry.name);
}

function sessions(directory) {
  return entries(directory).filter(entry => entry.isFile() && /\.jsonl$/i.test(entry.name));
}

function indexWorkspace(root) {
  return projects(root).map(name => {
    const directory = join(root, name);
    const files = sessions(directory).map(file => ({
      name: file.name,
      lastModified: statSync(join(directory, file.name)).mtimeMs,
    }));
    return { name, files };
  }).filter(project => project.files.length);
}

function readNotes(directory) {
  const path = join(directory, notesName);
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) return new Map();
  const invalid = new RequestError(422, '项目笔记格式异常，未覆盖 session-notes.json。');
  if (!file.isFile()) throw invalid;
  const source = readFileSync(path, 'utf8');
  let notes;
  try {
    notes = JSON.parse(source);
  } catch {
    throw invalid;
  }
  if (!notes || typeof notes !== 'object' || Array.isArray(notes) ||
      Object.values(notes).some(value => typeof value !== 'string')) throw invalid;
  return new Map(Object.entries(notes));
}

function saveNote(directory, id, { previous, text }) {
  if (typeof previous !== 'string' || typeof text !== 'string') throw new RequestError(400, '笔记必须是文本。');
  // 同一服务内串行完成读、比较和替换。其他 Session 的修改不会被旧页面覆盖。
  const notes = readNotes(directory);
  if ((notes.get(id) ?? '') !== previous) {
    throw new RequestError(409, '这条笔记已被修改。请复制当前草稿，关闭后重新打开。');
  }
  if (text.trim()) notes.set(id, text);
  else notes.delete(id);
  const temp = join(directory, `.session-notes-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, JSON.stringify(Object.fromEntries(notes), null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, join(directory, notesName));
  } catch (error) {
    if (error.code !== 'EEXIST') rmSync(temp, { force: true });
    throw error;
  }
}

async function readUpdate(request) {
  if (request.headers['content-type'] !== 'application/json') throw new RequestError(415, '请使用 JSON。');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new RequestError(413, '笔记过长。');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {};
  } catch {
    throw new RequestError(400, '无效的笔记请求。');
  }
}

function send(response, status, data, type = 'application/json') {
  response.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` });
  response.end(type === 'application/json' ? JSON.stringify(data) : data);
}

function createPlaygroundServer(root = join(__dirname, '..', 'data', 'sessions')) {
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // ssh -L 保留浏览器的 Host；转发端口不一定等于 Linux 上的监听端口。
    const host = request.headers.host?.toLowerCase();
    const loopback = /^(127\.0\.0\.1|localhost|\[::1\])(?::([1-9]\d{0,4}))?$/.exec(host);
    const notFound = new RequestError(404, '找不到指定的资源。');
    try {
      if (!loopback || Number(loopback[2]) > 65535) {
        throw new RequestError(403, '请通过 localhost 或 127.0.0.1 访问。远程使用请配置 SSH 本地端口转发。');
      }
      const origin = new URL(`http://${host}`).origin;
      if (request.headers.origin && request.headers.origin !== origin) {
        throw new RequestError(403, '请求来源与页面地址不一致，请检查主机名和端口。');
      }
      const { pathname, searchParams } = new URL(request.url, origin);
      if (pathname === '/' || pathname === base.slice(0, -1)) {
        response.writeHead(302, { Location: base }).end();
        return;
      }
      if (!pathname.startsWith(base)) throw notFound;
      const route = pathname.slice(base.length) || 'index.html';
      const writing = request.method === 'PUT' && route === 'api/note';
      if (request.method !== 'GET' && !writing) throw new RequestError(405, '不支持此操作。');
      if (assets.has(route)) return send(response, 200, await readFile(join(__dirname, route)), assets.get(route));
      if (route === 'api/status') return send(response, 200, { connected: true });
      if (route === 'api/workspace') return send(response, 200, indexWorkspace(root));
      if (route !== 'api/session' && route !== 'api/note') throw notFound;

      // 只接受目录枚举所得的原名，不拼接任意路径，也不跟随项目或文件的符号链接。
      const project = searchParams.get('project');
      if (!projects(root).includes(project)) throw notFound;
      const directory = join(root, project);
      if (route === 'api/session') {
        const name = searchParams.get('file');
        if (!sessions(directory).some(file => file.name === name)) throw notFound;
        return send(response, 200, await readFile(join(directory, name)), 'application/x-ndjson');
      }
      const id = searchParams.get('id');
      if (!id) throw new RequestError(400, '缺少 Session ID。');
      if (writing) {
        if (request.headers.origin !== origin) throw new RequestError(403, '仅允许同源保存笔记。');
        saveNote(directory, id, await readUpdate(request));
        return send(response, 200, { saved: true });
      }
      send(response, 200, { text: readNotes(directory).get(id) ?? '' });
    } catch (error) {
      if (error instanceof RequestError) send(response, error.status, { error: error.message });
      else if (error.code === 'ENOENT') send(response, 404, { error: '未找到目录或文件，请检查 data/sessions。' });
      else send(response, 500, { error: '服务端文件操作失败，请检查文件和目录权限。' });
    }
  });
}

if (require.main === module) {
  const server = createPlaygroundServer();
  server.listen(8000, '127.0.0.1', () => console.log(`http://127.0.0.1:8000${base}`));
}

module.exports = { createPlaygroundServer };
