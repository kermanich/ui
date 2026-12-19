# Dependencies

No package manager for JavaScript is used. Nothing is loaded from other servers.

## In the browser

| What | Version | Licence | From |
|---|---|---|---|
| xterm.js | 6.0.0 | MIT | `@xterm/xterm` on npm, tarball SHA-256 `908e66e04af6c8dc6b00dd3b54de088e2e81e5ed866284fd6c2fb3c2d1c7a3f6` |
| addon-fit | 0.11.0 | MIT | `@xterm/addon-fit` on npm, tarball SHA-256 `26003b4517a132b64e4ff228fd88a5fda3fff5e606c76093f6dcff772e9ecec0` |

The files in `crates/ui/static/vendor`, unchanged except that the line `sourceMappingURL` was removed:

| File | SHA-256 |
|---|---|
| `LICENSE.xterm` | `b569f629d00f2626a8100df2a1798210535621e42164dfd426a6fe5aac7b0ccd` |
| `addon-fit.mjs` | `aa22c5f28e4d64118ac0e7d60276b3384188e59dd104c96e43760d6e2cedd771` |
| `xterm.css` | `854a7c0fb70e8b1a083c16797ab827299fb18744f5ad34f227b48337e33293c6` |
| `xterm.mjs` | `3fd3d0046d2604ea5860235e2f96625a2fab158dcf3d4cfb0f7c1655559a5d9a` |

## In the program

Direct: `tokio`, `hyper`, `hyper-util`, `http-body-util`, `tokio-tungstenite` (WebSockets), `futures-util`, `serde`, `serde_json`, `sha2`, `base64`, `getrandom`, and the crates of `sdk` and `core` next to this repository. Exact versions are in `Cargo.lock`. All that is linked on Linux, by licence:

| Licence | Crates |
|---|---|
| (MIT OR Apache-2.0) AND Unicode-3.0 | `unicode-ident` 1.0.27 |
| Apache-2.0 OR MIT | `atomic-waker` 1.1.2, `fastrand` 2.5.0, `pin-project-lite` 0.2.19, `zeroize_derive` 1.5.0, `zeroize` 1.9.2 |
| Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT | `linux-raw-sys` 0.12.1, `rustix` 1.1.6 |
| BSD-2-Clause OR Apache-2.0 OR MIT | `zerocopy` 0.8.66 |
| BlueOak-1.0.0 | `minicbor-serde` 0.7.2, `minicbor` 2.3.1 |
| MIT | `bytes` 1.12.2, `data-encoding` 2.11.1, `generic-array` 0.14.7, `http-body-util` 0.1.5, `http-body` 1.1.0, `hyper-util` 0.1.22, `hyper` 1.13.1, `mio` 1.2.6, `slab` 0.4.12, `tokio-macros` 2.7.2, `tokio-tungstenite` 0.28.0, `tokio` 1.54.2, `zmij` 1.0.23 |
| MIT OR Apache-2.0 | `base64` 0.22.1, `bitflags` 2.13.2, `block-buffer` 0.10.4, `cfg-if` 1.0.5, `cpufeatures` 0.2.17, `crc32c` 0.6.9, `crypto-common` 0.1.7, `digest` 0.10.7, `errno` 0.3.15, `futures-core` 0.3.34, `futures-sink` 0.3.34, `futures-task` 0.3.34, `futures-util` 0.3.34, `getrandom` 0.3.4, `http` 1.6.0, `httparse` 1.10.1, `httpdate` 1.0.4, `itoa` 1.0.19, `libc` 0.2.191, `lock_api` 0.4.14, `log` 0.4.35, `parking_lot_core` 0.9.12, `parking_lot` 0.12.5, `ppv-lite86` 0.2.21, `proc-macro2` 1.0.107, `quote` 1.0.47, `rand_chacha` 0.9.0, `rand_core` 0.9.5, `rand` 0.9.5, `redb` 5.0.1, `rustc_version` 0.4.1, `saphyr-parser` 0.4.1, `scopeguard` 1.2.0, `semver` 1.0.28, `serde_core` 1.0.230, `serde_derive` 1.0.230, `serde_json` 1.0.157, `serde` 1.0.230, `sha1` 0.10.7, `sha2` 0.10.9, `signal-hook-registry` 1.4.9, `smallvec` 1.16.7, `socket2` 0.6.7, `syn` 2.0.119, `syn` 3.0.10, `thiserror-impl` 2.0.21, `thiserror` 2.0.21, `tungstenite` 0.28.0, `typenum` 1.20.1, `utf-8` 0.7.6 |
| MIT/Apache-2.0 | `arraydeque` 0.5.1, `version_check` 0.9.5 |
| Unlicense OR MIT | `jiff-core` 0.1.8, `jiff-tzdb` 0.1.10, `jiff` 0.2.46, `memchr` 2.8.4 |

`redb`, `crc32c` and `jiff` come with `core` and `sdk`. Those under "Unlicense OR MIT" are used under MIT.
