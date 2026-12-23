# kermanich ui

The web console: see the state of an installation, understand why something does not work, read logs, open a terminal, see plans, decide, and commit changes to Git.

Part of [kermanich](https://github.com/kermanich), one control plane for a cluster and the cloud around it. **Early work: not ready for production.**

![Overview](docs/overview.png)

The concept is in [`spec1.md`](spec1.md) and, for rollouts, machines, clouds, the network and decisions, in [`spec2.md`](spec2.md). What they leave out is in [`CUT1.md`](CUT1.md) and [`CUT2.md`](CUT2.md). The newer pages have been driven against a real core with simulated machines, not yet against real ones. Licences are in [`DEPENDENCIES.md`](DEPENDENCIES.md).

## Use it

**[The web console](https://kermanich.github.io/docs/next/operate/console)** in the docs: open it, let people sign in, let it write to Git, put a proxy in front. All settings: [`ui.yaml`](https://kermanich.github.io/docs/next/reference/settings#etc-kermanich-ui-yaml).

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
