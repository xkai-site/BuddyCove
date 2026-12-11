'use strict';

function createSessionOverview(host, { previewOf, onSelect }) {
  const roles = ['System', 'User', 'Assistant', 'Compaction', 'Other'];
  const track = host.querySelector('#overview-track');
  const marks = track.querySelector('.overview-marks');
  const playhead = track.querySelector('.overview-playhead');
  const hover = track.querySelector('.overview-hover');
  const tooltip = host.querySelector('#overview-preview');
  const metadata = tooltip.querySelector('.overview-preview-meta');
  const snippet = tooltip.querySelector('.overview-preview-text');
  let entries = [];
  let units = [];
  let current = -1;
  let previewed = -1;
  let columns = 0;

  function mark(tag, className, role) {
    const node = document.createElement(tag);
    node.className = className;
    if (role) node.dataset.segment = role;
    return node;
  }

  host.querySelector('#overview-legend').append(...roles.map(role => {
    const node = mark('li', 'overview-key', role);
    node.textContent = role;
    return node;
  }));

  function ordinal({ start, end }) {
    return end === start + 1 ? `#${end}` : `#${start + 1}–#${end}`;
  }

  function layout(width) {
    // 每列保留一点可点击宽度，其余按原始条目数分配；窄屏再聚合相邻块。
    const count = Math.min(units.length, Math.max(1, Math.floor(width / 6)));
    if (count !== columns) {
      columns = count;
      const blocks = document.createDocumentFragment();
      for (let column = 0; column < count; column++) {
        const start = Math.ceil(column * units.length / count);
        const end = Math.ceil((column + 1) * units.length / count);
        let block;
        if (count === units.length) {
          const unit = units[start];
          block = mark('span', 'overview-block', unit.role);
          const label = mark('span', 'overview-label');
          label.textContent = unit.role;
          block.append(label);
        } else {
          block = mark('span', 'overview-bin');
          const present = new Set(units.slice(start, end).map(unit => unit.role));
          for (const role of present) {
            const lane = mark('i', 'overview-lane', role);
            lane.style.gridRow = roles.indexOf(role) + 1;
            block.append(lane);
          }
        }
        block.style.flexGrow = units[end - 1].end - units[start].start;
        block.dataset.start = start;
        block.dataset.end = end;
        blocks.append(block);
      }
      marks.replaceChildren(blocks);
    }
    // 轨道统一显示或隐藏标签。量文字的原宽，不改变按条目数分配的色块宽度。
    const showLabels = count > 0 && count === units.length && [...marks.children].every(block =>
      block.firstElementChild.offsetWidth + 6 <= block.clientWidth);
    marks.classList.toggle('has-labels', showLabels);
    if (current !== -1) placeMarker(playhead, current);
    if (previewed !== -1) placeMarker(hover, previewed);
  }

  function placeMarker(marker, index) {
    const column = marks.children[Math.floor(index * columns / units.length)];
    const start = Number(column.dataset.start);
    const { left, width } = column.getBoundingClientRect();
    const span = width / (Number(column.dataset.end) - start);
    const offset = left - track.getBoundingClientRect().left + (index - start) * span;
    const position = `${offset + span / 2}px`;
    marker.style.setProperty('--position', position);
    marker.style.setProperty('--span', `${span}px`);
    marker.classList.toggle('is-narrow', span < 7);
    if (marker === hover) tooltip.style.setProperty('--position', position);
  }

  function indexAt(event) {
    const column = event.target.closest('[data-start]');
    if (!column) return -1;
    const start = Number(column.dataset.start);
    const size = Number(column.dataset.end) - start;
    const { left, width } = column.getBoundingClientRect();
    const offset = Math.floor((event.clientX - left) / width * size);
    return start + Math.max(0, Math.min(size - 1, offset));
  }

  function select(entry) {
    const index = entries.indexOf(entry);
    current = units.findIndex(unit => unit.start <= index && index < unit.end);
    playhead.hidden = current === -1;
    if (current !== -1) placeMarker(playhead, current);
  }

  function preview(index) {
    if (previewed === index) return;
    previewed = index;
    const unit = units[index];
    hover.hidden = tooltip.hidden = !unit;
    if (!unit) {
      track.removeAttribute('aria-describedby');
      return;
    }
    const entry = entries[unit.start];
    if (unit.end - unit.start > 1) {
      metadata.textContent = `${ordinal(unit)} · ${unit.role} · ${unit.end - unit.start} 条记录`;
      snippet.textContent = `首条：${previewOf(entry)}`;
    } else {
      const { raw } = entry;
      const role = entry.role ?? raw.role ?? '—';
      const time = raw.timestamp ?? raw.message?.timestamp;
      const date = typeof time === 'number' ? new Date(time) : null;
      const stamp = date && Number.isFinite(date.getTime()) ? date.toISOString() : time ?? '时间未记录';
      metadata.textContent = `${ordinal(unit)} · Role: ${role} · ${raw.type} · ${stamp}`;
      snippet.textContent = previewOf(entry);
    }
    placeMarker(hover, index);
    track.setAttribute('aria-describedby', tooltip.id);
  }

  function pick(index) {
    const unit = units[index];
    if (unit) onSelect(entries[unit.start]);
  }

  new ResizeObserver(([{ contentRect }]) => layout(contentRect.width)).observe(track);
  track.addEventListener('pointermove', event => {
    if (event.pointerType !== 'touch') preview(indexAt(event));
  });
  track.parentElement.addEventListener('pointerleave', () => preview(-1));
  track.addEventListener('blur', () => preview(-1));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') preview(-1);
  });
  track.addEventListener('click', event => pick(event.detail ? indexAt(event) : Math.max(0, current)));
  track.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let index;
    if (event.key === 'ArrowLeft') index = Math.max(0, current - 1);
    else if (event.key === 'ArrowRight') index = Math.min(units.length - 1, current + 1);
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = units.length - 1;
    else return;
    event.preventDefault();
    pick(index);
    preview(index);
  });

  function draw(branch, segments) {
    entries = branch;
    units = [];
    let start = 0;
    for (const segment of segments) {
      const { role } = segment;
      const end = start + segment.entries.length;
      if (role === 'Assistant') {
        units.push({ role, start, end });
      } else {
        for (let index = start; index < end; index++) units.push({ role, start: index, end: index + 1 });
      }
      start = end;
    }
    host.hidden = !entries.length;
    select(null);
    preview(-1);
    columns = -1;
    layout(track.getBoundingClientRect().width);
  }

  return { draw, select, focus: () => track.focus() };
}
