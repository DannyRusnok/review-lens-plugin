import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const IGNORED = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|packages\.lock\.json)$/,
  /\.min\.(js|css)$/,
  /(^|\/)(dist|build|obj|node_modules)\//,
  /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|pdf|zip)$/i,
  /\.snap$/,
];

/** Files that usually hold secrets. Their content is dropped before the prompt and the outputs are built. */
export const SECRET_GLOBS = ['**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/*.p12', '**/*.pfx', '**/id_rsa*', '**/id_ed25519*', '**/.npmrc', '**/.netrc', '**/credentials.json', '**/secrets.*'];
const SECRET = /(^|\/)(\.env(\..+)?|[^/]+\.(pem|key|p12|pfx)|id_(rsa|ed25519)[^/]*|\.npmrc|\.netrc|credentials\.json|secrets\.[^/]+)$/i;
const SECRET_OK = /(^|\/)\.env\.(example|sample|template)$/i;
export const isSecret = (p) => SECRET.test(p) && !SECRET_OK.test(p);

const LANG = {
  '.cs': 'csharp', '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.mjs': 'javascript',
  '.jsx': 'jsx', '.json': 'json', '.css': 'css', '.scss': 'scss', '.html': 'html', '.sql': 'sql',
  '.py': 'python', '.md': 'markdown', '.go': 'go', '.rs': 'rust', '.java': 'java', '.kt': 'kotlin', '.swift': 'swift', '.rb': 'ruby', '.php': 'php',
  '.c': 'c', '.h': 'c', '.cc': 'cpp', '.cpp': 'cpp', '.hpp': 'cpp', '.sh': 'bash', '.yml': 'yaml', '.yaml': 'yaml', '.csproj': 'xml', '.xml': 'xml',
};

export function git(repo, args, opts = {}) {
  return execFileSync('git', ['-C', repo, '-c', 'core.quotepath=false', ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

// Fixed flags, so a personal git config (external diff tools, custom prefixes, colours) cannot change the format.
const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/'];

export function resolveRange(repo, base, head) {
  const headSha = git(repo, ['rev-parse', head]).trim();
  const baseSha = git(repo, ['merge-base', base, head]).trim();
  return { baseSha, headSha };
}

export function commitMessages(repo, baseSha, headSha) {
  return git(repo, ['log', '--format=%h %s%n%n%b%n---', `${baseSha}..${headSha}`]).trim();
}

/** Parses `git diff` output into files with id-tagged hunks. */
export function parseDiff(text) {
  const files = [];
  let file = null;
  let hunk = null;
  let oldLn = 0;
  let newLn = 0;
  let hunkSeq = 0;

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      file = { oldPath: m?.[1], path: m?.[2], status: 'modified', binary: false, hunks: [], added: 0, removed: 0 };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    // Header lines come before the first hunk; inside one, "--- x" is a removed line "-- x".
    if (!hunk) {
      if (line.startsWith('new file mode')) { file.status = 'added'; continue; }
      if (line.startsWith('deleted file mode')) { file.status = 'deleted'; continue; }
      if (line.startsWith('rename from ')) { file.status = 'renamed'; continue; }
      if (line.startsWith('Binary files ')) { file.binary = true; continue; }
      if (line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('index ') || line.startsWith('similarity ') || line.startsWith('rename to ')) continue;
    }

    const hm = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/);
    if (hm) {
      oldLn = Number(hm[1]);
      newLn = Number(hm[3]);
      hunk = {
        id: `h${++hunkSeq}`,
        file: file.path,
        oldStart: oldLn,
        newStart: newLn,
        newEnd: newLn,
        context: hm[5] || '',
        lines: [],
      };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const tag = line[0];
    const body = line.slice(1);
    if (tag === '+') {
      hunk.lines.push({ t: '+', n: newLn, s: body });
      hunk.newEnd = newLn++;
      file.added++;
    } else if (tag === '-') {
      hunk.lines.push({ t: '-', o: oldLn++, s: body });
      file.removed++;
    } else if (tag === ' ') {
      hunk.lines.push({ t: ' ', o: oldLn++, n: newLn, s: body });
      hunk.newEnd = newLn++;
    }
  }

  for (const f of files) {
    f.lang = LANG[path.extname(f.path || '').toLowerCase()] || 'text';
    f.redacted = isSecret(f.path || '') || isSecret(f.oldPath || '');
    if (f.redacted) f.hunks = [];
    f.ignored = f.redacted || IGNORED.some((re) => re.test(f.path || ''));
  }
  return files;
}

export function collectDiff(repo, baseSha, headSha, { context = 6 } = {}) {
  const raw = git(repo, [...DIFF, `-U${context}`, '-M', baseSha, headSha, '--']);
  return parseDiff(raw).filter((f) => !f.binary);
}

export function isDirty(repo) {
  return git(repo, ['status', '--porcelain']).trim().length > 0;
}

/** Base commit vs the working tree: committed, staged, unstaged and untracked changes together. */
export function collectWorkingDiff(repo, baseSha, { context = 6 } = {}) {
  let raw = git(repo, [...DIFF, `-U${context}`, '-M', baseSha, '--']);
  const untracked = git(repo, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  for (const f of untracked) {
    try {
      git(repo, [...DIFF, '--no-index', `-U${context}`, '--', '/dev/null', f]);
    } catch (e) {
      // --no-index exits 1 when the files differ, which is always the case here
      raw += e.stdout || '';
    }
  }
  return parseDiff(raw).filter((f) => !f.binary);
}

export function fileInWorkingTree(repo, filePath) {
  try {
    const file = path.join(repo, filePath);
    // A link may point outside the repository.
    return fs.lstatSync(file).isFile() ? fs.readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
}

export function fileAtHead(repo, headSha, filePath) {
  try {
    return git(repo, ['show', `${headSha}:${filePath}`]);
  } catch {
    return null;
  }
}
