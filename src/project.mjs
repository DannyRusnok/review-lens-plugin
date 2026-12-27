import path from 'node:path';
import { git, fileAtHead, fileInWorkingTree } from './git.mjs';

const MANIFEST = /(^|\/)([^/]+\.csproj|package\.json|pyproject\.toml|go\.mod|Cargo\.toml)$/;
const SKIP = /(^|\/)(node_modules|dist|build|obj|vendor)\//;

function listFiles(repo, headSha, wip) {
  if (!wip) return git(repo, ['ls-tree', '-r', '--name-only', headSha]).split('\n').filter(Boolean);
  return git(repo, ['ls-files', '--cached', '--others', '--exclude-standard']).split('\n').filter(Boolean);
}

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

/**
 * Static map of the whole repository: modules (directories holding a project manifest),
 * how many files each has, which of them the change touches, and project references
 * between them. Nothing here comes from the model.
 */
export function projectStructure(repo, { headSha, wip, changedPaths }) {
  const files = listFiles(repo, headSha, wip).filter((f) => !SKIP.test(f));
  const manifests = files.filter((f) => MANIFEST.test(f));
  let roots = [...new Set(manifests.map(dirOf))];
  // A lone manifest at the root (a plain single-package repo) says nothing about structure.
  const flat = roots.length === 0 || (roots.length === 1 && roots[0] === '');
  if (flat) roots = [...new Set(files.filter((f) => f.includes('/')).map((f) => f.split('/')[0]))];
  roots.sort((a, b) => b.length - a.length);

  const rootOf = (f) => roots.find((r) => r === '' || f === r || f.startsWith(r + '/')) ?? '';
  const modules = new Map();
  const mod = (root) => {
    if (!modules.has(root)) {
      const segs = root.split('/');
      modules.set(root, {
        id: root || '(root)',
        name: root ? segs[segs.length - 1] : '(root)',
        path: root,
        group: root.includes('/') ? segs.slice(0, Math.min(2, segs.length - 1)).join('/') : '',
        kinds: [],
        files: 0,
        changed: 0,
        changedFolders: {},
      });
    }
    return modules.get(root);
  };
  for (const r of roots) mod(r);

  const changed = new Set(changedPaths);
  for (const f of files) {
    const m = mod(flat && !f.includes('/') ? '' : rootOf(f));
    m.files++;
    if (changed.has(f)) {
      m.changed++;
      const rest = m.path ? f.slice(m.path.length + 1) : f;
      const folder = rest.includes('/') ? rest.split('/').slice(0, -1).slice(0, 2).join('/') : '.';
      m.changedFolders[folder] = (m.changedFolders[folder] || 0) + 1;
    }
  }
  // Files added by the change that are not in the listing (deleted at head) still count as touched.
  for (const p of changed) if (!files.includes(p)) { const m = mod(rootOf(p)); m.changed++; }

  const read = (p) => (wip ? fileInWorkingTree(repo, p) : fileAtHead(repo, headSha, p)) || '';
  const edges = [];
  const pkgNames = new Map();
  for (const m of manifests) {
    const root = dirOf(m);
    const entry = modules.get(flat ? root.split('/')[0] ?? '' : root);
    if (!entry) continue;
    if (m.endsWith('.csproj')) {
      if (!entry.kinds.includes('.NET')) entry.kinds.push('.NET');
      for (const ref of read(m).matchAll(/<ProjectReference\s+Include="([^"]+)"/g)) {
        const target = path.posix.normalize(path.posix.join(root, ref[1].replace(/\\/g, '/')));
        const targetRoot = dirOf(target);
        if (modules.has(targetRoot) && targetRoot !== root) edges.push({ from: entry.id, to: modules.get(targetRoot).id });
      }
    } else if (m.endsWith('package.json')) {
      if (!entry.kinds.includes('JS')) entry.kinds.push('JS');
      try { const name = JSON.parse(read(m)).name; if (name) pkgNames.set(name, entry.id); } catch { /* not JSON */ }
    } else if (!entry.kinds.length) {
      entry.kinds.push(path.basename(m));
    }
  }
  for (const m of manifests.filter((x) => x.endsWith('package.json'))) {
    let pkg;
    try { pkg = JSON.parse(read(m)); } catch { continue; }
    const from = modules.get(dirOf(m))?.id;
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies })) {
      const to = pkgNames.get(dep);
      if (from && to && to !== from) edges.push({ from, to });
    }
  }

  const list = [...modules.values()].filter((m) => m.files > 0 || m.changed > 0);
  const groups = new Map();
  for (const m of list) {
    if (!groups.has(m.group)) groups.set(m.group, []);
    groups.get(m.group).push(m);
  }
  const isTestGroup = (g) => /(^|\/)(tests?|e2e)(\/|$)/i.test(g[0]);
  const touched = (g) => g[1].some((m) => m.changed > 0);
  // Touched production groups first, touched test groups next, untouched last.
  const rank = (g) => (touched(g) ? (isTestGroup(g) ? 1 : 0) : 2);
  const seen = new Set();
  return {
    modules: list.length,
    files: files.length,
    groups: [...groups].sort((a, b) => rank(a) - rank(b) || b[1].length - a[1].length)
      .map(([id, ms]) => ({ id: id || '(top level)', modules: ms.sort((a, b) => b.changed - a.changed || b.files - a.files) })),
    edges: edges.filter((e) => { const k = `${e.from}>${e.to}`; if (seen.has(k)) return false; seen.add(k); return true; }),
  };
}
