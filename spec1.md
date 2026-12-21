# ui, build 1: the web console

Status: built, 2026-12-20. Cuts are in [`CUT1.md`](CUT1.md). Screenshots are in [`docs/`](docs/).

The console shows one installation, explains it, and lets people act on it. It is a program of its own, `kermanich-ui`. It uses the same protocol on `/run/kermanich/client.sock` as the command line, so it can do nothing that the command line cannot. The one exception is the commit to Git, which the core never does.

## 1. Questions first

Argo CD starts with a grid of applications and kubectl starts with lists. A person starts with a question. Each page answers one:

| Question | Page | In front |
|---|---|---|
| Is everything fine? | Overview | one sentence. Below it, first what waits for a person, then what is broken with its cause and the next step |
| Why does this not work? | page of the object | the chain of causes down to the last output of the copy that died |
| What changed, and who did it? | Activity, Changes | people and commits. Single steps of programs only on request |
| What will my change do? | Change files | the plan of exactly these bytes, before they are committed |
| What do I have to decide? | Decide | the exact loss in the words of the core |
| What does it need? | Machine, page of the object | CPU, memory and disk of the last hour |

What kermanich knows and Argo CD does not know is therefore in front: causes, certainty and loss for each line of a plan, operations that wait, questions, and targets that left Git without losing their objects.

- **The browser holds a picture of the whole installation.** It gets all objects once in short form, and then only changes. Lists, filters and counts need no request. Whatever a person decides on is read again from the core.
- **Old is not the same as gone.** If the core stops, the picture stays, marked with its age, and an action answers that the core cannot be reached. Missing numbers are "unknown", never 0.
- **Only what works is shown.** An operation that the core or the engine does not offer has no button.
- **Same words as the command line.** An error shows the text and the next step of the core, unchanged.
- **Colour never stands alone.** Each state has a shape and a word too: ● ready, ◐ in progress, ■ broken, ▲ waits for you, ○ detached.

## 2. Git stays the truth

The console writes **commits**, never state. The request `Apply` does not exist in it.

1. The edit is a draft in the browser. A field of the form changes one value in the YAML text and leaves comments and formatting alone. If a package has the value, the person chooses between the package, which all its targets share, and an override in this target. Every target that uses the file is named.
2. The core makes a plan of exactly these files, on the newest commit. The page shows the diff and the plan together.
3. The commit carries the base and the plan that were shown. If the branch has moved or the plan is another one, nothing is committed and the person looks again. There is no force push and no silent merge. If both sides changed the same file, both versions are shown.
4. The page follows the commit until it is applied and settled, held with file and line, or waiting for a decision.

**Where the commit goes.** The default is a **new branch**: a review then takes place where the team already does it. `direct: true` for a repository also offers the branch that is applied, and selects it. That suits a single administrator and test targets. In both cases the Git server decides: if its branch protection refuses the push, the console shows the server's words.

**Who it is from.** The author is the person, with name and address from `people` in `ui.yaml`. The committer is `kermanich console`. A login without an entry commits as `<login>@<installation>.invalid`, an address that can belong to nobody. The author line of a commit is a claim, as always in Git. What can be trusted is the credential that the push used, which belongs to the console, and the audit log of the core. *Signed commits* were considered: a signature by the console would prove only that the console wrote the commit, and a signature by the person needs the person's key, which must not be on the server. Teams that require signatures use the new branch and sign the merge.

**Loss is not decided by a commit.** A commit that deletes a disk is planned with "loses data", is applied, and then waits for a signature like any other.

## 3. Loss

- The page shows the loss exactly as the core states it, for one step of one object.
- The console cannot permit a loss. The page shows what is lost and a command, `kermanich sign …`, for the machine with the person's key. That command shows the loss again, decoded from the bytes that it signs. The page takes the signature and the core checks it (since build 2; build 1 asked for the typed name).
- The permission is for the `plan_hash` on the screen. If the plan has changed, the core refuses.
- Enter does not confirm, and no keyboard shortcut leads to this button.
- What can be undone says so, and for how long. `undelete` is on the page of the object.

## 4. Day 1, day 2, day 3

| | Task | Where | State |
|---|---|---|---|
| 1 | Install, trust a repository | `kermanich setup` | command line. It also installs the console |
| 1 | First look | Overview, empty | says what to do next |
| 1 | First deployment | Change files → Follow | works, if the target folder exists in Git |
| 1 | Set a secret that a person supplies | object → Set the value | works. The value goes one way only |
| 2 | Change, scale, new image | object → Change | works, form or text |
| 2 | Undo | Changes → Take back | works, as a new commit with its own plan |
| 2 | Incident | Overview → object → Logs, Terminal | works |
| 2 | Rotate passwords, other operations of an engine | page of the object | works |
| 2 | Run a job with parameters | page of the job | works |
| 2 | Permit a loss, answer a question | Overview → Decide | loss works. No engine of build 1 asks questions, so answering is tested against a test core only |
| 2 | Rewritten history | Changes → Accept | works |
| 3 | Undelete | page of the object | works while the trash keeps it |
| 3 | A target left Git | Overview, "detached" | shown. The way back is Git |
| 3 | Adopt something that exists | page of the object, operation `adopt` | only what an engine offers |
| 3 | Retire a target with its objects | | the core has no operation for it |
| 3 | Move to another machine, upgrades, restore after a disaster | | the core has nothing for it in build 1 |

## 5. Logs and terminal

- Logs follow, can be searched, and show the output of earlier lives of a copy, because a copy keeps its files over restarts. The browser keeps 20,000 lines at most.
- A terminal goes through five programs: browser, console, core, node, container. Each one has a window of 256 KiB, so `yes` in a slow browser fills no memory. The size of the window is passed on to the program.
- It ends with the page, the session or the connection, and everything that it started ends too.
- **Ending it must not hurt the copy.** If a shell and its children are killed at once, the children fall to process 1 of the container. Postgres takes such a child, killed by a signal, for a crash and restarts the database. This happened in the first tests. The node now ends a command from its last children up, while each parent still lives.
- The audit log names the person, the copy and the command. What is typed is not recorded, because that would record passwords.

## 6. Monitoring

Each node reads counters of CPU, memory, disk and out-of-memory kills from control groups (cgroup v2) and `/proc`, and sends them with its pulse. The core keeps one point every 15 seconds for one hour, in memory. Nothing is written: an idle installation stays idle on disk. This answers "does it need more now than before my change?". For longer times, alerts and own metrics a monitoring system is the right tool, and the page says so.

## 7. Security

| Danger | What is done |
|---|---|
| Others on the network | listens on loopback only. Any other address is refused at start. From outside: `ssh -L`, or a TLS proxy on the same machine with its host name in `names` |
| DNS rebinding | unknown `Host` is refused for every request, also for files |
| Other web pages | no cookies at all. The token is in a header that only our page sets. `Origin` must be our own for requests and for WebSockets |
| Text of programs, names and commit messages | written only as text, never as HTML. Enforced by the browser: Content-Security-Policy without inline scripts, and Trusted Types with no policy allowed. Control and bidirectional characters are shown visibly |
| Escape sequences in a terminal | xterm.js without links, clipboard or window title. Logs are not given to a terminal |
| Framing | `frame-ancestors 'none'` |
| Secret values | never sent to a browser: the core has no request that returns them. Set a value: it is in no log and no file. A new line that looks like a secret stops a commit |
| Files in Git | only inside the configured folders, no `..`, no links, limited size and number |
| Git credentials | own ones for the console, in a file of its own. The core keeps its read-only access. Writing is off until `commits` is set |
| A stolen session | ends after 12 hours, or 30 minutes without use, or with a restart of the console. Signing out ends open terminals too |

**One name per person.** `kermanich ui` asks the console for a link over a Unix socket. The kernel tells who is calling. The link holds a code that works once, for two minutes. The session belongs to that login, and the core writes `alice (ui)`. The core takes a name only from the system user `kermanich-ui`. So the console must be trusted to tell the truth, and whoever becomes that user can act under every name. A person with root on the server can do that, and could before. People from a sign-in provider are different: for them the console gives the core the word of their sign-in with each change, the core looks up who that is, and writes `ann (sso)`. The console cannot name one of them without that word.

**Not safe yet**

- Everybody in the group `kermanich` may do everything: there are no roles. A terminal in a copy can read the secrets of that copy.
- The token is in `localStorage`. A script that got into the page could read it; the two browser rules above are the defence. Cookies would be shared with every other program on `localhost`, which is worse here.
- Other users of the server can reach the port. Without a code they see the sign-in page only.
- The recognition of secrets in commits knows common forms only.

## 8. "New code is Rust"

The server is Rust. Browsers run JavaScript, so about 1,600 lines of plain ES modules and one style sheet are the exception. Rust compiled to WebAssembly was considered: it needs `'wasm-unsafe-eval'` in the security policy and still JavaScript around it, and a build tool. A framework needs npm and hundreds of packages. Now the files in the repository are the files in the browser, and they are part of the program.

## 9. Prior art read

| Source | What | What we do |
|---|---|---|
| argo-cd `2b6260da`, `server/application/terminal.go`, `websocket.go` | the terminal checks permissions again while it is open. `CheckOrigin` always returns true | session checked for the whole time; `Origin` is checked |
| same, `docs/operator-manual/web_based_terminal.md` | off by default, since it runs in the same trust as the API | on, because whoever signs in here may use `kermanich exec` already. Audited |
| same, `ui/…/pod-logs-viewer` | follow, filter, container, previous | the same, in one searchable list |
| Argo CD incidents: CVE-2023-40025 and CVE-2024-41666 (terminal stays open after permission ends), CVE-2024-22424 (cross-site requests), CVE-2024-28175 (script in a link of an object) | | sessions end their streams; no cookies; links from data are never made into `href` |
| headlamp `39239127`, `backend/cmd/headlamp.go` | host check only on loopback, any origin for CORS | host check always, no CORS |
| k9s `2b9da535`, `internal/ui/dialog/delete.go` | confirm with a button that has no focus | the name must be typed where something is lost |
| opentofu `1e91994b`, `internal/command/jsonformat/plan.go` | order and signs of a plan, counts at the end | counts first, then loss first, so 1,000 lines are still readable |
| kubernetes `5a0d3e2f`, `kubectl/pkg/util/term/resize.go`, `client-go/tools/cache/reflector.go` | sizes of a terminal; list, then watch | both as there. After a lost connection the whole list comes again |
