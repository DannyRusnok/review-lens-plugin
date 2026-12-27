import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, resolveScope, summary } from '../scripts/review-lens.mjs';
import { collectDiff, collectWorkingDiff } from '../src/git.mjs';
import { render } from '../src/render.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'review-lens.mjs');

function repo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-lens-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const g = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  const commit = (m) => { g('add', '-A'); g('commit', '-qm', m); return g('rev-parse', 'HEAD'); };
  g('init', '-q', '-b', 'main');
  return { dir, g, write, commit };
}

test('scopes: uncommitted, branch, branch without uncommitted work, first and later commit', (t) => {
  const r = repo(t);
  r.write('a.js', 'one\n');
  const first = r.commit('first');
  r.g('checkout', '-qb', 'feature');
  r.write('b.js', 'two\n');
  const second = r.commit('second');

  assert.equal(resolveScope(r.dir, {}).id, 'branch', 'a clean tree falls back to the branch');
  r.write('new file ž.js', 'three\n');
  const paths = (s) => (s.wip ? collectWorkingDiff(r.dir, s.baseSha) : collectDiff(r.dir, s.baseSha, s.headSha)).map((f) => f.path).sort();
  assert.deepEqual(paths(resolveScope(r.dir, {})), ['new file ž.js']);
  assert.deepEqual(paths(resolveScope(r.dir, { branch: true })), ['b.js', 'new file ž.js']);
  assert.deepEqual(paths(resolveScope(r.dir, { branch: true, committed: true })), ['b.js']);
  assert.deepEqual(paths(resolveScope(r.dir, { commit: second })), ['b.js']);
  assert.deepEqual(paths(resolveScope(r.dir, { commit: first })), ['a.js']);
  assert.throws(() => resolveScope(r.dir, { commit: 'nope' }), /Unknown commit/);
});

test('a personal git config does not break the diff', (t) => {
  const r = repo(t);
  r.write('a.js', 'one\n');
  r.commit('first');
  r.g('config', 'diff.noprefix', 'true');
  r.write('a.js', 'two\n');
  assert.equal(collectWorkingDiff(r.dir, 'HEAD')[0].path, 'a.js');
});

test('dry run from a subdirectory prints the size, writes nothing and hides secrets', (t) => {
  const r = repo(t);
  r.write('src/a.js', 'one\n');
  r.commit('first');
  r.write('src/a.js', 'two\n');
  r.write('.env', 'TOKEN=abc\n');
  const res = spawnSync(process.execPath, [CLI, '--dry-run'], { cwd: path.join(r.dir, 'src'), encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stderr, /1 files, 1 hunks/);
  assert.match(res.stderr, /may hold secrets: \.env/);
  assert.ok(!fs.existsSync(path.join(r.dir, '.git', 'review-lens')));
});

test('arguments: flag-like values and mixed scopes are refused', () => {
  assert.throws(() => parseArgs(['--commit', '--upload-pack=x']), /needs a value/);
  assert.throws(() => parseArgs(['--pr', '1;ls']), /needs a number/);
  assert.throws(() => parseArgs(['--pr', '1', '--branch']), /only one/);
  assert.equal(parseArgs([], { REVIEW_LENS_NO_OPEN: '1' }).open, false);
});

test('code in the bundle cannot break out of the page script', () => {
  const html = render({ meta: { head: 'x' }, review: { title: '<img src=x>' }, files: [{ s: '</script><script>alert(1)</script>' }] });
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(!html.includes('<title><img'));
});

test('the summary puts the riskiest decisions first and lists only high-severity items', () => {
  const d = (title, risk) => ({ title, risk, statement: 's' });
  const text = summary({ decisions: [d('a', 'low'), d('b', 'high'), d('c', 'medium'), d('e', 'low')], watchlist: [{ title: 'w1', severity: 'high' }, { title: 'w2', severity: 'low' }] });
  assert.match(text, /\[high\] b.*\n.*\[medium\] c.*\n.*\[low\] a/);
  assert.ok(!text.includes('] e') && text.includes('- w1') && !text.includes('w2'));
});
