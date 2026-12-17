import { expect, test } from 'bun:test'
import { z } from 'zod'
import { defineConfig } from '../../src/config.js'
import { configSchemaFailures } from '../../src/conformance/config-checks.js'
import { declaredCatalogKeys } from '../../src/conformance/catalog-keys.js'

const schema = defineConfig(z.object({
  path: z.string().refine((v) => v.startsWith('/'), { error: () => 'config.path.relative' }),
}))

test('a refine key no catalogue declares is a conformance failure', () => {
  const failures = configSchemaFailures(schema, { path: '/ok' }, { path: 'rel' }, {
    en: { config: { other: 'something else' } },
  })
  expect(failures).toEqual([
    "configSchema refuses with key 'config.path.relative', which no supplied catalogue declares",
  ])
})

test('a refine key one catalogue declares passes — a partial contribution is legal', () => {
  // design §7.2 cascades a missing locale to the default, so demanding every locale would fail a
  // plugin the runtime germinates.
  expect(configSchemaFailures(schema, { path: '/ok' }, { path: 'rel' }, {
    en: { config: { path: { relative: 'must be absolute' } } },
    fr: {},
  })).toEqual([])
})

test('no catalogues supplied means no claim to translate, so no failure', () => {
  expect(configSchemaFailures(schema, { path: '/ok' }, { path: 'rel' })).toEqual([])
})

test('a common ref is not checked: the core owns that domain and the kit cannot see it', () => {
  const builtin = defineConfig(z.object({ port: z.number().min(1) }))
  expect(configSchemaFailures(builtin, { port: 8080 }, { port: 0 }, { en: { anything: 'x' } }))
    .toEqual([])
})

test('declaredCatalogKeys flattens to dotted keys, as the runtime does', () => {
  expect([...declaredCatalogKeys({ en: { a: { b: 'x' }, c: 'y' }, fr: { d: 'z' } })].sort())
    .toEqual(['a.b', 'c', 'd'])
})

test('a catalogue that parsed to null is not a fault', () => {
  // catalog.ts reads an empty or comment-only file as a catalogue with no keys.
  expect([...declaredCatalogKeys({ en: null, fr: { a: 'x' } })]).toEqual(['a'])
})

test('a literal refine sentence is not reported when no catalogue declares any key at all', () => {
  const literal = defineConfig(z.object({
    path: z.string().refine((v) => v.startsWith('/'), { error: () => 'must be absolute' }),
  }))
  expect(configSchemaFailures(literal, { path: '/ok' }, { path: 'rel' }, {
    en: null,
    fr: {},
  })).toEqual([])
})

test('a refusal key that only fires on the empty object is caught with no invalidConfig supplied', () => {
  // readSettings hands safeParse {} before any setting is written (design §6), so a plugin's
  // first enable is exactly this probe.
  const requiredOnEmpty = defineConfig(
    z.object({ path: z.string().optional() })
      .refine((v) => v.path !== undefined, { error: () => 'config.path.required' }),
  )
  const failures = configSchemaFailures(requiredOnEmpty, { path: '/ok' }, undefined, {
    en: { config: { other: 'x' } },
  })
  expect(failures).toEqual([
    "configSchema refuses with key 'config.path.required', which no supplied catalogue declares",
  ])
})

test('a key both probes produce is reported once, not twice', () => {
  const bothProbes = defineConfig(
    z.object({ path: z.string().optional() }).refine(
      (v) => v.path !== undefined && v.path.startsWith('/'),
      { error: () => 'config.path.relative' },
    ),
  )
  const failures = configSchemaFailures(bothProbes, { path: '/ok' }, { path: 'rel' }, {
    en: { config: { other: 'x' } },
  })
  expect(failures).toEqual([
    "configSchema refuses with key 'config.path.relative', which no supplied catalogue declares",
  ])
})

/** A hand-rolled ConfigSchema whose safeParse always refuses with the given messageKey. */
function refusingWithKey(messageKey: unknown): Parameters<typeof configSchemaFailures>[0] {
  return {
    safeParse: () => ({
      success: false as const,
      error: { issues: [{ path: [], message: 'refused', messageKey }] },
    }),
  } as unknown as Parameters<typeof configSchemaFailures>[0]
}

test('a ref naming common stays silent: the core owns that catalogue and the kit cannot see it', () => {
  const schema = refusingWithKey({ domain: 'common', key: 'refusal.config.invalidType' })
  expect(configSchemaFailures(schema, undefined, undefined, { en: { anything: 'x' } })).toEqual([])
})

test('a ref naming another domain is reported: design §5.3 honours only common', () => {
  const schema = refusingWithKey({ domain: 'radarr', key: 'config.badUrl' })
  expect(configSchemaFailures(schema, undefined, undefined, { en: { anything: 'x' } })).toEqual([
    "configSchema refuses with a messageKey naming domain 'radarr' and key 'config.badUrl', which "
    + "is never honoured — only 'common' is — so it renders its English message to the operator",
  ])
})

test('a bare string messageKey still resolves against the supplied catalogue as before', () => {
  const schema = refusingWithKey('config.badUrl')
  expect(configSchemaFailures(schema, undefined, undefined, { en: { anything: 'x' } })).toEqual([
    "configSchema refuses with key 'config.badUrl', which no supplied catalogue declares",
  ])
})

test('a ref naming another domain is reported even when the supplied catalogue declares no key at all', () => {
  // Unlike a bare string, an object ref is an unambiguous translation claim — nothing declared is
  // no excuse to stay silent about a refusal that will never translate.
  const schema = refusingWithKey({ domain: 'radarr', key: 'config.badUrl' })
  expect(configSchemaFailures(schema, undefined, undefined, { en: {} })).toEqual([
    "configSchema refuses with a messageKey naming domain 'radarr' and key 'config.badUrl', which "
    + "is never honoured — only 'common' is — so it renders its English message to the operator",
  ])
})

test('a ref naming another domain is reported when no catalogues are supplied at all', () => {
  // The spore most likely to name a foreign domain is exactly the one shipping no catalogues,
  // expecting the core to translate for it. `{ en: {} }` and an omitted `catalogs` are the same
  // spore, so they must report the same.
  const schema = refusingWithKey({ domain: 'radarr', key: 'config.badUrl' })
  expect(configSchemaFailures(schema, undefined, undefined, undefined)).toEqual([
    "configSchema refuses with a messageKey naming domain 'radarr' and key 'config.badUrl', which "
    + "is never honoured — only 'common' is — so it renders its English message to the operator",
  ])
})

test('a bare string messageKey stays silent when no catalogues are supplied, as before', () => {
  const schema = refusingWithKey('config.badUrl')
  expect(configSchemaFailures(schema, undefined, undefined, undefined)).toEqual([])
})

test('a refusal key only the empty object produces is caught even when invalidConfig is supplied', () => {
  // `count: 'nope'` fails the field check, which stops zod before the object-level refine, so
  // only the {} probe can produce the key.
  const requiredOnEmpty = defineConfig(
    z.object({ path: z.string().optional(), count: z.number().optional() })
      .refine((v) => v.path !== undefined, { error: () => 'config.path.required' }),
  )
  const failures = configSchemaFailures(requiredOnEmpty, undefined, { path: '/ok', count: 'nope' }, {
    en: { config: { other: 'x' } },
  })
  expect(failures).toEqual([
    "configSchema refuses with key 'config.path.required', which no supplied catalogue declares",
  ])
})

test('a wrong-domain ref both probes produce is reported once, not twice', () => {
  const schema = refusingWithKey({ domain: 'radarr', key: 'config.badUrl' })
  expect(configSchemaFailures(schema, undefined, { anything: true }, { en: { anything: 'x' } })).toEqual([
    "configSchema refuses with a messageKey naming domain 'radarr' and key 'config.badUrl', which "
    + "is never honoured — only 'common' is — so it renders its English message to the operator",
  ])
})

test('a ref with an empty key names only its domain', () => {
  const schema = refusingWithKey({ domain: 'radarr', key: '' })
  expect(configSchemaFailures(schema, undefined, undefined, { en: { anything: 'x' } })).toEqual([
    "configSchema refuses with a messageKey naming domain 'radarr', which "
    + "is never honoured — only 'common' is — so it renders its English message to the operator",
  ])
})

test('a ref with an empty domain names no domain, so it is not a wrong-domain claim', () => {
  const schema = refusingWithKey({ domain: '', key: 'x' })
  expect(configSchemaFailures(schema, undefined, undefined, { en: { anything: 'x' } })).toEqual([])
})
