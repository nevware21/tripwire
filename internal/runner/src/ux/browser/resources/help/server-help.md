# Tripwire server help

This is the HTTP server tripwire starts for a run. On the **browser** and **worker** targets it
serves the interactive runner page, the compiled test modules, and the APIs the page reports its
results through. On the **node** target it is a background server the tests may call, started
unless the run passes `--no-server`.

It lives as long as the run does: **Finish & Stop Server**, in the runner page's **⋮** menu, sends
the last run's result to the CLI and stops it, as does Ctrl+C in the terminal.

## Pages

| Path | What it is |
|---|---|
| [`/`](/) | The server root: the files under the server root, with links to the runner pages and this help. |
| [`/__tripwire__/browser`](/__tripwire__/browser) | The interactive runner page for the browser target. Its tests run in a frame inside the page. |
| [`/__tripwire__/worker`](/__tripwire__/worker) | The same page for the worker target. Its tests run in a web worker. |
| `/__tripwire__/help` | This page. |
| [`/status`](/status) | Examples of the status endpoint (see [Testing endpoints](#testing-endpoints)). |

The runner pages are there on the browser and worker targets only. Switching the page's **Target**
moves between the two, keeping the current scope. Opened with `?hold=1` (as
[`/__tripwire__/browser?hold=1`](/__tripwire__/browser?hold=1)), a runner page starts no run by
itself until **Run** is chosen.

## Files

Any other path is a file or folder under the **server root**: the folder the run started in, or
`--server-root <path>`.

- A folder shows a listing, with a link to each file and folder in it.
- A file is served as it is on disk, with a content type from its extension.
- A path that leads outside the server root -- `..`, or an encoded `%2e%2e` -- is refused with 403.
- The test modules a run compiles are served at their own paths in the project, as JavaScript
  with a source map, so the browser's developer tools show the original TypeScript. The `.ts` file
  itself stays there for the developer tools to fetch.
- The server's own paths come first: a folder called `api`, `status`, `.well-known` or
  `__tripwire__` at the server root is not served.

## APIs

What the runner page and its tests talk to the CLI through. All but `/api/status` are there on the
browser and worker targets only.

| Path | Method | What it does |
|---|---|---|
| `/api/status` | GET | Answers `{"status":"running"}`: the server is up. |
| `/api/payload`, `/api/payload-browser`, `/api/payload-worker` | GET | The run's test modules and settings for a target, as the page loads them. |
| `/api/worker-script` | GET | The script the worker target's worker runs. |
| `/api/log` | POST | Lines of the page's log, which the CLI prints. |
| `/api/result` | POST | A run's result. Finish sends it; the CLI prints its report and exits with that run's code. |
| `/api/ui-settings` | GET, POST | The project's Appearance choices: GET the ones in effect, POST one to keep for the next runs. |
| `/__tripwire__/check-fresh?target=browser` | GET | The number of the target's module build, which **Auto-reload** asks for to see that a test file changed on disk. |

## Testing endpoints

- `/status/<code>` answers with that HTTP status, and its reason phrase as the body:
  [`/status/404`](/status/404). Given several, one is picked at random for each request --
  [`/status/500,503`](/status/500,503) -- for testing retries and error handling. A code that is
  not one answers 400.
- `/.well-known/appspecific/com.chrome.devtools.json` answers `{}`, for Chrome's developer tools.

## Runtime assets

| Path | What it is |
|---|---|
| `/__tripwire__/runner-client.js`, `/__tripwire__/runner-worker.js` | The runner page's own scripts, each with a `.map`. |
| `/__tripwire__/bundle-browser.js`, `/__tripwire__/bundle-worker.js` | A target's test modules as one bundle (`--bundle`, the default). With `--no-bundle`, each module is a request of its own. |
| `/__tripwire__/test-frame?target=browser` | The frame the tests run in. |
| `/favicon.ico` | The page's icon. |

## Headers

- Every response is sent with `Cache-Control: no-store`, so a reload never shows an earlier run's
  file, and `Cross-Origin-Resource-Policy: same-origin`.
- The runner pages and the test frame are also sent with `Cross-Origin-Opener-Policy: same-origin`.

## Security

- The server binds to `127.0.0.1` by default, so only this machine can reach it.
  `--bind-address 0.0.0.0`, or one interface's address, opens it to the network -- and with it
  every file under the server root. Do that only on a network you trust.
- The server answers only a request sent to one of this machine's own names: loopback, an IP
  address, `--bind-address`, its host name, that name with a local network's suffix (`.local`,
  `.lan`) or in a domain the machine is in. Any other is refused with 403, as it could come from
  another site's page that has pointed its own name at this machine to read what the server serves.
  A page reached through a tunnel, a port forwarder or a container's service name does not load:
  name it with `--allowed-host`.
- A POST -- a run's result, its log lines, an Appearance choice -- must also be JSON, which no
  other site's page can send without first asking this server (which never agrees), and one that
  says which page sent it (an `Origin`) must come from a page this server served -- one reached by
  the name the POST was sent to, or by a name `--allowed-host` allows; any other is refused with
  415 or 403, so no other site's page can report a run's results. A client that is no browser
  (`curl`) can post, as it can to any local server.
- The runner's page and its test frame hear each other alone, on the page's origin: no other
  site's page that frames either can start or stop a run through it, or read the results. The
  runner's page still starts its own run as it opens, framed or not, and still runs inside a frame,
  such as an IDE's browser.
- On the browser and worker targets, `--verbose` prints each request the server answers, with its
  status.

## Options

| Option | What it changes |
|---|---|
| `--server-root <path>` | The folder served at `/`. Default: the folder the run started in. |
| `--bind-address <address>` | The interface the server listens on. Default: `127.0.0.1`. |
| `--allowed-host <name>` | Another name the server answers to, for the runner page to be reached by it. `.example.com` allows that domain and every name in it. |
| `--no-server` / `--server` | Whether the node target starts the server. The browser and worker targets always need it. |
| `--bundle` / `--no-bundle` | Whether the test modules are served as one bundle. |
| `--browser-launch <mode>` | How the runner page is opened: `puppeteer` (a headless browser, the default), `open` (your browser), or `manual` (the URL is printed for you to open). |
| `--verbose` | On the browser and worker targets, prints each request and its status. |

Every option, and the config file fields that set them, are in the
[test runner guide](https://github.com/nevware21/tripwire/blob/main/docs/test-runner.md).
