# ui, builds 2 to 4: rollouts, decisions, machines, clouds, network

Status: built, 2026-12-20. Cuts are in [`CUT2.md`](CUT2.md), pictures in [`docs/`](docs/). Everything in [`spec1.md`](spec1.md) stays in force: questions first, Git stays the truth, colour never stands alone, text is never markup, only what works is shown.

## 1. Questions

| Question | Page | In front |
|---|---|---|
| Is the new version all right, and who says so? | tab *Rollout* of the Service | the stage now, the split, each limit with the number, how many requests and how many nodes it comes from |
| Why did it go back? | same | the reason that the core wrote down, for each rejected version |
| Where is which version? | Rollouts | a table: groups and installations, and the commit that each one runs |
| What does this run do, and whom does it wait for? | Rollouts → run | steps in order, installations whose answer is missing |
| What do I lose if I sign? | Decide | the loss, then three steps: command, signature, answer of the server |
| Which machine is in trouble, and what follows from it? | Machines | state with the reason and what the core does or does not do about it |
| May I switch this machine off? | Machines → machine | what is still on it, how far the drain is |
| Does the cloud look as the files say? | Cloud | differences: wanted against found, for how long, who puts them right |
| Who may call this, and what may it call? | tab *Network* of an object | each way with the file and line that allows it |
| Why is this connection refused? | same, "Ask about one way" | yes with the reason, or no with the `uses` that is missing |
| What would this pull request do? | Changes | for each target: what is lost, the plan, or why there is none |
| Why can I not do this? | every page | the role that is needed, and who can give it |

## 2. Rules

- **A number never stands without its origin.** Share of errors *and* limit, requests, nodes that reported of those that should, age. The four kinds of "no number" (failed, too few, too old, not all) keep their words. Unknown is never drawn as 0 and never as good.
- **An order about a rollout needs a reason** where the core keeps one. Pause and freeze show when they end by themselves. A pause says that a bad version still goes back.
- **The signature has no way around it.** The page has no button that permits a loss. It shows the bytes to sign as a command, takes the signature, and shows the server's answer word for word. The same holds for approvers.
- **Machines: the page says what does *not* happen.** A silent node: nothing moves, and why. A lost node with disks: what waits for the word of a person. "It is off" asks for the name of the machine, shows the boot it is about, and says what happens if it is not true.
- **A token is shown once.** It is in the page until the page is left, and in no address, storage or log of the console.
- **Fingerprints are compared, not clicked away.** The person types the last group of the fingerprint from the machine's screen. The whole fingerprint goes to the core.
- **Roles explain, the core decides.** Buttons that the role does not allow stay visible, switched off, with the role that is needed. If the page is wrong, the core refuses and its words are shown.
- **Silence is not health.** A core that hangs keeps its connections open. When a question about the status has no answer for 10 s, the console says that the core is not reachable, from when the picture is, and comes back by itself.
- **A commit is an order too.** The console writes to Git with its own credentials, so it asks the core in the name of the person before every plan, and once more right before a push to the branch: for the targets as they were, and as they will be. No answer is a no.
- **Another leader is no news.** The console is connected to one member. While the members elect, the picture stays and says so after 2.5 s.

## 3. What was added to the protocol

`Request::Look(look::Question)`, answered by `control/src/look.rs`, reads only:

- `Rollouts { of }`: the decision of `rollout::advance` as it is now, with its facts. The page shows what the rollout itself uses and calculates nothing again.
- `Network { namespace, label }`: the permissions that nodes get, from both sides of one object, with file and line.
- `Machine { name }`: the copies on one node, and the volumes because of which they cannot move.
- `Pulls`: the plans that this installation made for open pull requests, and what happened after the merge.
- `Versions`: what each installation said about its targets, with time. An installation that said nothing is shown as unknown.

## 4. Prior art read

| Source | What | What we do |
|---|---|---|
| argo-rollouts `0c1c2cd9`, `ui/src/app/components/rollout-actions/rollout-actions.tsx` | RESTART, RETRY, ABORT, PROMOTE and PROMOTE-FULL, each with a question "sure?" and none with a reason; what is not possible now is switched off | orders are named by their effect: "Go on anyway", "Go back", "Try again". Each needs a reason, which the audit log keeps. What is not possible now is not shown |
| kubernetes `5a0d3e2f`, `staging/src/k8s.io/kubectl/pkg/drain/filters.go` | pods that would be lost stop a drain, until `--force` or `--delete-emptydir-data` | shows what is left and why. There is no force: the core has none |
| headlamp `39239127`, `frontend/src/components/node/Details.tsx` | cordon with one click, drain after a dialog; "Drained" is only said once the question for the pods was answered | the state is the word of the core and nothing is concluded here. A drain needs an end, and may have a reason |

Argo Rollouts and headlamp are Apache-2.0; nothing was copied.

## 5. Tested

- Server tests against the made-up core, with hostile text in every field of the new answers.
- The pages in a headless Chrome against a **real core** (`control`, with simulated nodes, in real time): a good version by steps, a pause, an order without a reason, a version that goes back, a workflow with a question, a refused connection, a node that is lost and declared off, a drain, a token, a loss with a real signature, narrow roles, the core frozen and back. `LIVE=<folder> cargo test -p kermanich-control live -- --ignored`, and `cargo run --example at` for the console.
- The same pages against the made-up core: 10,000 objects, hostile text, light, dark and 390 px wide. `cargo run --example many`.
- Three real core processes: the leader is killed, and the page shows the new one.
- Keyboard: every page by its keys, a window opened, left and its focus given back.
- Not tested: real machines, a real cloud account, GitHub, other browsers, a screen reader. Also not in a browser: a commit by somebody with a narrow role (only in the server tests), the warning when somebody pastes a private key instead of a signature.

## 6. Differences from the plan

- Workflow runs are a tab of the Workflow and cards on Rollouts, not a page of their own.
- The drive scripts for Chrome are not part of the repository.
