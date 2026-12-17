import { describe, expect, it } from 'bun:test'
import { z } from 'zod'
import { enzymeChecks } from '../../src/conformance/enzyme.js'
import type { EnzymeHarness } from '../../src/conformance/enzyme.js'
import { hyphaChecks } from '../../src/conformance/hypha.js'
import type { HyphaHarness } from '../../src/conformance/hypha.js'
import { inhibitorChecks } from '../../src/conformance/inhibitor.js'
import type { InhibitorHarness } from '../../src/conformance/inhibitor.js'
import { rhizaChecks } from '../../src/conformance/rhiza.js'
import type { RhizaHarness } from '../../src/conformance/rhiza.js'
import type { EnzymeContext, InhibitorContext } from '../../src/context.js'
import type { IncomingMessage } from '../../src/message.js'
import { SEPTUM_VERSION } from '../../src/version.js'

const config = z.object({ account: z.string() })

const goodHarness: HyphaHarness = {
  name: 'good',
  manifest: {
    kind: 'hypha',
    name: 'good',
    septum: '^1.0',
    capabilities: ['group_membership'],
  },
  module: {
    configSchema: config,
    create: () => ({
      async connect() {},
      listen() {},
      async stop() {},
      async send() {},
      async listGroupMembers() {
        return []
      },
    }),
  },
  validConfig: { account: '+33600000000' },
  invalidConfig: { account: 42 },
}

describe('hypha conformance checks', () => {
  it('passes a correct implementation', async () => {
    const failures = await hyphaChecks(goodHarness)
    expect(failures).toEqual([])
  })

  it('catches a manifest whose kind does not match', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      manifest: { kind: 'rhiza', name: 'good', septum: '^1.0' },
    })
    expect(failures.join(' ')).toContain('kind')
  })

  it('catches group_membership declared but not implemented', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () => ({ async connect() {}, listen() {}, async stop() {}, async send() {} }),
      },
    })
    expect(failures.join(' ')).toContain('listGroupMembers')
  })

  // The core normalises a non-array to null, so the rule an inhibitor wrote against the
  // contract stops applying instead of throwing. The kit is where that surfaces.
  it('calls listGroupMembers when a group id is supplied', async () => {
    expect(await hyphaChecks({ ...goodHarness, membershipGroupId: 'household' })).toEqual([])
  })

  it.each([['undefined', undefined], ['null', null], ['an object', {}]])(
    'catches a listGroupMembers resolving %s instead of an array',
    async (_label, value) => {
      const failures = await hyphaChecks({
        ...goodHarness,
        membershipGroupId: 'household',
        module: {
          configSchema: config,
          create: () => ({
            async connect() {}, listen() {}, async stop() {}, async send() {},
            listGroupMembers: () => Promise.resolve(value),
          }) as never,
        },
      })
      expect(failures.join(' ')).toContain('expected an array')
    },
  )

  it('does not call listGroupMembers unless a group id is supplied', async () => {
    let called = false
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () => ({
          async connect() {}, listen() {}, async stop() {}, async send() {},
          async listGroupMembers() { called = true; return [] },
        }),
      },
    })
    expect(failures).toEqual([])
    expect(called).toBe(false)
  })

  it('reports a hypha with no listen()', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () => ({ async connect() {}, async stop() {}, async send() {} }) as never,
      },
    })
    expect(failures.join(' ')).toContain('listen')
  })

  it('catches a config schema that accepts invalid config', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: { configSchema: z.any(), create: () => goodHarness.module.create() },
    })
    expect(failures.join(' ')).toContain('invalid config')
  })

  it('catches a configSchema.toJsonSchema that is present but not callable', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: { safeParse: (v: unknown) => config.safeParse(v), toJsonSchema: true } as never,
        create: () => goodHarness.module.create(),
      },
    })
    expect(failures.join(' ')).toContain('toJsonSchema is present but is not a function')
  })

  // Hypha.health is optional and `signal` implements none, so the absent case must stay green
  // while the present-but-malformed one is checked as thoroughly as a rhiza's.
  it('stays green for a hypha that implements no health() at all', async () => {
    let created: Record<string, unknown> = {}
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () => {
          created = {
            async connect() {}, listen() {}, async stop() {}, async send() {},
            async listGroupMembers() { return [] },
          }
          return created as never
        },
      },
    })
    expect('health' in created).toBe(false)
    expect(failures).toEqual([])
  })

  it('catches a hypha health() returning a malformed checkedAt', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () => ({
          async connect() {}, listen() {}, async stop() {}, async send() {},
          async listGroupMembers() { return [] },
          async health() { return { state: 'healthy' as const, checkedAt: 'yesterday' as never } },
        }),
      },
    })
    expect(failures).toEqual(['health() returned no valid checkedAt date'])
  })

  it('catches a hypha health() reporting an unknown state', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () => ({
          async connect() {}, listen() {}, async stop() {}, async send() {},
          async listGroupMembers() { return [] },
          async health() { return { state: 'fine' as never, checkedAt: new Date(0) } },
        }),
      },
    })
    expect(failures.join(' ')).toContain("state 'fine'")
  })

  it('catches a hypha health() throwing instead of reporting a degraded state', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () => ({
          async connect() {}, listen() {}, async stop() {}, async send() {},
          async listGroupMembers() { return [] },
          async health(): Promise<never> { throw new Error('ECONNREFUSED') },
        }),
      },
    })
    expect(failures.join(' ')).toContain('threw instead of reporting')
  })
  // An Invalid Date is still `instanceof Date`: only its NaN time tells it from a real one.
  it('catches a hypha health() returning an Invalid Date as checkedAt', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () => ({
          async connect() {}, listen() {}, async stop() {}, async send() {},
          async listGroupMembers() { return [] },
          async health() { return { state: 'healthy' as const, checkedAt: new Date('not a date') } },
        }),
      },
    })
    expect(failures).toEqual(['health() returned no valid checkedAt date'])
  })

  it('catches a hypha health() resolving a primitive or null instead of a HealthStatus', async () => {
    for (const [returned, expected] of [['healthy', 'healthy'], [null, 'null']] as const) {
      const failures = await hyphaChecks({
        ...goodHarness,
        module: {
          configSchema: config,
          create: () => ({
            async connect() {}, listen() {}, async stop() {}, async send() {},
            async listGroupMembers() { return [] },
            async health() { return returned as never },
          }),
        },
      })
      expect(failures).toEqual([`health() returned ${expected}, expected a HealthStatus`])
    }
  })
})

// ---------------------------------------------------------------------------
// enzyme
// ---------------------------------------------------------------------------

function enzymeContext(): EnzymeContext<unknown> {
  return {
    config: {},
    logger: { debug() {}, info() {}, warn() {}, error() {}, child: () => enzymeContext().logger },
    async reply() {},
    async push() {},
    rhiza: <T,>() => ({}) as T,
    has: () => false,
    capabilities: { has: () => true, list: () => [] },
    capabilitiesOf: () => ({ has: () => true, list: () => [] }),
    principal: { id: 'p1', identities: [], roles: [] },
    locale: 'en',
    on() {},
    t: (key) => (typeof key === 'string' ? key : key.key),
    localeFor: () => Promise.resolve('en'),
  }
}

const goodEnzyme: EnzymeHarness = {
  name: 'good',
  manifest: {
    kind: 'enzyme',
    name: 'links',
    septum: '^1.0',
    commands: [{ name: 'links', description: 'command.links.description', code: 'links' }],
  },
  module: { create: () => ({ handlers: { links: async () => {} } }) },
  context: enzymeContext,
}

describe('enzyme conformance checks', () => {
  it('passes a correct implementation', async () => {
    expect(await enzymeChecks(goodEnzyme)).toEqual([])
  })

  it('catches a handler that throws', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        create: () => ({
          handlers: {
            async links() {
              throw new Error('boom')
            },
          },
        }),
      },
    })
    expect(failures.join(' ')).toContain('boom')
  })

  it('catches start() without stop()', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: { create: () => ({ handlers: { links: async () => {} }, async start() {} }) },
    })
    expect(failures.join(' ')).toContain('both present or both absent')
  })

  const requiredArgManifest = {
    kind: 'enzyme' as const,
    name: 'radarr-add',
    septum: '^1.0',
    commands: [
      {
        name: 'add',
        description: 'Add a movie',
        code: 'add',
        args: [{ name: 'title', description: 'Title', required: true }],
      },
    ],
  }

  it('invokes a command with required arguments using an empty bag, and fails a handler that throws', async () => {
    // `required` is a help-surface hint, not a gate (design §5): the runtime hands the
    // handler an empty bag, and a throw there reaches the bus as "command 'add' failed".
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: requiredArgManifest,
      module: {
        create: () => ({
          handlers: {
            async add(inv) {
              if (inv.args['title'] === undefined) throw new Error('missing required arg title')
              await Promise.resolve()
            },
          },
        }),
      },
    })
    expect(failures.join(' ')).toContain("handler threw for declared command 'add'")
  })

  it('accepts a handler that answers its own usage when a required argument is absent', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: requiredArgManifest,
      module: {
        create: () => ({
          handlers: {
            async add(inv, ctx) {
              if (inv.args['title'] === undefined) {
                await ctx.reply({ text: 'usage: add <title>' })
                return
              }
              await Promise.resolve()
            },
          },
        }),
      },
    })
    expect(failures).toEqual([])
  })

  it('catches a create() that throws', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        create: () => {
          throw new Error('bad wiring')
        },
      },
    })
    expect(failures.join(' ')).toContain('create() threw')
  })

  it('passes an enzyme whose handlers cover every code command', async () => {
    expect(await enzymeChecks({
      name: 'shared',
      manifest: {
        kind: 'enzyme', name: 'shared', septum: '^1.0',
        commands: [
          { name: 'links', description: 'Service URLs', respond: 'Radarr' },
          { name: 'add', description: 'Add', code: 'mutate' },
        ],
      },
      module: { create: () => ({ handlers: { mutate: async () => {} } }) },
      context: enzymeContext,
    })).toEqual([])
  })

  it('catches a code command with no handler', async () => {
    const failures = await enzymeChecks({
      name: 'broken',
      manifest: {
        kind: 'enzyme', name: 'broken', septum: '^1.0',
        commands: [{ name: 'add', description: 'Add', code: 'mutate' }],
      },
      module: { create: () => ({ handlers: {} }) },
      context: enzymeContext,
    })
    expect(failures.join(' ')).toContain('mutate')
  })

  it('certifies a plugin that ships no module at all', async () => {
    expect(await enzymeChecks({
      name: 'textonly',
      manifest: {
        kind: 'enzyme', name: 'textonly', septum: '^1.0',
        commands: [{ name: 'links', description: 'Service URLs', respond: 'Radarr' }],
      },
      context: enzymeContext,
    })).toEqual([])
  })

  it('refuses a code command with no module at all, naming the missing handler', async () => {
    const failures = await enzymeChecks({
      name: 'needy',
      manifest: {
        kind: 'enzyme', name: 'needy', septum: '^1.0',
        commands: [{ name: 'add', description: 'Add', code: 'mutate' }],
      },
      context: enzymeContext,
    })
    expect(failures.join(' ')).toContain('mutate')
  })

  it('names a missing handler once even when two commands share it', async () => {
    const failures = await enzymeChecks({
      name: 'shared',
      manifest: {
        kind: 'enzyme', name: 'shared', septum: '^1.0',
        commands: [
          { name: 'add', description: 'Add', code: 'mutate' },
          { name: 'remove', description: 'Remove', code: 'mutate' },
        ],
      },
      module: { create: () => ({ handlers: {} }) },
      context: enzymeContext,
    })
    expect(failures.join(' ')).toMatch(/mutate/)
    expect(failures.join(' ').match(/mutate/g)).toHaveLength(1)
  })

  it('names a handler once in the no-module message even when two commands share it', async () => {
    const failures = await enzymeChecks({
      name: 'shared',
      manifest: {
        kind: 'enzyme', name: 'shared', septum: '^1.0',
        commands: [
          { name: 'add', description: 'Add', code: 'mutate' },
          { name: 'remove', description: 'Remove', code: 'mutate' },
        ],
      },
      context: enzymeContext,
    })
    expect(failures.join(' ')).toMatch(/mutate/)
    expect(failures.join(' ').match(/mutate/g)).toHaveLength(1)
  })

  it('catches a configSchema.toJsonSchema that is present but not callable', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        configSchema: { safeParse: () => ({ success: true, data: {} }), toJsonSchema: true } as never,
        create: () => ({ handlers: { links: async () => {} } }),
      },
    })
    expect(failures.join(' ')).toContain('toJsonSchema is present but is not a function')
  })

  // safeParse is mandatory and is only ever invoked, and only when the harness declares a
  // config — so the kit certified a spore germination makes dormant and enable() rejects.
  it('catches a configSchema whose safeParse is not callable', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        configSchema: { safeParse: 'not a function' } as never,
        create: () => ({ handlers: { links: async () => {} } }),
      },
    })
    expect(failures.join(' ')).toContain('configSchema.safeParse is not a function')
  })

  it('catches a safeParse that accepts the valid config but returns no data', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        configSchema: { safeParse: () => ({ success: true }) } as never,
        create: () => ({ handlers: { links: async () => {} } }),
      },
      validConfig: { account: 'x' },
    })
    // ctx.config would be undefined at runtime, and every read off it would throw.
    expect(failures.join(' ')).toContain('no data')
  })

  // design §5.2: a plugin whose refusal carries no issues leaves describeConfigError with
  // nothing to render and the settings route with nothing to filter by path[0].
  it('catches a configSchema whose invalid-config refusal carries no issues', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        configSchema: { safeParse: (v: unknown) => ((v as { account?: unknown })?.account === undefined
          ? { success: false, error: 'account is required' }
          : { success: true, data: v }) } as never,
        create: () => ({ handlers: { links: async () => {} } }),
      },
      invalidConfig: {},
    })
    expect(failures.join(' ')).toContain('no readable issues')
  })

  it('does not certify a handler resolved through Object.prototype', async () => {
    const failures = await enzymeChecks({
      name: 'sneaky',
      manifest: {
        kind: 'enzyme', name: 'sneaky', septum: '^1.0',
        commands: [{ name: 'go', description: 'Go', code: 'constructor' }],
      },
      module: { create: () => ({ handlers: {} }) },
      context: enzymeContext,
    })
    expect(failures.join(' ')).toContain('constructor')
  })
})

// ---------------------------------------------------------------------------
// inhibitor
// ---------------------------------------------------------------------------

function inhibitorContext(): InhibitorContext<unknown> {
  return {
    config: {},
    logger: {
      debug() {}, info() {}, warn() {}, error() {},
      child: () => inhibitorContext().logger,
    },
    async groupMembers() {
      return null
    },
    requireCapability: () => {},
    rhiza: <T,>() => ({}) as T,
    has: () => false,
    t: (key) => (typeof key === 'string' ? key : key.key),
  }
}

function msg(externalId: string): IncomingMessage {
  return {
    channel: 'conformance',
    conversationId: 'c:1',
    messageId: 'm:1',
    sender: { channel: 'conformance', externalId },
    text: '',
    attachments: [],
    raw: null,
    receivedAt: new Date(0),
  }
}

const goodInhibitor: InhibitorHarness = {
  name: 'allowlist',
  manifest: { kind: 'inhibitor', name: 'allowlist', septum: '^1.0', enforcing: true },
  module: {
    create: () => ({
      async inspect(message) {
        return message.sender.externalId === 'friend'
          ? { allow: true }
          : { allow: false, reason: 'not on the allowlist' }
      },
    }),
  },
  context: inhibitorContext,
  allowed: [msg('friend')],
  denied: [msg('stranger')],
}

describe('inhibitor conformance checks', () => {
  it('passes a correct implementation', async () => {
    expect(await inhibitorChecks(goodInhibitor)).toEqual([])
  })

  it('catches a denial with no reason', async () => {
    // The shape check exists for JavaScript plugins, which get no help from the
    // type. Without it this crashes the kit with a TypeError instead of telling
    // the author what is wrong.
    const failures = await inhibitorChecks({
      ...goodInhibitor,
      module: { create: () => ({ async inspect() { return { allow: false } as never } }) },
    })
    expect(failures.join(' ')).toContain('without a reason')
  })

  it('catches a verdict that is not an object at all', async () => {
    const failures = await inhibitorChecks({
      ...goodInhibitor,
      module: { create: () => ({ async inspect() { return undefined as never } }) },
    })
    expect(failures.join(' ')).toContain('expected a Verdict')
  })

  it('catches an inspect() that throws', async () => {
    const failures = await inhibitorChecks({
      ...goodInhibitor,
      module: {
        create: () => ({
          async inspect(): Promise<never> {
            throw new Error('upstream down')
          },
        }),
      },
    })
    expect(failures.join(' ')).toContain('inspect() threw')
  })

  it('catches allowing a message that should be denied', async () => {
    const failures = await inhibitorChecks({
      ...goodInhibitor,
      module: { create: () => ({ async inspect() { return { allow: true } as const } }) },
    })
    expect(failures.join(' ')).toContain('expected to be denied')
  })

  it('catches a configSchema.toJsonSchema that is present but not callable', async () => {
    const failures = await inhibitorChecks({
      ...goodInhibitor,
      module: {
        configSchema: { safeParse: () => ({ success: true, data: {} }), toJsonSchema: true } as never,
        create: () => goodInhibitor.module.create(),
      },
    })
    expect(failures.join(' ')).toContain('toJsonSchema is present but is not a function')
  })
})

// ---------------------------------------------------------------------------
// rhiza
// ---------------------------------------------------------------------------

const goodRhiza: RhizaHarness = {
  name: 'radarr',
  manifest: { kind: 'rhiza', name: 'radarr', septum: '^1.0' },
  module: {
    create: () => ({
      async start() {},
      async stop() {},
      async health() {
        return { state: 'healthy' as const, checkedAt: new Date(0) }
      },
      api: { search: () => [] },
    }),
  },
}

describe('rhiza conformance checks', () => {
  it('passes a correct implementation', async () => {
    expect(await rhizaChecks(goodRhiza)).toEqual([])
  })

  it('catches a missing api — enzymes would resolve undefined through ctx.rhiza()', async () => {
    const failures = await rhizaChecks({
      ...goodRhiza,
      module: {
        create: () =>
          ({
            async start() {}, async stop() {},
            async health() { return { state: 'healthy' as const, checkedAt: new Date(0) } },
          }) as never,
      },
    })
    expect(failures.join(' ')).toContain('no api')
  })

  it('catches an invalid health state', async () => {
    const failures = await rhizaChecks({
      ...goodRhiza,
      module: {
        create: () => ({
          async start() {}, async stop() {},
          async health() { return { state: 'fine' as never, checkedAt: new Date(0) } },
          api: {},
        }),
      },
    })
    expect(failures.join(' ')).toContain("state 'fine'")
  })

  it('catches health() throwing instead of reporting a degraded state', async () => {
    const failures = await rhizaChecks({
      ...goodRhiza,
      module: {
        create: () => ({
          async start() {}, async stop() {},
          async health(): Promise<never> { throw new Error('ECONNREFUSED') },
          api: {},
        }),
      },
    })
    expect(failures.join(' ')).toContain('threw instead of reporting')
  })

  it('catches a configSchema.toJsonSchema that is present but not callable', async () => {
    const failures = await rhizaChecks({
      ...goodRhiza,
      module: {
        configSchema: { safeParse: () => ({ success: true, data: {} }), toJsonSchema: true } as never,
        create: () => goodRhiza.module.create(),
      },
    })
    expect(failures.join(' ')).toContain('toJsonSchema is present but is not a function')
  })
})

// ---------------------------------------------------------------------------
// the septum range, which the runtime enforces at three points
// ---------------------------------------------------------------------------

describe('the declared septum range', () => {
  // germinate(), enablePlugin() and inoculate() all refuse a range that excludes the running
  // septum. A kit that certifies one fails the author at the operator's install instead.
  const excluding = (m: unknown): unknown => ({ ...(m as object), septum: '^0.1' })

  it('is caught by every kit, naming the range and the running septum', async () => {
    const reported = [
      (await hyphaChecks({ ...goodHarness, manifest: excluding(goodHarness.manifest) })).join(' '),
      (await enzymeChecks({ ...goodEnzyme, manifest: excluding(goodEnzyme.manifest) })).join(' '),
      (await inhibitorChecks({ ...goodInhibitor, manifest: excluding(goodInhibitor.manifest) })).join(' '),
      (await rhizaChecks({ ...goodRhiza, manifest: excluding(goodRhiza.manifest) })).join(' '),
    ]
    for (const failures of reported) {
      expect(failures).toContain("septum '^0.1'")
      expect(failures).toContain(SEPTUM_VERSION)
    }
  })

  it('is caught for an unparseable range, distinctly from an excluding one', async () => {
    // A range Bun.semver cannot parse matches every version, so it would otherwise pass here
    // and be refused at germination. parseManifest rejects it first, which is the message seen.
    const failures = (await rhizaChecks({
      ...goodRhiza, manifest: { ...(goodRhiza.manifest as object), septum: 'latest' },
    })).join(' ')
    expect(failures).toContain("'latest' is not a range this matcher can parse")
  })

  it('leaves a range covering the running septum alone', async () => {
    const covering = (m: unknown): unknown => ({ ...(m as object), septum: `>=${SEPTUM_VERSION}` })
    expect(await hyphaChecks({ ...goodHarness, manifest: covering(goodHarness.manifest) })).toEqual([])
    expect(await rhizaChecks({ ...goodRhiza, manifest: covering(goodRhiza.manifest) })).toEqual([])
  })
})

// regressions found reviewing the kit
// ---------------------------------------------------------------------------

describe('regressions', () => {
  // A spread (`{ ...ctx, t: ... }`) copies only own enumerable properties: a class
  // instance's methods live on the prototype and would silently vanish, reporting
  // 'ctx.reply is not a function' against a perfectly correct plugin.
  it("does not lose a class-based context()'s prototype methods when guarding t()", async () => {
    class ClassContext implements EnzymeContext<unknown> {
      config = {}
      logger = { debug() {}, info() {}, warn() {}, error() {}, child: (): EnzymeContext<unknown>['logger'] => this.logger }
      capabilities: EnzymeContext<unknown>['capabilities'] = { has: () => true, list: () => [] }
      principal = { id: 'p1', identities: [], roles: [] }
      locale = 'en'
      async reply(): Promise<void> {}
      async push(): Promise<void> {}
      rhiza<TApi>(): TApi { return {} as TApi }
      has(): boolean { return false }
      capabilitiesOf(): EnzymeContext<unknown>['capabilities'] { return { has: () => true, list: () => [] } }
      on(): void {}
      t(key: Parameters<EnzymeContext<unknown>['t']>[0]): string {
        return typeof key === 'string' ? key : key.key
      }
      localeFor(): Promise<string> { return Promise.resolve('en') }
    }
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        create: () => ({ handlers: { links: async (_i, ctx) => { await ctx.reply({ text: 'ok' }) } } }),
      },
      context: () => new ClassContext(),
    })
    expect(failures).toEqual([])
  })

  it('calls an enzyme start() before its handlers', async () => {
    let started = false
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        create: () => ({
          handlers: {
            async links() {
              if (!started) throw new Error('handler ran before start()')
            },
          },
          async start() {
            started = true
          },
          async stop() {},
        }),
      },
    })
    expect(failures).toEqual([])
  })

  // The runtime hands start() an EnzymeStartContext; EnzymeContext extends it, so passing
  // the fuller stub typechecked and certified an enzyme that throws in the bot.
  it('hands start() a context with no reply, principal or capabilities', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        create: () => ({
          handlers: { links: async () => {} },
          async start(ctx) {
            const seen = ctx as unknown as Record<string, unknown>
            for (const absent of ['reply', 'principal', 'capabilities']) {
              if (seen[absent] !== undefined) throw new Error(`start() saw ${absent}`)
            }
            if (typeof ctx.push !== 'function') throw new Error('start() lost push')
          },
          async stop() {},
        }),
      },
    })
    expect(failures).toEqual([])
  })

  // The runtime and the kit were written the same afternoon phase 2 shipped Enzyme.start()
  // without it being called at all — the class of defect this pins against t()/localeFor().
  it('lets start() call ctx.t() and ctx.localeFor()', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        create: () => ({
          handlers: { links: async () => {} },
          async start(ctx) {
            ctx.t('ready')
            await ctx.localeFor({ channel: 'console', conversationId: 'c1' })
          },
          async stop() {},
        }),
      },
    })
    expect(failures).toEqual([])
  })

  // Finding 2 of the phase 5.6 whole-branch review: the kit certified two of this
  // phase's own fixtures whose catalogues made them dormant in the bot.
  it('passes an enzyme whose supplied catalogues all compile', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      catalogs: {
        en: { links: { usage: 'usage: links' }, command: { links: { description: 'Show links' } } },
        fr: { links: { usage: 'usage : links' }, command: { links: { description: 'Voir les liens' } } },
      },
    })
    expect(failures).toEqual([])
  })

  it('fails a catalogue key that does not compile, naming the locale and the key', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      catalogs: { en: { links: { usage: 'usage: {command' }, command: { links: { description: 'Show links' } } } },
    })
    expect(failures.join(' ')).toContain("'en'")
    expect(failures.join(' ')).toContain('links.usage')
  })

  it('fails a catalogue value that is not a string, naming the key', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      catalogs: { en: { links: { usage: ['not', 'a', 'string'] } } },
    })
    expect(failures.join(' ')).toContain('links.usage')
    expect(failures.join(' ')).toContain('not a string')
  })

  // catalog.ts treats an empty or comment-only YAML file (parses to null) as a catalogue
  // with no keys, not a fault. A kit stricter than the runtime would fail a plugin the
  // bot germinates happily — exactly a scaffolded translations/fr.yaml left empty.
  it('passes a null catalogue root, exactly as the runtime does for an empty translation file', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      catalogs: { en: { links: { usage: 'x' }, command: { links: { description: 'Show links' } } }, fr: null },
    })
    expect(failures).toEqual([])
  })

  // 26 of this project's own 30 fixture descriptions were English literals, which no
  // catalogue can resolve — so they render as themselves in every language.
  it('fails a command description that is a literal rather than a catalogue key', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: {
        kind: 'enzyme', name: 'links', septum: '^1.0',
        commands: [{ name: 'links', description: 'Show links', code: 'links' }],
      },
      catalogs: { en: { links: { usage: 'x' } } },
    })
    expect(failures).toEqual([
      "no supplied catalogue has a key 'Show links', which a command declares as its description",
    ])
  })

  // Two commands and two locales, one of them partial: a check reading only the first
  // catalogue would fail `command.usage.description`, one reading only the last would fail
  // `command.links.description`, and each command's key is absent from exactly one file.
  it('accepts a description carried by one catalogue while another contributes partially', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: {
        kind: 'enzyme', name: 'links', septum: '^1.0',
        commands: [
          { name: 'links', description: 'command.links.description', code: 'links' },
          { name: 'usage', description: 'command.usage.description', code: 'links' },
        ],
      },
      catalogs: {
        en: { command: { links: { description: 'Show links' } } },
        fr: { command: { usage: { description: 'Mode d\'emploi' } } },
      },
    })
    expect(failures).toEqual([])
  })

  // fixtures/admin/translations/ru.yaml's own shape, whose comment forbids completing it:
  // design §7.2 cascades a missing key to the default locale with one warning, so a kit
  // demanding every locale would refuse a plugin the runtime germinates.
  it('accepts a deliberately partial catalogue beside a complete one', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: {
        kind: 'enzyme', name: 'links', septum: '^1.0',
        commands: [
          { name: 'links', description: 'command.links.description', code: 'links' },
          { name: 'usage', description: 'command.usage.description', code: 'links' },
        ],
      },
      catalogs: {
        en: {
          command: { links: { description: 'Show links' }, usage: { description: 'Show usage' } },
          links: { usage: 'usage: links' },
        },
        ru: { links: { usage: 'использование: links' } },
      },
    })
    expect(failures).toEqual([])
  })

  // The plural failure: neither description resolves anywhere, so both must be named, and
  // once each rather than once per locale.
  it('names every description no catalogue at all resolves, once each', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: {
        kind: 'enzyme', name: 'links', septum: '^1.0',
        commands: [
          { name: 'links', description: 'command.links.description', code: 'links' },
          { name: 'usage', description: 'command.usage.description', code: 'links' },
        ],
      },
      catalogs: {
        en: { links: { usage: 'usage: links' } },
        fr: { links: { usage: 'usage : links' } },
      },
    })
    expect(failures).toEqual([
      "no supplied catalogue has a key 'command.links.description', which a command declares as its description",
      "no supplied catalogue has a key 'command.usage.description', which a command declares as its description",
    ])
  })

  // Mirrors the description check above, applied to argument descriptions: available()
  // renders both key kinds (design §6), so a literal one is as wrong as a literal description.
  it('fails an argument description that is a literal rather than a catalogue key', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: {
        kind: 'enzyme', name: 'links', septum: '^1.0',
        commands: [{
          name: 'links', description: 'command.links.description', code: 'links',
          args: [{ name: 'name', description: 'Plugin name', required: true }],
        }],
      },
      catalogs: { en: { command: { links: { description: 'Show links' } } } },
    })
    expect(failures).toEqual([
      "no supplied catalogue has a key 'Plugin name', which an argument declares as its description",
    ])
  })

  it('accepts an argument description carried by only one of two supplied catalogues', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: {
        kind: 'enzyme', name: 'links', septum: '^1.0',
        commands: [{
          name: 'links', description: 'command.links.description', code: 'links',
          args: [{ name: 'name', description: 'arg.links-name.description', required: true }],
        }],
      },
      catalogs: {
        en: {
          command: { links: { description: 'Show links' } },
          arg: { 'links-name': { description: 'Plugin name' } },
        },
        fr: { command: { links: { description: 'Voir les liens' } } },
      },
    })
    expect(failures).toEqual([])
  })

  // The inverted phase-2 divergence: the kit's stub t used to accept every domain while
  // the runtime throws for one the manifest never declared.
  it('throws in start() for a domain the manifest does not require, exactly as the bot would', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        create: () => ({
          handlers: { links: async () => {} },
          async start(ctx) { ctx.t({ domain: 'radarr', key: 'x' }) },
          async stop() {},
        }),
      },
    })
    expect(failures.join(' ')).toContain("start() threw")
    expect(failures.join(' ')).toContain("translation domain 'radarr' is not declared")
  })

  it("refuses the core's own domain even from a handler, which the runtime closes to plugins", async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: {
        create: () => ({ handlers: { links: async (_i, ctx) => { ctx.t({ domain: 'core', key: 'command.denied' }) } } }),
      },
    })
    expect(failures.join(' ')).toContain("translation domain 'core' is not declared")
  })

  it('lets a handler render a domain the manifest declares as a rhiza dependency', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      manifest: {
        kind: 'enzyme', name: 'links', septum: '^1.0',
        requires: [{ rhiza: 'radarr' }],
        commands: [{ name: 'links', description: 'Show links', code: 'links' }],
      },
      module: {
        create: () => ({ handlers: { links: async (_i, ctx) => { ctx.t({ domain: 'radarr', key: 'x' }) } } }),
      },
    })
    expect(failures).toEqual([])
  })

  it('lets a harness stub the start context itself', async () => {
    let sawOwnStub = false
    const failures = await enzymeChecks({
      ...goodEnzyme,
      startContext: () => ({ ...enzymeContext(), config: { ownStub: true } }),
      module: {
        create: () => ({
          handlers: { links: async () => {} },
          async start(ctx) {
            sawOwnStub = (ctx.config as { ownStub?: boolean }).ownStub === true
          },
          async stop() {},
        }),
      },
    })
    expect(failures).toEqual([])
    expect(sawOwnStub).toBe(true)
  })

  it('catches a start that is present but not callable', async () => {
    const failures = await enzymeChecks({
      ...goodEnzyme,
      module: { create: () => ({ handlers: { links: async () => {} }, start: true, stop: true }) as never },
    })
    expect(failures.join(' ')).toContain('not callable')
  })

  it('calls an inhibitor start() before inspect()', async () => {
    let allowlist: readonly string[] | null = null
    const failures = await inhibitorChecks({
      ...goodInhibitor,
      module: {
        create: () => ({
          async inspect(message) {
            if (allowlist === null) throw new Error('inspect() ran before start()')
            return allowlist.includes(message.sender.externalId)
              ? { allow: true }
              : { allow: false, reason: 'not on the allowlist' }
          },
          async start() {
            allowlist = ['friend']
          },
          async stop() {},
        }),
      },
    })
    expect(failures).toEqual([])
  })

  it('does not crash on a verdict JSON.stringify cannot render', async () => {
    const circular: Record<string, unknown> = {}
    circular['self'] = circular
    const failures = await inhibitorChecks({
      ...goodInhibitor,
      module: { create: () => ({ async inspect() { return circular as never } }) },
    })
    expect(failures.join(' ')).toContain('expected a Verdict')
  })

  it('reports a missing hypha stop() once, not twice', async () => {
    const failures = await hyphaChecks({
      ...goodHarness,
      module: {
        configSchema: config,
        create: () =>
          ({
            async connect() {},
            listen() {},
            async send() {},
            async listGroupMembers() {
              return []
            },
          }) as never,
      },
    })
    expect(failures).toEqual(['create() returned no stop()'])
  })

  it('accepts a hypha harness that declares no valid config', async () => {
    const withoutValid: HyphaHarness = { ...goodHarness, validConfig: undefined }
    expect(await hyphaChecks(withoutValid)).toEqual([])
  })
})
