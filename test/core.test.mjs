import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff } from '../src/git.mjs';
import { normalize, claudeArgs } from '../src/analyze.mjs';

const DIFF = `diff --git a/src/A.cs b/src/A.cs
index 111..222 100644
--- a/src/A.cs
+++ b/src/A.cs
@@ -10,3 +10,4 @@ class A
 keep
-old
+new
+added
 tail
diff --git a/package-lock.json b/package-lock.json
new file mode 100644
--- /dev/null
+++ b/package-lock.json
@@ -0,0 +1 @@
+{}
`;

test('parseDiff assigns hunk ids and line numbers', () => {
  const files = parseDiff(DIFF);
  assert.equal(files.length, 2);
  const [a, lock] = files;
  assert.equal(a.path, 'src/A.cs');
  assert.equal(a.lang, 'csharp');
  assert.deepEqual([a.added, a.removed], [2, 1]);
  const h = a.hunks[0];
  assert.equal(h.id, 'h1');
  assert.equal(h.context, 'class A');
  assert.deepEqual(h.lines.map((l) => l.t + (l.n ?? l.o)), [' 10', '-11', '+11', '+12', ' 13']);
  assert.equal(lock.status, 'added');
  assert.equal(lock.ignored, true);
  assert.equal(lock.hunks[0].id, 'h2');
});

test('normalize strips Markdown code marks', () => {
  const m = { layers: [], components: [], members: [], edges: [], flows: [], decisions: [], questions: [], watchlist: [{ title: 'uses `x`', hunks: [] }] };
  assert.equal(normalize(m, []).watchlist[0].title, 'uses x');
});

test('normalize drops dangling refs and attaches orphan hunks', () => {
  const files = parseDiff(DIFF);
  const model = {
    layers: [{ id: 'api', label: 'API', kind: 'api', order: 0 }],
    components: [{ id: 'c:X', layer: 'nope', label: 'X', file: 'src/X.cs', kind: 'class', change: 'unchanged', summary: '', hunks: ['h99'] }],
    members: [{ id: 'm:Ghost', component: 'c:Missing', label: 'g', change: 'added', summary: '', hunks: [] }],
    edges: [{ from: 'c:X', to: 'c:Missing', kind: 'calls', label: '', isNew: true }],
    flows: [], decisions: [{ id: 'd1', title: '', category: 'security', statement: '', rationale: '', consequence: '', risk: 'low', nodes: ['c:Missing'], hunks: ['h1', 'h42'] }],
    questions: [], watchlist: [],
  };
  const r = normalize(model, files);
  assert.equal(r.members.length, 0);
  assert.equal(r.edges.length, 0);
  assert.deepEqual(r.decisions[0].nodes, []);
  assert.deepEqual(r.decisions[0].hunks, ['h1']);
  assert.equal(r.components.find((c) => c.id === 'c:X').layer, 'other');
  const orphan = r.components.find((c) => c.file === 'src/A.cs');
  assert.deepEqual(orphan.hunks, ['h1']);
  assert.ok(!r.components.some((c) => c.file === 'package-lock.json'));
});

test('a removed line that starts with "-- " is content, not a file header', () => {
  const [f] = parseDiff('diff --git a/q.sql b/q.sql\n--- a/q.sql\n+++ b/q.sql\n@@ -1,2 +1,1 @@\n--- old comment\n select 1;\n');
  assert.equal(f.removed, 1);
  assert.equal(f.hunks[0].lines[0].s, '-- old comment');
});

test('content of files that may hold secrets is dropped', () => {
  const [env, example] = parseDiff(['.env', '.env.example'].map((p) => `diff --git a/${p} b/${p}\nnew file mode 100644\n--- /dev/null\n+++ b/${p}\n@@ -0,0 +1 @@\n+KEY=abc\n`).join(''));
  assert.deepEqual([env.redacted, env.ignored, env.hunks.length], [true, true, 0]);
  assert.deepEqual([example.redacted, example.hunks.length], [false, 1]);
});

test('the model call is read-only, safe mode, and denies secret files', () => {
  const args = claudeArgs('sonnet');
  assert.ok(args.includes('--safe-mode') && args.includes('--strict-mcp-config'));
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.ok(!args.includes('--allowedTools'));
  assert.match(args[args.indexOf('--disallowedTools') + 1], /Read\(\*\*\/\.env\)/);
});
