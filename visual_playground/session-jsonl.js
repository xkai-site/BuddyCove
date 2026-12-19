'use strict';

function parsePiSession(source) {
  const parser = createSessionParser();
  for (const line of source.split('\n')) parser.push(line);
  return parser.finish();
}

async function parseSessionStream(body, signal) {
  const parser = createSessionParser();
  const reader = body.pipeThrough(new TextDecoderStream(), { signal }).getReader();
  let tail = '';
  let deadline = performance.now() + 12;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      // 跨块的记录留到下一块。不要反复扫描尚未结束的长图片行。
      let start = 0;
      for (let end = value.indexOf('\n'); end !== -1; end = value.indexOf('\n', start)) {
        parser.push(tail + value.slice(start, end));
        tail = '';
        start = end + 1;
        if (performance.now() >= deadline) {
          await new Promise(resolve => setTimeout(resolve, 0));
          signal.throwIfAborted();
          deadline = performance.now() + 12;
        }
      }
      tail += value.slice(start);
    }
    parser.push(tail);
    return parser.finish();
  } finally {
    reader.releaseLock();
  }
}

function createSessionParser() {
  let line = 0;
  let header;
  const entries = [];
  const byId = new Map();
  const callsById = new Map();

  function push(source) {
    line++;
    if (!source.trim()) return;
    let raw;
    try {
      raw = JSON.parse(source);
    } catch {
      throw new Error(`第 ${line} 行不是有效的 JSON。`);
    }
    if (typeof raw?.type !== 'string' || !raw.type) {
      throw new Error(`第 ${line} 行缺少记录类型。`);
    }
    if (!header) {
      if (raw.type !== 'session') throw new Error('找不到 Pi 会话头。');
      if (![2, 3].includes(raw.version)) throw new Error('请使用 Pi 导出的 v2 或 v3 Session JSONL。');
      header = { raw, line };
      return;
    }

    if (typeof raw.id !== 'string' || !raw.id || byId.has(raw.id)) {
      throw new Error(`第 ${line} 行的条目 ID 缺失或重复。`);
    }
    // Pi 将条目追加到文件；只连到本文件中已出现的父条目。
    const parent = byId.get(raw.parentId);
    const entry = {
      raw, line, id: raw.id, parent, children: [],
      role: raw.type === 'message' ? raw.message?.role : null,
      calls: [],
      origin: null,
    };
    parent?.children.push(entry);
    entries.push(entry);
    byId.set(entry.id, entry);
    if (entry.role !== 'assistant' || !Array.isArray(raw.message.content)) return;
    for (const block of raw.message.content) {
      if (block?.type !== 'toolCall') continue;
      const call = { block, entry, results: [] };
      entry.calls.push(call);
      if (typeof block.id === 'string' && block.id) {
        if (!callsById.has(block.id)) callsById.set(block.id, []);
        callsById.get(block.id).push(call);
      }
    }
  }

  function finish() {
    if (!header) throw new Error('找不到 Pi 会话头。');
    pairTools(entries, callsById);
    const leaves = entries.filter(entry => !entry.children.length);
    return { header, entries, byId, leaves };
  }

  return { push, finish };
}

function pairTools(entries, callsById) {
  for (const entry of entries) {
    if (entry.role !== 'toolResult') continue;
    const candidates = callsById.get(entry.raw.message.toolCallId);
    if (!candidates) continue;
    // ID 唯一时按 Pi 的显式引用配对；重复 ID 只认父链上最近的唯一调用。
    let origin;
    if (candidates.length === 1) {
      [origin] = candidates;
    } else {
      const owners = new Map();
      for (const call of candidates) {
        owners.set(call.entry, owners.has(call.entry) ? null : call);
      }
      for (let ancestor = entry.parent; ancestor; ancestor = ancestor.parent) {
        if (!owners.has(ancestor)) continue;
        origin = owners.get(ancestor);
        break;
      }
    }
    if (origin) {
      entry.origin = origin;
      origin.results.push(entry);
    }
  }
}

function recordedNestedCalls(entry) {
  const nested = entry.raw.message?.nestedCalls;
  return Array.isArray(nested?.calls) ? nested : null;
}

if (typeof module !== 'undefined') module.exports = { parsePiSession, recordedNestedCalls };
