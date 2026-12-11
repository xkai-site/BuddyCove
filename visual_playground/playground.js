'use strict';

(() => {
  const byId = id => document.getElementById(id);
  const defaultSource = document.currentScript.dataset.source;
  const systemTypes = new Set(['model_change', 'thinking_level_change', 'branch_summary', 'context_edit', 'custom_message']);
  const workspace = byId('workspace');
  const branchSelect = byId('branch-select');
  const reader = byId('reader');
  const recordContent = byId('record-content');
  const backToCompaction = byId('back-to-compaction');
  const fileInput = byId('session-file');
  const openFile = byId('open-file');
  const rawRecord = byId('raw-record');
  const overview = createSessionOverview(byId('session-overview'), {
    previewOf: entryPreview,
    onSelect: selectFromOverview,
  });
  const diagramScroll = byId('diagram-scroll');
  const diagram = createBranchDiagram(byId('branch-diagram'), {
    describeEntry,
    entryTitle,
    entryNote,
    entryTone,
    selectEntry: toggleRecord,
    selectCall: call => toggleRecord(call.entry, call),
  });
  let session;
  let selected;
  let selectedCall;
  let retainedJump = null;
  let activeSegment = null;
  const segmentByEntry = new Map();

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(className, text, action) {
    const node = element('button', className, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function entryTitle(entry) {
    return entry.role ?? entry.raw.type;
  }

  function toolName(call) {
    return call.block.name || '工具调用';
  }

  function resultState(entry) {
    const error = entry.raw.message.isError;
    if (error === true) return { label: '错误', tone: 'error' };
    if (error === false) return { label: '成功', tone: 'ok' };
    return { label: '状态未记录', tone: 'unknown' };
  }

  function statusTag(label, tone) {
    return element('span', `status ${tone}`, label);
  }

  function entryTone(entry) {
    if (entry.role === 'toolResult') return entry.raw.message.isError === true ? 'error' : 'result';
    return '';
  }

  function entryNote(entry) {
    const { raw } = entry;
    if (entry.calls.length) return [...new Set(entry.calls.map(toolName))].join(' · ');
    if (entry.role === 'assistant') return raw.message.stopReason;
    if (entry.role === 'toolResult') return raw.message.toolName;
    if (raw.type === 'model_change') return raw.modelId;
    if (raw.type === 'thinking_level_change') return raw.thinkingLevel;
    if (raw.type === 'usage') return raw.kind;
    if (raw.type === 'label') return raw.label;
    if (raw.type === 'compaction') {
      if (Number.isFinite(raw.tokensBefore)) return `压缩前 ${raw.tokensBefore} tokens`;
      return raw.firstKeptEntryId === entry.id ? '不保留先前条目' : '上下文摘要';
    }
    if (raw.type === 'branch_summary' && raw.fromId) return `来自 ${raw.fromId}`;
    if (raw.type === 'context_edit') {
      if (raw.replacement === null) return '从模型上下文移除';
      if (raw.replacement != null) return '替换模型上下文内容';
    }
    if (entry.role === 'system') {
      const { sections, toolsAdded, toolsRemoved } = raw.message;
      const notes = [];
      const count = Object.keys(sections ?? {}).length;
      if (count) notes.push(`${count} 提示词段`);
      const changes = [];
      if (Array.isArray(toolsAdded) && toolsAdded.length) changes.push(`+${toolsAdded.length}`);
      if (Array.isArray(toolsRemoved) && toolsRemoved.length) changes.push(`−${toolsRemoved.length}`);
      if (changes.length) notes.push(`${changes.join(' / ')} 工具`);
      if (notes.length) return notes.join(' · ');
    }
    return raw.customType ?? raw.name;
  }

  function entryPreview(entry) {
    const { raw } = entry;
    const content = raw.type === 'context_edit' ? raw.replacement : raw.message?.content ?? raw.content ?? raw.summary;
    const text = Array.isArray(content)
      ? content.find(block => typeof block?.text === 'string' && block.text.trim())?.text
      : content;
    const source = String((typeof text === 'string' && text.trim()) || entryNote(entry) || '无文本预览');
    const limit = 100;
    const sample = source.slice(0, limit * 2).replace(/\s+/g, ' ');
    const truncated = source.length > limit * 2 || sample.length > limit;
    return truncated ? `${sample.slice(0, limit)}…` : sample;
  }

  function describeEntry(entry) {
    const details = [`第 ${entry.line} 行`, entryTitle(entry), entryNote(entry)];
    if (entry.role === 'toolResult') details.push(resultState(entry).label);
    return details.filter(Boolean).join(' · ');
  }

  function recordLink(entry, label) {
    return button('record-link', label ?? `#${entry.line} ${entryTitle(entry)}`, () => inspect(entry));
  }

  function disclosure(label, render) {
    const node = element('details', 'disclosure');
    node.append(element('summary', '', label));
    node.addEventListener('toggle', () => {
      if (node.open && node.childElementCount === 1) node.append(render());
    });
    return node;
  }

  function pre(text) {
    return element('pre', 'payload', text);
  }

  function pretty(value) {
    return JSON.stringify(value, null, 2);
  }

  function renderNested(entry) {
    const nested = recordedNestedCalls(entry);
    if (!nested) return null;
    const section = element('section', 'nested');
    section.dataset.resultId = entry.id;
    const title = element('div', 'subhead');
    title.append(element('h4', '', '内部调用记录'), element('span', 'caption', `#${entry.line} · ${nested.calls.length} 条`));
    if (nested.complete === false) title.append(statusTag('记录不完整', 'unknown'));
    section.append(title);
    if (!nested.calls.length) return section;
    const children = element('ul', 'nested-list');
    for (const child of nested.calls) {
      const row = element('li', 'nested-item');
      const name = element('code', '', child.name ?? '未命名');
      const status = child.status || '状态未记录';
      const tone = status === 'ok' || status === 'error' ? status : 'unknown';
      const head = element('span', 'nested-head');
      head.append(name, statusTag(status, tone));
      if (Number.isFinite(child.durationMs)) head.append(element('span', 'duration', `${child.durationMs} ms`));
      const path = child.arguments?.path;
      if (['read', 'edit', 'write'].includes(child.name) && typeof path === 'string' && path) {
        const file = element('span', 'child-file', path.split(/[\\/]/).at(-1) || path);
        file.title = path;
        head.append(file);
      }
      if (child.arguments != null || child.argumentsBytes != null || child.error) {
        const detail = disclosure('', () => {
          const content = element('div', 'child-payload');
          if (child.arguments != null) content.append(pre(pretty(child.arguments)));
          else if (child.argumentsBytes != null) content.append(element('p', 'caption', `参数未保留（${child.argumentsBytes} bytes）`));
          if (child.error) content.append(pre(child.error));
          return content;
        });
        detail.firstElementChild.append(head);
        row.append(detail);
      } else {
        row.append(head);
      }
      children.append(row);
    }
    section.append(children, element('p', 'caption', '按导出记录排列，不表示串行或并行；子调用输出未单独记录。'));
    return section;
  }

  function flowArrow(label) {
    const arrow = element('span', 'flow-arrow');
    arrow.append(element('span', '', label), element('span', 'arrow-line'));
    return arrow;
  }

  function renderExchange(call, inspected) {
    const box = element('section', 'exchange');
    const flow = element('div', 'flow');
    const origin = recordLink(call.entry, `#${call.entry.line} assistant`);
    const issued = element('div', 'flow-tool', toolName(call));
    issued.title = call.block.id ?? '';
    const returns = element('div', 'returns');
    for (const entry of call.results) {
      const state = resultState(entry);
      const target = recordLink(entry, `#${entry.line} toolResult`);
      if (entry === inspected) target.setAttribute('aria-current', 'true');
      target.append(statusTag(state.label, state.tone));
      returns.append(target);
    }
    if (!call.results.length) returns.append(element('span', 'missing-result', '未找到匹配的返回'));
    if (call.entry === inspected) origin.setAttribute('aria-current', 'true');
    flow.append(origin, flowArrow('调用'), issued, flowArrow('返回'), returns);
    box.append(flow);
    for (const entry of call.results) {
      const nested = renderNested(entry);
      if (nested) box.append(nested);
    }
    const args = call.block.arguments;
    if (args != null) {
      box.append(disclosure('调用参数', () => pre(
        toolName(call) === 'codemode' && typeof args.code === 'string' && Object.keys(args).length === 1
          ? args.code : pretty(args),
      )));
    }
    return box;
  }

  function contentBlock(label, ...body) {
    const section = element('section', 'content-section');
    section.append(element('h3', 'block-label', label), ...body);
    return section;
  }

  function renderToolActivity(entry, call) {
    if (call) return contentBlock('工具调用', renderExchange(call, entry));
    const section = contentBlock('工具调用', element('p', 'caption', '未找到可确认的调用来源。'));
    const nested = renderNested(entry);
    if (nested) section.append(nested);
    return section;
  }

  function renderRetention(entry) {
    const id = entry.raw.firstKeptEntryId;
    const field = element('div', 'reference');
    field.append(element('span', 'caption', '本次原文保留：'));
    if (id === entry.id) {
      field.append(element('span', 'caption', '不保留压缩前的原文'));
      return field;
    }
    const target = session.byId.get(id);
    // 保留范围从同一父链上的早期条目开始；缺失或越界引用只展示原始 ID。
    if (!segmentByEntry.has(target) || target.line >= entry.line) {
      field.append(element('span', 'caption', '无法定位起点'));
      if (id != null) field.append(element('code', 'caption', id));
      return field;
    }
    const link = button('record-link', `#${target.line} ${entryTitle(target)}`, () => jumpToRetained(entry, target, link));
    field.append(element('span', 'caption', '从'), link, element('span', 'caption', '起（含），到本次压缩前'));
    return field;
  }

  function renderReferences(entry) {
    const { raw } = entry;
    const references = [];
    if (raw.type === 'branch_summary') references.push(['已离开的分支位置', raw.fromId]);
    if (raw.type === 'context_edit' || raw.type === 'label') references.push(['目标条目', raw.targetId]);
    const links = element('div', 'references');
    if (raw.type === 'compaction') links.append(renderRetention(entry));
    for (const [label, id] of references) {
      if (id == null) continue;
      const field = element('div', 'reference');
      const target = session.byId.get(id);
      field.append(element('span', 'caption', label));
      field.append(target ? recordLink(target) : element('code', 'caption', id));
      links.append(field);
    }
    return links;
  }

  function renderSystemMessage(message) {
    const { content, sections, toolsAdded, toolsRemoved } = message;
    const panel = element('div', 'content-section');
    const prompt = Array.isArray(content) ? content.map(block => block.text) : [content];
    for (const [index, text] of prompt.entries()) {
      if (text) panel.append(disclosure(prompt.length === 1 ? '系统提示词' : `系统提示词 · 块 ${index + 1}`, () => pre(text)));
    }
    for (const [name, value] of Object.entries(sections ?? {})) {
      panel.append(value === null
        ? element('p', 'caption', `移除提示词段 · ${name}`)
        : disclosure(`提示词段 · ${name}`, () => pre(value)));
    }
    const groups = [
      ['加入', toolsAdded],
      ['移除', toolsRemoved],
    ];
    for (const [label, tools] of groups) {
      if (!Array.isArray(tools) || !tools.length) continue;
      const names = tools.map(tool => typeof tool === 'string' ? tool : tool.name);
      const group = element('div', 'tool-declarations');
      group.append(element('span', 'caption', `${label}工具声明`), ...names.map(name => element('code', '', name)));
      panel.append(group);
    }
    return panel;
  }

  function renderEntryContent(entry, reading) {
    const { raw, role } = entry;
    if (role === 'system') return [renderSystemMessage(raw.message)];
    const payload = raw.type === 'context_edit' ? raw.replacement : raw.message?.content ?? raw.content ?? raw.summary;
    const blocks = Array.isArray(payload) ? payload : [{ type: 'text', text: payload }];
    const sections = [];
    let callIndex = 0;
    for (const [index, block] of blocks.entries()) {
      if (block?.type === 'toolCall' && role === 'assistant') {
        sections.push(renderToolActivity(entry, entry.calls[callIndex++]));
        continue;
      }
      if (block?.type === 'image') {
        // 只显示 Pi 记录内嵌的位图，不加载原文中的外部资源。
        if (['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'].includes(block.mimeType)
          && typeof block.data === 'string' && block.data) {
          const image = element('img', 'reading-image');
          image.alt = `消息图片 · 块 ${index + 1}`;
          image.loading = 'lazy';
          image.src = `data:${block.mimeType};base64,${block.data}`;
          sections.push(image);
        } else {
          sections.push(element('p', 'caption', `图片块 ${index + 1} 无法预览，可查看原始记录。`));
        }
        continue;
      }
      if (block?.type === 'thinking') {
        const body = block.thinking
          ? pre(block.thinking)
          : element('p', 'caption', block.redacted ? '已隐去' : '无可见正文');
        sections.push(contentBlock('思考记录', body));
        continue;
      }
      const value = block?.text;
      if (typeof value !== 'string' || !value) continue;
      if (role === 'user' || (reading && blocks.length === 1)) {
        sections.push(element('div', 'reading-text', value));
        continue;
      }
      if (role === 'assistant') {
        sections.push(contentBlock('文本', element('div', 'reading-text', value)));
        continue;
      }
      const suffix = blocks.length > 1 ? ` · 块 ${index + 1}` : '';
      const label = role === 'toolResult' ? '工具输出'
        : raw.type === 'compaction' || raw.type === 'branch_summary' ? '摘要'
          : raw.type === 'context_edit' ? '替换内容' : '文本';
      sections.push(disclosure(label + suffix, () => pre(value)));
    }
    if (raw.type === 'compaction' && raw.systemMessage) {
      sections.push(disclosure('压缩后的系统提示词与工具', () => renderSystemMessage(raw.systemMessage)));
    }
    return sections;
  }

  function latestLeaf(entry) {
    const pending = [entry];
    let latest = entry;
    while (pending.length) {
      const node = pending.pop();
      if (!node.children.length && node.line > latest.line) latest = node;
      for (const child of node.children) pending.push(child);
    }
    return latest;
  }

  function segmentRole(entry) {
    // 区段只用于总览，节点和详情仍使用 Pi 的原始角色。
    if (entry.role === 'user') return 'User';
    if (entry.role === 'assistant' || entry.role === 'toolResult') return 'Assistant';
    if (entry.raw.type === 'compaction') return 'Compaction';
    if (entry.role === 'system' || systemTypes.has(entry.raw.type)) return 'System';
    // 扩展状态等仍在父链上，但不是截图中的 System 行为。
    return 'Other';
  }

  function namedSegment(segment) {
    return segment?.role === 'System' || segment?.role === 'Compaction' || segment?.role === 'Other';
  }

  function directEntry(segment) {
    if (segment?.entries.length !== 1 || namedSegment(segment)) return null;
    const [entry] = segment.entries;
    // 一个条目也可能包含工具调用，此时仍值得画出关系。
    return entry.calls.length ? null : entry;
  }

  function showSegment(segment) {
    if (segment?.role !== 'Assistant' && directEntry(segment)) segment = null;
    if (segment === activeSegment) return;
    activeSegment = segment;
    diagram.draw(segment?.entries ?? [], { named: namedSegment(segment) });
    diagramScroll.hidden = !segment;
    if (!segment) return;
    diagramScroll.dataset.segment = segment.role;
    diagramScroll.scrollLeft = 0;
  }

  function selectFromOverview(entry) {
    const segment = segmentByEntry.get(entry);
    if (segment.role === 'Assistant' && !directEntry(segment)) {
      if (segment === activeSegment) return;
      clearReader();
      showSegment(segment);
      overview.select(entry);
    } else if (entry !== selected || selectedCall) {
      inspect(entry, null, { fromOverview: true });
    }
  }

  function indexSegments(branch) {
    segmentByEntry.clear();
    const segments = [];
    let segment;
    for (const entry of branch) {
      const role = segmentRole(entry);
      if (segment?.role !== role) {
        segment = { role, entries: [] };
        segments.push(segment);
      }
      segment.entries.push(entry);
      segmentByEntry.set(entry, segment);
    }
    return segments;
  }

  function populateBranches() {
    const leaves = session.leaves;
    byId('branch-switcher').hidden = leaves.length < 2;
    const options = leaves.length < 2 ? [] : leaves.map(leaf => {
      const note = entryNote(leaf);
      const option = element('option', '', `#${leaf.line} ${entryTitle(leaf)}${note ? ` · ${note}` : ''}`);
      option.value = leaf.id;
      return option;
    });
    branchSelect.replaceChildren(...options);
  }

  function showBranch(leaf) {
    const branch = [];
    for (let entry = leaf; entry; entry = entry.parent) branch.push(entry);
    branch.reverse();
    showSegment(null);
    overview.draw(branch, indexSegments(branch));
    byId('empty-diagram').hidden = Boolean(leaf);
    branchSelect.value = leaf?.id ?? '';
  }

  function toggleRecord(entry, call = null) {
    if (selected === entry && selectedCall === call) closeReader();
    else inspect(entry, call);
  }

  function jumpToRetained(origin, target, link) {
    // 保留原有详情节点，返回时展开状态（含嵌套详情）也随之恢复。
    retainedJump = {
      origin, target, link, previous: retainedJump,
      body: [...recordContent.childNodes],
      rawOpen: rawRecord.open,
      diagramScroll: diagramScroll.scrollLeft,
    };
    inspect(target);
  }

  function showReturnLink(jump) {
    backToCompaction.hidden = !jump;
    workspace.classList.toggle('retained-target', Boolean(jump));
    if (jump) backToCompaction.textContent = `← 返回 Compaction #${jump.origin.line}`;
  }

  function inspect(entry, call = null, { restore, fromOverview = false } = {}) {
    if (retainedJump?.target !== entry || call) retainedJump = null;
    showReturnLink(retainedJump);
    if (!segmentByEntry.has(entry)) showBranch(latestLeaf(entry));
    const segment = segmentByEntry.get(entry);
    showSegment(segment);
    const reading = directEntry(segment) === entry;
    selected = entry;
    selectedCall = call;
    overview.select(entry);
    diagram.highlight(entry, call);
    diagram.reveal(entry);
    reader.hidden = false;
    if (reading) reader.dataset.segment = segment.role;
    else delete reader.dataset.segment;
    const title = byId('record-title');
    title.textContent = reading && entry.role === 'user' ? '用户消息' : entryTitle(entry);
    const source = byId('record-source');
    if (reading && !retainedJump) byId('original').before(source);
    else title.after(source);
    byId('record-position').textContent = `第 ${entry.line} 行`;
    const { raw } = entry;
    const meta = [raw.id, raw.timestamp];
    if (entry.role === 'assistant') {
      meta.push(raw.message.model);
      if (raw.message.stopReason) meta.push(`stopReason: ${raw.message.stopReason}`);
    } else {
      meta.push(entryNote(entry));
    }
    const duration = raw.message?.durationMs;
    if (Number.isFinite(duration)) meta.push(`${duration} ms`);
    byId('record-meta').replaceChildren(...meta.filter(Boolean).map(value => element('span', '', value)));
    rawRecord.open = restore?.rawOpen ?? false;
    byId('original').textContent = rawRecord.open ? pretty(raw) : '';
    if (restore) {
      recordContent.replaceChildren(...restore.body);
      diagramScroll.scrollLeft = restore.diagramScroll;
      restore.link.focus();
      return;
    }
    renderRecordBody(entry, reading, call);
    if (fromOverview) return;
    if (retainedJump) {
      backToCompaction.scrollIntoView({ block: 'nearest' });
    } else {
      (reading ? title : reader).scrollIntoView({ block: 'nearest' });
    }
    title.focus({ preventScroll: true });
  }

  function renderRecordBody(entry, reading, call) {
    recordContent.replaceChildren();
    const references = renderReferences(entry);
    if (!reading && references.childElementCount) recordContent.append(references);
    if (call || entry.role === 'toolResult') recordContent.append(renderToolActivity(entry, call ?? entry.origin));
    if (!call) recordContent.append(...renderEntryContent(entry, reading));
    if (reading) {
      if (!recordContent.childElementCount) {
        const note = entryNote(entry);
        recordContent.append(note
          ? element('code', 'reading-text', note)
          : element('p', 'caption', '这条记录没有可直接显示的正文。'));
      }
      if (references.childElementCount) recordContent.append(references);
    }
  }

  function clearReader() {
    selected = null;
    selectedCall = null;
    overview.select(activeSegment?.role === 'Assistant' ? activeSegment.entries[0] : null);
    diagram.highlight(null, null);
    reader.hidden = true;
    retainedJump = null;
    showReturnLink(null);
    recordContent.replaceChildren();
    byId('original').textContent = '';
  }

  function closeReader() {
    const target = diagram.control(selected, selectedCall);
    clearReader();
    if (target) target.focus();
    else overview.focus();
  }

  function loadSession(source, name) {
    session = parsePiSession(source);
    clearReader();
    workspace.hidden = false;
    populateBranches();
    showBranch(session.leaves.at(-1));
    byId('branch-label').textContent = name;
    document.title = `${name} · Pi Agent Visual Playground`;
    setStatus('');
  }

  function setStatus(message) {
    const status = byId('load-status');
    status.textContent = message;
    status.hidden = !message;
  }

  backToCompaction.addEventListener('click', () => {
    const restore = retainedJump;
    retainedJump = restore.previous;
    inspect(restore.origin, null, { restore });
  });
  openFile.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    openFile.disabled = true;
    setStatus(`正在打开「${file.name}」…`);
    try {
      loadSession(await file.text(), file.name);
    } catch (error) {
      setStatus(`无法打开「${file.name}」：${error.message}`);
    } finally {
      fileInput.value = '';
      openFile.disabled = false;
      openFile.focus();
    }
  });
  reader.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeReader();
  });
  branchSelect.addEventListener('change', () => {
    clearReader();
    showBranch(session.byId.get(branchSelect.value));
  });
  rawRecord.addEventListener('toggle', () => {
    if (selected && rawRecord.open) byId('original').textContent = pretty(selected.raw);
  });

  async function boot() {
    const importHint = '点击「打开 JSONL」，选择 Pi 会话的 .jsonl 文件。文件仅在浏览器中读取，不会上传。';
    if (location.protocol === 'file:') {
      setStatus(importHint);
      return;
    }
    const url = new URL(defaultSource, location.href);
    const filename = decodeURIComponent(url.pathname.split('/').pop());
    setStatus(`正在读取 ${filename}…`);
    openFile.disabled = true;
    try {
      const response = await fetch(url, { cache: 'no-store' });
      if (response.status === 404) {
        setStatus(`未找到默认会话。${importHint}`);
        return;
      }
      if (!response.ok) throw new Error(`读取失败（HTTP ${response.status}）。`);
      loadSession(await response.text(), filename);
    } catch (error) {
      setStatus(`无法加载默认会话：${error.message} ${importHint}`);
    } finally {
      openFile.disabled = false;
    }
  }

  boot();
})();
