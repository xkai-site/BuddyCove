'use strict';

function createBranchDiagram(host, { describeEntry, entryTitle, entryNote, entryTone, selectEntry, selectCall }) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const toolHalfWidth = 34;
  const toolHeight = 24;
  const laneY = lane => 76 + 38 * lane;
  const nodeControls = new Map();
  const callControls = new Map();
  const callEdges = new Map();
  const xPositions = new Map();

  function svg(tag, attrs) {
    const node = document.createElementNS(svgNS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node;
  }

  function place(className, x, y, label, activate) {
    const button = document.createElement('button');
    button.className = className;
    button.type = 'button';
    button.style.left = `${x}px`;
    button.style.top = `${y}px`;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-controls', 'reader');
    button.setAttribute('aria-pressed', 'false');
    button.title = label;
    button.addEventListener('click', activate);
    return button;
  }

  function draw(path, { named = false } = {}) {
    const step = named ? 192 : 40;
    const inset = named ? 98 : 43;
    const spineY = named ? 32 : 29;
    host.replaceChildren();
    nodeControls.clear();
    callControls.clear();
    callEdges.clear();
    xPositions.clear();
    path.forEach((entry, index) => xPositions.set(entry, inset + index * step));
    if (!path.length) return;

    const width = inset * 2 + (path.length - 1) * step;
    const laneEnds = [];
    const tools = [];
    for (const entry of path) {
      const x = xPositions.get(entry);
      for (const call of entry.calls) {
        const results = call.results.filter(result => xPositions.has(result));
        const targets = results.map(result => xPositions.get(result));
        const start = x - toolHalfWidth - (entry.calls.length > 1 ? 5 : 0);
        const end = Math.max(x + toolHalfWidth, ...targets) + 2;
        // 同一通道中的工具及其返线不重叠；通道不表示执行线程。
        const available = laneEnds.findIndex(previousEnd => previousEnd < start);
        const lane = available === -1 ? laneEnds.length : available;
        laneEnds[lane] = end;
        tools.push({ entry, call, x, y: laneY(lane), results });
      }
    }
    const height = laneEnds.length ? laneY(laneEnds.length - 1) + 32 : spineY + 29;
    host.style.setProperty('--diagram-width', `${width}px`);
    host.style.setProperty('--diagram-height', `${height}px`);
    const drawing = svg('svg', { class: 'diagram-lines', width, height, 'aria-hidden': 'true' });
    for (const entry of path) {
      if (!xPositions.has(entry.parent)) continue;
      const x = xPositions.get(entry);
      const from = xPositions.get(entry.parent);
      drawing.append(svg('path', { class: 'spine-edge', d: `M ${from} ${spineY} H ${x}` }));
    }
    host.append(drawing);
    const buttons = document.createDocumentFragment();
    for (const entry of path) {
      const control = place(named ? 'step named-step' : 'step', xPositions.get(entry), spineY,
        describeEntry(entry), () => selectEntry(entry));
      control.dataset.entryId = entry.id;
      if (entry.raw.type === 'compaction') control.classList.add('compaction-step');
      if (named) {
        const title = document.createElement('span');
        title.className = 'step-title';
        title.textContent = entryTitle(entry);
        control.append(title);
        const note = entryNote(entry);
        if (note) {
          const value = document.createElement('span');
          value.className = 'step-note';
          value.textContent = note;
          control.append(value);
        }
      } else {
        const mark = document.createElement('i');
        mark.className = `glyph ${entryTone(entry)}`;
        mark.setAttribute('aria-hidden', 'true');
        control.append(mark);
      }
      nodeControls.set(entry, control);
      buttons.append(control);
    }
    for (const { entry, call, x, y, results } of tools) {
      const left = x - toolHalfWidth;
      const right = x + toolHalfWidth;
      const incoming = entry.calls.length === 1
        ? `M ${x} ${spineY + 8} V ${y - toolHeight / 2}`
        : `M ${x} ${spineY + 8} V ${spineY + 17} H ${left - 5} V ${y} H ${left}`;
      const edgeGroup = svg('g', { class: 'tool-edges' });
      edgeGroup.append(svg('path', { class: 'call-edge', d: incoming }));
      for (const result of results) {
        const target = xPositions.get(result);
        const tip = spineY + 9;
        edgeGroup.append(svg('path', {
          class: 'return-edge',
          'data-target-id': result.id,
          d: `M ${right} ${y} H ${target} V ${tip} M ${target - 3} ${tip + 4} L ${target} ${tip} L ${target + 3} ${tip + 4}`,
        }));
      }
      drawing.append(edgeGroup);
      callEdges.set(call, edgeGroup);

      const name = call.block.name || '工具';
      const nestedCount = results.reduce((count, result) => count + (recordedNestedCalls(result)?.calls.length ?? 0), 0);
      const status = results.length ? '本段有返回' : call.results.length ? '返回不在本段' : '未找到匹配返回';
      const label = `第 ${entry.line} 行 · ${name} · ${status}${nestedCount ? ` · ${nestedCount} 条内部调用记录` : ''}`;
      const control = place('tool-node', x, y, label, () => selectCall(call));
      control.dataset.entryId = entry.id;
      if (!call.results.length) control.classList.add('unpaired');
      const text = document.createElement('span');
      text.textContent = name;
      control.append(text);
      if (nestedCount) {
        const count = document.createElement('sup');
        count.className = 'nested-count';
        count.textContent = nestedCount;
        control.append(count);
      }
      callControls.set(call, control);
      buttons.append(control);
    }
    host.append(buttons);
  }

  function highlight(entry, call) {
    for (const [node, control] of nodeControls) control.setAttribute('aria-pressed', String(node === entry && !call));
    const origin = call ?? entry?.origin;
    for (const [tool, control] of callControls) {
      control.setAttribute('aria-pressed', String(tool === call));
      callEdges.get(tool).classList.toggle('emphasis', origin ? tool === origin : tool.entry === entry);
    }
  }

  function reveal(entry) {
    if (!xPositions.has(entry)) return;
    const viewport = host.parentElement;
    const x = xPositions.get(entry);
    const margin = nodeControls.get(entry).offsetWidth / 2 + 8;
    if (x < viewport.scrollLeft + margin) viewport.scrollLeft = x - margin;
    else if (x + margin > viewport.scrollLeft + viewport.clientWidth) {
      viewport.scrollLeft = x + margin - viewport.clientWidth;
    }
  }

  return { draw, highlight, reveal, control: (entry, call) => callControls.get(call) ?? nodeControls.get(entry) };
}
