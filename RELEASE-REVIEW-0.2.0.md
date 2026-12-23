# v0.2.0 release review findings

Review of the five commits `7e4edb7..f5ccc5e` on `nev21/testSuite` (27174c5, 1e737d0, fdec769,
87b375f, f5ccc5e) that will be published as v0.2.0. Previous release tag: `v0.1.8`.

State at review time (2026-09-09): `rush build` and `rush test` pass on all six projects and leave
no tracked file modified. Each item is self-contained so it can be picked up on its own; when a fix
lands, delete its section from this document (so what remains is exactly the open work) and note
it in the "Landed or dismissed" list at the end. A finding judged not to be a problem goes there
too.

Severity key: **Blocker** = must land before `npm publish`; **Should** = land before publish if
practical, otherwise first patch; **Nice** = polish, no release impact.

Version numbers in the package.json files and the recommended ranges in the READMEs stay at 0.1.8
until the release PR; they are not findings. Nor is the CHANGELIST's `# v0.2.0 (Unreleased)`
header: the release PR dates it and adds the `v0.1.8...v0.2.0` comparison link every earlier
section ends with (see the end of [`# v0.1.8 February 21st, 2026`](CHANGELIST.md#v018-february-21st-2026)).

No finding is open: each one has landed or been dismissed (see "Landed or dismissed" below). A
round's "Left" note there records what that round chose to leave as it is.

---

## F. Verified clean (no action)

- ES5: `core/src`, `shim/chai/src` and the built ES5 bundle are free of ES2015+
  APIs/syntax (`includes`/`startsWith`/`find`, `Object.assign`, `Number.isInteger`, bare `Symbol`,
  `Promise`, spread/for-of over iterables). `Symbol.iterator`/`hasInstance` go through
  `getKnownSymbol`; `globalThis` is behind a `typeof` guard in `core/globals.js`.
- fdec769 is mechanically correct (for-of to `arrForEach` with `-1` early exit, `?.` removed,
  `strStartsWith`).
- Dependency floors: installed `ts-utils` 0.21.2 / `ts-async` 0.7.0 equal the declared minimums,
  raised from 0.1.8's 0.12.6 / 0.5.4, and everything used exists there (`ts-utils` was 0.20.1 at this
  review; none of 0.21.0, 0.21.1 and 0.21.2 removes an export).
- Packaging: `rush.json` marks globals `shouldPublish`; `publish-groups.json` lists core, globals,
  shim/chai; `core/.npmignore` includes `bin/**`, `globals.js`, `globals.d.ts`; all three packages
  have `license`, `repository`, `keywords`, `bugs`, README and a tracked LICENSE;
  `@nevware21/tripwire/globals` resolves by file (core has no `exports` map) and every spelling
  agrees; `globals` `types: index.d.ts` at the root works for `"types": ["@nevware21/tripwire-globals"]`.
- Both migration JSON blocks parse; every flag named in the Karma guide exists in `parseArgs.ts`
  and `docs/test-runner.md` (D1's port mapping, now fixed, was the exception); all relative links and anchors in the 21 changed `.md`
  files resolve; no links remain to the deleted `docs/performance-improvements.md`.
- Every parsed flag appears in both `docs/test-runner.md` tables and all 42 `ITripwireConfig`
  fields are in the config table (rechecked 2026-12-07); the five new flags, and `--browser-theme`
  and `--allowed-host` added since, are also in the Mocha guide JSON.
- Cache key includes `ts.version`, every merged compiler option including `tsconfigOverrides` and
  the forced source-map settings; nyc instrumentation is applied after `module._compile`, so it is
  correctly outside the cache; `--no-emit-cache` short-circuits every store function; writes are
  temp-then-rename and reads require the completion marker, so concurrent runs and unwritable
  dirs degrade to misses; a transpile-only run records `checked: false`, so it can never let a
  `--type-check` run skip; diagnostics run once per program; `--strict-type-check` still works
  after a skipped check.
- 87b375f touched nothing under `internal/runner/src`; the runner never calls `getMetrics()`, so
  metrics-off-by-default does not regress it.
- No `TODO`/`FIXME`/`debugger`/`console.debug` added; the added `console.log`s are the cache
  status line and `--help`.

---

## Suggested order

1. Release PR: version bumps, with the exact `0.1.8` pins of `@nevware21/tripwire` in
   `shim/chai` and `globals` and the `v0.1.8` the CLI's banner still prints; README ranges to
   `>= 0.2.0`; the CHANGELIST header's date and comparison link; rebuild; `rush test`;
   `npm run readme-link-check`; `npm pack` each package.

---

## Landed or dismissed

- **E5 and G13 fixed, C2 a release step** -- 2026-12-18.
  - **C2** is not a finding: the release PR dates the CHANGELIST header and adds its comparison
    link (see the note at the top and step 1 of the Suggested order).
  - **E5:** a `--type-check-scope run` program manifest is kept per set of roots, so runs that
    alternate between globs each reuse their own. A file in `node_modules` is checked by its size
    and times (`size:mtimeMs:ctimeMs`) instead of being hashed, which halves the check on the
    runner's own suite (52.8 ms to 26.9 ms). A manifest of another shape is a miss, not a throw.
    Drive-letter case no longer splits a cache. Pruning removes program manifests and build info
    no run has used within the age limit, and reading one counts as a use. `engines` stays
    `>= 0.8.0`, for the library; both READMEs and `docs/test-runner.md` say the CLI needs Node.js 18
    or later.
  - **G13:** a braced `{name}` is a context lookup again, as before 0.2.0, the same as a bare
    `name`; `{0}` stays positional, and the literal reading is gone. `or()` returns an `IPromise`
    when a clause returns a promise: it resolves with the instance, or rejects with the message the
    synchronous form throws (`_handleResult` now passes a promise through). The five features
    described only in the CHANGELIST are in `docs/reporters.md` (titles and totals, a page's
    fallback to `spec`), `docs/test-runner.md` (the title `--grep` matches, the compile provider)
    and `docs/test-execution-flow.md` (test statuses). The page's follow-ups are done: `?hold=1`
    holds the first automatic run; `_startInteractiveSession` (`execute.ts`) starts a session from
    parsed arguments; a log send that throws no longer wedges the flush chain;
    `_shouldShowTestNode(null)` is `false`; and the page tests choose Stop while a test of
    `test/fixtures/interactive-stop` waits, on both targets.

- **Open items rechecked** -- 2026-12-18. Every open item above, and every "Left" note in the
  rounds below, was checked against the working tree. Two are gone and are removed: G13's Scope
  list rows, which now carry `aria-selected` beside `.active` (`ux/browser/ui/autocomplete.ts`),
  and the fourth round's `watchable/core` range, fixed in its own repository. E5's line references
  are brought up to date. The rest still hold, a malformed result error among them: a result whose
  `error` cannot be made a string (`{"error":{"toString":1}}`) throws once the run is marked
  complete, and the run waits.
- **Pre-merge review** -- 2026-12-07. Four reviews found no blocker: the assertion code against
  0.1.8 (about 2,400 `throws` cases, and `rejects` against `throws`), the release text, the new
  tests, and what CI runs.
  - **Fixed:** `browserTheme` in `ITripwireConfig` gains `@since 0.2.0`; three edited files'
    copyright years read 2024-2026; the dependency floors above name the raised minimums; the
    missing-message Bug Fixes entry also names `rejects`, `to.throw` and an error whose `message`
    is missing.
  - **Kept:** a thrown `null` fails a message string, but a RegExp still tests the text `"null"`
    (`/ul/` matches it), as in 0.1.8; changing the RegExp side would fail assertions that pass
    there. A thrown `Symbol` or `Object.create(null)` checked for a message still throws a
    `TypeError`, unchanged from 0.1.8, and is left for a later release.
  - **Speed:** the core suite is within 3% of the commit before on node, browser and worker, and
    the benchmark harness's tripwire arms run from 0.3% slower (core node, with 16 more test files)
    to 47% faster than its 2026-10-18 record.
  - **Second round:** four more reviews found no blocker: the runner server's security, what each
    package ships (every entry loads from a scratch install at the declared minimums, the ES5 files
    parse as ES5, and the shim no longer carries core), every file's headers, line endings and
    `@since` tags (all 117 public symbols new since 0.1.8 carry one), and about 95 claims of the
    release text. Fixed: another site's page could frame the test frame, start a run and read what
    it sent its parent (the results, their values, the log and the coverage) -- the frame is now
    served with `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`, and the page and the
    frame post to and hear each other alone, on their own origin; a page behind a forwarder that
    passes requests on as sent to `localhost` had every POST refused with no word in the terminal
    -- a page reached by a name the run allows may now post, and the runner prints the name to
    allow; the shim loaded without core throws as it loads, not at first use, and its `dist`
    entries leave only `ts-utils` to be loaded beside them; the dependency floors above name
    0.1.8's; C2's link and the config field count above are current. Left: names a local network
    answers (`.lan`, `.local`) stay accepted; a malformed result error can leave the run waiting;
    a body near the 512 MB cap needs about three times that at its peak; a shared Windows TEMP
    folder gets no ownership check; `engines.node` still reads `>= 0.8.0`, which only the CLI
    outgrows.
  - **Speed, second round:** the core and runner builds were unchanged; the core suite is within
    1.1% of the commit before on each target, and the harness within its own run-to-run noise
    (about 4%).
  - **Third round:** four more reviews found no blocker in what the second round changed: the
    origin check and the page's messages (probed with crafted origins, hosts and messages), every
    way of opening the page, about 45 claims of the release text, and every file's headers and
    line endings. Fixed: the test frame's `frame-ancestors 'self'` and `X-Frame-Options`, which a
    browser checks against every page above the frame, left the page at "Initializing..." whenever
    it was itself held in a frame (VS Code's Simple Browser, a preview pane) -- both are gone, and
    the page and the frame hearing each other alone, on their own origin, is what keeps another
    site's page from running the tests or reading them; the docs suggest the forwarded name itself
    before a whole domain such as `.app.github.dev`, which other people's forwarded pages are in.
    Left: any page can open the runner's page, which starts a run, and with `?autofinish=1` end a
    run the CLI waits on with that run's result (it can read none); the page can be framed, so
    another site could trick a click on its buttons; a proxy that keeps the page's name but changes
    its port is refused with no name to allow (`--allowed-host localhost` lets it post).
  - **Speed, third round:** only the runner changed; the core suite ran 1.2% faster on node, 5.4%
    faster on browser and 0.2% slower on worker than the commit before, and the harness stayed
    within its run-to-run noise.
  - **Fourth round:** six reviews, against the known dependants and TypeScript 4.0 to 7.0.2, found
    no blocker in the assertion library or the shim. Every dependant suite that could run (ts-async,
    ts-utils, chromacon, ts-debug, nw-grunt-plugins, ts-build-tools; about 6,400 tests) behaves as
    on 0.1.8 under ts-mocha. On the tripwire CLI, which no dependant uses yet, the review found five
    problems:
    - TypeScript 7.0.2, now npm's `latest`, has no JavaScript API, so every run crashed, and the
      runner's own hint installed it. It is now refused with the version to install.
    - ts-utils and ts-async leave dozens of promise rejections that nothing handles, and the first
      one ended the CLI. ts-utils leaves 34. ts-async leaves 18 of its own, handles 11 more late,
      and has its promise implementations report 47 through `process.emit`, as Node reports a
      native one. As in Mocha, the run now goes on and does not fail; it names up to three once it
      is over. On the rebuilt CLI, ts-utils passes 2229 of 2229 and ts-async 1470 of 1470, both
      unchanged and with no `NODE_OPTIONS`. Failing the running test was considered and dropped,
      because it would fail both suites, which pass under Mocha.
    - An `async` describe callback held its suite open until its promise settled, which nested
      every later suite under it, the next file's included. In ts-async that put 288 tests under
      the wrong suite and ran its `beforeEach` for them. As in Mocha, the suite is now closed as
      the callback returns.
    - The read-time message suffix reached `TimeoutError`, `AbortError` and `SkipError`. It is now
      the `AssertionError` family's alone, as in 0.1.8.
    - The page showed a suite passed, and folded it away, while its next test ran. A suite is now
      running until its own suiteDone.

    The TypeScript requirements are documented: tripwire's declarations need 4.5 or later, because
    ts-async's `IPromise` uses `Awaited`; 0.1.8's compiled from 4.0. Left: chromacon has 3 more
    failures on the CLI, because a failing `afterEach` does not abandon its suite; `[ab]`, `{a,b}` and
    `@(a|b)` globs match nothing, though a run with another pattern now warns of it;
    `doesNotReject(p, RangeError)` passes when `p` rejects with a `TypeError`; `createOperation`
    on a frozen table is slower than 0.1.8's (238 ms against 175 ms for 20,000 calls).
  - **Fifth round:** five reviews, on three models, of what the fourth round changed, with the known
    dependants run again on the rebuilt CLI: each suite behaves as before, on ts-mocha against 0.1.8
    and on the CLI, and every result of the TypeScript 4.0 to 7.0.2 checks is unchanged. They found
    seven more problems, now fixed:
    - The page showed the "(default suite)" of the tests outside any describe as running all run, as
      no suiteDone ends it. A suite starting now ends it, since its tests run first.
    - What an `async` describe declares after an `await` was dropped without a word. The runner now
      lets what the loading left to do run before the tests start, as Mocha does, so it goes to the
      run's root.
    - A rejection was named with the test that ran last before Node reported it, which for a
      synchronous test is a later one, and a rejection from loading with a test. The warning now
      says "reported", the docs say why, and one from loading is named as the loading's.
    - A rejection after the run ended the process with exit code 1. The tracker now listens on until
      the next run's replaces it, and names one as it happens.
    - The mark that scopes the AssertionError family's message was an enumerable own property of each
      error, which `util.inspect` showed. It is now on the prototype, and not enumerable.
    - core's suite README still said `describe` returns a promise.
    - A failed run left the test it was running, and its suites, drawn as running. That test is now
      failed with the run.

    Left: with `--allowed-host`, the Origin check accepts a page on any port of an allowed name; the
    tracker keeps every rejection, and finds a handled one by a linear scan; `xdescribe` and
    `fdescribe` have no `.only` or `.skip`; AssertionError's own keys are listed in a different
    order from 0.1.8's.
  - **Sixth round:** five reviews, on three models, of what the fifth round changed, with the known
    dependants and the TypeScript 4.0 to 7.0.2 checks run again: every result is unchanged. They found
    five more problems, now fixed:
    - A rejection that a `--require` preload left ended the CLI when the run started a server: Node
      reported it while the run waited for the server, before the tracker existed. The tracker is
      now made as the run starts, and the warning names such a rejection as reported "before the
      tests started", where it said "while the test files loaded".
    - A run that threw, as one does when a test file fails to load, never named the rejections it
      had left, nor any after it. It now names them as it ends, as any run does.
    - When the run ended, the page failed the test it was running, but gave no reason if that test
      had made an assertion. The reason is now shown below the test's own assertions.
    - The docs said that what an `async` describe declares after waiting on a timer or I/O is not
      run. It runs if that wait ends before the runner has finished loading the files.
    - The Jest guide still said tripwire has no equivalent of `rejects`. It now maps
      `rejects.toThrow` to `assert.rejects` and `resolves.not.toThrow` to `assert.doesNotReject`.

    New tests cover the mark that scopes the message (which errors have it, and that none shows or
    copies it), the browser and worker suites' wait for an `async` describe, and the warning's lines:
    the reason's one line, "and N more", and "after the run was over". Left: a skipped test, or one
    `--bail` never ran, can be the one a rejection is named with; the page's discovery of the tests
    and its run share a window; the reason's cut can split a surrogate pair, and passes a few C1
    controls (a lone DCS, SOS, OSC, PM or APC introducer, or a CSI with no final byte); a program
    calling `runCli` keeps the listener; `docs/test-execution-flow.md` does not cover rejections.
  - **Seventh round:** five reviews, on three models, of what the sixth round changed, found two more
    problems, now fixed:
    - The CLI test of a preload's rejection bound its server to `127.0.0.1`, which Node starts with
      no wait, so it reported the rejection only after the files loaded and the test held on the old
      code too. It now binds to `localhost`, whose lookup is the wait that crashed the CLI.
    - The docs said that a declaration after a longer wait is not run "as in Mocha". Mocha has no such
      cutoff: it misses a late `it` once the root's tests have started, but can still run a late
      `describe` if its run has not yet finished the root's suites. The Mocha guide lists this as a
      difference.

    Also: the CLI tests' launcher no longer inherits an `--unhandled-rejections` mode, which ended it
    at the first rejection a step leaves; the Jest guide's `try`/`catch` example no longer fails a
    promise rejected with `undefined`. Left: on IE10 and older, which have no `__proto__`, an error
    of the AssertionError family may lose the mark on its prototype, so that its message never
    describes its props (read from ts-utils, not run); a run that fails early now leaves its
    listener too; `docs/test-execution-flow.md` names `assert.throwsAsync`, which does not exist.
  - **Eighth round:** five reviews, on three models, of what the seventh round changed, found no
    problem. Six small fixes followed:
    - The advice to install TypeScript puts the command on a line of its own, so that the line
      pastes into any shell, with TypeScript 5 on the next; `compileTypeScript` no longer advises
      `--transpile-only`, which compiles too.
    - An `--unhandled-rejections` mode given to Node is found only as a whole option, so a path
      that holds the name is not taken for one; Node's `--unhandled_rejections` spelling, which
      the check missed, is found too. The CLI tests' launcher removes only the option and its
      value.
    - The docs say Mocha "can" still run a late `describe`, in one wording throughout.
    - A Jest example's comment, and the commit message's account of how a reason is shown, now
      match what they describe.
  - **Ninth round:** five reviews, on three models, of the eighth round's fixes, with every known
    dependant run under TypeScript 4.9.5, 5.2.2, 5.9.3, 6.0.3 and 7.0.2, found one problem, now
    fixed: the whole-option check missed a mode quoted in NODE_OPTIONS, as Windows'
    `set NODE_OPTIONS="--unhandled-rejections=warn"` keeps it, which the substring check had
    found. NODE_OPTIONS is now split as Node splits it: at a space outside double quotes, which are
    dropped, with a backslash escaping the next character inside them. The CLI tests' launcher
    removes a quoted mode too. The dependants' results are the same under each TypeScript up to
    6.0.3, and 7.0.2 is refused with the new advice; where a `--type-check` run stops, under 4.9.5
    (chromacon) or 6.0.3 (TS5107 and 6.0's new `strict` and `types` defaults), the errors are in the
    dependant's own code, and its tests, run transpile-only, give the same results. Left: a mode
    set in Node 22's experimental config file is in neither `execArgv` nor NODE_OPTIONS, so the
    runner tracks the rejections over it.
  - **Tenth round:** five reviews, on three models, of the ninth round's fix found one problem, now
    fixed: Node reads NODE_OPTIONS only up to its first word that is not an option, or is a lone
    `-`, unless that word is the value of the option before it, and ignores the rest. So with
    `foo --unhandled-rejections=warn` the runner left the rejections to a mode Node never took, and
    Node's default ended the run at the first. The check now stops where Node stops, except at a
    word after an option that takes no value (below). Also: new tests cover a backslash outside
    quotes, a quote inside a word, a backslash that ends a quoted value and a flag that is no
    string; the runner reads NODE_OPTIONS once, as it was when the CLI loaded, so a test that
    changes it for a process of its own does not change what a `--watch`
    run checks next; the CLI tests' launcher also removes a mode given as
    `"--unhandled_rejections" "throw"`; the reason's description says it drops ANSI escape
    sequences, not colours. Left: a word after an option that takes no value, as in
    `--enable-source-maps true` or `--inspect 9229`, ends Node's reading, but the runner, which does
    not know which options take one, passes over it as that option's value.
  - **Eleventh round:** four reviews, on three models, with the suites run on Node 18, 20, 22 and 24
    and on Chrome 145, 151, 155 and 158, and every known dependant under each TypeScript major and
    each Node version, found one problem, now fixed: a failure's message depended on the runtime, and
    11 core tests and one runner test that expected Node 22's failed on Node 18 and 20. Every
    failure's message now describes its props (` ::: running ...`) on every runtime (**Messages**,
    below). With that, every suite passes with the same counts on all four Node versions and all four
    Chrome builds (core 2951 on each target, chai 109, runner 1652), and a dependant's failures read
    the same on each Node version, but for Node's own output quoted in some. It costs a failure 0.1 to
    0.7 ms, as its message is now always built, and the core suite 4 to 5% of its run time. Also: the
    NODE_OPTIONS check's doc comment, the tenth round's note and the commit message say where the
    check stops, and name `--inspect 9229` as the likeliest case it gets wrong. Left: these runs were
    on Windows, not on Linux as CI's are; one ts-async test of its idle promise timed out in one of
    five browser runs, and why is not known.
  - **Moving every project to the CLI:** reviews on three models, taking each `@nevware21` project to
    use the CLI in place of mocha and karma, found eight blockers, now fixed, with tests:
    - A fake clock, such as sinon's, failed the test that moved it on, with a timeout.
    - An error nothing catches was lost in the browser and the worker, and ended a node run. It now
      fails the test or hook that is running, or the run when none is.
    - A failed `before` or `after` hook left the run at exit 0 unless `--fail-on-hook` was given. It
      now fails the run unless `--no-fail-on-hook` is.
    - The browser and the worker compiled to ES2018 whatever the tsconfig's `target`.
    - One `require` of a Node module stopped the whole browser or worker run, and a package's
      `browser` field was not read.
    - A page that looped, reloaded, left or crashed hung the run. It now ends, saying why.
    - An `outDir` in the tests' tsconfig gave node coverage of 0%, with no warning.
    - A test in the browser could not replace `process`.

    Also fixed: failures and browser coverage name the lines of the test and source files; a thrown
    `null` or `undefined` fails its test; `--type-check` in the browser no longer fails on
    `@types/node`, nor on any target for `"moduleResolution": "bundler"` or `"nodenext"`,
    `isolatedModules` or `verbatimModuleSyntax`; `loader.require("os")` is left as written. New:
    `--coverage-exclude`, `--coverage-dir`, `--browser-arg` and `--browser-no-activity-timeout`.

    Copies of the projects, moved with the guides and no workarounds, run the same tests with the
    same results as under mocha and karma, on each target: ts-utils (ES5 and ESNext, whose merged
    coverage takes all six runs), ts-async, chromacon and its themes, ts-debug, nw-grunt-plugins and
    ts-build-tools. watchable now loads sinon in the browser; its own code fails six of its 16 tests on
    every target, and has two type errors. Every suite here passes, with the same counts, on Node 18,
    20, 22 and 24 (core 2986, chai 109, runner 1803), and core and chai in the browser and the worker.
    Left: a rejection nothing handles is not named in a browser or worker run; a page that crashes is
    tested with a stand-in for the page only; a frame of TypeScript's own helpers (`__awaiter`) keeps
    its compiled line on node, as under ts-node. Then fixed: `--watch` on node ended when a test file
    threw as it loaded or failed its type-check, where the browser and the worker report it and go on
    watching. It does now too, and watches the helpers the file loads as well. And a syntax error in a
    browser or worker run was reported as `Cannot find module` for tripwire's own module, or with no
    place: a puppeteer run now finds it in the modules the page was served, and every target names its
    line in the file as it was written. The page's `Cannot find module` line, which the terminal
    still printed above that, now stays in the page's log. And the interactive page ran its first run
    while hidden, as one `--browser-launch open` starts behind the terminal is, where a browser runs
    its timers about once a second and a test that waits on a few in a row timed out: on the browser
    target it now waits to be shown, and notes in its log a run it was hidden during. Then `ts-utils`
    moved to 0.21.0: it removes no export, its new `exports` map gives Node, rollup and the browser and
    worker loader the same ES5 files as before, and its stricter types needed no change here. With it,
    `core`'s source calls the `ts-utils` helpers where it called a built-in (102 places in 17 files:
    `strSplit`, `strSubstring`, `arrIndexOf`, `isNumber`, `mathMax` and the like), and an iteration
    callback that stops early returns `STOP_ITERATION` rather than `-1`. `Date.now` in the runner's
    clock stays, as do the three `isError(value) || value instanceof Error` checks, whose two halves
    catch different errors. Then 0.21.1, whose only change here is `arrEvery`'s types: it narrows the
    array only for a type-guard callback, where 0.21.0 made the array `never` when the check failed.
    With that, `arrEvery` replaces the thirteen loops that checked every item by hand: the ordered,
    `startsWith` and `endsWith` member checks, the four object-subset checks in `include`, the suite
    runner's hook-chain and hook-snapshot checks, and the runner page's scope search. Deep equality
    keeps two loops: its walk over array items, as `arrEvery` skips holes and that walk must not, and
    its compare of each key, which runs for every object it visits, where `arrEvery`'s closure and
    call made a passing `_deepEqual` up to 13% slower on Node 22. `arrSome` replaces the loops that
    looked for any item that matched: twenty-two in `core` (the `keys`, `values`, `include` and
    property-descriptor checks, the format manager's own formatters, the suite runner's filter checks
    and the id, instance and name filters' searches) and twelve in the runner (the ignore, grep and
    glob matchers, the TypeScript checks for a file in the program or among an emit's sources, the
    suite filter's search for a runnable test, the page's queued-assertion and scope lookups, and the
    check for an `--unhandled-rejections` mode given to Node). `arrIndexOf` replaces the six that
    compared items with `===`: the seen-symbol lookups in deep equality and the formatter, and the id
    and instance filters' matches. None of them is over an array with holes. What keeps its loop: the
    member checks' search over start positions, the walks over Maps and Sets, which `arrSome` cannot
    take, and the format manager's backward search over part of the values it has visited.
  - **Twelfth round:** six reviews, on three models, of everything since #360 found two problems,
    now fixed with tests:
    - Under `--enable-source-maps`, Node gives a `.ts` file's frames their lines in the file, and
      the runner mapped them again, as if they were the compiled text's: a failure on line 16 was
      shown on line 26, a passing test's. The runner now asks Node whether it maps stacks, with a
      module of its own whose map moves its one line, and leaves a file's frames as they are when it
      does and holds that file's map. Asking is the only sure way: on Node 18 an
      `Error.prepareStackTrace` of a library's own stops Node mapping, and Babel sets one for good
      once it is loaded, as istanbul's instrumenter loads it, while from Node 20 one that wraps
      Node's still gets the frames mapped; and Node keeps maps for `NODE_V8_COVERAGE` without
      mapping. A run on Node 18 that loads Babel and fails names the test file's line with and
      without the flag.
    - The name that `fail()` and `fatal()` add to the message's path, when asked of a chain, was
      added to an assertion's own check of its arguments too: `assert.throws(null)` read
      `running "throws()->fatal()"`, with `operator` `"fatal()"`, where 0.1.8 has
      `running "throws()"`, and so did `keys()` with no keys, `isEmpty()` of a boolean and
      `change()` of a value. A `fail()` or `fatal()` asked for while an assertion runs names that
      assertion alone again, as in 0.1.8. One asked of a chain or a scope still adds its own name,
      and so does one in a function run with `exec()`, which names none.

    Left: `expect(null).fail(1, 2, "m", "==")`'s `operator` is `"fail()"`, as `assert.fail()`'s is
    in both versions, where 0.1.8 gave `"=="` (the operator stays in the props): preferring the
    given operator would also change `assert.operator()`'s from 0.1.8's `"operator()"`.
  - **Thirteenth round:** six more reviews, on three models, with each finding checked on another
    model, found five problems, now fixed with tests that fail without the fix:
    - A test's `beforeEach` and `afterEach` hooks send their events inside the test's own, and the
      runner's trackers of what is running took the end of one for the end of the test: a promise
      rejection in the body of a test in a suite `api` with a `beforeEach` was
      `(reported after a hook of api)` (`after the hook "name" of api` for a named one), and a page
      that stopped there could not name the test. Both trackers now take the test as running again
      once its hook ends (`watchRunning()`, in `shared/suiteNames.ts`). Their tests made up the
      hooks' events without the test, which core gives; they now also run a core runner, to have
      its own.
    - Given the error's message, `parseStack` took a Firefox or Safari stack whose first frame
      starts as the message does (`"custom"`, and `customError@...`) for a V8 header, and lost
      every frame. A header is now one only where all of the message ends its first line, which
      also names `TimeoutError: Timeout` a `TimeoutError`, where it was `<unknown>`.
    - Two tests could not fail. `loadedFiles`' check that it adds no frame to what a file throws
      counted the stack's lines, which V8 cuts at ten: it now compares the frames that load the
      file, all of them. `runnerErrors`' check that a runner's error describes no assertion's props
      built its errors outside any assertion, where nothing is described: it now builds them inside.
    - The helper of the new tests of Node's own mapping turned it off after each test, rather than
      leaving it as it was, as a run under `--enable-source-maps` has it for every test after.

    Not a problem, though reported: an error nothing catches that comes once the summary is read,
    as the run's server stops, would be kept where nothing reads it. None can come there, as
    nothing between the read and the run's end waits on the event loop: the server destroys its
    connections as it stops, so Node closes it on the next tick, before even an immediate runs.
    Measured on Node 18 to 24 with a connection open, and on Node 22 with idle, keep-alive,
    in-flight, half-closed and upgraded ones. A promise rejection there is reported, as one after
    the run is, since the summary is read once the rejection tracker has finished.

- **0.1.8's failure messages and chain own properties restored** -- 2026-12-06, with the review
  follow-ups below.
  - **Messages:** a failure's message describes its props (` ::: running "equal()" with ("a") and
    props: {...}`) on every runtime, whoever reads it and when, with the text 0.1.8 gives on Node 18
    and 20. `_setMessage` settles it as the error is built, from the scope active then, as #354 did.
    0.1.8 decided when the message was first read: V8 reads it up to Node 20 while core replaces the
    error's stack, and later versions do not, so on Node 22 and later, and in current Chrome, most
    failures lost it. An error built outside any assertion has its own wording alone, and so does the
    first line of `stack`. Listeners, the reporters and the runner page all get the full message, which
    the page shows above the same details folded. `rejects()` and `doesNotReject()` evaluate each
    outcome inside the assertion's scope, so a rejection is examined as `throws()` examines a
    throw, whichever kind of promise delivers it.
  - **Chains:** every step after `expect(x)` owns its operations again, as in 0.1.8; `expect(x)`
    owns none, and `fail`, `fatal` and Object's own names stay inherited. This supersedes E5's first
    bullet (op instances no longer owning their functions after 87b375f), which is removed. The
    getters stay shared on the prototype; each instance defines them from descriptors cached on it.
  - **Runner page:** Details are written from the error's props by `getAssertionDetail`, reading
    property descriptors only (a getter of the test's own reads `[Getter]`, and no `toString` runs)
    and capped like the values, instead of being split from the message at ` ::: `.
  - **`rejects()` wording:** a `rejects()` or `doesNotReject()` failure names the promise or the
    function it was given, not an internal `thrower`, and describes a rejection: `expected
    [Function:load] to reject with an error of type TypeError() but it rejected with
    [Error:"boom"]`, and `not expected ...` when negated, as every negated assertion reads. A message
    after a string or RegExp criterion is used instead of being dropped. The arguments are read by
    `_readCriteria` and the error examined by `_evalCaught`, both shared with `throws()`.
  - **`throws()` message:** `throws(fn, /x/, "msg")` failed with `/x/`, as in 0.1.8; it now fails
    with `msg` (`not msg` negated), and so do `doesNotThrow()` and `to.throw(/x/, "msg")` (CHANGELIST
    Bug Fixes). That is the only change to a 0.1.8 message: `throws(fn, null, "msg")` still uses
    `msg` as both the message and the text the error must contain, which a test pins.
  - **Missing message:** a thrown `null` or `undefined` checked for a message string threw a
    `TypeError` from `indexOf`, as in 0.1.8, and `rejects(Promise.reject(), "x")` would have too;
    it now fails as an assertion (`... with a message containing "x" but it was null`), and the
    negations pass (CHANGELIST Bug Fixes). A RegExp is still tested against the value as before.
  - **CHANGELIST:** Breaking Changes holds one entry, `@nevware21/tripwire-chai` loaded as a script
    (C3 below records the section's earlier removal).
  - **Verified:** messages identical to 0.1.8's character for character, and no chain step lost a
    0.1.8 name; `rush build` passes; core node 2948/0 (2 skipped), browser 2948/0, worker 2948/0;
    chai 109/0 on each target; runner 1620/0 (2 skipped). Chain steps cost about 20 µs more per
    assertion than without own properties (still a quarter of 0.1.8's), and the core suite's run
    time on node, browser and worker is within noise of the commit before.

- **Interactive page: tests, docs and three fixes** -- 2026-10-20, uncommitted.
  - **Docs:** `docs/test-runner.md` "The interactive page" (every control, run-again rows, URL-hash
    scope, keyboard); Karma guide maps the controls onto Karma concepts; `llms.txt` updated.
  - **Puppeteer suite:** `interactivePage.test.ts` + `test/fixtures/interactive/` -- 18 scenarios on
    browser and worker (start-up states via a MutationObserver trace, Scope picker, full/scoped runs,
    hash restore on reload, run-again + All tests, Failed only, the ARIA menu by keyboard, Clear
    Results/Logs, Target switch keeping the hash, Auto-reload, Finish ending the CLI with exit 1 and
    the expected summary); `this.skip()` when Chrome is unavailable (verified).
  - **Unit tests:** 134 across nine page modules via a stub `document` loader (`urlState`,
    `filtering`, `state`, `autocomplete`, `logging`, `utils`, `selection`, `ui-control`,
    `assertions`).
  - **Fixes the tests exposed:** assertions stopped rendering after Clear Results raced a pending
    frame (`ui-rendering.ts`: flag released on the empty-queue early return and in `clearResults`;
    regression test); a failing test rendered its assertion twice (`test-execution.ts`: queued
    assertions now count before adding the synthetic row; the page test asserts exactly one row);
    the Scope combobox's `aria-expanded` now follows the list (`autocomplete.ts`).
  - **Verified:** runner suite green including the puppeteer scenarios; runner rebuilt into
    `core/bin`; core browser/worker suites re-run on the rebuilt client bundle.

- **Third pass (and/or, runner, benchmark recording, new docs)** -- 2026-10-19, uncommitted. Three
  read-only audits; every finding verified before fixing.
  - **`or()` (two confirmed defects):** a clause returning a promise was treated as passed and its
    rejection left unhandled -- now an `AssertionFatal` (`or() clauses must be synchronous`), with the
    promise's rejection absorbed first; and a failing clause reached assertion listeners and, under a
    Continue listener, was deferred onto the running test, so a *satisfied* `or` failed the test and
    every clause inflated failure counts -- clause scopes now carry an `eval` override that fails
    without notifying, so only the combined verdict is evaluated through the real context. Also:
    `AssertionFailure` subclasses are recoverable (`instanceof`, with the `name` check kept for a
    second library copy), and the message reads correctly under `not` (`(failures: [...])`).
    New `expect.or.listener.test.ts`: promise clause, `not` wording, and two nested-runner tests with
    a Continue listener (passes once / fails once, one notification each).
  - **Benchmark records carried the branch name** (`nev21/testSuite`, a GitHub handle) despite the
    "no user names" claim -- removed from records, index and the history table; the two seeded
    records migrated and renamed to the new seconds-based name
    (`<date>T<hhmmss>-<commit>[-coverage].json`, so two recordings a minute apart cannot
    overwrite). The path regex no longer rejects a branch such as `feature/home/page` and now catches
    forward-slash drive paths, UNC and `file://`. `runBenchmark` reports a failure inside the
    success path (`.then().catch()`).
  - **History page:** the `prefers-color-scheme: light` override would have put dark text on the
    dark-only hacker theme -- removed.
  - **Watch loop:** `_checkTypeCheckScope` under `--strict-type-check` now sits inside the same
    guard as the build, so an out-of-project file is reported and watched rather than ending the
    session.
  - **Docs:** Jest guide `toHaveProperty(name, value)` rows no longer claim deep equality (they
    point at `.that.deep.equal(v)` / `assert.deepNestedProperty`), the extra-timeout-argument rows
    say "ignored at runtime" rather than "not accepted", and the zero-match message lists the three
    real messages; `core/README.md` Quick Start's `to.be.a.string;` (asserted nothing) is
    `.string()`; "every flag has a config field" qualified (`--fgrep`); node coverage wording names
    `tripwire coverage-report`; `performance.md`'s `results/` link points at `index.json` (Pages
    has no directory listing); CHANGELIST no longer claims *every* `*Func`/`*Op` is exported
    (`oneOfFunc`, the keys funcs, `isOp`, `toOp`, `nestedOp`, `noopOp` are not); link checker
    ignores `_`-prefixed paths Jekyll never publishes.
  - **Verified clean by the audits:** the `_handleResult` root fix (nothing depended on the old
    wrapper; `assert.*` now really returns an instance; all modifiers persist; no hot-path cost),
    ES5 output, bundle freshness, `and`/`at` collisions, cache prune/touch races, manifest
    re-record, watch rebuild after a failed `prepare`, every history-page field name, kramdown
    handling of the embedded script, XSS (textContent only).

- **G12, plus `and` and `or`** -- 2026-10-16, uncommitted.
  - **Root fix (G12):** `_createResultAdapter` now sets `scope.that = scope.newInst()` before
    invoking a scope function, so every `return this.that` (all built-ins, all docs examples, custom
    instance functions) yields a real instance and the chain continues:
    `expect(5).is.number().is.above(1)` and `expect(x).myFn().to.equal(x)` both work. The chain's
    context is kept, so a `not` before the call still applies after it (Chai semantics); two `not`s
    compose as a double negation, as before.
  - **`and`:** a decorative word on `IAssertInst` (`noopOp`, `and: this`, `@since 0.2.0`), so
    `expect(5).is.number().and.is.above(1)` reads as two assertions on one value. Same shape as the
    existing `and` on a `property(...)` result, which also continues on the object (`that`/`value`
    switch to the property) -- the docs row that implied otherwise is corrected.
  - **`or(...clauses)`:** `orFunc` in `core/src/assert/funcs/or.ts`, registered on `IAssertInst` and
    exported. Each clause runs on a fresh *root* scope (`createAssertScope(createContext(value, ..., opts))`)
    rather than a child, because a child context proxies `eval` through its parent and would apply
    an outer `not` to every clause and then again to the combined result. Catches only
    `AssertionFailure` by `name` -- `AssertionFatal` inherits from it and must propagate, as must
    ordinary errors. Stops at the first passing clause; when all fail the message lists every reason;
    `not.or(...)` passes only when every clause fails; the chain's config is carried into clauses.
  - **Tests:** `core/test/src/assert/expect.and.or.test.ts`, 17 tests across the three behaviours,
    including the fatal / plain-error propagation and the clean-clause guarantee.
  - **Docs:** `IAssertInst` jsdoc for both; CHANGELIST New Features bullets and a Bug Fixes bullet for
    the root cause; expression-adapter chain table rows; a Chai-guide row for `.and`.
  - **Verified:** `rush build` and `rush test` pass on all six projects (browser and worker included,
    with `PUPPETEER_EXECUTABLE_PATH` pointed at system Chrome); core node 2734/0 (2 skipped,
    pre-existing), runner 637/0.

- **C1, C3, E1-E4, G11** -- 2026-10-16, uncommitted.
  - **C1:** CHANGELIST gains sub-bullets under the CLI entry for the compile cache (`--emit-cache`,
    status line, eviction), `--type-check-scope`, `--isolated-transpile`, `--incremental`,
    `--graph-thread`, the browser warm-up and `ICompileProvider.registerHook(options)` /
    `ICompileHookOptions`, plus a new "Documentation" section for the Karma guide, AGENTS.md /
    CLAUDE.md and the removal of `docs/performance-improvements.md`. The ES5 restoration and the
    perf commit were left out as asked.
  - **C3:** the "Breaking Changes" section is gone (it returned on 2026-12-06 with one entry, for
    `@nevware21/tripwire-chai` loaded as a script: see that date above);
    `@nevware21/tripwire-globals` is described under "New Packages" with both configuration
    snippets. The "Internal & Tooling" entry now speaks from 0.1.8's point of view (`nyc ts-mocha` /
    `karma start` scripts replaced by the runner) and no longer names the never-published `*x`
    scripts, `benchmarkTests.js` or `time-npm-script.js`.
  - **E1:** the orphaned doc block sits on `setGraphTypeCheck`; `_createIncrementalChecker`'s
    doc says *not* `noEmit`; `_createCheckedProgram`'s says incremental is off by default;
    `compileTypeScript` is documented as the `ICompileProvider.compile` contract entry the CLI no
    longer calls (it cannot be deleted: `provider.ts` wires it into the published interface).
  - **E2:** `readEmitCache` touches an entry's mtime on every hit, and `pruneEmitCache` removes
    entries not read for seven days, at most once a day per cache directory (stamp file), called from
    `registerTypeScriptHook`. Age rather than manifest reachability, because isolated and
    whole-program entries from several projects share one directory and only whole-program ones have
    a manifest. Four tests in `cacheStore.test.ts`; documented in `test-runner.md`,
    `ITripwireConfig.emitCache` and CHANGELIST.
  - **E3:** `_emitWithProgram` re-records the manifest when the extra-root program used a file the
    recorded manifest does not list (`_hasUnrecordedFiles`: one set lookup per source file, so a
    program that merely re-parsed the recorded set costs nothing), keeping the recorded check status.
    Verified with a scratch project: a `const enum` in an out-of-project import went 10 -> 20 and
    the next run reported `rebuilt -- helper.ts changed` and printed 20; before, it was served stale.
  - **E4:** the config file's `typeCheckScope` is lower-cased and validated exactly as the flag is;
    `"Run"` is accepted, `"everything"` is an error naming the value and the config. Two tests.
  - **G11:** `_runOp` only treats a trailing function as "call it with the adapter's arguments" when
    the step was written without parentheses (`args === null`); an explicitly-called step is never
    invoked twice. The docs' `return this.that` convention stands (every built-in does the same) and
    the "Instance Custom Assertions" section now says what each return value means. Two tests pin
    both behaviours. The probe that found this also found G12.
  - **Verified:** core rebuilt, core node 2717/0 (2 skipped, pre-existing); runner rebuilt into
    `core/bin`, runner 637/0. Note for anyone re-running: `--timeout` must not be passed to the
    core suite -- `timeout.test.ts` asserts the 2000ms default.

- **G1-G10** (documented but not implemented) -- 2026-10-09, uncommitted.
  - **G1:** `assert.notDeepStrictEqual` / `notDeepStrictEquals` added to core
    (`createNotAdapter(deepStrictEqualsFunc)`, declared in `IAssertClass.ts`, `@since 0.2.0`);
    three tests in `assert.equals.test.ts`. The node-assert guide now lists `match` as identical,
    `doesNotMatch` -> `notMatch`, and its troubleshooting sample no longer uses `assert.rejects`.
  - **G2:** `at` added to the `is`/`be` op as a decorative chain word (`noopOp`, like `a`/`an`),
    so `expect(x).to.be.at.least(n)` works as the Chai guide shows; test in `expect.to.test.ts`.
  - **G3:** the browser/worker `--watch` loop now calls `_setGraphTypeCheck` once and
    `_checkTypeCheckScope` per iteration, and builds the graph eagerly through a new
    `IBrowserRunnerSession.prepare(target)` before visiting the page, so a compile/type error is
    printed and the loop keeps watching (served lazily it was a bare HTTP 500 and a hung run).
    Verified with Chrome against a scratch project: `TS2322` reported, "Watching 1 file(s)",
    file fixed mid-run, `1 passing`.
  - **G4:** `_parseStepArg` excludes `NaN` (`{text}` is a literal), `_runOp` tests
    `arg.idx !== undefined` (`{0}` is index zero); three tests replace the file's "requires
    careful handling" note. `docs/expression-adapter.md` rewritten to the real forms (`{N}`,
    `{text}`, bare token = context lookup), real chain structure, `is.*`/`has.all.keys` steps,
    real error format, `$deep` workaround removed.
  - **G5:** `core/src/suite/README.md` uses `createTestRunner`/`ITestRunner`, the real type names
    (`TestFn`, `HookFn`, `IDoneFn`, `ISuiteDefinitionFn`, ...), `skip` not `skipped`, status/error
    on `ITestResult`, and "skipped" after a failed `before`.
  - **G6:** `docs/test-runner.md` and the Mocha guide document the append rule for list-valued
    flags (`--reporter` the exception), array concatenation across config levels, last-name-wins
    within a directory, the real home-directory candidates, the walk to the filesystem root, and
    that `--fgrep` has no config field.
  - **G7:** `this.currentTest` marked as a different shape with its fields listed; the
    preload-before-globals mechanism scoped to node; browser/worker `--require` documented as
    file paths only (table rows, config row, JSON note).
  - **G8:** `manual` mode lazy build, `--source-maps` + `--coverage`, `coverage-report` ignoring
    unknown options, `common/temp` skip (also CHANGELIST), `--`, `--flag=value`, no-args/`help`
    behaviour, Karma `logLevel` -> `--verbose` (HTTP log only).
  - **G9:** shim README drops `sizeOf`; core README says headless Chrome; `change-assertions.md`
    lists `notChangesBy`/`notIncreasesBy`/`notDecreasesBy`.
  - **G10:** CHANGELIST "New core exports" bullet grouping the new public API; bullets also added
    for `notDeepStrictEqual`, `at`, the adapter fix and the watch type-check fix.
  - **Verified:** core rebuilt, core node 2715/0 (2 skipped, pre-existing); runner rebuilt into
    `core/bin`, runner 631/0 (two runs at the default 2s timeout each had one *different* test
    time out at ~3s while other work ran on the machine; clean with `--timeout 10000`). Both
    migration JSON blocks still parse; the DOC-HELPDRIFT and Karma drift tests pass.

- **Second-pass doc fixes** -- 2026-10-09, uncommitted. The Karma guide's §7 claimed browser runs
  reuse the compile cache (a gap in the D3 fix); it now says browser/worker compile every run.
  CLAUDE.md and AGENTS.md claimed all four migration guides end in a JSON block and that `--help` is
  "generated from the same source" as `docs/test-runner.md`; both now say only the Mocha and Karma
  guides carry a block, and that help is maintained alongside the doc with a one-way drift test.

- **D1-D4, D6-D8** (documentation accuracy) -- 2026-09-14, uncommitted.
  - **D1:** the Karma guide maps `listenAddress`/`hostname` to `--bind-address <address>`, and
    `port` to nothing, since a free port is chosen. The JSON block has `"port": null` and all seven
    config file names.
  - **D2:** `--help` gains `--bind-address` and `-p -s -t -g -f -b`. A new DOC-HELPDRIFT test in
    `docDrift.test.ts` fails if a flag named in a `docs/test-runner.md` CLI table row is missing
    from `_printUsage`.
  - **D3:** documented rather than implemented. "Node target only" now appears on the four flags in
    `--help`, both `test-runner.md` tables, the compile-caching and narrowing sections, the
    `ITripwireConfig` comments and the Mocha guide's `compileCache` JSON.
  - **D4:** a new `"isolated"` state in `ICompileCacheStatus`, printed as
    `Compile cache: isolated -- each file is compiled on its own, and reused while its text is unchanged`.
    Per-file counts are not possible because the line prints before any file is required.
  - **D6:** `core/README.md` has a "Running Tests" section linking the runner guide and the globals
    package.
  - **D7:** `--no-emit-cache` help and `test-runner.md` now say `--incremental` state is still kept.
  - **D8:** `copilot-instructions.md` gives Node 18-24, all seven package.json files plus the five
    exact pins, and all five README range files. `jekyll-gh-pages.yml` pins Node 22.
  - **Verified:** runner rebuilt into `core/bin`, runner suite 631/0, `--help` output checked, and
    two consecutive `--isolated-transpile` runs both print the `isolated` line.

- **B2, B4** (`@since` tags on `FormatResult` and `ITripwireConfig`) -- dismissed 2026-09-12: the
  existing tagging is expected. Nothing to change.
- **A1** (CLI bundle had no shebang) -- 2026-09-10, uncommitted on `nev21/testSuite`. The CLI
  bundle's uglify preamble is now `#!/usr/bin/env node` plus the banner, so the source map
  accounts for both lines; `binGuard.test.ts` gained a BIN-SHEBANG group asserting the shebang is
  the first bytes (bare LF, no BOM), that the browser/worker bundles carry none, and that neither
  preamble line is mapped. Verified: `./bin/tripwire.js --help` runs from a POSIX shell.
- **A2** (`new Map` in `core/src/suite/runner.ts`, present in the ES5 bundle) -- dismissed
  2026-09-10: the runner using `Map` is accepted; `createTestRunner()` requires a `Map`-capable
  engine. Nothing to change.
- **A3** (same-named sibling suites from separate `useSuite()` calls shared an id, so the hook-chain
  cache ran the wrong `beforeEach`) -- 2026-09-10, uncommitted on `nev21/testSuite`. Fixed at the
  source of the ids rather than in the runner: `_generateId` no longer keeps an occurrence table,
  and `useSuite()` / `createSuite()` no longer swap generator state. The occurrence index is now
  counted from the parent's actual children (`_childOccurrence`), so an id is a pure function of
  (parent id, description, index among same-named siblings) and the same tree shape always yields
  the same ids. Tests: pure-function contract in `idGenerator.test.ts`, tree-level guarantees in
  `idGeneration.test.ts`, and the hook-order repro in `runner.test.ts`. Core node suite 2695/0,
  runner suite 574/0.
- **Interactive selection ran every suite's hooks** (not in the original review; reported 2026-09-10,
  fixed the same day, uncommitted). The shared `--grep` and suite/test-selection filters only
  implemented `canRunTest`, so the runner still entered every suite, ran its `before`/`after` hooks
  and emitted its events; only the `it` bodies were skipped, which made a selection look ignored.
  `_pruneEmptySuites` in `shared/filters.ts` now derives `canRunSuite` from `canRunTest` (root never
  pruned; Mocha parity). Seven tests in `filters.test.ts`; CHANGELIST bullet added. Verified with
  puppeteer against the browser and worker UIs: only the selected suite renders.
  Follow-up the same day: a selected suite matched by exact title, so one whose tests all sit in
  nested `describe`s ran nothing; `isSuiteOrDescendant` now includes nested suites. Runner suite
  584/0.
- **One Scope picker** (not a review finding; requested 2026-09-11, uncommitted). The interactive
  page`s separate Suite and Test boxes are now a single searchable Scope box listing every suite
  and test together, each row badged with its kind. The model behind it is
  `src/shared/scopeOptions.ts`, pure and node-testable, with `ux/browser/ui/selection.ts` reduced
  to the part that touches the input. 25 tests in `scopeOptions.test.ts`; CHANGELIST bullet added.
  Verified with puppeteer on the browser and worker targets: 15 UI checks, runner suite 609/0,
  core node 2695/0.
- **One row of controls, an actions menu and a Target switch** (not review findings; requested
  2026-09-11, uncommitted). Reload Tests, Clear Results, Clear Logs and Finish & Stop Server moved
  into a `...` menu built to the WAI-ARIA menu button pattern (`ux/browser/ui/menu.ts`), so the
  controls are a single row. A Target picker (`ux/browser/ui/target.ts`) switches the page between
  the browser and worker targets, carrying the scope in the URL hash; both targets are served by
  one session, so it is a navigation rather than a CLI restart. 19 unit tests for the two pure
  helpers; verified with puppeteer from both targets, 25 UI checks each. Runner suite 628/0, core
  node 2695/0.
- **No visible way back from a scoped run** (not a review finding; reported 2026-09-12,
  uncommitted). Clicking a result's "run again" button scopes the run to one test, and the only
  ways out were the dropdown's "All tests" row or selecting the box's text and deleting it. An
  "All tests" button now sits beside the Scope box, disabled when there is nothing to clear.
  Clears without running, and moves focus to Run since it disables itself. Verified with puppeteer
  on both targets, 11 checks each, walking the exact scenario: rerun one test, reset, run
  everything again.
- **Live results view made browser-target tests fail** (not a review finding; reported 2026-09-11,
  uncommitted). `applyFailedOnlyFilter` ran a full sweep of every test and suite node on every
  status change, and each node added forced a layout by reading the results list's scroll
  position -- both quadratic. On core's own suite the main thread blocked for seconds, delaying
  the timers tests wait on: "should execute async hooks in correct order" took 2184-2763ms against
  a 2000ms budget and failed. Now incremental per test, and one scroll read/write per lifecycle
  batch. Same test: 405-456ms, passing; slowest test in the run 5865ms -> 833ms; worst 5ms-timer
  delay during a run seconds -> ~100ms. Verified: core browser 2694/0, worker 2694/0, node 2695/0,
  runner 628/0, plus 6 puppeteer checks that the Failed-only filter still behaves.
- **A4** (`this.timeout(0)` failed an async test instantly) -- 2026-09-11, uncommitted. `_armTimeout`
  now treats a non-positive budget as "no limit" rather than clamping it to a 0ms timer, matching the
  synchronous path and Mocha, and `this.timeout(0)` set part-way through an already-timed function
  cancels the armed timer instead of restarting it at zero. Five tests in `timeout.test.ts`; docs
  updated in `test-execution-flow.md` and both `timeout` rows of `test-runner.md`.
- **A5** (`withHost(cb)` passed `null`) -- 2026-09-11, uncommitted. `useHost` passes `theHost`, the
  host it actually installs, rather than echoing its `host` argument back. New
  `core/test/src/internal/configHost.test.ts`, six tests covering both entry points.
- **A6** (a never-settling promise hung `run()`) -- 2026-09-11, uncommitted. The promise path no
  longer returns the derived promise; both asynchronous paths now return the same completion promise,
  which `_complete` resolves from whichever of the settlement or the timer arrives first, discarding
  the loser. Two tests in `timeout.test.ts`.
- **A7** (emit-cache key omitted the file path) -- 2026-09-11, uncommitted. `emitCacheKey` takes the
  normalized file name as its first argument and both call sites pass it; the doc comment now
  explains that the emit is not a pure function of the source text because the forced inline map
  names the file. Four tests in `cacheStore.test.ts`; verified the cache still reports `rebuilt`
  then `reused` across consecutive runs.
- **A8** (`--graph-thread` unhandled rejection on a failed browser launch) -- 2026-09-11,
  uncommitted. The warm-up promise gets a rejection handler as soon as it is created, so the later
  `await` still reports the error the normal way and an abandoned launch no longer kills the
  process. Verified: `PUPPETEER_EXECUTABLE_PATH` pointed at a path with no Chrome prints
  `Error: Tried to find the browser at the configured path ...` and exits 1.

  Verification for A4-A8 together: core node 2708/0, browser 2707/0, worker 2707/0, runner 630/0.
  The A4 and A6 tests were each confirmed to fail with only their own fix reverted -- A4 with
  "timeout(0) disables the limit, it does not expire instantly", A6 by hanging until the outer 2s
  budget expired.

- **D5** (`docs/test-execution-flow.md` timeout claims) -- 2026-09-11, uncommitted, closed out with
  A4 and A6 since both required edits to the same passages. All four "5000ms" defaults now say
  2000ms, the async/await and "handler created before execution to prevent hangs" claims are
  replaced by what the code actually does (armed once the function is known to be asynchronous;
  first of settlement or timer decides, loser discarded), and `timeout(0)` and the synchronous
  overrun check are both documented.

  Note: when puppeteer in `common/temp` is updated its expected Chrome build is often missing from the
  cache and browser/worker runs fail with `Could not find Chrome (ver. X)`. Fix it with
  `node common/temp/node_modules/puppeteer/install.mjs` (done 2026-10-18 for 155.0.8059.79). Do not
  point `PUPPETEER_EXECUTABLE_PATH` at a system Chrome: the test and benchmark runs that did so had to
  be repeated on puppeteer's own browser.
