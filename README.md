# kermanich ui

The web console: see the state of an installation, understand why something does not work, read logs, open a terminal, see plans, decide, and commit changes to Git.

Part of [kermanich](https://github.com/kermanich), one control plane for a cluster and the cloud around it. **Early work: not ready for production.**

![Overview](docs/overview.png)

The concept is in [`spec1.md`](spec1.md) and, for rollouts, machines, clouds, the network and decisions, in [`spec2.md`](spec2.md). What they leave out is in [`CUT1.md`](CUT1.md) and [`CUT2.md`](CUT2.md). The newer pages have been driven against a real core with simulated machines, not yet against real ones. Licences are in [`DEPENDENCIES.md`](DEPENDENCIES.md).

## Open it

`kermanich setup` installs the console as the service `kermanich-ui`. It listens on `127.0.0.1:7600` of the server.

```sh
ssh -L 7600:127.0.0.1:7600 server      # when the server is another machine
kermanich ui                           # on the server: prints a link that works once, for 2 minutes
```

`kermanich ui` works for root and for members of the group `kermanich`. The audit log shows their login with `(ui)` behind it. **Without roles every member may do everything.** The first `kermanich role grant` ends that. For people from a sign-in provider it never holds: they have only what a role gives. Buttons that a role does not allow stay in sight and say which role is needed. The core decides, not the page. A signature for a loss is made with `kermanich sign` on the machine of the key, never in the browser.

If the installation has a sign-in provider, the first page has a button for it. The provider sends the browser to `/signin`. How to set it up is in the [README of `core`](https://github.com/kermanich/core#let-people-sign-in). The console must be open at exactly the address that was given as `--console`; for `http://localhost:7600` that is `localhost`, not `127.0.0.1`. The log shows these people with `(sso)`.

Keys: `/` finds an object, `?` shows all keys.

## Let it commit

Without settings the console writes nothing to Git. It still makes plans. `/etc/kermanich/ui.yaml`:

```yaml
people:                                # who the author of a commit is, by login
  alice: {name: Alice, email: alice@example.com}
commits:
  - repository: https://git.example.com/shop.git   # as in sources.yaml
    folders: [targets, packages]       # nothing outside of these is ever written
    direct: false                      # true: also offer the branch that is applied
    credentials: /etc/kermanich/ui/shop.credentials
```

Use credentials of its own that may write to this repository only. Then `systemctl restart kermanich-ui`, which signs everybody out. Branch protection on the Git server stays in force and is the right place for rules about reviews.

A repository on the same machine (`file://`) must belong to the user `kermanich-ui` and must be readable for the core. The service may write to its own folder only, so a drop-in has to add `ReadWritePaths=` for the repository and `UMask=0022`.

## Behind a proxy

The console has no TLS and refuses to listen on any address but loopback. A proxy with TLS on the same machine can pass requests on if its host name is in `names: [console.example.com]`. It must keep the `Host` header and pass WebSockets on.

## Build and test

The repositories `sdk` and `core` must be checked out next to this one.

```sh
cargo test                             # with a made-up core and a real Git repository
cargo build --release
cargo run --release --example many 7700 10000 1000 /path/to/a.git   # 10,000 objects, to look at
```

There is no build step for the browser: the files in `crates/ui/static` are the files that are served.

## Numbers

Measured on 2026-12-20, VM with 6 ARM cores, Chrome on the same Mac.

| What | Value |
|---|---|
| Memory of the console | 0.7 MiB with nobody looking, 1.9 MiB with one browser (control group; resident with code 4.5 and 5.9 MiB) |
| First useful screen, empty cache | 30 to 53 ms, over loopback |
| 10,000 objects: overview, list | 32 ms, 0.6 s. The browser needs 5 MB of heap and 37 rows |
| 10,000 objects: filter, scroll | 5 to 10 ms, 60 frames a second with a worst frame of 30 ms |
| 10,000 objects: 10 changes a second | 6 % of one browser thread. Console and made-up core together: 39 MiB |
| Plan with 1,000 lines | 105 ms from the click |
| Idle installation with the console open | 60 s, no new revision, no file changed |

## Licence

Apache-2.0, see [`LICENSE`](LICENSE). The terminal is [xterm.js](https://github.com/xtermjs/xterm.js), under the [MIT licence](crates/ui/static/vendor/LICENSE.xterm).
