# Test Runner, CLI & Configuration

Tripwire ships a CLI test runner (`tripwire`) that can execute the same test files against
three different targets -- **node**, **browser**, and **worker** -- using the same
`describe`/`it` suite definitions. This guide covers the CLI, the `.tripwirerc` config file,
and the built-in test-result reporters.

- [Quick Start](#quick-start)
- [Test Targets](#test-targets)
- [CLI Reference](#cli-reference)
- [Config Files (`.tripwirerc`)](#config-files-tripwirerc)
- [Hook failures](#hook-failures)
- [Reporters](#reporters)
- [Coverage](#coverage)

## Quick Start

Install the package (the `tripwire` CLI is exposed via its `bin` entry, so it works with
`npx` immediately after install):

```bash
npm install @nevware21/tripwire --save-dev
```

The CLI needs Node.js 18 or later, and is tested on 18, 20, 22 and 24. The package's `engines` field
does not say so, because the library itself -- the assertions and the `describe`/`it` API -- still
runs on older versions, and in ES5 browsers.

Run all test files matching a glob against the default (`node`) target:

```bash
npx tripwire "test/**/*.test.ts"
```

Run the same suite in a real (headless, Puppeteer-driven) browser instead:

```bash
npx tripwire --target browser "test/**/*.test.ts"
```

Show full CLI help (always reflects the current build, including the list of built-in
reporter names):

```bash
npx tripwire --help
```

### TypeScript versions

Every run compiles its `.ts` files with the `typescript` package the project has installed, found
from the working directory or a folder above it. This includes `--transpile-only`, the default. Tripwire brings no
TypeScript of its own, so a TypeScript project needs one:

```bash
npm install --save-dev typescript@6    # or typescript@5
```

| TypeScript | |
|---|---|
| 6.x | Supported. Under `--type-check`, 6.0 reports each option it deprecated (`"moduleResolution": "node"` among them) as error `TS5107`, until the tsconfig moves off it or sets `"ignoreDeprecations": "6.0"`. |
| 4.5 -- 5.x | Supported. |
| 4.0 -- 4.4 | Compiles and runs the tests. A check of tripwire's own declarations, which is `tsc` without `skipLibCheck`, reports `Cannot find name 'Awaited'`: they use it through `@nevware21/ts-async`, and it arrived in 4.5. |
| 7.0 and later | Not usable. TypeScript 7 is a native compiler with no JavaScript API to compile with, so the run stops with [`has no JavaScript API to compile test files with`](runner-troubleshooting.md#has-no-javascript-api-to-compile-test-files-with). A bare `npm install typescript` now installs 7, so install `typescript@6` or `typescript@5` for the test runs. |

## Test Targets

Selected with `--target <node|browser|worker>` (`--env` is an accepted alias). Default: `node`.

| Target | What it does |
|---|---|
| `node` | Runs test files directly in-process via `require()`. No browser/server involved for the tests themselves, though an optional shared HTTP server is available to tests via the runner host (see `--no-server`/`--server` below). |
| `browser` | Bundles/transpiles the module graph and serves it from an embedded HTTP server, then runs the suite inside a real browser page. |
| `worker` | Same serving pipeline as `browser`, but the suite executes inside a Web Worker (bridged back to a host page via `postMessage`). |

For `browser`/`worker`, `--browser-launch <mode[:style]>` controls **how** the browser is
opened (default: `puppeteer`):

| Mode | Behavior |
|---|---|
| `puppeteer` | Launches headless Chrome automatically via the `puppeteer` (or `puppeteer-core`) package -- **requires one of those to be installed** in the project being tested. Chrome's console output is forwarded back to the CLI's own stdout. |
| `open` | Starts the embedded server and opens it in the OS's default browser (`start`/`open`/`xdg-open`). Requires the server to stay running, so `--no-server` is ignored (with a warning) in this mode. |
| `manual` | Starts the server and prints its URL; you open it yourself. Useful for switching between the `browser`/`worker` tabs from the same session: nothing is built up front -- each target's module graph is built the first time that target is requested from the page, and rebuilt on a later request if its sources have changed. |

An optional `:style` suffix (`classic` or `slate`, default `classic`) picks the UI style for
`open`/`manual` sessions -- `--browser-style` sets the same thing independently. Both styles come
in every theme -- light, dark, low light and color-blind safe, at any zoom from 50% to 300% --
which `--browser-theme` picks and the page's own Appearance panel changes: see
[Themes and accessibility](#themes-and-accessibility).

### Modules in the browser and the worker

The `browser` and `worker` targets give the page the modules a test file requires, found as Node finds
them, and what a package says is its file for a browser in place of the one Node would load: the
`"browser"` condition of its `exports`, or its `"browser"` field, read as webpack, rollup and browserify
read them. Every module is served as a script, so a browser file that is an ES module is passed over for
the script build the package gives a CDN (`jsdelivr`, `unpkg`), or else for the file Node loads.

- **Node's own modules** (`fs`, `path`, `child_process`, ...) are not there. Requiring one throws
  `Cannot find module 'fs' ...`, with the code `MODULE_NOT_FOUND`, when that `require` is reached, so
  one that is guarded (`try { require("fs") } catch (e) {}`, or behind a check of where the code runs)
  does no harm. A package of the same name that the project has installed stands in for one (`events`,
  `util`, `buffer`), and `os` has a small stand-in of the runner's.
- **A module that is not installed**, and a native addon (`.node`), fail in the same way, when they are
  reached.
- **`process`** is a small stand-in, with `env`, `argv`, `versions`, `platform`, `cwd()` and
  `nextTick()`. It is a global, as it is in Node: a test may replace it, change it or delete it, and the
  code under test sees what the test left.

### When the page cannot finish

A `puppeteer` run ends on its own, with the reason and the test that was running, when its page can no
longer report a result:

- it gives no sign of life for `--browser-no-activity-timeout` (30 seconds unless set): code that never
  returns, such as an endless loop, keeps a test's own timeout from ending it,
- it was reloaded, or left for another address: `location.reload()`, a form's `submit()` or a link's
  `click()` in a test takes the tests with it,
- it crashed, or it or Chrome was closed.

A dialog a test opens (`alert()`, `confirm()`) is dismissed, with a warning, as there is nobody to answer
it. A test that only waits, however long, is not taken for one that is stuck.

### The interactive page

`open` and `manual` launches serve a page from which you run and re-run tests without restarting
the CLI. One session serves both targets -- `/__tripwire__/browser` and `/__tripwire__/worker` -- and the page is the same
on each. The page itself is built for the browsers of 2021 on: Chrome and Edge 88, Firefox 78 and
Safari 14 or later (the tests it runs have only the limits of the browser they run in; an older one
shows the page without its themes). Everything on it is keyboard-reachable; the **Target** picker and the **⋮** (More actions)
menu sit at the top right, beside the title, and the controls below them are, left to right:

| Control | What it does |
|---|---|
| **Target** | Switches the page between the browser and worker targets. It is a navigation to the other target's page, not a CLI restart, and the current scope travels with it. |
| **⋮** (More actions) | A menu: **Reload Tests** discards and reloads the test frame, then re-runs; **Auto-reload**, ticked while it is on (by default): the page asks the server whether the current target's test modules have changed on disk and, when they have, reloads the test frame and re-runs with the current scope -- untick it to run on demand only; it is a per-page setting, not saved (`--watch` has no effect on these launches -- this is what replaces it); **Clear Logs**; **Appearance…** opens the panel for the theme, color-blind safe colors and zoom (see [Themes and accessibility](#themes-and-accessibility)); **Server Files** and **Help** open, each in a new tab so the page and its results stay as they are, the listing of the files under the server root and the server's [help page](#the-servers-help-page); **Finish & Stop Server** sends the last run's result back to the CLI, which prints its report, exits with that run's exit code and stops the server (the page then says it can be closed, and neither runs, reloads, opens the server's pages nor asks the server anything more). Finish is disabled while a run is going, and until one has produced a result. Keyboard: ArrowUp/ArrowDown move and wrap, Home/End jump to the ends, Enter or Space chooses, Escape closes and returns focus to the button, and the whole menu is one tab stop. |
| **Scope** box | Type to search every suite and test at once; terms match in any order, and each row says whether it is a suite or a test. Pick a row (click, or ArrowUp/ArrowDown then Enter; Escape closes the list) to stage it as the scope for the next run. Blank, or text naming no suite or test, means run everything. |
| **✕** (Clear scope) | At the end of the Scope box while there is a scope: clears it without running, then moves focus to Run. |
| **Failed only** | Hides passing and skipped results, and says above the results how many it is hiding. A test that is running stays visible until it passes; a suite stays visible while anything inside it does. The failed count in the run summary turns it on and off too. |
| **Run** | Runs the staged scope. The status line reports progress, the run summary beside it counts the passed, failed and skipped tests as they finish (and adds the run's duration once it ends), and the assertion count updates live. While a run is going the button is **Stop**, which ends the run on either target: each suite and test it has yet to start is skipped -- it never ran, so it is not a failure -- while the after hooks of what had started still run. Once a run is over it reads **Run Again**, and the status line says the run's totals. Tests that cannot be loaded at all -- a module that throws as it loads -- are reported there too, with the error in the Runner Log. The icon at the end of the status line clears the results. |

On the browser target, the run the page starts by itself -- as it opens, and after a reload -- waits
while the page is hidden: in a tab behind another, or in a window that is minimized or covered, as
one that `open` starts behind the terminal often is. A browser runs a hidden page's timers about once
a second, so a test that waits on a few of them in a row would time out. The status line says that
the run starts once the page is shown, and **Run** starts it at once. A run the page was hidden during
is noted in the **Runner Log** as it ends. The worker target's timers are not slowed, and puppeteer
starts its browser without that throttling, so neither waits.

Add `?hold=1` to the page's address (`/__tripwire__/browser?hold=1`) and, on either target, it starts
no run by itself until you choose **Run**: the status line says it is ready, so you can choose a
scope, or see the page as it is before any result, first. A reload before then waits as well; once
you have chosen **Run**, the page starts its runs by itself again.

When the window is too narrow for a row, its controls fold into the **⋮** menu rather than the row
wrapping: **Failed only** from the Scope row, and **Target** from the title row. Each comes back as
the window widens. In the menu they work as they do on the page -- **Failed only** as a ticked
entry, **Target** as a choice of the two targets.

The Scope row and the status line stay at the top of the window as the results scroll -- except in
the compact layout of a phone, a small window or a page zoomed past what its window holds, where
they scroll away with the results rather than take a third of the screen. Below them: the results
tree and a collapsible **Runner Log** panel, which shows the reporter's output in the colours the
CLI's terminal shows it in. Each suite says how many of its tests passed, failed and were skipped; a
failed assertion shows its message with the expected and actual values it compared, and what it was
doing -- the chain it ran and the rest of the error's `props` -- folded under **Details**. Every suite and test row in the results has a **run
again** control that scopes the page to that node and runs it immediately -- the quickest way to
iterate on one failing test. To get back, use the **✕** in the Scope box.

The scope lives in the URL hash (`#suite=<id>&test=<id>`, as short hashed ids rather than the
titles), so a scoped page can be bookmarked, shared, or simply reloaded, and the scope is restored
once the page has discovered the suite. The hash is replaced in place rather than pushed, so
picking scopes does not fill the browser's history.

#### Themes and accessibility

The page works from the keyboard alone and with a screen reader. **Tab** moves through everything
in the order it appears -- the first stop is a **Skip to the results** link -- and results rows open
and close with **Enter** or **Space**. Every icon button is named; the Scope box announces each
suggestion as the arrow keys highlight it; the status line announces each change; and an
assertion is announced as passed or failed, not by its ✓ or ✗.

How the page looks is three settings, in the **Appearance** panel that **⋮** › **Appearance…**
opens. The panel is a small dialog rather than more menu entries, so that the theme can be a box
you search: it opens with focus on the theme, Tab moves through the rest, and Escape closes it,
putting focus back on the **⋮** button. A click outside it, or Tab past its end, closes it too,
leaving focus where it went.

| Setting | Choices | `--browser-theme` words |
|---|---|---|
| **Theme** | A searchable box: type any part of a theme's name, in any order, or press ArrowDown to list them all, then pick one with Enter or a click. **System** follows the operating system's light or dark setting; **Light**; **Dark**; **Low light** is dark and dimmer, with lower contrast and warmer colors, for a dark room. | `system`, `light`, `dark`, `dim` |
| **Color-blind safe** | A checkbox: shows passed and failed in blue and orange -- the Okabe-Ito pair, which red-green and blue-yellow color blindness tell apart -- in place of green and red: in the results, the run summary and the log. Works with every theme. (With no color vision at all the two look alike: the ✓ and ✗, and the words, say which is which.) | `colorblind` (on), `standard` (off) |
| **Zoom** | **−** and **+** step through 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250 and 300%, and **Reset** goes back to the run's zoom. It scales the page's own controls, results and log, and nothing else: it is not the browser's zoom, and never scales a test's own frame or content. A page zoomed past what the window holds takes its narrow layout, as a smaller window would. A browser without CSS zoom (Firefox before 126) shows the page at 100% and offers no Zoom. | Any whole percentage from `50%` to `300%`, eg. `125%` (or `125`, where a shell or a batch file would take the `%`) |

`--browser-theme` (or `browserTheme` in a config file) sets how the page opens -- eg. `tripwire
--target browser --manual-browser --browser-theme dim,colorblind,125%` -- naming any of the three
settings it wants to change. Two different words for the same setting are an error. A config file
nearer the project replaces only the settings it names, and so does `--browser-theme` over them all,
so `browserTheme: "colorblind"` in your home directory's `.tripwirerc` holds for every project while
each sets its own zoom.

A choice made in the panel is kept for the project by the runner's server -- in
`node_modules/.cache/tripwire`, or a temp folder when there is none -- never in the browser's
storage, which the tests in the page share. The next run's page opens in it, in any browser, as
long as the run's own value for that setting is still the one it was chosen over: change
`--browser-theme` or `browserTheme` and the run's value wins again. Choosing what the run sets
forgets the choice.

A choice is not kept -- the page shows it until it is reloaded -- where there is no cache directory
to keep it in (a project without `node_modules`, run as a Windows service, whose temp folder is the
machine's). See
[Appearance choices are not kept](runner-troubleshooting.md#appearance-choices-are-not-kept).

The server answers only a request sent to one of this machine's own names: loopback (`localhost`,
and any name ending `.localhost`), an IP address, `--bind-address`, its host name in full and short,
and that short name with a local network's suffix (`.local`, `.lan`, `.home`, `.home.arpa`,
`.internal`, `.localdomain`) or in a DNS domain the machine is in. A request to any other name could
come from another site's page that has pointed its own name at this machine (DNS rebinding), which
could otherwise read every file the server serves, so a page reached by one does not load, and the
runner prints the name to allow. A POST -- a run's result and log lines, and a choice -- must also be
JSON, which another site's page cannot send without the browser first asking the server (it never
agrees), and one that says which page sent it must come from a page the server served: one reached
by the name the POST was sent to, or by a name the run allows. The runner's page and its test frame
hear each other alone, on the page's origin, so another site's page that frames either can neither
start nor stop a run through it, nor read the results. The runner's page still starts its own run as
it opens, framed or not, and still runs inside a frame, such as an IDE's browser. A page reached through a tunnel, a port forwarder or a container's service name is
reached by a name the server cannot know: name it with `--allowed-host` (eg. `--allowed-host tests`,
or the forwarded name itself, `--allowed-host box-4000.app.github.dev`; `.app.github.dev` allows
every name in that domain, other people's forwarded pages among them), which also lets the page post
when the forwarder passes its requests on as sent to `localhost`. See
[A page reached by another name is refused](runner-troubleshooting.md#a-page-reached-by-another-name-is-refused).

## CLI Reference

```
tripwire [options] <glob...>
```

Every option below can also be set as a default in a `.tripwirerc` config file -- see
[Config Files](#config-files-tripwirerc). For a single-valued setting, an explicit CLI flag
replaces whatever the config file set. For a **list-valued** setting -- the positional globs and
`--spec`, `--ignore`, `--grep`/`--fgrep`, `--file`/`--require`, `--coverage-reporter`,
`--coverage-src`, `--coverage-exclude`, `--browser-arg` and `--allowed-host` -- a CLI value is **appended** to the config file's list rather than replacing
it. The exceptions are `--reporter`, which replaces the config file's `reporters` list (see
[Reporters](#reporters) for why), and `--browser-theme`, which replaces only the parts of the
config file's `browserTheme` it names.

Every value-taking long flag also accepts the `--flag=value` spelling (`--timeout=5000`). A bare
`--` ends option parsing: everything after it is taken as a file glob, even when it starts with
`-`. Running `tripwire` with `help` (or `-h`/`--help`) as any argument before a `--` prints the help
text and exits 0. With no arguments at all it runs the test files the config file's `spec` names, as
`mocha` runs its `.mocharc`'s. When there is none it prints the help text and exits 1, as no test ran.

A pattern that matches no file fails the run when no other does either. When others do, the run goes
on, and warns of it:

```
Warning: no files matched tset/**/*.test.ts -- patterns are resolved relative to /home/me/project
```

### Project / target

| Flag | Description |
|---|---|
| `--project <tsconfig.json>`, `-p`, `--tsProject`, `--ts-project` | TypeScript project file. Default: `./tsconfig.json`. |
| `--target <node\|browser\|worker>`, `--env` | Runtime target. Default: `node`. |
| `--browser-launch <mode[:style]>` | Browser launch mode + optional style for `browser`/`worker` targets. See [Test Targets](#test-targets). |
| `--browser-style <classic\|slate>` | Browser UI style for interactive sessions. Default: `classic`. |
| `--browser-theme <list>` | How the interactive page opens: a comma separated list of a color scheme (`system`, `light`, `dark`, or `dim` for low light), a color vision setting (`standard`, `colorblind`) and a zoom, as a whole percentage from `50%` to `300%` (the `%` may be left off), eg. `dim,colorblind,125%`. Replaces only the parts of the config file's `browserTheme` it names. See [Themes and accessibility](#themes-and-accessibility). |
| `--browser-arg <flag>` | A flag to start Chrome with for a `puppeteer` launch, after the runner's own: `--browser-arg=--lang=de`, `--browser-arg=--js-flags=--expose-gc`. Repeatable, one flag each. Chrome reads the last of two values for the same flag. `open` and `manual` launches use a browser of yours, and ignore it. |
| `--browser-no-activity-timeout <ms>` | Fail a `puppeteer` run whose page gives no sign of life for this long: one stuck in an endless loop, which no test's own timeout can end. Default: `30000`. `0` is no limit. A page that waits, however long, is alive. See [when the page cannot finish](#when-the-page-cannot-finish). |
| `--open-browser` | Alias for `--browser-launch open`. |
| `--manual-browser` | Alias for `--browser-launch manual`. |
| `--ux-provider <module>` | Custom browser UX provider module, overriding the built-in one. |
| `--type-check` | Report TypeScript type errors and fail the run on any, on **all three targets**. Default: off. Adds the type-checker walk over a `ts.Program` the run builds anyway -- not a second compile, and not a `tsc` process. |
| `--transpile-only` | Transpile without reporting type errors. **This is the default.** The exact opposite of `--type-check`: whichever appears last on the command line wins, and either beats a config-file `typeCheck`. |
| `--no-type-check` / `--no-transpile-only` | Aliases for `--transpile-only` / `--type-check`. |
| `--compile` / `--no-compile` | Aliases for `--type-check` / `--transpile-only`. |
| `--strict-type-check` / `--no-strict-type-check` | Fail the run when the type-check did not cover every matched file, instead of warning. Implies `--type-check` unless `--transpile-only` was passed explicitly. Default: off (warn). See [what `--type-check` actually checks](#what---type-check-actually-checks). |
| `--type-check-scope <run\|project>` | Whether `--type-check` checks the whole tsconfig project or only the files this run can reach. Default: `project`. **Node target only** -- browser and worker always check the whole project. See [narrowing the type-check](#narrowing-the-type-check). |
| `--emit-cache` / `--no-emit-cache` | Reuse compiled output (and a clean type-check) between runs when nothing has changed. Default: on. **Node target only.** See [compile caching](#compile-caching). |
| `--isolated-transpile` / `--no-isolated-transpile` | Compile each file on its own instead of through a whole program, when not type-checking. Faster, but cannot resolve an ambient `declare const enum`. Default: off. **Node target only.** |
| `--incremental` / `--no-incremental` | Keep TypeScript's own incremental type-check state between runs. Default: off -- it measured no benefit; `--emit-cache` supersedes it. **Node target only.** |
| `--graph-thread` / `--no-graph-thread` | Build the browser/worker module graph on a worker thread. Default: off -- it measured no benefit; see [browser and worker startup](#browser-and-worker-startup). |

#### Type-checking vs transpile-only

Tripwire **transpiles** TypeScript on every run and **type-checks** only when asked.
`--transpile-only` is the default; `--type-check` is the opt-in. They are two spellings of one
setting, so they can be combined freely and the last one wins:

```bash
tripwire "test/**/*.test.ts"                          # transpile-only (default)
tripwire --type-check "test/**/*.test.ts"             # type errors fail the run
tripwire --type-check --transpile-only "test/**/*"    # transpile-only -- last flag wins
```

Set `typeCheck: true` in a config file to make checking a project's default, then turn it off for
a single run from the command line. A CLI flag always beats the config file, in either direction:

```jsonc
// .tripwirerc.json
{ "typeCheck": true }
```

```bash
tripwire "test/**/*.test.ts"                    # checks -- config says so
tripwire --transpile-only "test/**/*.test.ts"   # skips the check for this run
```

**Enabling it costs very little.** Transpiling and type-checking are two questions asked of the
same TypeScript `Program`, and that `Program` is built either way -- it has to be, so `const enum`
values from project dependencies resolve. `program.emit()` deliberately does not report semantic
diagnostics (TypeScript emits despite type errors by design), so the checker walk has to be asked
for separately -- but it is *not* a second parse, a second compile, or a `tsc` child process.
Measured on this repo's own suite, `--type-check` moves work from the compile phase to the prep
phase and lands within noise of the transpile-only total on every target.

#### What the tests are compiled to

Test files, and the sources they import, are compiled with the project's own options on every target,
and so to the `target` the tsconfig names: an ES5 project's tests run as ES5 in the browser too. With no
`target`, or no tsconfig, that is `ES2018`. The config file's `tsconfig` object comes over the
project's: it takes what a `tsconfig.json` has inside `"compilerOptions"`, so that `{ "target": "ES5" }`
compiles one run to ES5 without a tsconfig of its own.

A few options are the runner's, whatever the project says. Modules are always CommonJS, which is how
every target loads them, so `verbatimModuleSyntax` does not apply; `moduleResolution` stays the
project's, be it `node`, `bundler` or `nodenext`. What only says where a build writes its output, or
how it is chained to others (`outDir`, `rootDir`, `declaration`, `composite`, `incremental`,
`noEmit`, ...), does not apply, as nothing is written. `esModuleInterop` and `skipLibCheck` are on
unless the project turns them off.

A failure's stack names the lines of the test file as it was written, on every target. The exception is
a file `nyc` counts the coverage of, whose lines are those of the instrumented code.

A file with a syntax error fails the run on every target, with or without `--type-check`, and is
reported as Node reports one, with its line in the file as it was written:

```
Failed to load '/home/me/project/test/cart.test.ts'
/home/me/project/test/cart.test.ts:7:1

^

SyntaxError: '}' expected. (TS1005)
    The parser expected to find a '}' to match the '{' token here: /home/me/project/test/cart.test.ts:2:24
```

Under `--coverage`, a source file that none of the tests loads is left out of the coverage instead, with
a warning.

#### Compile caching

Running the same tests again over an unchanged tree does not compile or type-check anything a second
time. On this repo's own suite that is the difference between 9.3 s and 5.2 s: the TypeScript work
falls from ~4.7 s to ~0.6 s, and what remains is the tests themselves (the measured runs are in
[performance.md](performance.md)).

Caching, and the three flags below, apply to the **node target only**. The browser and worker
targets compile their module graph afresh on every run and never read or write the compile cache;
the one file they keep in its directory is the interactive page's Appearance choices
(`ui-settings.json`, see [Themes and accessibility](#themes-and-accessibility)).

Everything kept between runs lives in `node_modules/.cache/tripwire` (or a per-project temp
directory when there is no `node_modules`, made for the user alone -- on a system where users share
the temp folder, one another user made first is not used, and a Windows service, whose temp folder is
the machine's, keeps no cache there at all). Nothing is ever written into the project tree, so none
of it can be committed or published by accident, and deleting the directory is always safe -- the
next run simply rebuilds it. It also does not grow without bound: an edit orphans the
previous run's whole emit set, so entries that nothing has read for a week are removed, by a sweep
that runs at most once a day, and so is what a run-scoped check kept for a glob no longer run.

**`--emit-cache` (on by default)** records the identity of the whole program: every source file it
used, the roots it was built from, the compiler version, its options, and the lock files that decide
how imports resolve. If all of that is unchanged, the compiled output from last time is still
correct, and so is last time's verdict on the types -- so a `--type-check` run whose recorded inputs
still match does not build or check a program at all. Verifying the inputs costs about 25 ms on the
runner's own suite: the project's own files are read and compared, while a file inside
`node_modules` -- a dependency's, or one of TypeScript's own libs -- is taken as unchanged while its
size and times are, since only an install changes one. A large `@types` tree therefore adds little.

Any change to any input turns the whole cache over at once. That is deliberately coarse: a
whole-program emit can inline a `const enum` member from another file, or elide an import whose
binding turns out to be a type, so an unrelated edit really can change what a file compiles to. After
an edit the next run is a full one, and the run after that is fast again.

A run that only transpiled records that it did **not** type-check, so it can never let a later
`--type-check` run skip checking on its behalf.

**`--isolated-transpile` (off by default)** compiles each required file on its own with TypeScript's
`transpileModule` instead of building a program to emit from, and caches by the file's own text. On a
60-module fixture project: whole-program emit ~1.1 s, isolated transpile ~0.65 s, isolated transpile
with a warm cache ~0.09 s.

It is **opt-in because it cannot be made correct for every project**. An *ambient*
`declare const enum` -- one declared in a `.d.ts`, typically by a dependency -- has no emitted object
for a member access to resolve against, and no file that could produce one, so a project using one
fails at load with `Cannot read properties of undefined`. This is not exotic: `@nevware21/ts-utils`
declares `WellKnownSymbols` that way, so tripwire's own core cannot use this mode. A project's *own*
`const enum` is fine (the enum object is emitted rather than inlined). `emitDecoratorMetadata` is
also unsupported here and falls back automatically -- the metadata *is* type information.

**`--incremental` (off by default)** keeps TypeScript's own `.tsbuildinfo` state so a warm check
re-checks only affected files. It works, but it does not make a run faster: emitting a file needs much
of the work the check does, so what the warm check saves the emit pays back. `--emit-cache` supersedes
it for the unchanged-tree case. Turn it on for a project whose type-check covers far more than any one
run loads.

Every node run says what the cache did, so there is no need to infer it from the clock:

```text
Compile cache: rebuilt -- nothing cached for this project yet
Compile cache: reused -- nothing changed, type-check skipped
Compile cache: rebuilt -- /path/to/src/thing.ts changed
Compile cache: reused -- nothing changed, but the cached compile came from a run that did not type-check
Compile cache: isolated -- each file is compiled on its own, and reused while its text is unchanged
```

A `rebuilt` line always names the first thing found to have changed, which is usually enough to
explain an unexpectedly slow run: an editor that rewrites a file on save, a generated file, or an
install that changed how imports resolve. Under `--isolated-transpile` the line says `isolated`
instead: the cache is consulted file by file as each one loads, after the line is printed. Nothing
is printed when caching is turned off.

```bash
tripwire --type-check "test/**/*.test.ts"     # second run reuses everything, if nothing changed
tripwire --no-emit-cache --type-check "..."   # reuse no cached output; compile and check every time
```

`--no-emit-cache` does not turn off `--incremental`: when both are given, TypeScript's
`.tsbuildinfo` state is still read and written under the cache directory.

#### Browser and worker startup

Chrome initialises its network stack on its first real navigation rather than at launch, and that
first navigation can be slow -- around six seconds on Windows, against twenty milliseconds for every
one after it. The runner therefore launches the browser before file discovery *and* sends it to a
dead port before building the module graph, so that initialisation happens inside Chrome's own
process while the compile runs here. Nothing needs configuring, and a platform where the first
navigation is already cheap simply sees the warm-up finish during the build.

**`--graph-thread` (off by default)** builds the module graph on a worker thread instead of the main
one. The module graph build is synchronous and holds the event loop for seconds, which stops the
browser launch completing alongside it, so moving it off-thread sounds like the obvious win. Measured,
it is not: the build then competes for the CPU the browser needs to start, and the launch stretched
from about 1.9s to 3.5s in exchange. The browser's startup is the longer pole either way, and the
build already hides inside it. Three interleaved A/B pairs had the main-thread build ahead every time.

It is kept because that result is machine-specific -- more cores, or a slower compile against a
faster browser, could land the other way -- and turning it on is the only way to find out for a given
machine.

#### Narrowing the type-check

`--type-check` checks the whole tsconfig project. `--type-check-scope run` instead roots the check
at the files the run matched, which covers those and everything they import, transitively, plus
anything declaring globals (an `ambientGlobals.ts` that nothing imports still has to be kept, or
every test file loses `describe`). Files in the project that no test reaches are then not checked.
This applies to the **node target only**; browser and worker runs always check the whole project.

That last sentence is why it is not the default: it narrows what a green run proves. Use it when a
project's tsconfig deliberately covers much more than one run executes -- a combined node, browser
and worker test project, say. Each set of files keeps its own [compile cache](#compile-caching), so
runs that alternate between two globs each reuse their own.

Either way, a matched file the project does **not** contain is still reported as unchecked, and
still fails the run under `--strict-type-check`, so a mistyped `--project` cannot pass silently.

#### What `--type-check` actually checks

`--type-check` checks the **tsconfig project** -- the files that project's `include`/`files`
resolve to. The run executes whatever the **file glob** matched. Nothing forces those two sets to
be the same, and they drift apart in ordinary ways: a new test directory, a moved package, a glob
widened without the tsconfig following it.

When they drift, the files that ran were never checked. A test file with a real type error can
execute, pass, and leave the run green.

The runner reconciles the two after the check and reports the difference:

```
$ tripwire --type-check -p ./test/tsconfig.test.json "./probe/**/*.test.ts"
Matched 1 file(s)
Type-checking TypeScript project: .../test/tsconfig.test.json

Warning: 1 of 1 matched TypeScript file(s) are outside test/tsconfig.test.json and were not type-checked:
  probe/typeerr.probe.test.ts
Add them to the project's "include"/"files", or point --project at a tsconfig that covers them.
Use --strict-type-check to fail the run instead of warning.
```

`--strict-type-check` turns exactly that warning into a non-zero exit, which is what you want in
CI, where `--type-check` passing is supposed to *mean* something:

```
$ tripwire --strict-type-check -p ./test/tsconfig.test.json "./probe/**/*.test.ts"
Error: Type-check scope: 1 of 1 matched TypeScript file(s) are outside test/tsconfig.test.json and were not type-checked:
  probe/typeerr.probe.test.ts
Add them to the project's "include"/"files", or point --project at a tsconfig that covers them.
```

The same reconciliation catches a project that resolves to **no** files at all -- a mistyped
`--project`, or `include` patterns that match nothing. That case used to print
`Type-check completed` after checking nothing; it now says so, and `Type-check completed` is
printed only when files were actually checked.

Warning (not failing) is the default because the mismatch is sometimes deliberate -- a shared
helper compiled by a different project. Only TypeScript files are counted (`.ts`, `.tsx`, `.mts` and `.cts`); a `.js` test is not
something `--type-check` ever claimed to cover.

> Both the scope reconciliation above and the type errors themselves apply to the `node`,
> `browser` and `worker` targets alike. Earlier versions skipped the diagnostics on
> `browser`/`worker` -- `--type-check --target browser` reported scope but never a type error,
> so a file with a real type error could run green. Fixed in 0.2.0.

#### The compile provider

The runner compiles TypeScript through an `ICompileProvider`, an interface `@nevware21/tripwire`
exports along with `ICompileHookOptions`. A provider has `compile`, `transpile` and `registerHook`;
the last installs the hook a node run loads its test files through. Its fifth argument, an
`ICompileHookOptions`, carries what the flags above decide: the files the run matched
(`scopeFiles`), `--type-check-scope`, `--isolated-transpile`, `--emit-cache` and `--incremental`. A
provider for another compiler (esbuild, swc, babel) is therefore given the same inputs as the
built-in TypeScript one. Every field is optional, and a provider that ignores the argument still
works, doing more work than it needs to.

The CLI always uses the built-in provider: there is no flag or config field to choose another yet.

### Selecting/filtering tests

| Flag | Description |
|---|---|
| `<glob...>` (positional) | One or more file globs to match test files. At least one is required, from the command line or a config file's `spec` list. Added to any config-file `spec` patterns. |
| `--spec <glob>` | Adds an additional glob pattern (Mocha-style, equivalent to a positional arg). |
| `--ignore <glob>` | Exclude files matching glob. Repeatable; added to the config file's `ignore` list. |
| `--grep <pattern>`, `-g` | Only run tests whose title matches the regex, which minds the case, as Mocha's does. Give flags as `/pattern/flags`: `--grep "/login/i"` ignores the case. Repeatable; added to the config file's `grep` list. |
| `--fgrep <text>`, `-f` | Same as `--grep`, but the text is matched literally (escaped), with its case, rather than as a regex. No config field of its own -- it is added to the same `grep` list. |
| `--invert` | Invert the grep/fgrep match. |
| `--file <path>` | Preload a setup file before tests run. Repeatable; added to the config file's `require` list. For `browser`/`worker` the value must be a file path (`./setup.ts`). |
| `--require <module>`, `-r` | Preload a module before tests run. Repeatable; added to the config file's `require` list. On the `node` target the value is resolved as a module name first (`jsdom-global/register`), then as a path relative to the cwd. **`browser`/`worker` accept file paths only** -- a bare module name fails with `Browser/worker preload currently supports file paths only`. |

Tests these patterns exclude are left out of the run entirely -- they are not reported and are
not counted in any total, so a reporter's counts always describe the tests it actually saw. A
pattern that matches **nothing** is therefore a run of zero tests, which the CLI reports as an
error and exits non-zero on, rather than passing silently:

```
$ tripwire --grep "zzz-no-such-test" "./test/**/*.test.ts"
Run summary: total=0 passed=0 failed=0 skipped=0 pending=0 duration=3ms
No tests matched --grep zzz-no-such-test. Check the pattern, and its case, or drop it to run the full suite.
```

A typo'd pattern in CI fails the build instead of reporting a green run of nothing.

Git Bash on Windows turns an argument that starts with `/` into a Windows path, and so breaks
`--grep "/login/i"`: put `MSYS_NO_PATHCONV=1` ahead of the command, or write `--grep "[Ll]ogin"`.

The title a pattern is matched against is the test's full title: its suites' titles and its own,
joined by spaces, from the outermost `describe` in (`math addition adds two numbers`). It is the
same on every target, so an anchored pattern such as `--grep "^math addition"` selects the same
tests on `node`, `browser` and `worker`. It is also the title the reporters print, so one copied out
of `list` or `tap` output selects the test it came from -- see
[Titles and totals](reporters.md#titles-and-totals).

#### Which directories are searched

A glob pattern is matched against a filesystem walk rooted at the pattern's own leading literal
segments -- `./test/src/**/*.test.ts` only ever walks `test/src`, not the whole project. Two kinds
of directory are left out of that walk:

| Skipped | When |
|---|---|
| `node_modules`, `.git` | **Always.** Neither can hold a file you meant to match. |
| `common/temp` | **Always**, when it sits directly under the directory the walk is rooted at (Rush's install scratch directory). |
| `dist`, `build`, `bundle`, `coverage`, `.nyc_output` | Only when your pattern does **not** name them. |

The second group is skipped so a broad pattern (`"**/*.test.ts"`) does not sweep through build
output that can dwarf the real source tree. It is not a ban: a pattern that spells the directory
out is followed normally, which is what makes running an already-compiled suite work.

```bash
npx tripwire "test/**/*.test.ts"            # a build/ under test/ is skipped
npx tripwire "test/build/**/*.test.js"      # ...but this runs it
npx tripwire "test/*/dist/*.test.js"        # named mid-pattern works too
```

Only exact directory names count, so a `build-es5/` or `dist-esm/` is never skipped. Use
`--ignore` to exclude anything else.

### Run behavior

| Flag | Description |
|---|---|
| `--slow <ms>`, `-s` | Duration threshold above which a passing test is flagged "slow" in reporter output. A suite or test that sets its own with `this.slow()` keeps it. In a hook it is for that hook alone, as `this.timeout()` is. |
| `--timeout <ms>`, `-t` | Per-test/hook timeout. `0` disables it. A suite, test or hook that sets its own with `this.timeout()` keeps it. As in Mocha, one set in a hook or a test is for that hook or test alone, so a `beforeEach` does not set its test's: set it in the `describe` callback for all of the suite's. |
| `--retries <count>` | Retry count for failing tests. A suite or test that sets its own with `this.retries()` keeps it. |
| `--bail`, `-b` | Stop the run after the first test failure. |
| `--fail-on-hook` / `--no-fail-on-hook` | Whether a lifecycle hook (`before`/`beforeEach`/`afterEach`/`after`) that fails or times out fails the run, even if every test itself passed: each failing hook is reported and the process exits non-zero. Default: on. With `--no-fail-on-hook` a failing hook is only summarized as a warning line. See [Hook failures](#hook-failures). |
| `--trace` | Print each test and assertion as it executes (verbose). |
| `--watch` | Keep running after the first run and re-run automatically on change, until interrupted (Ctrl+C). Watches the resolved test files -- for the `node` target, also everything they transitively `require`. Applies to `node` and to `browser`/`worker` with `--browser-launch puppeteer` (the default); no effect on `open`/`manual` launches, which already reload on change from the page's own toggle. `--type-check` applies on every iteration. A type error, or a file that throws as it loads, is printed and the loop keeps watching, so fixing the file re-runs the suite -- on `node`, whether it is the test file or one it imports. A mistake in the command itself, such as a pattern that matches nothing, ends it. |
| `--reporter <name>` | Test-result reporter to use. Repeatable/comma-separated for multiple at once. Also takes a **custom reporter module** -- a path (`./mine.js`), a scoped package, or `module:<package>` for a bare package name (`node` target only). See [Reporters](#reporters). Default: `spec`. |

**Promise rejections nothing handles** (`node` target). As in Mocha, they do not fail the run, and
they do not end it. Once the run is over, tripwire warns how many there were and names up to three,
each with the test or hook that was running when Node reported it, or that had just ended (`after`).
That is not always the test that made it: Node reports a rejection only once the code that is
running has nothing left to do without waiting, and tests that do not wait run one after another, so
a rejection a synchronous test makes is reported with the last of the tests that ran with it. One a
`--require` preload or a test file leaves as it loads -- an `async` describe's -- is named as reported
`before the tests started`, and is named even when a test file then fails to load. A rejection that
is handled before the run ends is not counted, and one after the run is over is named as it happens,
without changing the result. An `--unhandled-rejections` mode given to Node is left
in charge: with `NODE_OPTIONS=--unhandled-rejections=strict` Node throws each one, which then fails
the test that was running, as any [error nothing catches](#errors-nothing-catches) does.

```
2 promise rejections were never handled -- as in Mocha, the run does not fail on them; NODE_OPTIONS=--unhandled-rejections=strict makes each one a failure
  Error: connection reset  (reported during api > retries a failed request)
  closed  (reported after api > closes the socket)
```

#### Errors nothing catches

An error that a timer's callback or an event's listener throws reaches no `try` of the test's, nor its
promise. On every target it fails the test, or the hook, that is running, as in Mocha, and the run goes
on with the next:

```
  1) closes
     Uncaught error: read after close
         at Timeout._onTimeout (/home/me/project/test/socket.test.ts:5:19)
```

One that comes while no test is running -- as the test files load, or from what a test that has ended
left behind -- belongs to none. It is listed beneath the run's summary with the test it came after, and
fails the run:

```
  Uncaught errors (1 error):

  1) after socket > closes
     read after close
         at Timeout._onTimeout (/home/me/project/test/socket.test.ts:5:19)

Run failed: 1 error that nothing caught, thrown while no test was running.
```

A test that expects such an error replaces the page's `window.onerror` (or Node's
`process.on("uncaughtException")` listeners), as it would in Mocha, and puts it back.

#### A process that ends too soon

On the `node` target, a run that does not reach its end fails, where Mocha exits with whatever code Node
has at the time, often 0:

- **A `process.exit()` in a test, or in the code it tests**, exits with the code it was given, or with 1
  in place of 0, and the CLI names what was running: `Run failed: the process ended before the run did,
  during cart > checks out. Something may have called process.exit().`
- **A test or a hook with no time limit** (`this.timeout(0)`) that waits for what can never happen is
  failed with `Never finished` once Node has nothing left to wait for, and the run goes on. That takes
  `--no-server`: the server, which is on by default, keeps the process alive, and so the test waiting.

### Coverage (browser/worker)

| Flag | Description |
|---|---|
| `--coverage` / `--no-coverage` | Collect and write browser/worker coverage (Puppeteer launches only). Default: off. |
| `--coverage-instrumenter <module\|none>` | Coverage instrumenter module. Default: `istanbul-lib-instrument`. |
| `--erased-coverage-mode <zero\|full\|ignore>` | How to report a source file whose content is fully erased by TypeScript (a pure `interface`/type-only file). `zero` (default) reports it as computed/0%; `full` reports 100%; `ignore` omits it from the report. |
| `--coverage-reporter <name>` | `nyc` reporter for tripwire's own coverage summary (eg. `text`, `html`, `lcov`). Repeatable/comma-separated. Default: `text`. |
| `--coverage-src <glob>` | Where this project's own sources live, so files **no test imported** are still counted. Repeatable/comma-separated. Default: `src/**/*.ts`. Set this if your sources are not under `src/` — see the note below. |
| `--coverage-exclude <glob>` | Source files the browser/worker coverage leaves out, relative to the working directory, as Karma's `coverageOptions.exclude` did: they run, but are neither instrumented nor reported. Repeatable/comma-separated. It does not choose which test files run: that is `--ignore`. |
| `--coverage-dir <path>` | Folder the browser/worker coverage is written under, with a folder per target in it. Default: `coverage`, as in `coverage/browser/coverage-final.json`. See [where the coverage goes](#--coverage-dir-where-the-coverage-goes). |
| `--source-maps` / `--no-source-maps` | Generate per-module source maps for browser/worker so DevTools can show/step through real `.ts` source. Adds processing time; off by default, and this flag is ignored for a `puppeteer` launch (nobody's DevTools is attached). `--coverage` always generates maps, on every launch mode, because the coverage report needs them to attribute lines back to the `.ts` source. |

### Server / serving

| Flag | Description |
|---|---|
| `--server-root <path>` | Root folder the server's filesystem fallback serves directly at its root (eg. `/README.md` → `<path>/README.md`) for any request that doesn't match a registered action or served asset -- there is no dedicated `/fs/...` prefix. Default: cwd. |
| `--bind-address <address>` | Network interface the server binds to, and the host every URL handed to a browser/worker/puppeteer instance is built from. Default: `127.0.0.1` (loopback only -- not reachable from the network). Use `0.0.0.0` to bind every interface, or name one interface's address, when the browser is not on the same host as the runner (a container, a VM, a device pointed at `--browser-launch manual`). A wildcard bind is not something a client can connect *to*, so the reported URL falls back to loopback and the addresses that **are** reachable are logged alongside it. See the note below. |
| `--allowed-host <name>` | Another host name the interactive page may be reached by: a tunnel's or port forwarder's public name, or a container's service name (`tests`, `box.example.com`). A leading dot allows a domain and every name in it: `.app.github.dev` (never a top-level domain alone, such as `.com`, nor a public suffix such as `.co.uk`). Repeatable, and comma separated; appended to the config file's `allowedHosts`. The server answers a request only when it was sent to one of this machine's own names (loopback, an IP address, `--bind-address`, its host name, that name with a local network's suffix such as `.local`, and that name in a domain the machine is in) or to one of these; a page reached by any other name does not load, and the runner prints the name to allow. It allows a name; it does not bind or expose anything. |
| `--no-server` | Disable the embedded HTTP server. Only meaningful for the `node` target (an optional shared background API server available to tests); rejected outright for `browser`/`worker` with `puppeteer`/`manual` launches (which need the server unconditionally), and silently ignored (with a warning) for `--browser-launch open`. |
| `--server` | Force-enable the embedded server (overrides a config file's `noServer: true`). |
| `--bundle` / `--no-bundle` | Serve the browser/worker module graph as one concatenated bundle (default) vs. one network request per module. |

> **On `--bind-address` and exposure.** The default loopback bind is what keeps the dev server
> off the network. It serves your compiled test files and, through the filesystem fallback,
> everything under `--server-root` (the working directory by default). Binding it anywhere else
> makes all of that readable by anything that can reach that address, so treat it as you would
> any other development server: use it on a network you trust, and prefer naming one interface
> over `0.0.0.0` when you can.

#### The server's help page

The server describes itself at `/__tripwire__/help`: its pages, how it serves the files under the
server root, its APIs and testing endpoints, the headers it sends, what keeps it to this machine,
and the options above that change it. The interactive page's **⋮** menu opens it (**Help**), and the
server root's listing links to it, as it does to the runner pages. It is drawn in the page's style
and theme, from Markdown the runner ships
([`server-help.md`](https://github.com/nevware21/tripwire/blob/main/internal/runner/src/ux/browser/resources/help/server-help.md)), and a test
fails if an API or page the server has is missing from it, or it names an option the CLI does not
take.

### Misc

| Flag | Description |
|---|---|
| `--show-files` | Print matched files before running. |
| `--verbose` | Log each HTTP request/response status served by the browser runner. |
| `--debug-stack` | Print tripwire's own stack trace beneath a failure, mapped back to its TypeScript sources. Default: off. Also enabled by `TRIPWIRE_DEBUG_STACK=1`. |
| `-h`, `--help` | Show CLI help and exit. |

Any unrecognized `-`/`--` option fails the run with an error rather than being silently ignored
(the `coverage-report` subcommand below is the exception -- see [Commands](#commands)).

#### Errors, and `--debug-stack`

A failing run prints the message and what to do about it -- not a stack trace:

```
$ tripwire "./probe/zzz-*.test.ts"
Error: No files matched: ./probe/zzz-*.test.ts

  Quote the pattern so the shell doesn't expand it first: tripwire "test/**/*.test.ts"
  Patterns are resolved relative to /home/me/project

Run again with --debug-stack for the runner stack trace.
```

The CLI ships as a single minified bundle, so its stack is a wall of
`at yo (tripwire.js:2:143518)` -- it buries the one line worth reading, and on a first run it
reads as "this tool is broken" rather than "install puppeteer". An error tripwire raises
deliberately therefore prints its message and hints alone; anything unexpected prints its message
and says that it *was* unexpected, with a link to report it.

`--debug-stack` opts back in, and maps every frame through the bundle's source map first, so what
you get is in terms of the runner's real TypeScript:

```
$ tripwire "./probe/zzz-*.test.ts" --debug-stack
Error: No files matched: ./probe/zzz-*.test.ts
...
    at _noFilesMatchedError (internal/runner/src/execute/execute.ts:370:15)
    at _executeNodeOnce (internal/runner/src/execute/execute.ts:324:23)
    at runCli (internal/runner/src/tripwire.ts:315:32)
```

Set `TRIPWIRE_DEBUG_STACK=1` instead when the command line isn't yours to change (a CI job, an
npm script). Exit codes are unchanged either way -- a failure is still a non-zero exit.

### Commands

Besides the default "run tests" behavior, one subcommand is available:

```
tripwire coverage-report [--erased-coverage-mode <zero|full|ignore>] [--nyc-output-dir <dir>]
```

Reprints the node-target's `nyc` coverage report from an existing `.nyc_output` directory with
`--erased-coverage-mode` applied -- needed because that flag has no effect during the main
`nyc node ./bin/tripwire.js ...` run itself (for the `node` target, `nyc` instruments and
reports entirely on its own).

| Flag | Description |
|---|---|
| `--erased-coverage-mode <zero\|full\|ignore>` | As in the CLI table above, applied while reprinting. |
| `--nyc-output-dir <dir>` | Directory holding the `nyc` JSON coverage data to reprint, resolved against the cwd. Default: `.nyc_output`. |
| `--coverage-reporter <name>` | `nyc` reporter(s) to render the reprinted report with. Repeatable/comma-separated. Default: `text`. |

`coverage-report` also reads `erasedCoverageMode` and `coverageReporters` from a config file, so
a project that sets them there does not need to repeat them on this command.

Unlike the main run, this subcommand's parser **ignores any option it does not recognize** rather
than failing on it -- a mistyped flag here is silently dropped, so check the spelling against the
three flags above if the report does not change.

## Config Files (`.tripwirerc`)

Any CLI flag can be given a project-wide default in a config file instead. How a CLI flag
combines with the file depends on the kind of setting:

- **Single-valued** settings (`timeout`, `target`, `typeCheck`, ...): the CLI flag replaces the
  config value.
- **List-valued** settings (`spec`, `ignore`, `grep`, `require`, `coverageReporters`,
  `coverageSrc`, `coverageExclude`, `browserArgs`, `allowedHosts`): the CLI value is **appended** to the
  config file's list. There is no CLI way to drop an entry a config file added.
- `reporters`/`reporter` is an exception: a CLI `--reporter` *replaces* the file's list rather
  than appending to it (see [Reporters](#reporters) below for why).
- `browserTheme` is the other: `--browser-theme` replaces only the parts it names (the color
  scheme, the color vision setting, the zoom) and keeps the file's other parts.

### Search order

Config files are collected from the user's home directory first, then from every directory on
the walk from the **filesystem root** down to the current working directory (the walk does not
stop at a repository root). They are merged in that order, so a file closer to `cwd` wins over
one higher up the tree, and both win over the home-directory file. For most keys "wins" means
*replaces*; the five list-valued keys `grep`, `ignore`, `spec`, `require` and `allowedHosts` are instead
**concatenated** across every level, so a root file's `ignore` patterns stay in force in every
package beneath it, and `browserTheme` is merged part by part, a nearer file replacing only the
parts it names. One of those lists, a `browserStyle` or a `browserTheme` that a nearer file leaves unset --
`null` or `""`, or `undefined` from a JavaScript config's unset environment variable -- keeps the
farther files' value. A monorepo can therefore set shared defaults in a root `.tripwirerc` that
every package inherits, while still letting an individual package override single-valued
settings -- or add to the list-valued ones -- with its own file.

Recognized file names in each directory on the walk:

```
.tripwirerc
.tripwirerc.json
.tripwirerc.js / .tripwirerc.cjs
tripwire.config.json
tripwire.config.js / tripwire.config.cjs
```

Only one file is used per directory. When several are present, the one listed **last** above
wins (`tripwire.config.cjs` beats `.tripwirerc`); they are not merged with each other.

The home directory is searched for a smaller set, and the **first** one found is used:
`~/.tripwirerc`, `~/.tripwirerc.json`, `~/.tripwirerc.js`, then
`~/.config/tripwire/.tripwirerc`, `~/.config/tripwire/tripwire.config.json` and
`~/.config/tripwire/tripwire.config.js`. A `.cjs` file or a `~/tripwire.config.*` is not read
from the home directory.

JSON files may use JSONC-style `// line` and `/* block */` comments, before the opening brace too.
`.js`/`.cjs` files must export the config object via `module.exports`. An extension-less
`.tripwirerc` is parsed as JSON when its content, after any comments, starts with `{` (or `[`);
otherwise it is loaded as JavaScript via `require()`, so it may also be written as a CommonJS module.

### Example

```jsonc
// .tripwirerc
{
    "target": "node",
    "reporters": ["spec"],
    "slow": 200,
    "bail": false,
    "strictTypeCheck": true,
    "erasedCoverageMode": "full",
    "ignore": ["**/fixtures/**"]
}
```

### Full field reference

All fields are optional; every default matches the CLI defaults documented above.

| Field | Type | Notes |
|---|---|---|
| `target` | `"node" \| "browser" \| "worker"` | Default runtime target, in any case. Any other value fails the run, as `--target` does: `"jsdom"` is not one (see the Jest guide). |
| `browserLaunch` | `"puppeteer" \| "open" \| "manual"` | Default browser launch mode, in any case, and with a style after it as `--browser-launch` takes one (`"open:slate"`), which `browserStyle` overrides. Any other value fails the run. |
| `browserStyle` | `"classic" \| "slate"` | Default browser UI style, in any case. Left unset (`undefined`, `null` or `""`), a farther config file's -- or `classic` -- holds; any other value fails the run, naming the config file it is in. |
| `browserTheme` | `string \| string[] \| IBrowserUiTheme` | How the interactive page opens, in the words `--browser-theme` takes: `"dim,colorblind,125%"` or `["dim", "colorblind", "125%"]`, or from a JavaScript config `{ scheme: "dim", vision: "colorblind", zoom: 125 }`. A nearer config file replaces only the parts it names, and one that leaves it unset (`undefined`, `null` or `""`) keeps the farther one's. An entry of a list left unset is no value. An unknown word, a zoom outside 50% to 300%, two different words for the same part, a part or list entry that is not a string (a zoom may be a number), or an object that is not a plain one, is an error, naming the config file it is in. |
| `browserArgs` | `string \| string[]` | Flags to start Chrome with for a `puppeteer` launch, after the runner's own: `["--lang=de"]`. CLI `--browser-arg` flags are appended. |
| `browserNoActivityTimeout` | `number` | How long (ms) a `puppeteer` run's page may give no sign of life before the run fails. Default: `30000`. `0` is no limit. See CLI table. |
| `uxProvider` | `string` | Browser UX provider module name. |
| `project` | `string` | Path to the TypeScript project file. |
| `tsconfig` | `string \| object` | As a string: an alternate way to set `project` from config (still loses to an explicit CLI `--project`). As an object: what a `tsconfig.json` has inside `"compilerOptions"` (`{ "target": "ES2022" }`), layered on top of whichever project loads on every target, even when `project` came from the CLI. See [what the tests are compiled to](#what-the-tests-are-compiled-to). |
| `typeCheck` | `boolean` | Report TypeScript type errors and fail the run on any. Default: `false` (transpile-only). Set this to make type-checking a project's default and override it per-run with `--transpile-only`; any CLI flag wins over this value. |
| `strictTypeCheck` | `boolean` | Fail the run when the type-check did not cover every matched file. Implies `--type-check`. Default: `false` (warn). See [what `--type-check` actually checks](#what---type-check-actually-checks). |
| `typeCheckScope` | `"project" \| "run"` | What `typeCheck` covers: the whole tsconfig project, or only the files this run can reach. Default: `"project"`. Node target only. See [narrowing the type-check](#narrowing-the-type-check). |
| `emitCache` | `boolean` | Reuse compiled output, and a clean type-check, between runs when nothing has changed. Default: `true`. Node target only. See [compile caching](#compile-caching). |
| `isolatedTranspile` | `boolean` | Compile each file on its own rather than through a whole program, when `typeCheck` is off. Faster, but cannot resolve an ambient `declare const enum`. Default: `false`. Node target only. See [compile caching](#compile-caching). |
| `incremental` | `boolean` | Keep TypeScript's own incremental type-check state between runs. Default: `false` -- it measured no benefit, and `emitCache` supersedes it. Node target only. See [compile caching](#compile-caching). |
| `graphThread` | `boolean` | Build the browser/worker module graph on a worker thread. Default: `false` -- it measured no benefit. See [browser and worker startup](#browser-and-worker-startup). |
| `debugStack` | `boolean` | Print tripwire's own (source-mapped) stack trace beneath a failure. Default: `false`. See [`--debug-stack`](#errors-and---debug-stack). |
| `slow` | `number` | Slow-test threshold (ms). |
| `timeout` | `number` | Default per-test/hook timeout (ms). `0` disables it. |
| `retries` | `number` | Default retry count. |
| `grep` | `string[]` | Regex patterns, which mind the case unless given as `"/pattern/i"`. CLI `--grep` patterns are appended after these. |
| `invert` | `boolean` | Invert grep/fgrep matching. |
| `ignore` | `string[]` | Glob patterns to exclude. CLI `--ignore` patterns are appended. |
| `bail` | `boolean` | Abort on first failure. |
| `failOnHook` | `boolean` | Fail the run on a failing lifecycle hook. Default: `true`. See CLI table. |
| `trace` | `boolean` | Verbose per-test/assertion output. |
| `coverage` | `boolean` | Collect browser/worker coverage. |
| `coverageInstrumenter` | `string` | Coverage instrumenter module, or `"none"`. |
| `erasedCoverageMode` | `"zero" \| "full" \| "ignore"` | See CLI table above. |
| `coverageReporters` | `string[]` | `nyc` reporter name(s) for the coverage summary. CLI `--coverage-reporter` names are appended. |
| `coverageSrc` | `string[]` | Glob(s) locating this project's own sources, so unimported files are still counted. Default: `["src/**/*.ts"]`. See CLI table. |
| `coverageExclude` | `string \| string[]` | Glob(s) of the source files the browser/worker coverage leaves out. CLI `--coverage-exclude` globs are appended. See CLI table. |
| `coverageDir` | `string` | Folder the browser/worker coverage is written under. Default: `"coverage"`. See CLI table. |
| `reporters` (or `reporter`) | `string[]` | Test-result reporter name(s), or custom reporter module specifier(s). See [Reporters](#reporters) -- **CLI `--reporter` replaces this list, not merges with it.** |
| `sourceMaps` | `boolean` | Per-module source maps for browser/worker DevTools debugging. |
| `showFiles` | `boolean` | Print matched files before running. |
| `verbose` | `boolean` | Log HTTP requests served by the browser runner. |
| `watch` | `boolean` | Re-run automatically on file change until interrupted. See CLI table. |
| `serverRoot` | `string` | Root folder the server's filesystem fallback serves directly at its root (no `/fs/...` prefix). See CLI table. |
| `bindAddress` | `string` | Interface the server binds to and the host its URLs are built from. Default: `127.0.0.1`. See CLI table. |
| `allowedHosts` | `string \| string[]` | Other host names the interactive page may be reached by (see `--allowed-host`). Config files nearer the project add to the list, and CLI `--allowed-host` values are appended; one name alone may be given as a string. An entry that is neither a host name nor `.` and a domain, or that is a top-level domain alone or a public suffix (`.co.uk`), fails the run, naming the config file it is in; an unset or blank entry in a list is skipped. |
| `noServer` | `boolean` | Disable the embedded server (node target; see CLI table). |
| `spec` | `string[]` | Glob patterns for test files (equivalent to positional CLI args). CLI globs and `--spec` patterns are appended. |
| `require` | `string[]` | Modules/files to preload before tests. CLI `--require`/`--file` values are appended. On the `node` target entries may be module names or paths; for `browser`/`worker` they must be file paths (a bare module name fails the run). |
| `bundle` | `boolean` | Serve the browser/worker module graph as one bundle vs. per-module requests. Default: `true`. |

## Hook failures

A lifecycle hook (`before`/`beforeEach`/`afterEach`/`after`) that throws or times out belongs to
no single test, so it can easily leave no trace in the pass/fail counts:

- a `before`/`after` (`beforeAll`/`afterAll`) failure has no test to attribute to -- it stops the
  suite it belongs to, whose tests are then reported and counted as skipped. The rest of the run is
  unaffected: sibling suites have their own fixtures and continue normally,
- an `afterEach` failure after its test had *already* failed has nothing left to mark.

Every hook failure is recorded on the run summary regardless (`ITestSummary.hookFailures` -- one
entry per failure, carrying the hook's lifecycle group and name, its suite path, the owning test
where there is one, whether it timed out, and the error's message/stack). See
[Test Execution Flow](test-execution-flow.md#hook-failure-handling) for what each hook group does
to the run itself.

### Default: the run fails

A failing hook fails the run, as it does in Mocha and Karma: it is work that did not happen, and the
pass and fail counts do not show it. Each one is printed in its own numbered block -- group, suite
path, owning test, message, and abbreviated stack, the same shape the reporters use for failed
tests -- and the process exits **non-zero even when every test itself passed**:

```
Run summary: total=12 passed=12 failed=0 skipped=0 pending=0 duration=61ms
Total elapsed: 254ms (prep: 17ms, compile: 176ms, tests: 61ms)

  Hook failures (1 hook):

  1) afterAll in root > Database
     connection still open
         at Object.<anonymous> (test/db.test.ts:14:15)

Run failed: 1 hook failed. (--no-fail-on-hook only warns of it)
```

### `--no-fail-on-hook`

The exit code then reflects the test results alone, and the run ends with a single line in place of the
report:

```
1 hook failed during this run, which does not fail on it: --no-fail-on-hook is set.
```

It is meant for a suite that is being moved to tripwire with hooks that are known to fail. Set it as a
project default with `failOnHook` in a [config file](#config-files-tripwirerc), which a single run
overrides with `--fail-on-hook`:

```jsonc
// .tripwirerc
{
    "failOnHook": false
}
```

The flag changes reporting and the exit code only -- it does not stop the run early (that is
[`--bail`](#run-behavior)) or change which tests execute. Both behaviors apply to every target:
`browser` and `worker` runs return their hook failures to the CLI on the run summary, which
reports them exactly as the `node` target does.

## Reporters

A reporter turns a run's lifecycle events into output. Tripwire ships 14 built-in reporters --
Mocha's own built-in set, plus `cargo` -- and any number of them can observe the same run.

| | |
|---|---|
| **Human-readable** | `spec` (default), `list`, `min`, `dot` |
| **Progress animations** | `progress`, `landing`, `nyan` |
| **Machine-readable** | `tap`, `xunit`, `json`, `json-stream` |
| **Documentation** | `doc`, `markdown` |
| **Cross-ecosystem** | `cargo` |

```bash
npx tripwire --reporter dot "test/**/*.test.ts"
npx tripwire --reporter spec,xunit "test/**/*.test.ts"     # several at once
```

```jsonc
// .tripwirerc
{ "reporters": ["dot"] }
```

**Precedence:** unlike every other config-file setting (which CLI flags layer on top of), any
`--reporter` flag on the CLI **replaces** the config file's list rather than adding to it --
otherwise there would be no way to select a single reporter once a config file already lists one.

**Custom reporters.** `--reporter` (and `reporters`) also accepts a module of your own -- a path
(`./reporters/mine.js`), a scoped package, or `module:<package>` for a bare package name. The
module exports a listener, a `{ listener }` object, or a `createReporter(options)` factory
returning either. `node` target only: the browser and worker targets build their reporters inside
the page/worker, so selecting a module there fails the run with a message saying so.

```bash
npx tripwire --reporter ./reporters/mine.js "test/**/*.test.ts"
```

> **See the [Reporters guide](reporters.md)** for what each one actually prints (sample output for
> all 14), the per-reporter options, in-place terminal redraw, and writing a custom reporter.

## Coverage

`--coverage` (browser/worker, Puppeteer launches only) instruments the module graph and runs
`nyc report --reporter <name>` for each configured `--coverage-reporter`, into
`coverage/<target>/report`. It also writes `coverage/<target>/coverage-final.json`, whose positions are
those of the source files, so that it can be merged with any other target's.

For the `node` target, coverage is handled entirely by wrapping the run with `nyc` externally (eg.
`nyc tripwire "test/**/*.test.ts"`) rather than anything tripwire's own pipeline does: `--coverage`
counts nothing there, and says so unless `nyc` runs it. `--erased-coverage-mode` only takes effect for
that target via the separate `tripwire coverage-report` command (see [Commands](#commands) above),
since the main `nyc`-wrapped run reports before tripwire gets a chance to adjust it. `nyc` counts
TypeScript files unless its settings have an `"extension"` list without `".ts"` in it, and needs no
`"require"` of a loader such as `ts-node/register`: tripwire compiles them, with the source maps `nyc`
follows. With `"all": true`, which adds the files no test loads, `nyc` reads those itself: give it
`"extends": "@istanbuljs/nyc-config-typescript"`, or it leaves out the TypeScript ones, with no message.

### `--coverage-dir`: where the coverage goes

Every browser or worker run writes to the same `coverage/browser` or `coverage/worker`, over what the
last one left. Two runs of the same target -- the sources compiled to ES5 and to ESNext, say -- need a
folder each, or the second replaces the first before anything merges them:

```bash
npx tripwire --target browser --coverage --coverage-dir coverage/es5 -p test/tsconfig.es5.json "test/**/*.test.ts"
npx tripwire --target browser --coverage --coverage-dir coverage/esnext -p test/tsconfig.esnext.json "test/**/*.test.ts"
```

It may also be above the working directory (`--coverage-dir ../coverage`), where a tool that merges the
coverage of several packages looks for it: `merge-coverage`, for one, takes every
`coverage-final.json` below the folder it is started in. `nyc` has its own `report-dir` and `temp-dir`
for the `node` target.

### `--coverage-src`: telling tripwire where your sources are

A file that **no test imports** is the one that most needs reporting, and the one a naive
instrumenter never sees. So for the browser/worker targets tripwire loads your sources explicitly
(to get real execution-based coverage of anything unreferenced) and zero-fills whatever is still
missing, rather than letting it drop out of the report.

Both steps need to know where the sources are, and the default is `src/**/*.ts`. **If your code is
not under `src/`, set `--coverage-src`** (or `coverageSrc` in a config file):

```bash
npx tripwire --target browser --coverage --coverage-src "lib/**/*.ts" "test/**/*.test.ts"
```

Getting this wrong does not fail — it inflates. Coverage is then computed over only the files your
tests happened to reach, dropping exactly the untested files the report exists to surface:

```
# sources in lib/, default src/**/*.ts -- never-imported.ts is silently absent
All files          |     100 |       50 |     100 |     100 |

# --coverage-src "lib/**/*.ts"
All files          |      50 |       25 |      50 |      50 |
 never-imported.ts |      25 |        0 |       0 |   33.33 | 2-3
 used.ts           |     100 |       50 |     100 |     100 | 1
```

This applies to the browser and worker targets only. The `node` target's coverage comes from
wrapping the run in `nyc`, which has its own `include`/`exclude` in `.nycrc`.
