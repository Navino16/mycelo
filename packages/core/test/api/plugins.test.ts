import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'bun:test'
import { eq } from 'drizzle-orm'
import { REDACTED } from '../../src/support/redaction.js'
import { readSettings, recordInstall, writeSetting } from '../../src/config/store.js'
import { pluginInstall, pluginSetting } from '../../src/persistence/schema.js'
import { addSource } from '../../src/sporangium/sources.js'
import { inoculate } from '../../src/sporangium/inoculate.js'
import { managedRoot } from '../../src/sporangium/layout.js'
import { bundleOf } from '../support/bundle.js'
import { silentLogger } from '../support/logger.js'
import { germinatePhase } from '../../src/boot/germinate.js'
import { setAlias } from '../../src/rhizomorph/aliases.js'
import type { PluginGroups } from '../../src/api/routes/plugins.js'
import {
  bootAndLogin, brokenManifest, closeBooted, closedJsonSchema, configSchemaModule, configurable,
  configurableTwoFields, cyclingPair, definedSchema, degradedWith, eitherOrSchema, minPortSchema,
  mixedFieldSchema, noJsonSchema, requiredAndOptional, schemaless, throwingModule,
  twoPluginsTwoCommands, vault, writeSpore,
} from './support.js'
import type { LoggedIn, SporeWriter } from './support.js'

let booted: LoggedIn | undefined

afterEach(async () => {
  if (booted === undefined) return
  await closeBooted(booted)
  rmSync(booted.dir, { recursive: true, force: true })
  booted = undefined
})

// A declared secret whose own schema enforces a minimum length: the mask '••••' is 4
// characters, so validating it against this schema is what found the defect on a running bot.
const keep: SporeWriter = (sporesDir) => {
  writeSpore(sporesDir, 'keep', {
    'spore.yaml': 'kind: enzyme\nname: keep\nseptum: "^1.0"\n'
      + 'commands:\n  - name: keep\n    description: Report the configured setting\n    code: handleConfigured\n',
    'src/index.ts': `
      export default {
        configSchema: {
          secrets: ['token'],
          safeParse: (input) => (typeof input?.token === 'string' && input.token.length >= 8)
            ? { success: true, data: input }
            : { success: false, error: { issues: [{ path: ['token'], message: 'too short' }] } },
          toJsonSchema: () => ({
            type: 'object',
            properties: { token: { type: 'string', minLength: 8 } },
          }),
        },
        create: () => ({ handlers: { handleConfigured: async () => {} } }),
      }
    `,
  })
}

describe('/api/plugins', () => {
  it('carries the install row enabled flag, not only the germination state', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted
    await app.inject({ method: 'POST', url: '/api/plugins/ping/disable', headers: { cookie } })
    const body = (await app.inject({ method: 'GET', url: '/api/plugins', headers: { cookie } })).json<PluginGroups>()
    // fixtures/ping declares kind: enzyme.
    const ping = body.enzyme.find((p) => p.name === 'ping')
    // septum's own doc comment: disable() is reflected only by the next germination, so
    // the two disagree here on purpose. Phase 5's blocker was reporting only one of them.
    expect(ping).toMatchObject({ state: 'germinated', enabled: false })
  })

  it('reports unknown, never dormant, for every plugin while degraded', async () => {
    booted = await bootAndLogin({ spores: cyclingPair })
    const { app, cookie } = booted
    expect(booted.served.state.germination.status).toBe('degraded')
    const body = (await app.inject({ method: 'GET', url: '/api/plugins', headers: { cookie } })).json<PluginGroups>()
    // cyclingPair's alpha and beta both declare kind: rhiza.
    // Reporting them dormant would send the operator hunting two faults when there is one.
    expect(body.rhiza.map((p) => p.state)).toEqual(['unknown', 'unknown'])
    expect(body.hypha).toEqual([])
    expect(body.enzyme).toEqual([])
    expect(body.inhibitor).toEqual([])
    expect(body.unknown).toEqual([])
  })

  // task 13's degraded-mode audit: this branch reads install rows only, so it must not
  // report the manifest-declared commands or scopes a dormant-while-others-germinate plugin
  // gets (spec §4.1) — nothing is known about any individual plugin while degraded.
  it('answers commands and scopes empty for every plugin while degraded, never the manifest facts', async () => {
    booted = await bootAndLogin({ spores: cyclingPair })
    const { app, cookie } = booted
    expect(booted.served.state.germination.status).toBe('degraded')
    const body = (await app.inject({ method: 'GET', url: '/api/plugins', headers: { cookie } })).json<PluginGroups>()
    const alpha = body.rhiza.find((p) => p.name === 'alpha')
    expect(alpha).toMatchObject({ kind: 'rhiza', commands: [], scopes: [], enabled: true })
    expect(alpha?.reason).toBeUndefined()
    expect(alpha?.reasonKey).toBeUndefined()
  })

  it('groups every kind, with an always-present unknown bucket, and never drops a plugin whose manifest never parsed', async () => {
    booted = await bootAndLogin({ spores: brokenManifest })
    const { app, cookie } = booted
    // germination itself still succeeds: one spore is dormant, the run is not degraded.
    expect(booted.served.state.germination.status).toBe('germinated')
    const body = (await app.inject({ method: 'GET', url: '/api/plugins', headers: { cookie } })).json<PluginGroups>()
    // All five keys present even though only one is non-empty (spec §8).
    expect(Object.keys(body).sort()).toEqual(['enzyme', 'hypha', 'inhibitor', 'rhiza', 'unknown'])
    expect(body.hypha).toEqual([])
    expect(body.enzyme).toEqual([])
    expect(body.rhiza).toEqual([])
    expect(body.inhibitor).toEqual([])
    const broken = body.unknown.find((p) => p.name === 'brokenyaml')
    // Not vanished, and not miscategorised into a kind it never validated as.
    expect(broken).toMatchObject({ state: 'dormant' })
    expect(broken?.kind).toBeUndefined()
    expect(broken?.reason)
      .toBe("invalid manifest at 'septum': Invalid input: expected string, received undefined")
    expect(broken?.reasonKey).toBe('refusal.germination.invalidManifest')
  })

  it('renders a dormant plugin reason in the request locale, and differently in each', async () => {
    booted = await bootAndLogin({ spores: brokenManifest })
    const { app, cookie } = booted
    const en = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie, 'accept-language': 'en' },
    })).json<PluginGroups>()
    const fr = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie, 'accept-language': 'fr' },
    })).json<PluginGroups>()
    const enReason = en.unknown.find((p) => p.name === 'brokenyaml')?.reason
    const frReason = fr.unknown.find((p) => p.name === 'brokenyaml')?.reason
    expect(frReason)
      .toBe("manifeste invalide à « septum » : Invalid input: expected string, received undefined")
    // Both locales, not one: a route rendering at the default locale would pass a
    // single-locale assertion and answer English to every reader (design §3).
    expect(frReason).not.toBe(enReason)
  })

  it('reports the sporangium label and the strain of an installed spore, and neither for a local one', async () => {
    booted = await bootAndLogin({ spores: twoPluginsTwoCommands })
    const { app, served, cookie } = booted
    const sporangium = addSource(served.state.db, { label: 'Mycelo spores', driver: 'github', location: 'https://example/a' })
    served.state.db.update(pluginInstall).set({ sourceId: sporangium.id, strain: '0.2.0' })
      .where(eq(pluginInstall.name, 'greeter')).run()
    const body = (await app.inject({ method: 'GET', url: '/api/plugins', headers: { cookie } })).json<PluginGroups>()
    expect(body.enzyme.find((p) => p.name === 'greeter'))
      .toMatchObject({ state: 'germinated', source: 'Mycelo spores', strain: '0.2.0' })
    const counter = body.enzyme.find((p) => p.name === 'counter')
    expect(counter?.state).toBe('germinated')
    expect(counter?.source).toBeUndefined()
    expect(counter?.strain).toBeUndefined()
  })

  // The `status !== 'germinated'` branch, which reads the install rows directly and so has
  // its own copy of every field a UI renders.
  it('carries provenance while degraded, where no plugin has a germination state', async () => {
    booted = await bootAndLogin({ spores: cyclingPair })
    const { app, served, cookie } = booted
    expect(served.state.germination.status).toBe('degraded')
    const sporangium = addSource(served.state.db, { label: 'Someone else', driver: 'github', location: 'https://example/b' })
    served.state.db.update(pluginInstall).set({ sourceId: sporangium.id, strain: '1.2.3' })
      .where(eq(pluginInstall.name, 'alpha')).run()
    const body = (await app.inject({ method: 'GET', url: '/api/plugins', headers: { cookie } })).json<PluginGroups>()
    expect(body.rhiza.find((p) => p.name === 'alpha'))
      .toMatchObject({ state: 'unknown', source: 'Someone else', strain: '1.2.3' })
    const beta = body.rhiza.find((p) => p.name === 'beta')
    expect(beta?.state).toBe('unknown')
    expect(beta?.source).toBeUndefined()
    expect(beta?.strain).toBeUndefined()
  })

  it('redacts a secret on read and keeps it secret on write', async () => {
    booted = await bootAndLogin({ spores: configurable })
    const { app, served, cookie } = booted
    // `needs-config` declares no `secrets`, so the flag can only come from the existing row:
    // the property under test is the carry-forward, seeded directly as phase 5's own
    // regression test did.
    writeSetting(served.state.db, 'needs-config', 'token', 'old-secret', true)
    await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: 'hunter2' },
    })
    const body = (await app.inject({
      method: 'GET', url: '/api/plugins/needs-config/settings', headers: { cookie },
    })).json<Record<string, string>>()
    expect(body).toEqual({ token: '••••' })
  })

  // rewriteSetting has two callers; a test of writeDeclaredSetting alone proves nothing
  // about this route, which resolves secretKeysOf before its transaction, not inside it.
  it('the PUT route stores a declared secret as secret', async () => {
    booted = await bootAndLogin({ spores: vault })
    const { app, served, cookie } = booted
    const written = await app.inject({
      method: 'PUT', url: '/api/plugins/vault/settings', headers: { cookie },
      payload: { token: 's3cr3t' },
    })
    expect(written.statusCode).toBe(200)
    const read = await app.inject({ method: 'GET', url: '/api/plugins/vault/settings', headers: { cookie } })
    expect(read.json<Record<string, string>>()).toEqual({ token: REDACTED })
    expect(readSettings(served.state.db, 'vault')).toEqual({ token: 's3cr3t' })
  })

  it('a form round trip through the route keeps the credential', async () => {
    booted = await bootAndLogin({ spores: vault })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/vault/settings', headers: { cookie },
      payload: { token: 's3cr3t' },
    })
    const shown = (await app.inject({
      method: 'GET', url: '/api/plugins/vault/settings', headers: { cookie },
    })).json<Record<string, string>>()
    // Exactly what a generated form sends back: everything it was handed, with one field edited.
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/vault/settings', headers: { cookie },
      payload: { ...shown, url: 'http://changed' },
    })
    expect(response.statusCode).toBe(200)
    expect(readSettings(served.state.db, 'vault')).toEqual({ token: 's3cr3t', url: 'http://changed' })
  })

  // A form re-submitted without retyping a secret sends '••••' back. rewriteSetting drops it,
  // which is right — writing the mask destroys the credential — but the route answered
  // { ok: true } and the operator was told it saved (CLAUDE.md, API asymmetries).
  it('names the masked secret it did not write, rather than answering a bare ok', async () => {
    booted = await bootAndLogin({ spores: vault })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/vault/settings', headers: { cookie },
      payload: { token: 's3cr3t' },
    })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/vault/settings', headers: { cookie },
      payload: { token: REDACTED, url: 'http://home' },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ ok: true, unchanged: ['token'] })
    expect(readSettings(served.state.db, 'vault')).toEqual({ token: 's3cr3t', url: 'http://home' })
  })

  // An operator returning a plugin to its schema default had no way to say so: every value in
  // the body goes through rewriteSetting, and there was no shape for "remove this row". Uses
  // `configurable`, whose schema actually validates 'token' as required: a filter that let the
  // null through to validation would refuse this with a 400 instead of clearing the row.
  it('clears a setting when the body sends null for its key', async () => {
    booted = await bootAndLogin({ spores: configurable })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: 's3cr3t' },
    })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: null },
    })
    expect(response.statusCode).toBe(200)
    expect(readSettings(served.state.db, 'needs-config')).toEqual({})
  })

  // The §8 hole task 1 closed on the mycelium path, reopened on the HTTP route: `null` deleted the
  // row with no check, so an enabled enforcing inhibitor went dormant at the next boot and refused
  // all traffic with no command left to undo it. The verdict is on the resulting settings object.
  it('refuses a clear that would leave an enabled, germinated plugin with a configuration it refuses', async () => {
    booted = await bootAndLogin({ spores: configurable })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: 's3cr3t' },
    })
    // The boot above germinated with no settings, so the plugin is dormant; re-germinating with
    // the value stored is what puts it in the state a clear must not break.
    await germinatePhase(served.state, silentLogger())
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: null },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json<{ error: { message: string } }>().error.message)
      .toContain("clearing token would leave plugin 'needs-config'")
    expect(readSettings(served.state.db, 'needs-config')).toEqual({ token: 's3cr3t' })
  })

  // The plural clear: `vault` refuses nothing, so every test that reaches the guard clears exactly
  // one key and a loop collapsed to `cleared[0]` survives them all. The optional key is first, so
  // dropping the rest of the loop leaves the required one in `after` and answers 200 on a wipe.
  it('refuses a two-key clear whose second key is the required one, and keeps both rows', async () => {
    booted = await bootAndLogin({ spores: requiredAndOptional })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/needs-one/settings', headers: { cookie },
      payload: { opt: 'x', req: 'v' },
    })
    await germinatePhase(served.state, silentLogger())
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-one/settings', headers: { cookie },
      payload: { opt: null, req: null },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json<{ error: { message: string } }>().error.message)
      .toContain("clearing opt, req would leave plugin 'needs-one'")
    expect(readSettings(served.state.db, 'needs-one')).toEqual({ opt: 'x', req: 'v' })
  })

  // The other arm of the same ruling: returning a plugin to its schema defaults before enabling
  // it is exactly what a clear is for, so a disabled install must still be clearable.
  it('allows a clear that would leave a disabled plugin incomplete', async () => {
    booted = await bootAndLogin({ spores: configurable })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: 's3cr3t' },
    })
    await germinatePhase(served.state, silentLogger())
    await app.inject({ method: 'POST', url: '/api/plugins/needs-config/disable', headers: { cookie } })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: null },
    })
    expect(response.statusCode).toBe(200)
    expect(readSettings(served.state.db, 'needs-config')).toEqual({})
  })

  // Completeness stays enablePlugin's check (§8): a two-required-field form is filled one field at
  // a time, so a write that leaves the object incomplete is not a clear and must still pass.
  // Degraded, not germinated: on a germinated runtime this plugin is already dormant and
  // willGerminate short-circuits, so the guard the test is about never runs.
  it('lets a plain write leave an enabled plugin incomplete, since only a clear is guarded', async () => {
    booted = await bootAndLogin({ spores: degradedWith(configurableTwoFields) })
    const { app, served, cookie } = booted
    expect(served.state.germination.status).toBe('degraded')
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { url: 'http://x' },
    })
    expect(response.statusCode).toBe(200)
    expect(readSettings(served.state.db, 'needs-config')).toEqual({ url: 'http://x' })
  })

  // The guard's own reach while degraded: every enabled install is one the next germination will
  // try, there being no registry to read a dormancy off. Clearing the required key here is the
  // enforcing-inhibitor wipe §8 exists to refuse, in the one state no channel command can undo.
  it('refuses a clear that would leave an enabled plugin incomplete while the runtime is degraded', async () => {
    booted = await bootAndLogin({ spores: degradedWith(configurable) })
    const { app, served, cookie } = booted
    expect(served.state.germination.status).toBe('degraded')
    await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: 's3cr3t' },
    })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: null },
    })
    expect(response.statusCode).toBe(400)
    expect(readSettings(served.state.db, 'needs-config')).toEqual({ token: 's3cr3t' })
  })

  // `after` is the stored settings merged with what this body writes, never the stored ones alone:
  // supplying the required key in the same body as the clear is what keeps the object complete.
  it('allows clearing an optional key in the same body that supplies the required one', async () => {
    booted = await bootAndLogin({ spores: degradedWith(requiredAndOptional) })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/needs-one/settings', headers: { cookie },
      payload: { opt: 'x' },
    })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-one/settings', headers: { cookie },
      payload: { req: 'v', opt: null },
    })
    expect(response.statusCode).toBe(200)
    expect(readSettings(served.state.db, 'needs-one')).toEqual({ req: 'v' })
  })

  // A plugin whose module throws refuses nothing, so its clear must go through: refusing here
  // would leave an operator unable to undo the very setting that is keeping the spore broken.
  it('allows a clear on an enabled plugin whose module throws on import', async () => {
    booted = await bootAndLogin({ spores: degradedWith(throwingModule) })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/thrower/settings', headers: { cookie },
      payload: { tok: 'v' },
    })
    expect(readSettings(served.state.db, 'thrower')).toEqual({ tok: 'v' })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/thrower/settings', headers: { cookie },
      payload: { tok: null },
    })
    expect(response.statusCode).toBe(200)
    expect(readSettings(served.state.db, 'thrower')).toEqual({})
  })

  // A plugin publishing no configSchema validates nothing, so no configuration of it can be
  // incomplete. Germinated and non-dormant, so the guard genuinely runs.
  it('allows a clear on a germinated plugin that publishes no schema at all', async () => {
    booted = await bootAndLogin({ spores: schemaless })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/unchecked/settings', headers: { cookie },
      payload: { tok: 'v' },
    })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/unchecked/settings', headers: { cookie },
      payload: { tok: null },
    })
    expect(response.statusCode).toBe(200)
    expect(readSettings(served.state.db, 'unchecked')).toEqual({})
  })

  // A `null` on a key with no row removed nothing. The alias route six lines above states the
  // opposite principle, and an operator must not be told a setting was cleared when none was.
  it('reports a null that found no row as unchanged, not as a bare ok', async () => {
    booted = await bootAndLogin({ spores: vault })
    const { app, served, cookie } = booted
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/vault/settings', headers: { cookie },
      payload: { url: null },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ ok: true, unchanged: ['url'] })
    expect(readSettings(served.state.db, 'vault')).toEqual({})
  })

  // The plural half: a cleared row and a no-op in one body must be told apart.
  it('names only the null that found no row, not the one that removed a setting', async () => {
    booted = await bootAndLogin({ spores: vault })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/vault/settings', headers: { cookie },
      payload: { url: 'http://x' },
    })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/vault/settings', headers: { cookie },
      payload: { url: null, token: null },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ ok: true, unchanged: ['token'] })
    expect(readSettings(served.state.db, 'vault')).toEqual({})
  })

  // Found on a running bot: the mask is 4 characters, so a schema requiring a longer secret
  // refused a re-submit the route was never going to write. The filter must drop a masked
  // secret before validation, not only before the write (task 3.1).
  it('a length-constrained secret re-submitted with the mask answers ok, not a schema refusal', async () => {
    booted = await bootAndLogin({ spores: keep })
    const { app, served, cookie } = booted
    await app.inject({
      method: 'PUT', url: '/api/plugins/keep/settings', headers: { cookie },
      payload: { token: 'longenough' },
    })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/keep/settings', headers: { cookie },
      payload: { token: REDACTED },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ ok: true, unchanged: ['token'] })
    expect(readSettings(served.state.db, 'keep')).toEqual({ token: 'longenough' })
  })

  // The row's own is_secret flag, not only the plugin's declared `secrets` list, must gate the
  // skip: 'needs-config' declares no secrets at all, so a filter keyed on the declared list
  // alone would validate this trivially (a non-empty string) and then write the mask itself
  // over the real credential — corrupting it instead of leaving it alone.
  it('a secret known only from the stored row, not the plugin\'s declared secrets, still skips the mask write', async () => {
    booted = await bootAndLogin({ spores: configurable })
    const { app, served, cookie } = booted
    writeSetting(served.state.db, 'needs-config', 'token', 'old-secret', true)
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { token: REDACTED },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ ok: true, unchanged: ['token'] })
    expect(readSettings(served.state.db, 'needs-config')).toEqual({ token: 'old-secret' })
  })

  it('refuses enable by naming every missing field, not just the first', async () => {
    booted = await bootAndLogin({ spores: configurableTwoFields })
    const { app, cookie } = booted
    const response = await app.inject({
      method: 'POST', url: '/api/plugins/needs-config/enable', headers: { cookie },
    })
    expect(response.statusCode).toBe(400)
    const body = response.json<{ error: { message: string, detail: string } }>()
    // Rendered text: the message itself, not only detail, must be the real sentence.
    expect(body.error.message).toBe("plugin 'needs-config' could not be enabled")
    // Both field names, through `refusal.config.issueAt`'s nesting (§2.4): an implementation
    // that dropped the issue's path renders two identical clauses naming nothing, and one built
    // from issues[0] renders one clause.
    expect(body.error.detail).toContain('url')
    expect(body.error.detail).toContain('token')
    expect(body.error.detail)
      .toBe('configuration is incomplete: url: missing required field, token: missing required field')
  })

  it('renders that same refusal in the request locale, and differently in each', async () => {
    booted = await bootAndLogin({ spores: configurableTwoFields })
    const { app, cookie } = booted
    const en = await app.inject({
      method: 'POST', url: '/api/plugins/needs-config/enable', headers: { cookie },
    })
    const fr = await app.inject({
      method: 'POST', url: '/api/plugins/needs-config/enable', headers: { cookie, 'accept-language': 'fr' },
    })
    // The discriminating fixture: without a second locale, a hardcoded French string would pass.
    expect(en.json<{ error: { detail: string } }>().error.detail)
      .toBe('configuration is incomplete: url: missing required field, token: missing required field')
    // The French joiner too: `issueAt` carries its own typography per locale.
    expect(fr.json<{ error: { detail: string } }>().error.detail)
      .toBe('la configuration est incomplète : url : missing required field, token : missing required field')
  })

  it('serves a JSON Schema a form generator can use', async () => {
    booted = await bootAndLogin({ spores: configurable })
    const { app, cookie } = booted
    const body = (await app.inject({
      method: 'GET', url: '/api/plugins/needs-config/schema', headers: { cookie },
    })).json<{ available: boolean }>()
    expect(body).toMatchObject({ available: true })
  })

  // fixtures/ping declares no configSchema at all, so it takes the first of formSchemaOf's
  // refusal branches — the one measured reaching a French operator untranslated.
  it('translates a schema refusal into the request locale', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted
    const answer = await app.inject({
      method: 'GET', url: '/api/plugins/ping/schema', headers: { cookie, 'accept-language': 'fr' },
    })
    expect(answer.statusCode).toBe(200)
    expect(answer.json()).toMatchObject({
      available: false, reason: 'ce plugin ne prend aucune configuration',
    })
  })

  // ping's refusal takes no parameter, so only a refusal that interpolates one pins reasonParams.
  it('translates a schema refusal with its parameters in place', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted
    recordInstall(booted.served.state.db, 'vanished', 'rhiza')
    const answer = await app.inject({
      method: 'GET', url: '/api/plugins/vanished/schema', headers: { cookie, 'accept-language': 'fr' },
    })
    expect(answer.statusCode).toBe(200)
    expect(answer.json()).toEqual({
      available: false, reason: 'aucune spore nommée « vanished » n\'est présente sur le disque',
    })
  })

  it('answers English when the request asks for it', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted
    const answer = await app.inject({
      method: 'GET', url: '/api/plugins/ping/schema', headers: { cookie, 'accept-language': 'en' },
    })
    expect(answer.json()).toMatchObject({ reason: 'this plugin takes no configuration' })
  })

  it('404s on a plugin that is not installed', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted
    const response = await app.inject({ method: 'GET', url: '/api/plugins/ghost', headers: { cookie } })
    expect(response.statusCode).toBe(404)
    // Rendered text, not just the status: the translator falls back to the raw key on a
    // typo or a missing catalogue entry, which a status-only assertion cannot catch.
    expect(response.json<{ error: { message: string } }>().error.message)
      .toBe("no plugin named 'ghost' is installed")
  })

  it('404s on enable, disable, schema and settings for a plugin that is not installed', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted
    const requests = [
      { method: 'POST' as const, url: '/api/plugins/ghost/enable' },
      { method: 'POST' as const, url: '/api/plugins/ghost/disable' },
      { method: 'GET' as const, url: '/api/plugins/ghost/schema' },
      { method: 'GET' as const, url: '/api/plugins/ghost/settings' },
      { method: 'PUT' as const, url: '/api/plugins/ghost/settings', payload: {} },
    ]
    for (const request of requests) {
      const response = await app.inject({ ...request, headers: { cookie } })
      expect(response.statusCode).toBe(404)
    }
  })

  it('refuses an undeclared setting by naming every offending key, writing none of them', async () => {
    booted = await bootAndLogin({ spores: configurableTwoFields })
    const { app, served, cookie } = booted
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { url: 'http://example', bogus: 'x', alsoBogus: 'y' },
    })
    expect(response.statusCode).toBe(400)
    const body = response.json<{ error: { message: string, detail: string[] } }>()
    // detail is structured (§9): a form highlighting fields must not have to parse a
    // localized sentence back apart to find them.
    expect(body.error.detail).toEqual(['bogus', 'alsoBogus'])
    // The message still names them too, in order — this is what item 2's rendered-text
    // rule pins for this key.
    // The `common` wording the mycelium's own refusal uses, plural branch included: the route
    // no longer carries a `core` twin of this verdict.
    expect(body.error.message).toBe("plugin 'needs-config' declares no settings: bogus, alsoBogus")
    // The whole write is refused: a partial write would leave 'url' recorded.
    expect(served.state.db.select().from(pluginSetting).all()).toEqual([])
  })

  it('says a restart is required once germinated, and not while still degraded', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted
    const germinated = await app.inject({ method: 'POST', url: '/api/plugins/ping/disable', headers: { cookie } })
    expect(germinated.json<{ restartRequired: boolean }>().restartRequired).toBe(true)
    await closeBooted(booted)
    rmSync(booted.dir, { recursive: true, force: true })

    booted = await bootAndLogin({ spores: cyclingPair })
    const degraded = await booted.app.inject({
      method: 'POST', url: '/api/plugins/alpha/disable', headers: { cookie: booted.cookie },
    })
    // Nothing is running yet, so a retry — not a process restart — is what applies it.
    expect(degraded.json<{ restartRequired: boolean }>().restartRequired).toBe(false)
  })

  it('rolls back the whole write when the database itself fails partway through', async () => {
    booted = await bootAndLogin({ spores: configurableTwoFields })
    const { app, served, cookie } = booted
    // Same injection technique as config/lifecycle.test.ts's `failingAfter`: 'url''s
    // insert genuinely runs, then 'token''s throws. Proves db.transaction(), not a bare
    // loop, is what makes the pair atomic.
    let inserts = 0
    const db = served.state.db
    const failingDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === 'insert') {
          inserts += 1
          if (inserts > 1) return () => { throw new Error('write failed mid-transaction') }
        }
        return Reflect.get(target, prop, receiver) as unknown
      },
    })
    Object.assign(served.state, { db: failingDb })
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { url: 'http://example', token: 'abc' },
    })
    expect(response.statusCode).toBe(500)
    Object.assign(served.state, { db })
    // 'url' had already been inserted for real; its absence here is the rollback.
    expect(db.select().from(pluginSetting).all()).toEqual([])
  })

  it('accepts settings by the plural case: both declared keys land in one write', async () => {
    booted = await bootAndLogin({ spores: configurableTwoFields })
    const { app, cookie } = booted
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/needs-config/settings', headers: { cookie },
      payload: { url: 'http://example', token: 'abc' },
    })
    expect(response.statusCode).toBe(200)
    const body = (await app.inject({
      method: 'GET', url: '/api/plugins/needs-config/settings', headers: { cookie },
    })).json<Record<string, string>>()
    expect(body).toEqual({ url: 'http://example', token: 'abc' })
  })

  // Every other settings test uses a fixture that publishes a schema, so `undeclaredKeys`
  // could refuse *every* key on the unguarded path with the whole suite green (campaign
  // M50) — shutting the operator out of the one surface `jsonschema.ts:17` tells them to use.
  it('writes a setting for a plugin that publishes no JSON Schema, which is the unguarded case by design', async () => {
    booted = await bootAndLogin({ spores: noJsonSchema })
    const { app, cookie } = booted
    const schema = (await app.inject({
      method: 'GET', url: '/api/plugins/freeform/schema', headers: { cookie },
    })).json<{ available: boolean }>()
    expect(schema.available).toBe(false)
    // Discriminates the early `if (!form.available) return form` return: the discriminated
    // union promises exactly {available: false, reason}, no stray `secrets` key.
    expect(Object.keys(schema as object).sort()).toEqual(['available', 'reason'])
    const response = await app.inject({
      method: 'PUT', url: '/api/plugins/freeform/settings', headers: { cookie },
      payload: { anything: 'goes', andAnother: 2 },
    })
    expect(response.statusCode).toBe(200)
    expect((await app.inject({
      method: 'GET', url: '/api/plugins/freeform/settings', headers: { cookie },
    })).json<Record<string, unknown>>()).toEqual({ anything: 'goes', andAnother: 2 })
  })

  // The only fixture emitting `additionalProperties` at all: without it both halves of
  // `open`'s `&&` answer the same everywhere, so dropping the `!== false` half survived
  // (campaign M51) and a strictObject plugin would silently accept a typo'd key.
  it('refuses an undeclared key against a closed schema, which is not the same as an absent additionalProperties', async () => {
    booted = await bootAndLogin({ spores: closedJsonSchema })
    const { app, cookie } = booted
    const refused = await app.inject({
      method: 'PUT', url: '/api/plugins/strict/settings', headers: { cookie },
      payload: { nope: 1 },
    })
    expect(refused.statusCode).toBe(400)
    expect(refused.json<{ error: { message: string, detail: string[] } }>().error).toMatchObject({
      code: 'validation',
      message: "plugin 'strict' declares no setting: nope",
      detail: ['nope'],
    })
    // Not simply refusing everything: the declared key still writes.
    expect((await app.inject({
      method: 'PUT', url: '/api/plugins/strict/settings', headers: { cookie },
      payload: { token: 'abc' },
    })).statusCode).toBe(200)
  })
})

// Spec §8 says "validated against the plugin's schema" and the route validated key *names*
// only, so `{ port: 'not-a-number' }` was written with 200 and the operator learned about it
// at the next boot, from a plugin gone dormant (review, Important 3).
describe('PUT /api/plugins/:name/settings validates the values', () => {
  it('refuses a value through the whole-object schema even though the plugin also exposes a permissive shape, and writes nothing', async () => {
    booted = await bootAndLogin({ spores: mixedFieldSchema })
    const { app, cookie } = booted
    const refused = await app.inject({
      method: 'PUT', url: '/api/plugins/mixed/settings', headers: { cookie },
      payload: { port: 'not-a-number', label: 'fine' },
    })
    expect(refused.statusCode).toBe(400)
    const error = refused.json<{ error: { code: string, message: string, detail: unknown } }>().error
    expect(error.code).toBe('validation')
    expect(error.message).toBe("plugin 'mixed' rejected the value given for: port")
    // §9: detail carries the plugin's own issues, so a form can highlight the field. Rendered
    // here (task 11): the fixture's issue carries no messageKey, so it falls back to its literal
    // English message unlocalized (design §5.3).
    expect(error.detail).toEqual([{ key: 'port', messages: ['expected a number'] }])
    // All-or-nothing: the sound key travelled in the same body and must not have landed.
    expect((await app.inject({
      method: 'GET', url: '/api/plugins/mixed/settings', headers: { cookie },
    })).json<Record<string, unknown>>()).toEqual({})
  })

  it('threads the request locale into rejectedSettings without changing a keyless message', async () => {
    booted = await bootAndLogin({ spores: mixedFieldSchema })
    const { app, cookie } = booted
    const refused = await app.inject({
      method: 'PUT', url: '/api/plugins/mixed/settings', headers: { cookie, 'accept-language': 'fr' },
      payload: { port: 'not-a-number', label: 'fine' },
    })
    expect(refused.statusCode).toBe(400)
    const error = refused.json<{ error: { message: string, detail: unknown } }>().error
    // The wrapper is rendered in French, proving `request.locale` reached the call...
    expect(error.message).toBe("le plugin « mixed » a refusé la valeur fournie pour : port")
    // ...while the fixture's own issue carries no messageKey, so it renders unlocalized either
    // way (design §5.3) — this is what makes the wrapper, not this content, the locale signal.
    expect(error.detail).toEqual([{ key: 'port', messages: ['expected a number'] }])
  })

  it('renders detail[].messages in the request locale, from the same code path', async () => {
    booted = await bootAndLogin({ spores: minPortSchema })
    const { app, cookie } = booted
    const en = await app.inject({
      method: 'PUT', url: '/api/plugins/minport/settings', headers: { cookie },
      payload: { port: 0 },
    })
    const fr = await app.inject({
      method: 'PUT', url: '/api/plugins/minport/settings', headers: { cookie, 'accept-language': 'fr' },
      payload: { port: 0 },
    })
    // The discriminating fixture: a `common`-ref messageKey, so unlike `mixed`/`eitheror` above,
    // the per-key content itself — not just the wrapper — differs by locale.
    expect(en.json<{ error: { detail: readonly { key: string, messages: string[] }[] } }>().error.detail)
      .toEqual([{ key: 'port', messages: ['must be at least 1'] }])
    expect(fr.json<{ error: { detail: readonly { key: string, messages: string[] }[] } }>().error.detail)
      .toEqual([{ key: 'port', messages: ['doit valoir au moins 1'] }])
  })

  it('accepts the same keys once every value parses', async () => {
    booted = await bootAndLogin({ spores: mixedFieldSchema })
    const { app, cookie } = booted
    expect((await app.inject({
      method: 'PUT', url: '/api/plugins/mixed/settings', headers: { cookie },
      payload: { port: 8080, label: 'fine' },
    })).statusCode).toBe(200)
    expect((await app.inject({
      method: 'GET', url: '/api/plugins/mixed/settings', headers: { cookie },
    })).json<Record<string, unknown>>()).toEqual({ port: 8080, label: 'fine' })
  })

  // `defineConfig` publishes safeParse alone, so a shape-only fix would be inert for every
  // plugin written the documented way: this fixture has no shape at all.
  it('refuses a bad value through the whole-object schema a defineConfig plugin publishes', async () => {
    booted = await bootAndLogin({ spores: definedSchema })
    const { app, cookie } = booted
    const refused = await app.inject({
      method: 'PUT', url: '/api/plugins/defined/settings', headers: { cookie },
      payload: { port: 'not-a-number' },
    })
    expect(refused.statusCode).toBe(400)
    expect(refused.json<{ error: { message: string } }>().error.message)
      .toBe("plugin 'defined' rejected the value given for: port")
  })

  // septum documents `path: []` as a whole-object refusal and the kit certifies one, so the
  // per-key filter answered [] and this PUT was written with 200 (review, Important 1).
  it('refuses a whole-object rejection and highlights every key it was given', async () => {
    booted = await bootAndLogin({ spores: eitherOrSchema })
    const { app, cookie } = booted
    const refused = await app.inject({
      method: 'PUT', url: '/api/plugins/eitheror/settings', headers: { cookie },
      payload: { socket: '/tmp/s', tcp: 'host:1' },
    })
    expect(refused.statusCode).toBe(400)
    const error = refused.json<{ error: { message: string, detail: unknown } }>().error
    expect(error.message).toBe("plugin 'eitheror' rejected the value given for: socket, tcp")
    expect(error.detail).toEqual([
      { key: 'socket', messages: ['socket or tcp, not both'] },
      { key: 'tcp', messages: ['socket or tcp, not both'] },
    ])
    expect((await app.inject({
      method: 'GET', url: '/api/plugins/eitheror/settings', headers: { cookie },
    })).json<Record<string, unknown>>()).toEqual({})
  })

  // The property that rules out validating the merged object, which is §8's literal reading:
  // a required field the operator has not filled in yet is enablePlugin's business, not this
  // route's, or a two-field form could never be filled one field at a time.
  it('accepts a partial write although a required key is still missing', async () => {
    booted = await bootAndLogin({ spores: definedSchema })
    const { app, cookie } = booted
    expect((await app.inject({
      method: 'PUT', url: '/api/plugins/defined/settings', headers: { cookie },
      payload: { label: 'later' },
    })).statusCode).toBe(200)
    // And the refusal that proves the acceptance above is not blanket tolerance.
    expect((await app.inject({
      method: 'PUT', url: '/api/plugins/defined/settings', headers: { cookie },
      payload: { label: 7 },
    })).statusCode).toBe(400)
  })
})

/**
 * The managed root is not a configured spores root, so every disk lookup that reads
 * `sporesDirs` alone is blind to an inoculated spore — and each of these three guards
 * fails open rather than closed when it cannot find the module (design §9, §12).
 */
describe('a spore installed into the managed root', () => {
  const MANIFEST = 'kind: enzyme\nname: keyring\nseptum: "^1.0"\n'
    + 'commands:\n  - name: keyring\n    description: Report the configured setting\n    code: handleConfigured\n'

  const MODULE = `
    export default {
      configSchema: {
        secrets: ['token'],
        safeParse: (input) => (typeof input?.token === 'string'
          ? { success: true, data: input }
          : { success: false, error: { issues: [{ path: ['token'], message: 'missing required field' }] } }),
        toJsonSchema: () => ({
          type: 'object',
          properties: { token: { type: 'string' }, url: { type: 'string' } },
          required: ['token'],
        }),
      },
      create: () => ({ handlers: { handleConfigured: async () => {} } }),
    }
  `

  async function inoculateKeyring(b: LoggedIn): Promise<void> {
    const { db, config } = b.served.state
    const source = addSource(db, {
      label: 'Someone else', driver: 'github', location: 'https://github.com/o/r',
    })
    const tarball = await bundleOf('keyring', { 'spore.yaml': MANIFEST, 'index.js': MODULE })
    const driver = {
      list: () => Promise.resolve([{ name: 'keyring', strain: '0.2.0' }]),
      strains: () => Promise.resolve(['0.2.0']),
      detail: () => Promise.resolve({
        name: 'keyring', kind: 'enzyme' as const, description: '', septum: '^1.0',
        demands: { requires: [], scopes: [], externals: [], commands: [] },
      }),
      fetch: (_name: string, strain: string) => Promise.resolve({ tarball, strain }),
    }
    const result = await inoculate({
      db,
      sporesDirs: config.sporesDirs,
      managedRoot: managedRoot(config.databaseFile),
      logger: silentLogger(),
      driverFor: () => driver,
    }, { sourceId: source.id, name: 'keyring' })
    if (!result.ok) throw new Error(`the fixture failed to install: ${result.reason}`)
  }

  it('refuses an undeclared key, refuses an invalid value and stores its credential masked', async () => {
    booted = await bootAndLogin({ spores: configurable })
    await inoculateKeyring(booted)
    const { app, cookie } = booted

    // The plural case: a route reading only issues[0] would name one of the two.
    const undeclared = await app.inject({
      method: 'PUT', url: '/api/plugins/keyring/settings', headers: { cookie },
      payload: { token: 's3cret', notADeclaredKey: 42, alsoUndeclared: 'x' },
    })
    expect(undeclared.statusCode).toBe(400)
    expect(undeclared.json<{ error: { detail: string[] } }>().error.detail.sort())
      .toEqual(['alsoUndeclared', 'notADeclaredKey'])

    const invalid = await app.inject({
      method: 'PUT', url: '/api/plugins/keyring/settings', headers: { cookie },
      payload: { token: 42 },
    })
    expect(invalid.statusCode).toBe(400)

    // The positive beside both negatives: a declared, valid write is accepted.
    const accepted = await app.inject({
      method: 'PUT', url: '/api/plugins/keyring/settings', headers: { cookie },
      payload: { token: 's3cret', url: 'https://example.test' },
    })
    expect(accepted.statusCode).toBe(200)

    // Masked on the wire, intact in the database — the flag is written, not merely honoured.
    const read = (await app.inject({
      method: 'GET', url: '/api/plugins/keyring/settings', headers: { cookie },
    })).json<Record<string, unknown>>()
    expect(read).toEqual({ token: REDACTED, url: 'https://example.test' })
    expect(readSettings(booted.served.state.db, 'keyring')).toEqual({ token: 's3cret', url: 'https://example.test' })
  })

  it('publishes its form schema and refuses to enable it until the required field is set', async () => {
    booted = await bootAndLogin({ spores: configurable })
    await inoculateKeyring(booted)
    const { app, cookie } = booted

    const refused = await app.inject({ method: 'POST', url: '/api/plugins/keyring/enable', headers: { cookie } })
    expect(refused.statusCode).toBe(400)

    const schema = (await app.inject({
      method: 'GET', url: '/api/plugins/keyring/schema', headers: { cookie },
    })).json<{ available: boolean, schema?: { required?: string[] } }>()
    expect(schema.available).toBe(true)
    expect(schema.schema?.required).toEqual(['token'])

    await app.inject({
      method: 'PUT', url: '/api/plugins/keyring/settings', headers: { cookie },
      payload: { token: 's3cret' },
    })
    // The control for the refusal above: the same route, same spore, once the field is set.
    const enabled = await app.inject({ method: 'POST', url: '/api/plugins/keyring/enable', headers: { cookie } })
    expect(enabled.statusCode).toBe(200)
  })

  // spec §4.2: the consent moment. Before this the detail route answered scopes: [] for a
  // disabled plugin, which reads as 'this plugin asks for nothing' at the enable decision.
  it('answers the demands of a disabled plugin, read from its manifest on disk', async () => {
    booted = await bootAndLogin({ spores: configurable })
    await inoculateKeyring(booted)
    const { app, cookie } = booted

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins/keyring', headers: { cookie },
    })).json<{
      state: string
      demands?: { commands: { name: string, capabilities: string[] }[] }
      mounted?: string[]
    }>()

    expect(body.state).toBe('disabled')
    // Present at all is the property: the manifest was read while nothing germinated it.
    expect(body.demands).toBeDefined()
    expect(body.demands?.commands).toEqual([{ name: 'keyring', capabilities: [] }])
    // Not germinated, so nothing was mounted — and absent, never [].
    expect(body.mounted).toBeUndefined()
  })

  // spec §5: before this, an enabled install awaiting germination was dropped from the list
  // entirely, so the screen an operator lands on after enabling did not show the plugin.
  it('reports an enabled install awaiting germination as pending, having reported it disabled', async () => {
    booted = await bootAndLogin({ spores: configurable })
    await inoculateKeyring(booted)
    const { app, cookie } = booted
    const listed = async (): Promise<{ state: string, enabled: boolean } | undefined> => {
      const groups = (await app.inject({
        method: 'GET', url: '/api/plugins', headers: { cookie },
      })).json<Record<string, { name: string, state: string, enabled: boolean }[]>>()
      return Object.values(groups).flat().find((p) => p.name === 'keyring')
    }

    expect(await listed()).toMatchObject({ state: 'disabled', enabled: false })

    await app.inject({
      method: 'PUT', url: '/api/plugins/keyring/settings', headers: { cookie },
      payload: { token: 's3cret' },
    })
    const enabled = await app.inject({ method: 'POST', url: '/api/plugins/keyring/enable', headers: { cookie } })
    expect(enabled.statusCode).toBe(200)

    expect(await listed()).toMatchObject({ state: 'pending', enabled: true })
  })
})

// An advisory inhibitor that mounts a scope. No fixture does: `fixtures/gate` is an inhibitor
// and declares no `requires`, so the inhibitor branch of mountedScopesOf was pinned by nothing.
const scopedInhibitor: SporeWriter = (sporesDir) => {
  writeSpore(sporesDir, 'watcher', {
    'spore.yaml': [
      'kind: inhibitor', 'name: watcher', 'septum: "^1.0"', 'enforcing: false',
      'requires:', '  - rhiza: mycelium', '    scopes: [principals.read]', '',
    ].join('\n'),
    'src/index.ts': `
      export default {
        create: () => ({
          inspect: async () => ({ allow: true }),
        }),
      }
    `,
  })
}

// spec §4.3: declared and mounted are two fields because they can disagree, and a
// disagreement is information. One field whose source depends on the plugin's state is the
// "two halves each correct, the pair broken" shape ten whole-branch reviews have found.
describe('GET /api/plugins/:name, declared against mounted', () => {
  let booted: LoggedIn | undefined
  afterEach(async () => {
    if (booted === undefined) return
    await closeBooted(booted)
    booted = undefined
  })

  it('answers what a germinated enzyme declared and what germination mounted, and they agree', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins/help', headers: { cookie },
    })).json<{
      state: string
      demands?: { requires: unknown[], scopes: string[] }
      mounted?: string[]
    }>()

    expect(body.state).toBe('germinated')
    expect(body.demands?.requires).toEqual([
      { targets: ['mycelium'], anyOf: false, optional: false, scopes: ['commands.read'] },
    ])
    expect(body.demands?.scopes).toEqual(['commands.read'])
    expect(body.mounted).toEqual(['commands.read'])
  })

  it('answers an empty mounted set for a germinated hypha, never an absent one', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins/console', headers: { cookie },
    })).json<{ state: string, mounted?: string[] }>()

    expect(body.state).toBe('germinated')
    // [] and absent are different facts: a hypha mounts nothing, it is not un-germinated.
    expect(body.mounted).toEqual([])
  })

  it('answers a germinated inhibitor its own mounted scopes, not an absent set', async () => {
    booted = await bootAndLogin({ spores: scopedInhibitor })
    const { app, cookie } = booted

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins/watcher', headers: { cookie },
    })).json<{ state: string, demands?: { scopes: string[] }, mounted?: string[] }>()

    expect(body.state).toBe('germinated')
    expect(body.demands?.scopes).toEqual(['principals.read'])
    expect(body.mounted).toEqual(['principals.read'])
  })

  // Whole-system degraded (cyclingPair), not one plugin's own state: mountedScopesOf's top
  // check answers undefined for every plugin, but findSpore reads the manifest off disk
  // regardless of germination, so demands stays present while mounted stays absent.
  it('answers demands but not mounted for any plugin while the whole substrate is degraded', async () => {
    booted = await bootAndLogin({ spores: cyclingPair })
    const { app, cookie } = booted
    expect(booted.served.state.germination.status).toBe('degraded')

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins/alpha', headers: { cookie },
    })).json<{
      state: string
      commands: string[]
      scopes: string[]
      demands?: { requires: unknown[] }
      mounted?: string[]
    }>()

    expect(body.state).toBe('unknown')
    expect(body.commands).toEqual([])
    expect(body.scopes).toEqual([])
    expect(body.demands?.requires).toEqual([
      { targets: ['beta'], anyOf: false, optional: false, scopes: [] },
    ])
    expect(body.mounted).toBeUndefined()
  })

  // Superseded by task 12, on purpose: the list now carries the manifest-declared scopes too,
  // since a dormant plugin has nothing in the registry to mount from and could not otherwise
  // answer its 1c card. `demands`, the fuller consent shape, stays detail-only.
  it('carries the manifest-declared scopes on the list, but never the fuller demands shape', async () => {
    booted = await bootAndLogin()
    const { app, cookie } = booted

    const groups = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie },
    })).json<Record<string, { name: string, scopes: string[] }[]>>()
    const entries = Object.values(groups).flat()

    expect(entries.length).toBeGreaterThan(5)
    expect(entries.every((e) => !('demands' in e))).toBe(true)
    expect(entries.find((e) => e.name === 'help')?.scopes).toEqual(['commands.read'])
  })
})

describe('the plugin description and a dormant plugin\'s commands', () => {
  // A manifest whose own description mirrors its command's key (the vault/keep/broke
  // convention, plan phase 9.75A task 4): it must resolve in the plugin's own domain,
  // never reach the operator as the bare 'command.<name>.description' key.
  it('resolves a manifest description that is itself a catalogue key, in the request locale', async () => {
    booted = await bootAndLogin({
      spores: (dir) => {
        writeSpore(dir, 'keyed', {
          'spore.yaml': 'kind: enzyme\nname: keyed\nseptum: "^1.0"\n'
            + 'description: command.keyed.description\n'
            + 'commands:\n  - name: keyed\n    description: command.keyed.description\n    respond: keyed.text\n',
          'translations/en.yaml': 'command:\n  keyed:\n    description: Report a keyed setting\nkeyed:\n  text: ok\n',
          'translations/fr.yaml': 'command:\n  keyed:\n    description: Signale un réglage clé\nkeyed:\n  text: ok\n',
        })
      },
    })
    const { app, cookie } = booted
    const en = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie, 'accept-language': 'en' },
    })).json<{ enzyme: { name: string, description?: string }[] }>()
    const fr = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie, 'accept-language': 'fr' },
    })).json<{ enzyme: { name: string, description?: string }[] }>()
    expect(en.enzyme.find((p) => p.name === 'keyed')?.description).toBe('Report a keyed setting')
    expect(fr.enzyme.find((p) => p.name === 'keyed')?.description).toBe('Signale un réglage clé')
  })

  // The 'broke' fixture's own shape (task 4): a required, unset setting keeps it dormant, and
  // germinate.ts never loads a dormant spore's catalogue (design §5.2's unfinished half), so
  // the raw key is the designed answer here, not a regression the translator can fix.
  it('answers the raw key for a dormant plugin, whose catalogue was never loaded', async () => {
    booted = await bootAndLogin({
      spores: (dir) => {
        writeSpore(dir, 'needs-config', {
          'spore.yaml': 'kind: enzyme\nname: needs-config\nseptum: "^1.0"\n'
            + 'description: command.keyed.description\n'
            + 'commands:\n  - name: keyed\n    description: command.keyed.description\n    code: handleKeyed\n',
          'src/index.ts': configSchemaModule(['token']),
          'translations/en.yaml': 'command:\n  keyed:\n    description: Report a keyed setting\n',
        })
      },
    })
    const { app, cookie } = booted
    const body = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie },
    })).json<{ enzyme: { name: string, state: string, description?: string }[] }>()
    const dormant = body.enzyme.find((p) => p.name === 'needs-config')
    expect(dormant?.state).toBe('dormant')
    expect(dormant?.description).toBe('command.keyed.description')
  })

  it('carries the manifest description on a germinated plugin', async () => {
    booted = await bootAndLogin({
      spores: (dir) => {
        writeSpore(dir, 'greeter', {
          'spore.yaml': 'kind: enzyme\nname: greeter\nseptum: "^1.0"\n'
            + 'description: Greets a new sender\n'
            + 'commands:\n  - name: hello\n    description: command.hello.description\n    respond: hello.text\n',
          'translations/en.yaml': 'command:\n  hello:\n    description: Say hello\nhello:\n  text: Hi\n',
        })
      },
    })
    const { app, cookie } = booted

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie },
    })).json<{ enzyme: { name: string, description?: string }[] }>()

    expect(body.enzyme.find((p) => p.name === 'greeter')?.description).toBe('Greets a new sender')
  })

  // inventory §3 row 11: listPlugins gives every non-germinated entry commands: [], so the
  // dead-command list 1c shows has no source until the route reads the manifest itself.
  it('lists the declared commands of a dormant plugin, which never germinated', async () => {
    booted = await bootAndLogin({
      spores: (dir) => {
        writeSpore(dir, 'orphan', {
          'spore.yaml': 'kind: enzyme\nname: orphan\nseptum: "^1.0"\n'
            + 'description: Needs a rhiza nobody installed\n'
            + 'commands:\n'
            + '  - name: first\n    description: command.first.description\n    respond: first.text\n'
            + '  - name: second\n    description: command.second.description\n    respond: second.text\n'
            + 'requires:\n  - rhiza: nowhere\n',
          'translations/en.yaml': 'command:\n  first:\n    description: One\n  second:\n    description: Two\n'
            + 'first:\n  text: a\nsecond:\n  text: b\n',
        })
      },
    })
    const { app, cookie } = booted

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie },
    })).json<{ enzyme: { name: string, state: string, commands: string[], description?: string }[] }>()
    const orphan = body.enzyme.find((p) => p.name === 'orphan')

    expect(orphan?.state).toBe('dormant')
    // Both, not the first: a `.commands[0]`-shaped implementation passes a one-command fixture.
    expect(orphan?.commands).toEqual(['first', 'second'])
    expect(orphan?.description).toBe('Needs a rhiza nobody installed')
  })

  // Task 12: the registry has no entry for a dormant plugin, so its scopes must come off the
  // manifest on disk, exactly like the commands above.
  it('lists the declared mycelium scopes of a dormant plugin, across every requirement', async () => {
    booted = await bootAndLogin({
      spores: (dir) => {
        writeSpore(dir, 'scoped-orphan', {
          'spore.yaml': 'kind: enzyme\nname: scoped-orphan\nseptum: "^1.0"\n'
            + 'commands:\n  - name: noop\n    description: command.noop.description\n    respond: noop.text\n'
            + 'requires:\n'
            + '  - rhiza: nowhere\n'
            + '  - rhiza: mycelium\n    scopes: [plugins.read]\n'
            + '  - rhiza: mycelium\n    scopes: [health.read]\n',
          'translations/en.yaml': 'command:\n  noop:\n    description: No-op\nnoop:\n  text: ok\n',
        })
      },
    })
    const { app, cookie } = booted

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie },
    })).json<{ enzyme: { name: string, state: string, scopes: string[] }[] }>()
    const scoped = body.enzyme.find((p) => p.name === 'scoped-orphan')

    expect(scoped?.state).toBe('dormant')
    // Both requirements, not only the first: the mycelium scope model is per-requirement.
    expect(scoped?.scopes).toEqual(['plugins.read', 'health.read'])
  })

  // A germinated enzyme's `commands` are the names a caller types, so an alias must win over
  // the manifest's declared name — the one fixture where the two disagree.
  it('reports a renamed command under its alias, not under the name the manifest declared', async () => {
    booted = await bootAndLogin({
      spores: (dir) => {
        writeSpore(dir, 'greeter2', {
          'spore.yaml': 'kind: enzyme\nname: greeter2\nseptum: "^1.0"\n'
            + 'commands:\n  - name: hello\n    description: command.hello.description\n    respond: hello.text\n',
          'translations/en.yaml': 'command:\n  hello:\n    description: Say hello\nhello:\n  text: Hi\n',
        })
      },
    })
    const { app, served, cookie } = booted
    setAlias(served.state.db, 'greeter2', 'hello', 'salut')

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie },
    })).json<{ enzyme: { name: string, commands: string[] }[] }>()

    expect(body.enzyme.find((p) => p.name === 'greeter2')?.commands).toEqual(['salut'])
  })

  // The registry's own manifest wins over the re-read from disk: the route reports what
  // germinated, not what someone edited under the running bot. A germinated spore is the
  // only fixture where the two sources can disagree.
  it('keeps the germinated manifest description when the file on disk has since changed', async () => {
    let sporeDir = ''
    booted = await bootAndLogin({
      spores: (dir) => {
        sporeDir = join(dir, 'drifter')
        writeSpore(dir, 'drifter', {
          'spore.yaml': 'kind: enzyme\nname: drifter\nseptum: "^1.0"\n'
            + 'description: What germination read\n'
            + 'commands:\n  - name: drift\n    description: command.drift.description\n    respond: drift.text\n',
          'translations/en.yaml': 'command:\n  drift:\n    description: Drift\ndrift:\n  text: d\n',
        })
      },
    })
    const { app, cookie } = booted
    writeFileSync(
      join(sporeDir, 'spore.yaml'),
      'kind: enzyme\nname: drifter\nseptum: "^1.0"\ndescription: Edited after boot\n'
      + 'commands:\n  - name: drift\n    description: command.drift.description\n    respond: drift.text\n',
    )

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie },
    })).json<{ enzyme: { name: string, state: string, description?: string }[] }>()
    const drifter = body.enzyme.find((p) => p.name === 'drifter')

    expect(drifter?.state).toBe('germinated')
    expect(drifter?.description).toBe('What germination read')
  })

  /**
   * The old fixture was `cyclingPair` — two rhizas, and no rhiza can declare a command whatever
   * the fallback does, so the assertion could not fail. Here an enzyme declaring two sits beside
   * a rhiza that declares none and an enzyme whose manifest declares none at all: the last does
   * not parse (septum requires `commands.min(1)`), so it lands in `unknown`, which is the only
   * shape an enzyme with no commands can take.
   */
  it('fills the commands of a kind that declares them and leaves every other kind empty', async () => {
    booted = await bootAndLogin({
      spores: (dir) => {
        writeSpore(dir, 'greeter', {
          'spore.yaml': 'kind: enzyme\nname: greeter\nseptum: "^1.0"\ncommands:\n'
            + '  - name: hello\n    description: command.hello.description\n    respond: hello.text\n'
            + '  - name: farewell\n    description: command.farewell.description\n    respond: farewell.text\n',
          'translations/en.yaml': 'command:\n  hello:\n    description: Say hello\n'
            + '  farewell:\n    description: Say goodbye\nhello:\n  text: Hi\nfarewell:\n  text: Bye\n',
        })
        writeSpore(dir, 'silent', { 'spore.yaml': 'kind: rhiza\nname: silent\nseptum: "^1.0"\n' })
        writeSpore(dir, 'commandless', { 'spore.yaml': 'kind: enzyme\nname: commandless\nseptum: "^1.0"\n' })
      },
    })
    const { app, cookie } = booted

    const body = (await app.inject({
      method: 'GET', url: '/api/plugins', headers: { cookie },
    })).json<PluginGroups>()

    // Both, not the first: a `.commands[0]`-shaped read passes a one-command fixture.
    expect(body.enzyme.find((p) => p.name === 'greeter')?.commands).toEqual(['hello', 'farewell'])
    expect(body.rhiza.find((p) => p.name === 'silent')?.commands).toEqual([])
    expect(body.unknown.find((p) => p.name === 'commandless')?.commands).toEqual([])
  })
})
