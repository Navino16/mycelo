# @mycelo/septum

## 1.0.1

### Fixed
- `parseVersion('')` returns `null`, so `satisfies('', range)` is `false` for every range. It used
  to read an empty version as `0.0.0`, copying a quirk of Bun 1.4.0's `Bun.semver` that Bun 1.4.5
  no longer has; the differential test against `Bun.semver` agrees again under 1.4.5.

### Changed
- `intl-messageformat` moves from `^11.2.13` to `^12.2.1`. Septum's own types do not expose it, so
  nothing in this package's API changes. Version 12 renders every catalogue of the Mycelo project
  exactly as 11.2.14 did (559 messages compared, under Node and Bun), and the conformance kit still
  refuses a catalogue key that does not compile.

## 1.0.0

### Added
- `FormSchema`'s `available: false` branch gains `reasonKey?: string` and `reasonParams?:
  Record<string, unknown>`, a `core`-domain key the API translates before answering. `reason`
  itself is unchanged: English, for the operator's log.
- `septumCompat(range, septumVersion?): SeptumCompat`, alongside the existing
  `septumIncompatibility`. Where that returns a sentence or `undefined`, `SeptumCompat` is a typed
  result — `{ ok: true }`, `{ ok: false, fault: 'unparseable', detail }` or `{ ok: false, fault:
  'out-of-range', range, running }` — because the two faults are different decisions: an
  unparseable range behaves as `*` and is refused everywhere, while an out-of-range one is only
  refused at germination (design §9.2). `septumIncompatibility` is now built on top of it.
- `InoculateWarning`: `{ message: string; messageKey: string; params?: Record<string, unknown> }`, the
  shape `InoculateOutcome.warnings` now carries (see Changed).
- `RoleInfo.holders: number`, **required**. Built only by the core
  (`packages/core/src/authorization/roles.ts`), so no shipped spore or fixture constructs a
  `RoleInfo` object literal: nothing in this tree needs a code change for it.
- `HyphaContext.name: string`, **required**. Also core-produced only — the core builds it before
  calling a hypha's `connect()` — so the same holds: nothing in this tree constructs one by hand.
- `Hypha.health?(): Promise<HealthStatus>`, optional, unlike Rhiza's: not every channel has a
  probe to run beyond its own socket, and a rhiza fronting a remote API — which always has one —
  is the outlier, not the rule. `signal` implements none, and the conformance kit stays green.

### Changed
- **`InoculateOutcome.warnings` is now `readonly InoculateWarning[]`, not `readonly string[]`.**
  Breaking for any caller reading it as plain strings — but latent today: `sources.manage` (the
  scope `inoculate` mounts under) is reachable from no shipped spore, `admin` included, so the
  break bites the first caller that reads the field, in or out of tree.
- `toConfigIssue` is now idempotent: an issue that already carries a `messageKey` (a string or a
  ref) is returned unchanged instead of being re-mapped, so a hand-rolled `safeParse` that returns
  septum's own shape does not lose the key it already set.
- The conformance kit now also flags a config refusal's `messageKey` when it names a
  `TranslatableRef` domain other than `common` — design §5.3 honours a ref only for `common`, not
  even the spore's own domain, so any other domain silently falls back to `message` at runtime.
  Unlike the undeclared-bare-key check, this one is gated on neither `declared.size > 0` nor the
  presence of `catalogs`: a domain-bearing ref is an unambiguous translation claim, and the spore
  most likely to name a foreign domain is the one shipping no catalogues at all.
  **A kit run that passed under 0.12 can fail under 1.0**: a spore whose `.refine()` ref named its
  own domain, or any domain besides `common`, was passing by omission.
- `hyphaChecks` now validates `health()` the way `rhizaChecks` already did — an object, a known
  `state`, a valid `checkedAt`, no throw — but only when the optional hook is present, so a hypha
  shipping none is unaffected. Neither health aggregate re-validates the plugin's answer, so a
  malformed `checkedAt` otherwise reaches the SPA as JSON with no signal anywhere.

## 0.12.0

### Added
- `ConfigIssue.messageKey?: string | TranslatableRef` and `ConfigIssue.params?: Record<string,
  unknown>` (design §5.2–§5.3). `defineConfig` now populates both: a `.refine()`/`.check()` issue's
  own `message` is copied into `messageKey` verbatim, read in the declaring spore's own domain;
  every other Zod issue code (`invalid_type`, `too_small`, `too_big`, `invalid_format`,
  `invalid_value`, `not_multiple_of`, `unrecognized_keys`) takes a `common`-domain key instead, with
  `params` carrying what that key interpolates. An issue whose code matches neither gets no
  `messageKey` — `message` alone, exactly as every release before this one produced. `message`
  itself is unchanged: it is what an operator's log prints, since a translated log cannot be
  grepped.
- `toConfigIssue(raw: z.core.$ZodIssue): ConfigIssue`, the mapping above, exported so a hand-rolled
  `ConfigSchema` built directly on Zod issues can reuse it instead of reimplementing it.
- `Refusal`, `Outcome` and `OutcomeOf<T>` — the discriminated result the eleven methods below now
  resolve with. Not a typed error class: `mycelo-spores`' bundler has no `external`, so septum ships
  inside every spore and `instanceof` across that boundary is always false.
- `catalogs?: Record<string, unknown>` on `HyphaHarness`, `InhibitorHarness` and `RhizaHarness`
  (`EnzymeHarness` already had it). Passing it makes the shared config-schema check flag a
  `.refine()`/`.check()` `messageKey` that resolves in none of the supplied catalogues — the check
  `enzymeChecks` already applied, now shared by all four kits.

### Changed
- **`PrincipalsManage.markReviewed`/`setDisplayName`, `RolesAssign.assignRole`/`revokeRole`,
  `RolesManage.createRole`/`setRoleCommands`/`deleteRole`, `PluginsToggle.enable`/`disable` and
  `PluginsConfigure.settings`/`setSetting` resolve `Promise<Outcome>` (`settings`:
  `Promise<OutcomeOf<Record<string, unknown>>>`) instead of rejecting.** Every fault these
  methods' doc comments already named — an unknown principal or role, a `builtin` role given to
  `deleteRole` or `setRoleCommands`, an empty/taken name or repeated pattern given to `createRole`,
  a plugin not installed, a config that fails its own schema — now comes back as `{ ok: false,
  refusal: TranslatableRef }` rather than a thrown rejection. **Breaking** for a caller that
  `await`s one of these eleven methods expecting the promise itself to reject. Nothing else on the
  mycelium rhiza changed shape: `RestrictionsManage`, `LocaleManage`, `SourcesManage` and
  `PluginsConfigure.formSchema` still reject or resolve exactly as before.

### Removed
- **`PluginInfo.reason`**, the authored English dormancy sentence. Replaced by `refusal?:
  TranslatableRef` (design §2.2): the core now renders the dormancy sentence at the reader's
  locale before it reaches an API response, so a spore reading `listPlugins()` sees a ref to
  resolve itself, never English text. No shipped fixture reads `reason`, so nothing in this tree
  breaks; a third-party spore reading it needs `refusal` instead.

## 0.11.0

### Added
- `CommandScope`, and a third optional parameter on `CommandsRead.available`. Without it the answer
  is filtered on authorization alone, which is what every release before this one did and what the
  method's own doc comment warned about: a listed command could still be refused on the channel it
  was asked on. With it, the two gates the bus applies at dispatch — the channel's declared
  capabilities and any context rule confining the command to a DM or a group — are applied here too.
  Not a third gate: the answer is drawn from germination's route map, so a command whose enzyme
  failed to start is still listed. Optional, so every existing caller and every implementation
  compiles unchanged.

### Changed
- **`PluginInfo.state` gains a fourth member, `'pending'`**: an install that is enabled and present
  on disk but not in the registry yet. That covers a plugin awaiting the restart an `enable()` asked
  for, and also one still starting — which is how a spore reading `listPlugins()` from its own
  `start()` now sees itself. Before this, such an install was **dropped from the answer entirely**
  rather than mislabelled, so a UI landing on its plugin list straight after enabling did not show
  the plugin. Breaking only for a consumer that switches exhaustively over the union; a producer
  gains a member.

## 0.10.2

### Added
- `SEPTUM_VERSION`, the running septum's own version. The core reads it to decide whether a
  spore's declared `septum:` range admits the septum actually loaded, rather than duplicating the
  number where the two could drift. A test pins it against `package.json`.
- `PluginInfo.source` and `PluginInfo.strain`, both optional: the sporangium a spore was installed
  from and the strain installed. Both are **absent** for a spore from a local root, which is neither
  versioned nor traceable.
- `SporangiumSource` and `InoculateOutcome`, the shapes the core's sporangium routes answer with. A
  source's `token` is never the stored value — it comes back as the literal `••••` when one is set
  and is absent when not — and `official` is settable through no API: it marks the reviewed
  registry, and a flag an operator could set would be a one-field bypass of the trust model.
- `septumIncompatibility(range, version?)`, the one implementation of the range check: the core's
  germination, `enablePlugin` and `inoculate` all call it, and so do the four conformance kits, so
  the runtime and the kit cannot drift at the septum release where the check matters. That name
  alone is exported, deliberately — the range predicate and the matcher behind it are internal, and
  a public export is frozen by the tag whether anything uses it or not.
- `sources.manage`, the sixteenth `MyceliumScope`, and the `SourcesManage` interface it mounts:
  `listSources`, `addSource`, `updateSource`, `deleteSource` and `inoculate`. It is the scope that
  installs a spore from a sporangium, so grant it only to a spore an operator administers the
  substrate with. `inoculate` **rejects** rather than resolving a refusal, and its `warnings` are
  composed by the core — a third-party sporangium's spores are not code-reviewed before
  publication, and that warning cannot be suppressed by the caller.

### Changed
- **`septum:` is now validated.** Through 0.10.1 it was any non-empty string, and nothing compared
  it to anything. `parseManifest` now rejects two kinds of range with `path: 'septum'`, each with
  its own message: one the matcher cannot parse (`latest`, `1.2.3.4`, `^0.10.`, `>=x`, a bare
  `||`), and one that parses and admits both `0.0.1` and `99999.0.0` (`*`, `x`, `X`). The second is
  a probe rather than a universality test, so it also rejects a range as narrow as `>=0.0.1`.

  This is **non-breaking for every manifest that exists**: all twenty in the Mycelo project declare
  a caret range, and `^0.10`, `>=0.10.0`, `0.10.x`, `>=0.9 <0.12` and the doubled-caret `^^0.10`
  are all accepted, `^^0.10` behaving identically to `^0.10`. It **is** a behaviour change for a
  third-party manifest carrying one of the two rejected kinds: such a spore now fails to load,
  where before it loaded unchecked. Shipped in a patch for that reason — it closes a hole rather
  than moving the contract.
- **The matcher behind that check is septum's own**, with no new dependency. The package resolves
  to `dist/` on Node and to `src/` on Bun, so it cannot call `Bun.semver`; a differential test
  checks it against `Bun.semver` over the range forms this contract documents.
- **All four conformance kits apply the septum-range check the runtime applies.** Without it a
  manifest declaring a range that excludes the running septum would be certified as conforming
  while the core makes that spore dormant, refuses to enable it and refuses to install it — the kit
  is the author's only pre-publication gate, and it must not be more lenient than the runtime on
  the one field this release's other change is about. **Authors: a harness whose manifest declares
  a range below the septum it is tested against now reports a failure**; declare the range you
  actually support.
- The `septum:` refusal now echoes the offending value — `'latest' is not a range this matcher can
  parse` rather than a sentence that never contained what the author wrote. A non-string `septum:`
  still reports as a wrong type.
- `SourcesManage.updateSource` **rejects** a `location` that would repoint the official source,
  where it previously ignored the field and answered success. Resending the source's own location
  is not a repointing and still succeeds, so an idempotent form submit is unaffected.
- `SourcesManage.inoculate`'s doc comment no longer claims every refusal happens "before anything is
  written to disk". The archive is unpacked into a staging directory before it is validated; what
  the ordering guarantees is that nothing reaches the tree the core discovers spores in.

## 0.10.1

### Fixed
- `enzymeChecks` now checks an argument's `description` against the supplied catalogues, the same
  way it already checked a command's own `description`. Before this, a command whose description
  was a real catalogue key but whose *argument* descriptions were literal English strings passed
  conformance — the kit certified a plugin that renders untranslated argument text in `/help` for
  every non-English reader. **Authors: give every `ArgSpec.description` a catalogue key**, exactly
  as `CommandSpec.description` already requires; a description resolving in at least one supplied
  catalogue is enough (design §7.2's partial-catalogue cascade still applies).
- `CHANGELOG.md` now ships in the published tarball (`files`), so a plugin author reading the
  installed package sees the same history as the repository.

## 0.10.0

### Added
- `ArgInfo`, and `CommandInfo.args?: readonly ArgInfo[]` — a command's declared arguments,
  each description already rendered by the core in the reader's locale. Absent, not `[]`,
  for a command declaring none, so a help surface can branch on presence.

### Changed
- **`ArgSpec.required` is a help-surface hint and a conformance obligation, never a gate.**
  The runtime has always handed a handler an empty bag when a caller sends too few words, and
  it still does: a handler owns its own absent-argument answer, which it can phrase in the
  reader's language and with the command's exact syntax. The previous doc comment implied the
  runtime refused the invocation. It did not, and making it do so would render a spore's own
  usage sentence unreachable.
- `enzymeChecks` **invokes** every code command with an empty bag instead of skipping those
  declaring a required argument. A handler that throws on the absent case now fails
  conformance — in production that throw reaches the bus as `command '<name>' failed`.
  **Authors: if a handler assumed a required argument was present, it will fail the kit.**
  Answer your own usage sentence instead.

## 0.9.0

Added:

- `defineConfig(schema, { secrets })` and `ConfigSchema.secrets`: a plugin declares which settings
  hold a credential. The core redacts them on read, refuses to write the redaction mask back over
  one, and makes a spore dormant when `secrets` names a field its schema does not declare — which
  `enable(name)` refuses beforehand, so the operator meets it while the plugin is still off.
- Every conformance kit refuses a `secrets` key the schema does not declare, on the same rule the
  runtime applies — a plugin publishing no JSON Schema, or an explicitly open one, is exempt in
  both.
- Redaction follows the write that flagged the row, so a value stored before its plugin declared the
  key is served in the clear until it is written again.

Settings are still stored as plain text. `is_secret` governs redaction on read, not encryption at
rest; there is no key management in Mycelo, and a key beside the database it protects is theatre.
Additive otherwise: every existing `defineConfig` call and every `ConfigSchema` implementation
compiles unchanged.

## 0.8.0

**Breaking.** `ConfigSchema.error` takes a shape instead of `unknown`: `ConfigError { readonly
issues: readonly ConfigIssue[] }`, each issue `{ readonly path: readonly PropertyKey[]; readonly
message: string }`. Migration: a schema built with `defineConfig`, or any Zod schema, already
satisfies it — a `ZodError` is assignable to `ConfigError`. A **hand-written** `ConfigSchema` must
now return that shape rather than a bare string or an arbitrary object. The conformance kit now
checks a refusal's shape too, so a hand-written schema that previously reported "conforms" may fail
now — which is the point: the core renders those issues into the sentence an operator sees. An empty
`path` is a refusal about the settings object as a whole, such as a top-level Zod `.refine()`: the
core reports it against every key the write carried, so a form can highlight them all.

**Breaking.** `EnzymeContext.locale: string` is a new required member: the locale the core resolved
for the message being answered, the same one `ctx.t()` uses when none is given. It is on
`EnzymeContext` and deliberately **not** on `EnzymeStartContext`, since `start()` answers no
message — the same asymmetry `principal` and `capabilities` already have. Migration: the
conformance kit's `EnzymeContext` stub is written by the plugin author, not built by the kit, so
every author's own test harness must add `locale` to the context it passes in. Nothing else changes
for them.

Added:

- `commands.read`, the fifteenth `MyceliumScope`, and the `CommandsRead` interface it mounts:
  `available(principal, locale)` — the commands that principal is *authorized* to invoke, sorted by
  `qualified`, each with its `description` already rendered in that locale. Channel capabilities and
  context rules are applied at dispatch, not here, so a listed command can still be refused on the
  channel it is asked on. `CommandInfo`: `qualified`, `name`, `plugin`, `description`. This is why a
  command's `description:` is now rendered rather than merely declared to be a catalogue key.
- `enzymeChecks` now also asserts that every command's `description` resolves in at least one
  supplied `catalogs` entry, so a literal description — which resolves nowhere and renders as
  itself in every language — fails the kit rather than reaching the operator's log. Only *no*
  catalogue resolving it is a failure: a partial contribution for one locale cascades to the
  default with a warning, so demanding every locale would refuse a plugin the runtime germinates.

## 0.7.0

**Breaking.** `respond:` is resolved as a catalogue key in the declaring spore's own domain by
the core, rather than sent as literal text. Migration: none required for most plugins — an
absent key still renders literally, so a `respond:` with no matching translation, or a spore with
no catalogue at all, is unaffected. By the same contract a command's and an argument's
`description` are catalogue keys too, though nothing renders them yet (deferred to phase 9).

Added:

- `ctx.t(key, params?, locale?)` on `EnzymeContext`, `EnzymeStartContext` and `InhibitorContext`.
  A bare string key resolves in the calling spore's own domain; a `TranslatableRef`
  (`{ domain, key, params? }`) names another domain — the caller's own, `common`, or a rhiza the
  manifest lists in `requires`. Naming any other domain, including the core's own, throws.
- `ctx.localeFor(target)` on `EnzymeStartContext` (and `EnzymeContext`, which extends it): the
  target conversation's own stored locale, or `config.defaultLocale` — never a reader's own
  `/lang` choice, since a push target carries no principal to consult.
- `TranslatableRef`, `Translate`: the types `ctx.t` is built from.
- `LocaleManage`, a 14th `MyceliumScope`, `locale.manage`: `setPrincipalLocale`,
  `setConversationLocale`, `availableLocales()`.
- `ConversationInfo`, `ConversationsRead`, `BroadcastResult`, `MessagesBroadcast`: mounted by two
  new scopes, `conversations.read` and `messages.broadcast`.
- `ContextRule`, `RestrictionsManage`: mounted by a new scope, `restrictions.manage` — confining
  an inhibitor to named channels, a command pattern to `dm` or `group`, and configuring broadcast
  targets.
- `CONVERSATION_KINDS`: `ConversationKind` is now derived from this runtime constant, the same
  shape `MyceliumScope` already uses.
- `EnzymeHarness.catalogs`: already-parsed translation catalogues, keyed by locale, that
  `enzymeChecks` compiles the same way germination does, and uses to enforce the same
  domain-declaration rule `ctx.t()` enforces at runtime.
- A new dependency, `intl-messageformat` (`^11.2.13`), needed for the conformance kit to compile a
  harness's catalogues the same way the runtime does.

## 0.6.0

Added:

- `defineConfig(schema)`: wraps a Zod schema into `ConfigSchema`, adding `toJsonSchema()` for the
  phase 9 settings form. Uses septum's own bundled Zod, so the schema and the converter come from
  the same copy.
- `ConfigSchema.toJsonSchema?()`, optional so a hand-built `ConfigSchema` need not supply one.
- `FormSchema`: what `PluginsConfigure.formSchema()` resolves to for one plugin's form.
- `plugins.configure`, a tenth `MyceliumScope`, and the `PluginsConfigure` interface it mounts:
  `settings(name)` (secrets redacted to `••••`), `setSetting(name, key, value)` (rejects a key
  the plugin's own JSON Schema neither declares nor allows), `formSchema(name)`.
- `PluginsToggle`, the interface `plugins.toggle` mounts: `enable(name)`, `disable(name)`. The scope
  already parsed but mounted nothing and left the spore dormant; it now works.
- `PluginInfo.enabled`, and a third `state` value, `'disabled'`: a plugin an operator disabled
  never reaches germination, so it never had a registry entry to report through `listPlugins()`
  at all until now.

The conformance kit now rejects a `configSchema.toJsonSchema` that is present but not callable,
across `hyphaChecks`, `rhizaChecks`, `enzymeChecks` and `inhibitorChecks`.

## 0.5.0

**Breaking.** `InhibitorContext.requireCapability(channel, capability)` is a new required member. It
throws when the named channel cannot enforce a rule the inhibitor depends on — asking a channel with
no `group_membership` to police group members, for instance — which makes the inhibitor dormant, and
for an `enforcing` one means all traffic is then refused. That is the point: a security rule must
never be silently inert. Migration: an inhibitor *consumes* its context, so plugin code is
unaffected; what breaks is every hand-written `InhibitorContext` stub, which must add the method.

**Breaking.** `enzymeChecks` narrows `context()` down to `EnzymeStartContext` before calling
`start()`, instead of handing it the fuller handler context. `EnzymeContext` extends
`EnzymeStartContext`, so passing the fuller one typechecked and hid that the runtime's `start()`
carries no `reply`, no `principal` and no `capabilities`. **Authors: an enzyme reaching for
`ctx.reply` in `start()` now fails the kit**, exactly as it would fail in the bot. Pass the new
`EnzymeHarness.startContext?()` to stub that moment yourself.

Added:

- Five interfaces, one per mycelium scope that had none — `PrincipalsRead`, `PrincipalsManage`,
  `RolesRead`, `RolesAssign`, `RolesManage` — and `RoleInfo`, the shape `listRoles()` answers with.
  The scope *names* are unchanged: `MYCELIUM_SCOPES` already enumerated them in 0.4.0. What arrives
  here is the typed surface each one mounts, so a plugin can typecheck against exactly the methods
  its declared scopes grant.
- `HyphaHarness.membershipGroupId`. Supplied, `hyphaChecks` calls `listGroupMembers` with it and
  fails a result that is not an array. Opt-in because the kit never calls `connect()`, so a hypha
  needing its connection first would otherwise fail on a correct implementation. The core reads
  anything but an array as "membership unavailable", which makes an `enforcing` inhibitor refuse
  every message on the channel.

Changed:

- `RhizaContext.emit` is documented as reserved: no subscriber exists yet, so the core discards what
  it emits.
- `InhibitorContext.groupMembers` no longer claims to consult a rhiza. It answers `null` when the
  channel cannot report members; an inhibitor wanting a fallback source fetches its own through
  `rhiza()`.

## 0.4.0

**Breaking.** `Hypha.start(ctx)` is replaced by `connect(ctx)` followed by `listen()`. Migration:
split a plugin's old `start()` into a `connect()` that opens the channel client (after which
`send()` works) and a `listen()` that opens the gate to `ctx.emit` — the core now calls `connect()`
on every hypha before any enzyme starts, then `listen()` only once every enzyme has started, so a
push from an enzyme's own `start()` reaches a connected but not-yet-listening channel.

**Breaking.** A requirement's `scopes` no longer accepts a free string: it is now
`z.array(z.enum(MyceliumScope))`, and a misspelled scope is rejected at manifest parse time
instead of being silently ignored. Migration: use one of the exported `MYCELIUM_SCOPES` values.

Removed:

- `ScopeDeniedError`. It was unreachable in practice — the mycelium's scope model is enforced by
  a denied scope's method simply not existing on the object, never by a throw — and this version
  had not shipped yet, so nothing depended on it.

Added:

- `MYCELIUM_SCOPES` and `MyceliumScope`: the enumeration `requires[].scopes` now validates against.
- `PluginInfo`, `RhizaHealth`: the shapes `ctx.rhiza('mycelium')` returns.
- `PluginsRead`, `HealthRead`, `MessagesSend`: one interface per mountable mycelium scope, so a
  plugin can typecheck against exactly the methods its declared scopes grant.

## 0.3.0

**Breaking.** The erasability conformance subsystem is removed. Mycelo now runs on Bun, which
compiles TypeScript rather than stripping types, so a plugin is no longer required to avoid `enum`,
`namespace`, parameter properties and decorators. The check that enforced that rule had no meaning
left, and could not run on Bun in any case: it imported `stripTypeScriptTypes` from `node:module`,
which Bun does not implement.

Removed:

- `erasabilityError(source: string): string | null`
- `assertErasable(source: string): void`
- `sourceErasabilityFailures(paths: readonly string[] | undefined): Promise<string[]>`
- `sourcePaths` on `EnzymeHarness`, `HyphaHarness`, `InhibitorHarness` and `RhizaHarness`

Added:

- A `bun` export condition on both entry points, resolving to TypeScript source. Node consumers are
  unaffected and continue to resolve `dist/`.

Also: `engines.node` is dropped. The package no longer imports anything from `node:` and runs under
any runtime.
