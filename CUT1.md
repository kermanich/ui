# What build 1 leaves out

| What | Instead |
|---|---|
| Roles | every member of the group `kermanich` may do everything |
| Opening pull requests | the console commits to a new branch and shows its name |
| Signed commits | considered in [`spec1.md`](spec1.md), section 2 |
| Single sign-on | built: a sign-in provider of the core (OpenID Connect), next to the login of the server through `kermanich ui`. Needs the role `viewer` in `/`, because the console has one picture for all |
| TLS | loopback only, with `ssh -L` or a proxy |
| Graph of objects | a tree by namespace and owner. Each object lists what it uses, what uses it and what it is made of |
| Longer history of CPU and memory | one hour in the memory of the core. A restart of the core begins a new hour |
| Merge of two changes to one file | both versions are shown, and the person chooses one or edits |
| Changing packages that are pinned to a commit | they cannot be planned from a draft. The console says so |
| "What changed" and "Take back" without `commits` in `ui.yaml` | the list of commits is there, their content is not |
| Uploading a folder for a plan | `kermanich plan` |
| Retiring a target, moving, upgrading, restoring | the core cannot do it in build 1 |
| Several installations in one console | one console for each |

## Not tested

- Answering a question in a real installation: nothing in build 1 asks one. A server test covers the request.
- Private keys in commits: the check exists and has no test, because the tools used here refuse sample keys.
- Browsers other than Chrome, screen readers, and a real Git server over HTTPS or SSH. Pushes went to a repository on the same machine, including a hook that refused.
- A TLS proxy in front.
