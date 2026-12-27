# Review Lens

A Claude Code plugin for people who approve code they did not write. It turns a diff into one HTML page with three ways to read it:

- **Map**: where the change sits, from the whole project down to the code. Four zoom levels, with decisions pinned to the parts they affect.
- **Story**: each flow as a sequence diagram and numbered steps, with only the lines that implement each step.
- **Briefing**: the decisions hidden in the change, sorted by risk, and the questions a team lead, security or QA could ask you. Answers stay hidden until you have tried.

![Map: components by layer, with decision pins](docs/images/map.png)

![Story: a sequence diagram with the code of each step](docs/images/story.png)

![Briefing: decisions sorted by risk](docs/images/briefing.png)

A fourth tab, **Files**, lists every changed file. Anything the model skipped is still there.

## Before you run it

- **It sends your code to Claude.** The diff, the commit messages and the full text of changed files go to the model through your own Claude Code, under your account and its data settings. Claude can also read other files in the repository while it works.
- **It uses your tokens.** Each review is one `claude -p` call, on top of the session you start it from. The size is printed first, and Claude asks before a very large one. The estimated cost is printed at the end.

## Install

You need Claude Code, Node.js 20 or newer and git. Pull requests also need the [GitHub CLI](https://cli.github.com).

```
claude plugin marketplace add DannyRusnok/review-lens-plugin
claude plugin install review-lens@review-lens-marketplace
```

To try it for one session without installing:

```
git clone https://github.com/DannyRusnok/review-lens-plugin.git
claude --plugin-dir ./review-lens-plugin
```

## Use

In a Claude Code session, inside your repository:

```
/review-lens:review                     uncommitted and untracked changes
/review-lens:review --branch            the whole branch against its base
/review-lens:review --pr 123            a GitHub pull request
/review-lens:review --commit a1b2c3d    one commit
```

With a clean tree, the first form reviews the branch. Add `--model opus` for a large or security-heavy change; the default is Sonnet. Claude never starts a review by itself, because it costs tokens.

The page opens in your browser. Press `1` to `4` on the map to change the level, and `j` or `k` in the story to walk the steps. Click a line number to note a question, then copy all your questions as one prompt for the agent that wrote the code.

The same run also writes a `.md` file with Mermaid diagrams, a `.tour` file for the VS Code CodeTour extension and a `.json` file with the data.

## Privacy

- Outputs go to `review-lens/` inside the repository's git directory, so they cannot be committed by accident. They contain your source code and the local path of the repository. Delete the folder whenever you want.
- Files that usually hold secrets (`.env`, private keys, `.npmrc`, `credentials.json` and similar) are listed by name, but their content is left out. This works by file name only. A secret inside an ordinary source file is sent like any other line.
- The page loads the highlight.js syntax highlighter from cdnjs.cloudflare.com, pinned by checksum. No code is sent there. Offline, the page works without colours.
- The plugin has no server and no telemetry.
- The model call has read-only file tools and runs in safe mode, so hooks, plugins, MCP servers and `CLAUDE.md` do not load in it.

## Limits

- The model can be wrong. The code shown is always your real diff, but summaries, arrows and decisions are the model's reading of it. Check the evidence before you repeat a claim.
- It helps you understand a change. It does not replace tests or a bug-finding review.
- A very large diff is cut to fit the prompt, with production code kept first. Cut parts stay in the Files tab.
- `--pr` works with GitHub only and expects the pull request's repository to be the `origin` remote.
- The `open` links go to VS Code and your working tree, which may be on another commit.
- Tested on macOS. Linux and Windows are untested.

## Development

`npm test` runs the tests. There are no dependencies to install. After a change to `viewer/template.html`, run `node scripts/review-lens.mjs --rerender <file.json>` to rebuild a page without a model call.

## License

Not decided yet. `LICENSE.proposed` holds the MIT text as a proposal; until it is confirmed, no license is granted.

highlight.js is loaded from a CDN and not included here. It is BSD-3-Clause licensed.

Review Lens is an independent project. It is not made or endorsed by Anthropic.
