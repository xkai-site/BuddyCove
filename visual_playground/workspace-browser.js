'use strict';

function createWorkspaceBrowser(root, displaySession) {
  const directory = document.getElementById('workspace-directory');
  const openWorkspace = document.getElementById('open-workspace');
  const workspaceName = document.getElementById('workspace-name');
  const workspace = document.getElementById('workspace');
  const status = document.getElementById('load-status');
  const label = document.getElementById('branch-label');
  const projectPicker = createSourcePicker(root.querySelector('#project-picker'), '筛选项目…', '选择项目', chooseProject);
  const sessionPicker = createSourcePicker(root.querySelector('#session-picker'), '筛选 Session…', '选择 Session', chooseSession);
  const notes = createNoteEditor(updateReview);
  const lastOpened = new Map();
  let project;
  let projectsByName;
  let displayed;
  let pending;
  let indexing;

  function begin(message) {
    pending?.abort();
    pending = new AbortController();
    workspace.hidden = true;
    status.hidden = false;
    status.classList.add('loading');
    status.textContent = message;
    return pending.signal;
  }

  function reportError(message) {
    pending?.abort();
    status.classList.remove('loading');
    status.hidden = false;
    status.textContent = message;
    // 读取失败时保留上一张图；只有选择器无法标明其来源时才补充名称。
    if (displayed) {
      workspace.hidden = false;
      label.hidden = Boolean(displayed.project && displayed.project === project);
      sessionPicker.setValue(displayed.project === project ? displayed.file : null);
    } else {
      sessionPicker.setValue(null);
    }
  }

  function projectBadge(target) {
    const states = [...target.reviews.values()];
    const noted = states.filter(state => state === 'noted').length;
    return noted ? `${noted} 条笔记` : states.length ? `${states.length} 条已阅` : '';
  }

  function refreshSessions() {
    for (const file of project.files) file.badge = project.reviews.get(file.id);
    sessionPicker.refresh();
  }

  function updateReview(name, id, text) {
    // 保存期间工作区可能被重新扫描，用项目名定位新列表。
    const target = projectsByName.get(name);
    if (!target?.builtin) return;
    if (text === null) target.reviews.delete(id);
    else target.reviews.set(id, text ? 'noted' : 'read');
    target.badge = projectBadge(target);
    projectPicker.refresh();
    if (target === project) {
      refreshSessions();
      indexReviews();
    }
  }

  async function indexReviews() {
    if (!project.reviews?.size || project.indexed || indexing) return;
    const target = project;
    indexing = new AbortController();
    const { signal } = indexing;
    try {
      await loadReviewIds(target, signal);
      if (!signal.aborted) refreshSessions();
    } catch (error) {
      if (!signal.aborted) sessionPicker.showError(`无法读取笔记标记：${error.message}`);
    } finally {
      if (!signal.aborted) indexing = null;
    }
  }

  function chooseProject(nextProject) {
    indexing?.abort();
    indexing = null;
    project = nextProject;
    projectPicker.setValue(project);
    sessionPicker.setItems(project.files, null);
    if (project.builtin) refreshSessions();
    chooseSession(lastOpened.get(project) ?? project.files[0]);
    indexReviews();
  }

  function chooseSession(file) {
    sessionPicker.setValue(file);
    openSession(file, project);
  }

  async function openSession(file, target) {
    const name = target ? `${target.name}/${file.name}` : file.name;
    const signal = begin(`正在打开「${name}」…`);
    try {
      const body = target?.builtin ? await builtinSessionBody(target, file, signal) : file.stream();
      const session = await parseSessionStream(body, signal);
      if (signal.aborted) return;
      displayed = { project: target, file };
      if (target) lastOpened.set(target, file);
      label.hidden = Boolean(target);
      label.textContent = name;
      document.title = `${name} — Pi Agent Visual Playground`;
      workspace.hidden = false;
      displaySession(session);
      status.hidden = true;
      const id = session.header.raw.id;
      if (target?.builtin) file.id = id;
      notes.setSession(target?.builtin ? target.name : null, id);
    } catch (error) {
      if (!signal.aborted) reportError(`无法打开「${name}」：${error.message}`);
    }
  }

  function showWorkspace(name, projects) {
    if (!projects.length) {
      reportError('未找到项目。请选择项目的共同父目录，并确认项目目录下有直属 .jsonl 文件。');
      return;
    }
    const collator = new Intl.Collator(undefined, { numeric: true });
    projects.sort((a, b) => collator.compare(a.name, b.name));
    for (const item of projects) {
      item.files.sort((a, b) => b.lastModified - a.lastModified || collator.compare(a.name, b.name));
      if (item.builtin) item.badge = projectBadge(item);
    }
    projectsByName = new Map(projects.map(item => [item.name, item]));
    lastOpened.clear();
    document.getElementById('workspace-import-note').hidden = true;
    workspaceName.textContent = name;
    workspaceName.title = name;
    root.hidden = false;
    projectPicker.setItems(projects, null);
    chooseProject(projects[0]);
  }

  connectBuiltinWorkspace(async () => {
    const signal = begin('正在读取 data/sessions…');
    try {
      const projects = await readBuiltinWorkspace(signal);
      if (!signal.aborted) showWorkspace('data/sessions', projects);
    } catch (error) {
      if (!signal.aborted) reportError(`无法打开 data/sessions：${error.message}`);
    }
  });
  openWorkspace.addEventListener('click', () => directory.click());
  directory.addEventListener('change', () => {
    const { name, projects } = indexWorkspaceFiles(directory.files);
    directory.value = '';
    openWorkspace.focus();
    showWorkspace(name, projects);
  });

  return {
    openStandalone(file) {
      sessionPicker.setValue(null);
      openSession(file, null);
    },
  };
}

const isSessionFile = name => /\.jsonl$/i.test(name);

function indexWorkspaceFiles(files) {
  const byProject = new Map();
  const name = files[0]?.webkitRelativePath.split('/')[0];
  for (const file of files) {
    const parts = file.webkitRelativePath.split('/');
    if (parts.length !== 3 || !isSessionFile(file.name)) continue;
    const project = parts[1];
    if (!byProject.has(project)) byProject.set(project, []);
    byProject.get(project).push(file);
  }
  const projects = [...byProject].map(([name, files]) => ({ name, files }));
  return { name, projects };
}

function createSourcePicker(root, searchHint, selectHint, onChoose) {
  const input = root.querySelector('input');
  const field = root.querySelector('.picker-field');
  const menu = root.querySelector('.picker-menu');
  const list = root.querySelector('[role="listbox"]');
  const empty = root.querySelector('.picker-empty');
  const badge = document.createElement('span');
  const error = document.createElement('p');
  error.className = 'caption picker-empty';
  error.hidden = true;
  menu.append(error);
  input.after(badge);
  let items = [];
  let matches = [];
  let value = null;
  let activeIndex = -1;

  function showBadge(node, state) {
    node.hidden = !state;
    node.className = state === 'read' ? 'picker-badge read' : 'picker-badge';
    node.textContent = state === 'noted' ? '有笔记' : state === 'read' ? '已阅' : state ?? '';
  }

  function showValue() {
    input.value = value?.name ?? '';
    input.title = input.value;
    input.placeholder = selectHint;
    input.scrollLeft = 0;
    showBadge(badge, value?.badge);
  }

  function setActive(index) {
    list.children[activeIndex]?.classList.remove('active');
    activeIndex = index;
    const active = list.children[index];
    if (active) {
      active.classList.add('active');
      input.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function filter() {
    const query = input.value.trim().toLowerCase();
    matches = items.filter(item => item.name.toLowerCase().includes(query));
    const options = document.createDocumentFragment();
    for (const [index, item] of matches.entries()) {
      const option = document.createElement('div');
      option.id = `${list.id}-${index}`;
      option.dataset.index = index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', item === value);
      const name = document.createElement('span');
      const parts = /^(\d{4}-\d\d-\d\dT[\d-]+Z)_(.+)\.jsonl$/i.exec(item.name);
      if (parts) {
        const detail = document.createElement('span');
        detail.className = 'picker-detail';
        detail.textContent = parts[2];
        name.append(parts[1], detail);
        option.title = item.name;
        name.setAttribute('aria-label', item.name);
      } else {
        name.textContent = item.name;
      }
      const state = document.createElement('span');
      showBadge(state, item.badge);
      option.append(name, state);
      options.append(option);
    }
    list.replaceChildren(options);
    menu.scrollTop = 0;
    empty.hidden = matches.length > 0;
    const selectedIndex = matches.indexOf(value);
    setActive(matches.length ? (query ? 0 : Math.max(0, selectedIndex)) : -1);
  }

  function open(query = '') {
    badge.hidden = true;
    input.value = query;
    input.title = '';
    input.placeholder = searchHint;
    input.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    filter();
  }

  function openIfClosed() {
    if (menu.hidden) open();
  }

  function close() {
    if (menu.hidden) return;
    menu.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    showValue();
  }

  function choose(index) {
    const item = matches[index];
    if (!item) return;
    close();
    onChoose(item);
  }

  input.addEventListener('focus', openIfClosed);
  field.addEventListener('mousedown', event => {
    if (event.target !== input) event.preventDefault();
  });
  field.addEventListener('click', () => {
    input.focus();
    openIfClosed();
  });
  input.addEventListener('blur', close);
  input.addEventListener('beforeinput', openIfClosed);
  input.addEventListener('input', () => {
    if (menu.hidden) open(input.value);
    else filter();
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && !menu.hidden) {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (menu.hidden) open();
      else if (matches.length) {
        const next = activeIndex + (event.key === 'ArrowDown' ? 1 : -1);
        setActive(Math.max(0, Math.min(next, matches.length - 1)));
      }
    }
  });
  list.addEventListener('mousedown', event => {
    // DOM 焦点留在搜索框，点击选项时不会先触发 blur 收起列表。
    if (event.target.closest('[role="option"]')) event.preventDefault();
  });
  list.addEventListener('click', event => {
    const index = event.target.closest('[role="option"]')?.dataset.index;
    if (index !== undefined) choose(Number(index));
  });

  return {
    showError(message) {
      error.hidden = false;
      error.textContent = message;
    },
    refresh() {
      error.hidden = true;
      if (menu.hidden) showBadge(badge, value?.badge);
      else matches.forEach((item, index) => showBadge(list.children[index].lastElementChild, item.badge));
    },
    setItems(nextItems, selected) {
      error.hidden = true;
      items = nextItems;
      value = selected;
      if (menu.hidden) showValue();
      else filter();
    },
    setValue(selected) {
      value = selected;
      if (menu.hidden) showValue();
      else {
        for (const [index, option] of [...list.children].entries()) {
          option.setAttribute('aria-selected', matches[index] === selected);
        }
      }
    },
  };
}
