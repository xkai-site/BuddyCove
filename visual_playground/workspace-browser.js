'use strict';

function createWorkspaceBrowser(root, { openSession, reportError }) {
  const directory = document.getElementById('workspace-directory');
  const openWorkspace = document.getElementById('open-workspace');
  const workspaceName = document.getElementById('workspace-name');
  const canOpenReadOnly = typeof window.showDirectoryPicker === 'function';
  if (!canOpenReadOnly) {
    document.getElementById('workspace-import-note').textContent =
      '请选择项目的共同父目录。浏览器可能显示「上传」；本页只读取本地文件，不会发送。';
  }
  const projectPicker = createSourcePicker(root.querySelector('#project-picker'), '筛选项目…', '选择项目', chooseProject);
  const sessionPicker = createSourcePicker(root.querySelector('#session-picker'), '筛选 Session…', '选择 Session', chooseSession);
  const lastOpened = new Map();
  let project;
  let displayedFile;

  function chooseProject(nextProject) {
    project = nextProject;
    projectPicker.setValue(project);
    sessionPicker.setItems(project.files, project.files.includes(displayedFile) ? displayedFile : null);
    chooseSession(lastOpened.get(project) ?? project.files[0]);
  }

  function chooseSession(file) {
    const target = project;
    openSession(file, `${target.name}/${file.name}`, () => {
      lastOpened.set(target, file);
      displayedFile = file;
      sessionPicker.setValue(file);
    });
  }

  function showWorkspace(name, projects) {
    if (!projects.length) {
      reportError('未找到项目。请选择项目的共同父目录，并确认项目目录下有直属 .jsonl 文件。');
      return;
    }
    const collator = new Intl.Collator(undefined, { numeric: true });
    projects.sort((a, b) => collator.compare(a.name, b.name));
    for (const { files } of projects) {
      files.sort((a, b) => b.lastModified - a.lastModified || collator.compare(a.name, b.name));
    }
    lastOpened.clear();
    displayedFile = null;
    workspaceName.textContent = name;
    workspaceName.title = name;
    root.hidden = false;
    projectPicker.setItems(projects, null);
    chooseProject(projects[0]);
  }

  openWorkspace.addEventListener('click', async () => {
    if (!canOpenReadOnly) {
      directory.click();
      return;
    }
    openWorkspace.disabled = true;
    try {
      const handle = await window.showDirectoryPicker({ mode: 'read' });
      showWorkspace(handle.name, await indexWorkspaceDirectory(handle));
    } catch (error) {
      if (error.name !== 'AbortError') reportError(`无法读取工作区：${error.message}`);
    } finally {
      openWorkspace.disabled = false;
      if (document.activeElement === document.body) openWorkspace.focus();
    }
  });
  directory.addEventListener('change', () => {
    const { name, projects } = indexWorkspaceFiles(directory.files);
    directory.value = '';
    openWorkspace.focus();
    showWorkspace(name, projects);
  });

  return {
    showStandalone() {
      displayedFile = null;
      sessionPicker.setValue(null);
    },
  };
}

const isSessionFile = name => /\.jsonl$/i.test(name);

async function indexWorkspaceDirectory(directory) {
  const projects = [];
  for await (const project of directory.values()) {
    if (project.kind !== 'directory') continue;
    const sessions = [];
    for await (const entry of project.values()) {
      if (entry.kind === 'file' && isSessionFile(entry.name)) sessions.push(entry);
    }
    if (!sessions.length) continue;
    // 拿到 File 以便按修改时间排序，直到切换到该 Session 才读取正文。
    const files = await Promise.all(sessions.map(entry => entry.getFile()));
    projects.push({ name: project.name, files });
  }
  return projects;
}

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
  const menu = root.querySelector('.picker-menu');
  const list = root.querySelector('[role="listbox"]');
  const empty = root.querySelector('.picker-empty');
  let items = [];
  let matches = [];
  let value = null;
  let activeIndex = -1;

  function showValue() {
    input.value = value?.name ?? '';
    input.title = input.value;
    input.placeholder = selectHint;
    if (document.activeElement === input) input.select();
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
      option.textContent = item.name;
      options.append(option);
    }
    list.replaceChildren(options);
    menu.scrollTop = 0;
    empty.hidden = matches.length > 0;
    const selectedIndex = matches.indexOf(value);
    setActive(matches.length ? (query ? 0 : Math.max(0, selectedIndex)) : -1);
  }

  function open(query = '') {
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
  input.addEventListener('click', openIfClosed);
  input.addEventListener('blur', close);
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
    if (event.target.dataset.index !== undefined) event.preventDefault();
  });
  list.addEventListener('click', event => {
    const index = event.target.dataset.index;
    if (index !== undefined) choose(Number(index));
  });

  return {
    setItems(nextItems, selected) {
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
