# smolVM examples

Run Pi from an example directory with `--pibox`, or pass its config path to `/pibox --config ...` or `worker_create`.

| Example | Workspace | Purpose |
|---|---|---|
| [`smolvm/`](smolvm/) | Guest-local `/workspace` | Basic Pi worker |
| [`smolvm/full-stack/`](smolvm/full-stack/) | Bind-mounted example directory | TanStack Start, Quarkus, and PostgreSQL development stack |

Both use `ghcr.io/manuschillerdev/pibox-base:bookworm` and native host-side credential substitution with live rotation. Model-provider keys never enter the guest.

From the repository root:

```sh
(cd examples/smolvm && pi -e ../../src/index.ts --pibox)
```

For the Compose stack:

```sh
(cd examples/smolvm/full-stack && pi -e ../../../src/index.ts --pibox)
```

Pibox starts Docker and installs the pinned mise tools. Once connected, run `!mise run install` and `!mise run up`.

The host runtime must be able to pull the GHCR image. For private images, configure `ghcr.io` under `[images.registries]` with `smolvm config registries init` and reference a `GHCR_TOKEN` environment variable:

```sh
export GHCR_TOKEN="$(gh auth token)"
```
