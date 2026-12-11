'use strict';

function parsePiSession(source) {
  const records = [];
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let raw;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Error(`第 ${index + 1} 行不是有效的 JSON。`);
    }
    if (typeof raw?.type !== 'string' || !raw.type) {
      throw new Error(`第 ${index + 1} 行缺少记录类型。`);
    }
    records.push({ raw, line: index + 1 });
  }

  const header = records.shift();
  if (header?.raw.type !== 'session') throw new Error('找不到 Pi 会话头。');
  if (![2, 3].includes(header.raw.version)) throw new Error('请使用 Pi 导出的 v2 或 v3 Session JSONL。');

  const entries = [];
  const byId = new Map();
  const callsById = new Map();
  for (const { raw, line } of records) {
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
    if (entry.role !== 'assistant' || !Array.isArray(raw.message.content)) continue;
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

  const leaves = entries.filter(entry => !entry.children.length);
  return { header, entries, byId, leaves };
}

function recordedNestedCalls(entry) {
  const nested = entry.raw.message?.nestedCalls;
  return Array.isArray(nested?.calls) ? nested : null;
}

if (typeof module !== 'undefined') module.exports = { parsePiSession, recordedNestedCalls };
