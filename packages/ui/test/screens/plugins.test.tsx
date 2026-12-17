import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, mock } from 'bun:test'
import { MemoryRouter } from 'react-router'
import { ChromeContext } from '../../src/chrome.tsx'
import { HealthContext } from '../../src/health.tsx'
import { I18nProvider } from '../../src/i18n.tsx'
import { PluginRow } from '../../src/components/PluginRow.tsx'
import { Plugins } from '../../src/screens/Plugins.tsx'
import type { ChromeValue } from '../../src/chrome.tsx'
import type { PluginDto, PluginGroups, RuntimeHealth } from '../../src/api/types.ts'

const CHROME: ChromeValue = { substrate: null, counts: null, host: '' }

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const GROUPS: PluginGroups = {
  hypha: [{ name: 'signal', kind: 'hypha', commands: [], state: 'germinated', enabled: true, scopes: [] }],
  rhiza: [
    { name: 'radarr', kind: 'rhiza', commands: [], state: 'germinated', enabled: true, scopes: [] },
    {
      name: 'plex', kind: 'rhiza', commands: [], state: 'dormant', enabled: true, scopes: [],
      reason: 'radarr is not installed',
    },
  ],
  enzyme: [{ name: 'help', kind: 'enzyme', commands: ['help'], state: 'pending', enabled: true, scopes: [] }],
  inhibitor: [],
  unknown: [],
}

function serve(body: unknown): void {
  globalThis.fetch = mock(() => Promise.resolve(new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })))
}

const GERMINATED: RuntimeHealth = {
  mode: 'germinated', dormant: [], enforcingBlocked: [], rhizas: [], hyphae: [], blockedSinceBoot: 0,
}

// PluginRow reads /api/health for a rhiza that germinated and then stopped answering
// (finding F17), and useHealth throws without a provider.
function renderPlugins(health: RuntimeHealth | null = GERMINATED): void {
  render(
    <I18nProvider>
      <HealthContext value={{ health, error: false, refresh: () => Promise.resolve() }}>
        <ChromeContext value={CHROME}>
          <MemoryRouter><Plugins /></MemoryRouter>
        </ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

function serveError(): void {
  globalThis.fetch = mock(() => Promise.resolve(new Response('{"error":{"message":"x"}}', {
    status: 500, headers: { 'content-type': 'application/json' },
  })))
}

describe('the plugins list', () => {
  it('names every plugin of a group, not just the first', async () => {
    serve(GROUPS)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('radarr')).toBeDefined() })
    expect(screen.getByText('plex')).toBeDefined()
    // 'signal' and 'radarr' are both germinated: two badges, not collapsed to one.
    expect(screen.getAllByText('Germinated')).toHaveLength(2)
  })

  // Discriminates ORDER's own sequence (api/types.ts): sections must render hyphae before
  // rhizae, not merely all of them.
  it('renders the kind sections in hypha, rhiza, enzyme, inhibitor order', async () => {
    serve(GROUPS)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('Hyphae')).toBeDefined() })
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings.findIndex((h) => h?.includes('Hyphae'))).toBeLessThan(
      headings.findIndex((h) => h?.includes('Rhizae')),
    )
  })

  // brief §6: the subtitle is what makes the vocabulary learnable.
  it('carries the plain-language subtitle beside each mycological header', async () => {
    serve(GROUPS)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('Hyphae')).toBeDefined() })
    expect(screen.getByText('channels')).toBeDefined()
    expect(screen.getByText('connected systems')).toBeDefined()
  })

  // brief §5: the metaphor never replaces information.
  it('shows the literal reason beside a dormant plugin, never the word alone', async () => {
    serve(GROUPS)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('plex')).toBeDefined() })
    expect(screen.getByText(/radarr is not installed/)).toBeDefined()
  })

  // 'pending' is one phase old and its whole point is being visible.
  it('renders a pending plugin as awaiting a restart rather than as breakage', async () => {
    serve(GROUPS)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('help')).toBeDefined() })
    expect(screen.getByText('Awaiting restart')).toBeDefined()
  })

  it('renders a disabled plugin with its own word, distinct from dormant', async () => {
    serve({ ...GROUPS, hypha: [{ name: 'quiet', kind: 'hypha', commands: [], state: 'disabled', enabled: false }] })
    renderPlugins()

    // Scoped to the section: the filter chip row carries the same word (1b's `Disabled 1`).
    const section = await screen.findByTestId('kind-section-hypha')
    const badge = within(section).getByText('Disabled')
    expect(badge.className).toContain('text-idle')
  })

  describe('the section counter', () => {
    const p = (name: string, kind: PluginDto['kind'], state: PluginDto['state']): PluginDto =>
      ({ name, kind, commands: [], state, enabled: state !== 'disabled', scopes: [] })
    const MIXED: PluginGroups = {
      hypha: [p('a', 'hypha', 'germinated'), p('b', 'hypha', 'germinated')],
      rhiza: [p('c', 'rhiza', 'germinated'), { ...p('d', 'rhiza', 'dormant'), reason: 'x' }],
      enzyme: [p('e', 'enzyme', 'germinated'), p('f', 'enzyme', 'disabled')],
      inhibitor: [],
      unknown: [],
    }
    const OTHER: PluginGroups = {
      hypha: [p('g', 'hypha', 'germinated'), p('h', 'hypha', 'dormant'), p('i', 'hypha', 'disabled')],
      rhiza: [p('j', 'rhiza', 'germinated'), p('k', 'rhiza', 'pending')],
      enzyme: [p('l', 'enzyme', 'disabled'), p('m', 'enzyme', 'disabled')],
      inhibitor: [
        p('n', 'inhibitor', 'dormant'), p('o', 'inhibitor', 'dormant'),
        p('q', 'inhibitor', 'disabled'), p('r', 'inhibitor', 'disabled'),
      ],
      unknown: [],
    }
    const counter = async (kind: string): Promise<string> => {
      const section = await screen.findByTestId(`kind-section-${kind}`)
      return within(section).getByRole('button').textContent
    }

    it('claims all germinated only where every plugin is, and counts a disabled one apart', async () => {
      serve(MIXED)
      renderPlugins()

      expect(await counter('hypha')).toContain('2 · all germinated')
      expect(await counter('rhiza')).toContain('2 · 1 dormant')
      expect(await counter('enzyme')).toContain('2 · 1 disabled')
      expect(await counter('enzyme')).not.toContain('all germinated')
    })

    it('reports dormant and disabled together, and claims nothing over a pending plugin', async () => {
      serve(OTHER)
      renderPlugins()

      expect(await counter('hypha')).toContain('3 · 1 dormant · 1 disabled')
      expect(await counter('rhiza')).toMatch(/\D2⌄$/)
      expect(await counter('rhiza')).not.toContain('all germinated')
      expect(await counter('enzyme')).toContain('2 · 2 disabled')
      expect(await counter('inhibitor')).toContain('4 · 2 dormant · 2 disabled')
    })

    it('says the same in French', async () => {
      globalThis.localStorage?.setItem('mycelo.locale', 'fr')
      try {
        serve(OTHER)
        renderPlugins()

        expect(await counter('hypha')).toMatch(/3 · 1 dormant · 1 désactivé⌄$/)
        expect(await counter('rhiza')).not.toContain('tous germés')
        expect(await counter('rhiza')).toMatch(/\D2⌄$/)
        expect(await counter('enzyme')).toContain('2 · 2 désactivés')
        expect(await counter('inhibitor')).toContain('4 · 2 dormants · 2 désactivés')
      } finally {
        globalThis.localStorage?.removeItem('mycelo.locale')
      }
    })

    it('says so in French, where the bug was reported', async () => {
      globalThis.localStorage?.setItem('mycelo.locale', 'fr')
      try {
        serve(MIXED)
        renderPlugins()

        expect(await counter('hypha')).toContain('2 · tous germés')
        expect(await counter('enzyme')).toMatch(/2 · 1 désactivé⌄$/)
        expect(await counter('enzyme')).not.toContain('tous germés')
      } finally {
        globalThis.localStorage?.removeItem('mycelo.locale')
      }
    })

    it('agrees each count with its own noun in French, whichever of dormant and disabled is the plural', async () => {
      globalThis.localStorage?.setItem('mycelo.locale', 'fr')
      try {
        serve({
          ...MIXED,
          hypha: [
            p('a', 'hypha', 'dormant'), p('b', 'hypha', 'dormant'), p('c', 'hypha', 'disabled'),
          ],
          enzyme: [
            p('e', 'enzyme', 'dormant'), p('f', 'enzyme', 'disabled'), p('g', 'enzyme', 'disabled'),
          ],
        })
        renderPlugins()

        expect(await counter('hypha')).toMatch(/3 · 2 dormants · 1 désactivé⌄$/)
        expect(await counter('enzyme')).toMatch(/3 · 1 dormant · 2 désactivés⌄$/)
        expect(await counter('rhiza')).toMatch(/2 · 1 dormant⌄$/)
      } finally {
        globalThis.localStorage?.removeItem('mycelo.locale')
      }
    })
  })

  it('names the empty message inside the kind that has nothing, not just anywhere on screen', async () => {
    serve(GROUPS)
    renderPlugins()

    const inhibitorSection = await screen.findByTestId('kind-section-inhibitor')
    expect(within(inhibitorSection).getByText('No plugin of this kind')).toBeDefined()
    expect(within(inhibitorSection).getByText(/New plugins come from a source/)).toBeDefined()
  })

  // design §7.4: a plugin nobody installed through a source still says where it came from.
  it('marks a plugin with no source as checked out locally', async () => {
    serve(GROUPS)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('signal')).toBeDefined() })
    expect(screen.getAllByText('checked out locally').length).toBeGreaterThan(0)
  })

  it('says something went wrong when the fetch itself fails, rather than staying blank', async () => {
    serveError()
    renderPlugins()

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Something went wrong')
  })

  it('renders the list on success, with no error banner', async () => {
    serve(GROUPS)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('signal')).toBeDefined() })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

// brief §3: "20-40 plugins", never three sample rows. build() fills every kind so a section
// collapsed to its first element, or a kind silently dropped from the page, turns a specific
// per-section assertion red rather than a generic "somewhere on screen" one.
function build(kind: PluginDto['kind'], count: number): PluginDto[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `${kind ?? 'unknown'}-${i + 1}`,
    ...(kind === undefined ? {} : { kind }),
    commands: [],
    state: 'germinated' as const,
    enabled: true,
    scopes: [],
  }))
}

const SCALE: PluginGroups = {
  hypha: build('hypha', 6),
  rhiza: build('rhiza', 8),
  enzyme: build('enzyme', 10),
  inhibitor: build('inhibitor', 4),
  unknown: build(undefined, 2),
}

describe('the plugins list at scale', () => {
  it('keeps every kind\'s plugins inside that kind\'s own section, none scattered or dropped', async () => {
    serve(SCALE)
    renderPlugins()

    await waitFor(() => { expect(screen.getByTestId('kind-section-hypha')).toBeDefined() })

    for (const [kind, plugins] of Object.entries(SCALE)) {
      const section = screen.getByTestId(`kind-section-${kind}`)
      const items = within(section).getAllByRole('listitem')
      expect(items).toHaveLength(plugins.length)
      for (const plugin of plugins) {
        expect(within(section).getByText(plugin.name)).toBeDefined()
      }
    }

    // The whole registry is 30 plugins; nothing was silently capped.
    expect(screen.getAllByRole('listitem')).toHaveLength(30)
  })
})

describe('a germinated rhiza that stopped answering', () => {
  // finding F17: /api/plugins knows only germination's verdict, so the row read `Germinated`
  // with an empty reason cell while the Overview said `radarr · Degraded · HTTP 401` and the
  // graph drew the node amber. 1b-plugins-desktop.png draws health in the row.
  it('reads the live health on the row, not only the germination verdict', async () => {
    serve(GROUPS)
    renderPlugins({
      ...GERMINATED,
      rhizas: [{ rhiza: 'radarr', status: { state: 'degraded', detail: 'HTTP 401', checkedAt: '2026-09-03T18:00:00.000Z' } }],
    })

    await waitFor(() => { expect(screen.getByText('radarr')).toBeDefined() })
    const row = screen.getByText('radarr').closest('li')
    expect(row).not.toBeNull()
    expect(within(row as HTMLElement).getByText('Degraded')).toBeDefined()
    expect(within(row as HTMLElement).getByText('HTTP 401')).toBeDefined()
    // 'signal' is the other germinated plugin: exactly one badge is left, not two.
    expect(screen.getAllByText('Germinated')).toHaveLength(1)
  })

  // A rhiza answering `unreachable` is the second state, and the badge must not collapse to
  // whichever of the two was written first.
  it('names an unreachable rhiza as unreachable, not as degraded', async () => {
    serve(GROUPS)
    renderPlugins({
      ...GERMINATED,
      rhizas: [{ rhiza: 'radarr', status: { state: 'unreachable', detail: 'connection refused', checkedAt: '2026-09-03T18:00:00.000Z' } }],
    })

    await waitFor(() => { expect(screen.getByText('radarr')).toBeDefined() })
    const row = screen.getByText('radarr').closest('li')
    expect(within(row as HTMLElement).getByText('Unreachable')).toBeDefined()
  })
})

const EMPTY_GROUPS: PluginGroups = { hypha: [], rhiza: [], enzyme: [], inhibitor: [], unknown: [] }

describe('the plugins list, sorted state-first', () => {
  // design note 1b: rows are sorted state-first inside each group, so a dormant plugin
  // surfaces without filtering. api/routes/plugins.ts builds its germinated entries before
  // its dormant ones, so a screen that renders the route's order renders exactly the wrong one.
  it('lists a dormant plugin above a germinated one, whatever order the route sent', async () => {
    serve({
      ...EMPTY_GROUPS,
      enzyme: [
        { name: 'help', kind: 'enzyme', commands: ['help'], state: 'germinated', enabled: true },
        {
          name: 'radarr',
          kind: 'enzyme',
          commands: [],
          state: 'dormant',
          enabled: true,
          reason: 'apiKey: missing required field',
        },
        { name: 'links', kind: 'enzyme', commands: ['links'], state: 'germinated', enabled: true },
      ],
    })
    renderPlugins()

    const names = (await screen.findAllByTestId('plugin-name')).map((e) => e.textContent)
    expect(names).toEqual(['radarr', 'help', 'links'])
  })

  it('keeps a stable alphabetical order inside one state', async () => {
    serve({
      ...EMPTY_GROUPS,
      rhiza: [
        { name: 'zeta', kind: 'rhiza', commands: [], state: 'germinated', enabled: true },
        { name: 'alpha', kind: 'rhiza', commands: [], state: 'germinated', enabled: true },
      ],
    })
    renderPlugins()

    const names = (await screen.findAllByTestId('plugin-name')).map((e) => e.textContent)
    expect(names).toEqual(['alpha', 'zeta'])
  })
})

describe('the kind group header', () => {
  // R5: the pair is the ruling. A class-list assertion on `sticky` alone stays green with
  // `md:static` deleted, and the header would then stick on the desktop frame that draws it flat.
  it('sticks on mobile scroll only', async () => {
    serve(GROUPS)
    renderPlugins()

    const section = await screen.findByTestId('kind-section-hypha')
    const header = within(section).getByRole('heading', { level: 2 })
    expect(header.className).toContain('sticky')
    expect(header.className).toContain('md:static')
  })

  // R5: both words must be reachable on their own, which is what the three text nodes buy.
  it('renders the mycological term and its subtitle as separate accessible text', async () => {
    serve(GROUPS)
    renderPlugins()

    const section = await screen.findByTestId('kind-section-hypha')
    expect(within(section).getByText('Hyphae')).toBeDefined()
    expect(within(section).getByText('channels')).toBeDefined()
    expect(within(section).getByText('where the bot listens and speaks')).toBeDefined()
  })

  it('counts the group and names how many of it are dormant', async () => {
    serve(GROUPS)
    renderPlugins()

    const section = await screen.findByTestId('kind-section-rhiza')
    expect(within(section).getByText('2 · 1 dormant')).toBeDefined()
  })

  // The two meta branches are different sentences, not one with a zero in it.
  it('says every plugin germinated for a group with nothing dormant', async () => {
    serve(GROUPS)
    renderPlugins()

    const section = await screen.findByTestId('kind-section-hypha')
    expect(within(section).getByText('1 · all germinated')).toBeDefined()
  })

  // ruling F4: 'all germinated' is a claim about nothing when the kind holds nothing. The
  // count itself stays, per I1 — a confirmed zero renders 0.
  it('makes no claim about a kind nothing is installed of, keeping its count', async () => {
    serve(GROUPS)
    renderPlugins()

    const section = await screen.findByTestId('kind-section-inhibitor')
    expect(within(section).queryByText('0 · all germinated')).toBeNull()
    expect(within(section).getByText('0')).toBeDefined()
  })

  it('collapses a group without dropping its header', async () => {
    serve(GROUPS)
    renderPlugins()

    const section = await screen.findByTestId('kind-section-rhiza')
    expect(within(section).getAllByRole('listitem')).toHaveLength(2)

    fireEvent.click(within(section).getByRole('button', { expanded: true }))

    expect(within(section).queryAllByRole('listitem')).toHaveLength(0)
    expect(within(section).getByText('Rhizae')).toBeDefined()
  })
})

const SEARCHABLE: PluginGroups = {
  ...EMPTY_GROUPS,
  enzyme: [
    {
      name: 'meteo',
      kind: 'enzyme',
      commands: ['weather'],
      state: 'germinated',
      enabled: true,
      scopes: [],
      description: 'Forecast for a place',
    },
    {
      name: 'dice',
      kind: 'enzyme',
      commands: ['roll'],
      state: 'germinated',
      enabled: true,
      scopes: [],
      description: 'Roll dice',
    },
  ],
}

const MIXED: PluginGroups = {
  ...EMPTY_GROUPS,
  rhiza: [
    {
      name: 'plex', kind: 'rhiza', commands: [], state: 'dormant', enabled: true, scopes: [],
      reason: 'radarr is not installed',
    },
    { name: 'sonarr', kind: 'rhiza', commands: [], state: 'germinated', enabled: true, scopes: [] },
    { name: 'quiet', kind: 'rhiza', commands: [], state: 'disabled', enabled: false, scopes: [] },
  ],
}

function shownNames(): (string | null)[] {
  return screen.getAllByTestId('plugin-name').map((e) => e.textContent)
}

describe('the plugins list chrome', () => {
  // Both numbers are joined client-side from the payload task 14 fills; the singular is the
  // branch a substrate with one command actually renders.
  it('counts the installed plugins and the commands they declare', async () => {
    serve(GROUPS)
    renderPlugins()

    expect(await screen.findByText('4 installed · 1 command')).toBeDefined()
  })

  it('uses the plural for a substrate declaring more than one command', async () => {
    serve(SEARCHABLE)
    renderPlugins()

    expect(await screen.findByText('2 installed · 2 commands')).toBeDefined()
  })

  it('counts nothing until the list has answered', async () => {
    serveError()
    renderPlugins()

    await screen.findByRole('alert')
    expect(screen.queryByText(/installed ·/)).toBeNull()
  })

  it('offers inoculation, which is a source away', async () => {
    serve(GROUPS)
    renderPlugins()

    const link = await screen.findByRole('link', { name: 'Inoculate' })
    expect(link.getAttribute('href')).toBe('/sources')
    expect(link.className.split(/\s+/)).toContain('shrink-0')
  })

  // happy-dom performs no layout, so a getBoundingClientRect assertion at 390px reads a
  // zero rect before and after the fix. Pin the shrink mechanism instead: a `w-full` input
  // beside a `shrink-0` link overflows the row, `min-w-0 flex-1` lets it give way.
  it('keeps the search field able to shrink beside the inoculate link', async () => {
    serve(GROUPS)
    renderPlugins()

    await screen.findByRole('link', { name: 'Inoculate' })
    const input = screen.getByRole('searchbox')
    expect(input.className).toContain('min-w-0')
    expect(input.className).toContain('flex-1')
    expect(input.className).not.toContain('w-full')
    // flex-1 sets an explicit flex-basis, which takes width out of main-axis sizing — so
    // md:w-65 needs the basis reset back to auto at md: or it stops applying (review finding 1).
    expect(input.className).toContain('md:flex-none')
    expect(input.className).toContain('md:w-65')
  })

  // The actions slot is a flex row: without a width of its own the row shrink-wraps, and the
  // phone search fell from 262 to 196 px. At md it goes back to auto, beside the pill.
  it('stretches the search row across the phone width, and back to auto at md', async () => {
    serve(GROUPS)
    renderPlugins()

    await screen.findByRole('link', { name: 'Inoculate' })
    const tokens = screen.getByRole('searchbox').parentElement?.className.split(/\s+/)
    expect(tokens).toContain('w-full')
    expect(tokens).toContain('md:w-auto')
  })

  // 2g, 2i, 1b, 2d and 2f draw the header's primary at its neighbours' 13 px, not the 16 px default.
  it('sizes the header primary at text-body', async () => {
    serve(GROUPS)
    renderPlugins()

    const link = await screen.findByRole('link', { name: 'Inoculate' })
    expect(link.closest('[data-testid="pageheader-actions"]')).not.toBeNull()
    expect(link.className.split(/\s+/)).toContain('text-body')
  })

  // design note 1b names all three corpora. A search over names alone passes a fixture whose
  // description and command name repeat the name, so each term below matches on one field only.
  it('finds a plugin by its command name, not by its own name alone', async () => {
    serve(SEARCHABLE)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('meteo')).toBeDefined() })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'weather' } })

    expect(shownNames()).toEqual(['meteo'])
  })

  it('finds a plugin by what it does', async () => {
    serve(SEARCHABLE)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('meteo')).toBeDefined() })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Forecast' } })

    expect(shownNames()).toEqual(['meteo'])
  })

  it('finds a plugin by its own name', async () => {
    serve(SEARCHABLE)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('meteo')).toBeDefined() })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dice' } })

    expect(shownNames()).toEqual(['dice'])
  })

  it('sends a search that matches nothing to the sources instead of showing empty groups', async () => {
    serve(SEARCHABLE)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('meteo')).toBeDefined() })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'grafna' } })

    expect(screen.getByText('No installed plugin matches “grafna”')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Search the sources instead' }).getAttribute('href')).toBe('/sources')
    expect(screen.queryAllByTestId('plugin-name')).toHaveLength(0)
    expect(screen.queryByText('No plugin of this kind')).toBeNull()
  })

  it('counts each state on its own filter chip', async () => {
    serve(MIXED)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('plex')).toBeDefined() })
    expect(screen.getByRole('button', { name: /^All/ }).textContent).toBe('All3')
    expect(screen.getByRole('button', { name: /^Dormant/ }).textContent).toBe('Dormant1')
    expect(screen.getByRole('button', { name: /^Disabled/ }).textContent).toBe('Disabled1')
  })

  // Three states in the fixture, so a filter that returns everything, or the wrong one of the
  // two non-germinated states, is red rather than green.
  it('narrows the list to the state its chip names', async () => {
    serve(MIXED)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('plex')).toBeDefined() })

    fireEvent.click(screen.getByRole('button', { name: /^Dormant/ }))
    expect(shownNames()).toEqual(['plex'])

    fireEvent.click(screen.getByRole('button', { name: /^Disabled/ }))
    expect(shownNames()).toEqual(['quiet'])

    fireEvent.click(screen.getByRole('button', { name: /^All/ }))
    expect(shownNames()).toEqual(['plex', 'quiet', 'sonarr'])
  })
})

describe('an empty list says which of its two causes emptied it', () => {
  // `sections.length === 0` is reached by a filter as well as by a search, and the search
  // sentence then reads `No installed plugin matches “”` with a term nobody typed.
  it('names the state nothing is in when a filter empties the list', async () => {
    serve(SEARCHABLE)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('meteo')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: /^Dormant/ }))

    expect(screen.getByText('No installed plugin is dormant')).toBeDefined()
    expect(screen.queryByText('No installed plugin matches “”')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Search the sources instead' })).toBeNull()
  })

  it('names the disabled state, not the dormant one, under the disabled filter', async () => {
    serve(SEARCHABLE)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('meteo')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: /^Disabled/ }))

    expect(screen.getByText('No installed plugin is disabled')).toBeDefined()
  })

  // Both narrowings at once: the term is what the operator typed, so its sentence wins.
  it('keeps the search sentence when a term and a filter both narrow to nothing', async () => {
    serve(SEARCHABLE)
    renderPlugins()

    await waitFor(() => { expect(screen.getByText('meteo')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: /^Dormant/ }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'grafna' } })

    expect(screen.getByText('No installed plugin matches “grafna”')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Search the sources instead' })).toBeDefined()
  })
})

describe('the plugins list on a substrate with no plugins at all', () => {
  // ruling F16: total === 0 is "nothing there", never "nothing wrong" — five identical
  // `No plugin of this kind` cards under five `0 · all germinated` headers is the first
  // screen a new operator opens.
  it('renders one empty state instead of five empty kind sections', async () => {
    serve(EMPTY_GROUPS)
    renderPlugins()

    expect(await screen.findByText('Nothing is installed yet')).toBeDefined()
    expect(screen.queryAllByText('No plugin of this kind')).toHaveLength(0)
    for (const kind of ['hypha', 'rhiza', 'enzyme', 'inhibitor', 'unknown']) {
      expect(screen.queryByTestId(`kind-section-${kind}`)).toBeNull()
    }
  })

  it('sends the operator to the guided start rather than leaving the screen dead', async () => {
    serve(EMPTY_GROUPS)
    renderPlugins()

    const link = await screen.findByRole('link', { name: 'See what to do first' })
    expect(link.getAttribute('href')).toBe('/')
  })

  // Three filters over nothing are three dead controls; the search field stays, being the
  // one control the header owns.
  it('drops the state filters, which can narrow nothing', async () => {
    serve(EMPTY_GROUPS)
    renderPlugins()

    await screen.findByText('Nothing is installed yet')
    expect(screen.queryByRole('button', { name: /Dormant/ })).toBeNull()
  })
})

describe('a dormant row carrying a real refusal', () => {
  const LONG = 'configuration rejected: socket: Invalid input: expected string, received undefined; '
    + 'account: Invalid input: expected string, received undefined'

  // Measured at 1440x900: five of nine rows wrapped to four right-aligned lines and stood
  // ~110px against the render's 51px. The name and the description both truncate; the reason
  // did not, and 1b's own model is a short note with the full text on the diagnosis card.
  it('clamps the reason to one line, like the name and the description beside it', async () => {
    serve({
      ...EMPTY_GROUPS,
      rhiza: [{ name: 'plex', kind: 'rhiza', commands: [], state: 'dormant', enabled: true, reason: LONG }],
    })
    renderPlugins()

    const reason = await screen.findByText(LONG)
    expect(reason.className).toContain('truncate')
  })
})

describe("a plugin row's phone template", () => {
  const PLUGIN: PluginDto = {
    name: 'radarr',
    kind: 'rhiza',
    description: 'Un serveur Radarr',
    source: 'Mycelo spores',
    strain: '0.5.0',
    state: 'dormant',
    enabled: true,
    reason: 'la configuration est incomplète',
    commands: [],
    scopes: [],
  }

  // The file's own disabled fixture (plugins.test.tsx:107): no `reason` at all, matching
  // config/plugins.ts:88's `disabled` branch, which carries no refusal to translate.
  const DISABLED_NO_NOTE: PluginDto = {
    name: 'quiet', kind: 'hypha', commands: [], state: 'disabled', enabled: false, scopes: [],
  }

  // PluginRow reads useHealth() (finding F17), which throws without a HealthContext provider.
  function renderRow(plugin: PluginDto = PLUGIN): void {
    render(
      <I18nProvider>
        <HealthContext value={{ health: GERMINATED, error: false, refresh: () => Promise.resolve() }}>
          <MemoryRouter><PluginRow plugin={plugin} /></MemoryRouter>
        </HealthContext>
      </I18nProvider>,
    )
  }

  it('puts the strain on the name line, not on a line of its own', () => {
    renderRow()
    const name = screen.getByTestId('plugin-name')
    // Tailwind's md:hidden/md:block pair both render in happy-dom (no media query support),
    // so the strain text appears twice; the mobile copy is the one sharing the name's flex row.
    const strains = screen.getAllByText('0.5.0')
    const [phoneStrain] = strains.filter((s) => name.parentElement?.contains(s))
    const [desktopStrain] = strains.filter((s) => !name.parentElement?.contains(s))
    expect(phoneStrain).toBeDefined()
    // Pinned so a future edit that drops md:hidden from the phone copy (or the reverse pair
    // from the desktop copy) duplicates the version at desktop width with nothing catching it.
    expect(phoneStrain?.className.split(/\s+/)).toContain('md:hidden')
    expect(desktopStrain?.className.split(/\s+/)).toContain('hidden')
    expect(desktopStrain?.className.split(/\s+/)).toContain('md:block')
  })

  it('carries a chevron the artboard draws on every row', () => {
    renderRow()
    const chevron = screen.getByTestId('plugin-chevron')
    expect(chevron).toBeDefined()
    // The desktop grid draws its own state/strain columns; the chevron belongs to the phone
    // template only.
    expect(chevron.className.split(/\s+/)).toContain('md:hidden')
  })

  // The chevron sits in the right padding the row reserves on a phone; the desktop grid needs
  // that gutter reset at md or its last column moves.
  it('reserves a gutter for the chevron on a phone and resets it at md', () => {
    renderRow()
    const tokens = screen.getByTestId('plugin-name').closest('li')?.className.split(/\s+/) ?? []
    expect(tokens).toContain('pr-8')
    expect(tokens).toContain('md:pr-3')
  })

  it('hides the state badge on a phone when the note already carries the tone', () => {
    renderRow()
    // The badge is the fifth line the artboard does not draw; it returns at md.
    expect(screen.getByTestId('plugin-state').className.split(/\s+/)).toContain('hidden')
    expect(screen.getByTestId('plugin-state').className.split(/\s+/)).toContain('md:block')
  })

  it('shows the state badge on a phone when there is no note to carry the tone', () => {
    renderRow(DISABLED_NO_NOTE)
    // disabled/pending/unknown carry no refusal, so no note line renders (routes/plugins.ts:117-
    // 120): the badge must stay visible at every breakpoint or the tone signal disappears.
    const className = screen.getByTestId('plugin-state').className
    expect(className).not.toContain('hidden')
    expect(className).not.toContain('md:block')
  })
})
