# Mycelo

A self-hosted, multi-channel chat bot assembled entirely from plugins.

Channels, connected systems, commands and inbound filters are **all plugins**, installed from
git-based registries. The core holds no domain logic: it discovers plugins, validates their
manifests, resolves their dependency graph, and routes messages between them.

```
Signal ─┐                      ┌─ Radarr
        ├─ mycelium ─ commands ┤
Discord ┘                      └─ Plex
```

## Status

**Early development.** The plugin contract is published as
[`@mycelo/septum`](https://www.npmjs.com/package/@mycelo/septum). The version in this tree may
be ahead of the registry between a merge and its release. Plugins can now depend on each other and
on the runtime itself, but the only hypha that exists is a `console` test fixture: no channel
plugin, and so no released bot, exists yet.

| | |
|---|---|
| Contract (`@mycelo/septum`) | published, `0.x`, expected to change |
| Runtime | phases 1–3 done; identity and authorization next |
| Admin UI | not started |
| Plugin registry ([mycelo-spores](https://github.com/Navino16/mycelo-spores)) | empty |

## Vocabulary

Borrowed from mycology, because a mycelium is a network that spreads by branching, hooks onto
foreign organisms to exchange resources, and propagates through transportable units — which is,
structurally, a plugin architecture.

| Term | Meaning |
|---|---|
| `mycelium` | The runtime |
| `hypha` | A channel plugin — Signal, Discord |
| `rhiza` | A connected-system plugin — Radarr, Plex |
| `enzyme` | A command plugin |
| `inhibitor` | A filter plugin — decides who may be heard |
| `spore` | The distributable package of a plugin |
| `sporangium` | A plugin registry |

## Development

Requires [Bun](https://bun.sh) `1.4.0` (see `.bun-version`).

```sh
bun install
bun run ci      # lint + typecheck + test + UI build
bun run start   # runs from source, no build step
```

Work happens on `feature/<slug>` and `fix/<slug>` branches, squash-merged into `develop` through a
pull request. CI, Renovate, labels and conventions come from the shared kit
[Navino16/.github](https://github.com/Navino16/.github); see [`.github/repo-kit.md`](.github/repo-kit.md).

## Releasing

Each package is released on its own, from `develop`: there is no `main` branch and no `X.Y.Z`
release. Only `@mycelo/septum` is published to npm so far: `@mycelo/core` is `private`, so it is
tagged and released on GitHub like the others, and `publish.yml` skips the npm step for it.

1. Bump the package's `version` and its `CHANGELOG.md` in a pull request, and merge it into
   `develop` before tagging: the squash replaces the branch's commits.
2. Tag the squashed commit `@mycelo/<package>@<version>`, signed, and push the tag.
3. `gh release create <tag> --verify-tag`, with the package's `CHANGELOG.md` section as notes.
   `publish.yml` runs on the published release, not on the tag push: it checks that the tag
   matches the package's `version`, then publishes with provenance.

## Licence

MIT
