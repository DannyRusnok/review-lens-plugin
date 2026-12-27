#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { resolveRange, collectDiff, collectWorkingDiff, isDirty, commitMessages, fileAtHead, fileInWorkingTree, git } from '../src/git.mjs';
import { buildPrompt, runClaude, normalize } from '../src/analyze.mjs';
import { render } from '../src/render.mjs';
import { toCodeTour, toMarkdown } from '../src/export.mjs';
import { projectStructure } from '../src/project.mjs';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const HELP = `review-lens: turn a git diff into a review map, a guided story and a briefing.

Usage: review-lens.mjs [scope] [options]

Scope (one of):
  (none)            uncommitted and untracked changes; the whole branch if the tree is clean
  --branch          the whole branch against its base, uncommitted work included
  --pr <number>     a GitHub pull request of the "origin" remote (needs the gh CLI)
  --commit <sha>    one commit

Options:
  --base <ref>      base for --branch (default: origin/HEAD, main or master)
  --committed       with --branch, leave uncommitted work out
  --model <name>    Claude model (default: sonnet)
  --repo <dir>      repository (default: current directory)
  --out <dir>       output directory (default: review-lens/ inside the git directory)
  --no-open         do not open the result (also: REVIEW_LENS_NO_OPEN=1)
  --dry-run         print the size of the change and exit; no model call
  --rerender <file> rebuild the outputs from a saved .json; no model call

The diff and the changed files are sent to Claude through your own Claude Code and use your tokens.`;

export function parseArgs(argv, env = process.env) {
  const a = { repo: '.', model: 'sonnet', open: !env.REVIEW_LENS_NO_OPEN };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => {
      const v = argv[++i];
      // A value that looks like a flag would reach git or claude as one.
      if (!v || v.startsWith('-')) throw new Error(`${k} needs a value`);
      return v;
    };
    if (k === '--base') a.base = next();
    else if (k === '--commit') a.commit = next();
    else if (k === '--pr') {
      a.pr = next().replace(/^#/, '');
      if (!/^\d+$/.test(a.pr)) throw new Error('--pr needs a number');
    } else if (k === '--branch') a.branch = true;
    else if (k === '--committed') a.committed = true;
    else if (k === '--model') a.model = next();
    else if (k === '--repo') a.repo = next();
    else if (k === '--out') a.out = next();
    else if (k === '--rerender') a.rerender = next();
    else if (k === '--no-open') a.open = false;
    else if (k === '--dry-run') a.dryRun = true;
    else if (k === '-h' || k === '--help') a.help = true;
    else throw new Error(`Unknown option ${k}`);
  }
  if ([a.commit, a.pr, a.branch].filter(Boolean).length > 1) throw new Error('Use only one of --branch, --pr and --commit');
  if ((a.commit || a.pr) && (a.base || a.committed)) throw new Error('--base and --committed only work with --branch');
  if (a.base || a.committed) a.branch = true;
  a.repo = path.resolve(a.repo.replace(/^~(?=$|\/)/, os.homedir()));
  return a;
}

const refExists = (repo, ref) => { try { git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); return true; } catch { return false; } };

function defaultBase(repo) {
  try { return git(repo, ['rev-parse', '--abbrev-ref', 'origin/HEAD']).trim(); } catch { /* no remote default branch */ }
  const ref = ['origin/main', 'origin/master', 'main', 'master'].find((r) => refExists(repo, r));
  if (!ref) throw new Error('No base branch found; pass --base');
  return ref;
}

/** What to compare: { base, head } are labels, baseSha/headSha the commits, wip = compare with the working tree. */
export function resolveScope(repo, a) {
  if (!refExists(repo, 'HEAD')) throw new Error('This repository has no commits yet; make a first commit, then review the changes on top of it.');
  if (a.commit) {
    if (!refExists(repo, a.commit)) throw new Error(`Unknown commit ${a.commit}`);
    const headSha = git(repo, ['rev-parse', `${a.commit}^{commit}`]).trim();
    const root = !refExists(repo, `${headSha}~1`);
    const baseSha = root ? EMPTY_TREE : git(repo, ['rev-parse', `${headSha}~1`]).trim();
    return { id: `commit-${headSha.slice(0, 10)}`, base: root ? '(empty)' : `${headSha.slice(0, 8)}~1`, head: headSha.slice(0, 8), baseSha, headSha, wip: false, commits: git(repo, ['log', '-1', '--format=%h %s%n%n%b', headSha]).trim() };
  }
  if (a.pr) {
    const pr = JSON.parse(execFileSync('gh', ['pr', 'view', a.pr, '--json', 'baseRefName,headRefName,title,number'], { cwd: repo, encoding: 'utf8' }));
    const fetched = (ref) => { git(repo, ['fetch', '--quiet', 'origin', ref]); return git(repo, ['rev-parse', 'FETCH_HEAD']).trim(); };
    const range = resolveRange(repo, fetched(`refs/heads/${pr.baseRefName}`), fetched(`refs/pull/${pr.number}/head`));
    return { id: `pr-${pr.number}`, base: pr.baseRefName, head: pr.headRefName, pr: `#${pr.number} ${pr.title}`, ...range, wip: false, commits: commitMessages(repo, range.baseSha, range.headSha) };
  }
  const dirty = isDirty(repo);
  if (!a.branch && dirty) {
    const headSha = git(repo, ['rev-parse', 'HEAD']).trim();
    return { id: 'uncommitted', base: 'HEAD', head: 'uncommitted changes', baseSha: headSha, headSha, wip: true, commits: '' };
  }
  const base = a.base || defaultBase(repo);
  if (!refExists(repo, base)) throw new Error(`Unknown base ${base}`);
  const range = resolveRange(repo, base, 'HEAD');
  const wip = dirty && !a.committed;
  return { id: 'branch', base, head: wip ? 'HEAD + uncommitted changes' : 'HEAD', ...range, wip, commits: commitMessages(repo, range.baseSha, range.headSha) };
}

const slug = (s) => s.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

function writeOutputs(base, bundle) {
  fs.writeFileSync(`${base}.json`, JSON.stringify(bundle, null, 2));
  fs.writeFileSync(`${base}.html`, render(bundle));
  fs.writeFileSync(`${base}.tour`, JSON.stringify(toCodeTour(bundle), null, 2));
  fs.writeFileSync(`${base}.md`, toMarkdown(bundle));
  return `${base}.html`;
}

function openFile(file) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [file]]
    : process.platform === 'win32' ? ['explorer.exe', [file]] : ['xdg-open', [file]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => { /* no opener here; the path is printed anyway */ });
  child.unref();
}

/** Full text of the changed files, so the viewer can show a whole method around a hunk. */
function collectSources(rev, contents) {
  const out = {};
  let total = 0;
  for (const [p, text] of Object.entries(contents)) {
    if (!text || text.length > 400_000 || total + text.length > 12_000_000) continue;
    out[`${rev}:${p}`] = text;
    total += text.length;
  }
  return out;
}

/** What the skill reports, so it does not have to open the saved files. */
export function summary(review) {
  const rank = { high: 0, medium: 1, low: 2 };
  const top = [...review.decisions].sort((x, y) => rank[x.risk] - rank[y.risk]).slice(0, 3);
  const high = review.watchlist.filter((w) => w.severity === 'high');
  return [
    'Top decisions:', ...top.map((d) => `- [${d.risk}] ${d.title}: ${d.statement}`),
    `High-severity watchlist items: ${high.length}`, ...high.map((w) => `- ${w.title}`),
  ].join('\n');
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) return console.log(HELP);
  if (a.rerender) {
    const html = writeOutputs(a.rerender.replace(/\.json$/, ''), JSON.parse(fs.readFileSync(a.rerender, 'utf8')));
    console.log(html);
    if (a.open) openFile(html);
    return;
  }

  let repo;
  try { repo = git(a.repo, ['rev-parse', '--show-toplevel']).trim(); } catch { throw new Error(`Not a git repository: ${a.repo}`); }
  const repoName = path.basename(repo);
  const scope = resolveScope(repo, a);
  const { baseSha, headSha, wip } = scope;
  const branch = scope.pr ? scope.head : git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();

  const files = wip ? collectWorkingDiff(repo, baseSha) : collectDiff(repo, baseSha, headSha);
  const reviewable = files.filter((f) => !f.ignored);
  if (!reviewable.length) throw new Error(`Nothing to review between ${scope.base} and ${scope.head}${files.length ? ' (only lockfiles, build output or files that may hold secrets changed)' : ''}.`);
  const contents = {};
  for (const f of reviewable) {
    if (f.status !== 'deleted') contents[f.path] = wip ? fileInWorkingTree(repo, f.path) : fileAtHead(repo, headSha, f.path);
  }
  const prompt = buildPrompt({ repoName, base: scope.base, head: scope.head, commits: scope.commits, files, headContents: contents });

  const hunks = reviewable.reduce((n, f) => n + f.hunks.length, 0);
  console.error(`review-lens: ${scope.base}..${scope.head}: ${reviewable.length} files, ${hunks} hunks, prompt ${Math.round(prompt.length / 1000)}k characters (roughly ${Math.max(1, Math.round(prompt.length / 4000))}k tokens)`);
  const redacted = files.filter((f) => f.redacted).map((f) => f.path);
  if (redacted.length) console.error(`review-lens: left out, may hold secrets: ${redacted.join(', ')}`);
  if (a.dryRun) return;

  const t0 = Date.now();
  console.error(`review-lens: sending the change to Claude (${a.model}) through your Claude Code`);
  const res = await runClaude(prompt, { cwd: repo, model: a.model, onProgress: (s) => console.error(`  ... ${s}s`) });
  const review = normalize(res.model, files);

  let project = null;
  try { project = projectStructure(repo, { headSha, wip, changedPaths: files.map((f) => f.path) }); } catch (e) {
    console.error(`review-lens: project map skipped (${e.message.split('\n')[0]})`);
  }
  const bundle = {
    meta: {
      repo: repoName, repoPath: repo, base: scope.base, head: scope.head, branch, baseSha, headSha, wip, pr: scope.pr || null,
      generatedAt: new Date().toISOString(), model: a.model, costUsd: res.costUsd ?? null, seconds: Math.round((Date.now() - t0) / 1000),
    },
    project, files, review, sources: collectSources(wip ? 'wip' : headSha, contents),
  };

  const out = path.resolve(a.out || path.join(git(repo, ['rev-parse', '--absolute-git-dir']).trim(), 'review-lens'));
  fs.mkdirSync(out, { recursive: true });
  // One stable file per scope, so a re-run refreshes the page that is already open.
  const html = writeOutputs(path.join(out, [repoName, scope.id === 'branch' || scope.id === 'uncommitted' ? branch : null, scope.id].filter(Boolean).map(slug).join('--')), bundle);
  console.error(`review-lens: done in ${bundle.meta.seconds}s${res.costUsd != null ? ` (about $${res.costUsd.toFixed(2)} at API prices, estimated by Claude Code)` : ''}`);
  console.log(`${summary(review)}\n${html}`);
  if (a.open) openFile(html);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) {
  main().catch((e) => { console.error(`review-lens: ${e.message}`); process.exit(1); });
}
