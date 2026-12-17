import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, mock } from 'bun:test'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { ChromeContext } from '../../src/chrome.tsx'
import { HealthContext } from '../../src/health.tsx'
import { I18nProvider } from '../../src/i18n.tsx'
import { BrowseSource } from '../../src/screens/BrowseSource.tsx'
import { TrustNotice } from '../../src/screens/SporeDetail.tsx'
import type { ChromeValue } from '../../src/chrome.tsx'
import type { PluginDto, PluginGroups, SourceDto, SporeOffer } from '../../src/api/types.ts'

const CHROME: ChromeValue = { substrate: null, counts: null, host: '' }
const HEALTH = { health: null, error: false, refresh: () => Promise.resolve() }

describe('the trust notice', () => {
  it('warns for a third-party source', () => {
    render(<I18nProvider><MemoryRouter><TrustNotice official={false} /></MemoryRouter></I18nProvider>)
    expect(screen.getByRole('note').textContent).toMatch(/not.*review/i)
  })

  // The control. A warning that appears everywhere says nothing.
  it('says nothing for the official one', () => {
    render(<I18nProvider><MemoryRouter><TrustNotice official /></MemoryRouter></I18nProvider>)
    expect(screen.queryByRole('note')).toBeNull()
  })
})

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const SOURCE: SourceDto = {
  id: 1, label: 'sporangium/core', driver: 'github', location: 'https://github.com/a/b', official: false, enabled: true,
}

function plugin(name: string, extra: Partial<PluginDto> = {}): PluginDto {
  return { name, commands: [], state: 'germinated', enabled: true, scopes: [], ...extra }
}

const EMPTY_GROUPS: PluginGroups = { hypha: [], rhiza: [], enzyme: [], inhibitor: [], unknown: [] }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

interface Options {
  offers?: unknown
  plugins?: PluginGroups
  offersFail?: boolean
  pluginsFail?: boolean
  missing?: boolean
  /** The refusal `/spores` answers with, message included. */
  offersRefusal?: { status: number, message: string }
  /** The core's own words, carried on the envelope beside the message. */
  offersDetail?: string
  label?: string
}

function serve(opts: Options = {}): void {
  globalThis.fetch = mock((url: string) => {
    if (opts.missing === true) return Promise.resolve(json({ error: { message: 'not found' } }, 404))
    if (url === '/api/plugins') {
      return Promise.resolve(opts.pluginsFail === true
        ? json({ error: { message: 'x' } }, 500)
        : json(opts.plugins ?? EMPTY_GROUPS))
    }
    if (/\/spores$/.test(url)) {
      if (opts.offersRefusal !== undefined) {
        const { status, message } = opts.offersRefusal
        return Promise.resolve(json({ error: { code: 'not-found', message } }, status))
      }
      return Promise.resolve(opts.offersFail === true
        ? json({ error: { message: 'could not read it', ...(opts.offersDetail === undefined ? {} : { detail: opts.offersDetail }) } }, 400)
        : json(opts.offers ?? []))
    }
    return Promise.resolve(json(opts.label === undefined ? SOURCE : { ...SOURCE, label: opts.label }))
  }) as unknown as typeof fetch
}

function renderBrowse(): void {
  render(
    <I18nProvider>
      <HealthContext value={HEALTH}>
        <ChromeContext value={CHROME}>
          <MemoryRouter initialEntries={['/sources/1']}>
            <Routes><Route path="/sources/:id" element={<BrowseSource />} /></Routes>
          </MemoryRouter>
        </ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

function offers(count: number): SporeOffer[] {
  return Array.from({ length: count }, (_, i) => ({ name: `spore-${String(i + 1)}`, strain: '1.0.0' }))
}

function Path(): React.JSX.Element { return <p data-testid="path">{useLocation().pathname}</p> }

/** Detail placeholder with its own back control, to prove a routed click pushes history once. */
function SporeDetailProbe(): React.JSX.Element {
  const navigate = useNavigate()
  return (
    <div>
      <p>spore detail</p>
      <button type="button" onClick={() => { void navigate(-1) }}>go back</button>
    </div>
  )
}

function renderBrowseRouted(): void {
  render(
    <I18nProvider>
      <HealthContext value={HEALTH}>
        <ChromeContext value={CHROME}>
          <MemoryRouter initialEntries={['/sources/1']}>
            <Path />
            <Routes>
              <Route path="/sources/:id" element={<BrowseSource />} />
              <Route path="/sources/:id/spores/:name" element={<SporeDetailProbe />} />
            </Routes>
          </MemoryRouter>
        </ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

describe('browsing a source', () => {
  it('reads as affecting installs only, not as the source being broken, when it cannot answer', async () => {
    serve({ offersFail: true })
    renderBrowse()

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(
      'This source is not answering. Installing is affected; nothing running is.',
    )).toBeDefined()
  })

  // Reachable from a stale bookmark or a source deleted elsewhere: requireSource 404s both
  // endpoints, and the source's own fetch must not be swallowed into a blank, alert-less screen.
  it('shows a generic alert when the source itself cannot be found, rather than staying blank', async () => {
    serve({ missing: true })
    renderBrowse()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Something went wrong')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('lists the offers on success, with no error banner', async () => {
    serve({ offers: [{ name: 'radarr', strain: '1.2.0' }, { name: 'plex', strain: '2.0.0' }] })
    renderBrowse()

    await waitFor(() => { expect(screen.getByText('radarr')).toBeDefined() })
    expect(screen.getByText('plex')).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('leads with the trail back to the sources list and the source name', async () => {
    serve({ offers: offers(3) })
    renderBrowse()

    const trail = await screen.findByRole('navigation', { name: 'breadcrumb' })
    expect(trail.textContent).toContain('Sources')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('sporangium/core')
    expect(screen.getByText('3 spores')).toBeDefined()
  })

  // happy-dom performs no layout, so document.scrollWidth stays 0 in a test — pin the
  // wrapping mechanism instead. A 62-char unbroken path is the measured case (row 14) that
  // dragged the whole body into a horizontal scroll at 390px.
  it('lets a long unbroken source label wrap rather than overflow the page', async () => {
    const path = '/mnt/media/library/movies-and-shows/a-very-long-directory-name-here'
    serve({ offers: offers(1), label: path })
    renderBrowse()

    const heading = await screen.findByRole('heading', { level: 1 })
    expect(heading.textContent).toBe(path)
    // min-w-0 is the h1 itself: it is the flex item that must shrink below its content size.
    // break-all is BrowseSource's own, on the span PageHeader renders as the h1's content.
    expect(heading.className.split(/\s+/)).toContain('min-w-0')
    expect(heading.firstElementChild?.className.split(/\s+/)).toContain('break-all')
  })

  it('says the source offers nothing rather than showing an empty list', async () => {
    serve({ offers: [] })
    renderBrowse()

    await waitFor(() => { expect(screen.getByText('This source offers nothing.')).toBeDefined() })
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByRole('searchbox')).toBeNull()
  })
})

describe('finding a spore in a source', () => {
  it('filters the listing client-side on what is typed', async () => {
    serve({ offers: [{ name: 'rhiza-radarr', strain: '1.0.0' }, { name: 'hypha-signal', strain: '2.0.0' }] })
    renderBrowse()
    await waitFor(() => { expect(screen.getByText('rhiza-radarr')).toBeDefined() })

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'signal' } })

    expect(screen.getByText('hypha-signal')).toBeDefined()
    expect(screen.queryByText('rhiza-radarr')).toBeNull()
  })

  it('gives the search field a fixed width from md, full width below', async () => {
    serve({ offers: offers(2) })
    renderBrowse()

    const tokens = (await screen.findByRole('searchbox')).className.split(/\s+/)
    expect(tokens).toContain('w-full')
    expect(tokens).toContain('md:w-70')
  })

  it('says nothing matched rather than showing an empty list', async () => {
    serve({ offers: [{ name: 'rhiza-radarr', strain: '1.0.0' }] })
    renderBrowse()
    await waitFor(() => { expect(screen.getByText('rhiza-radarr')).toBeDefined() })

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing-like-this' } })

    expect(screen.getByText('No spore in this source matches “nothing-like-this”')).toBeDefined()
    expect(screen.queryByRole('list')).toBeNull()
  })
})

// brief §7: a real sporangium offers 20-40 spores, and 61 is the artboard's own number.
describe('reading a catalogue larger than one page', () => {
  it('shows the first 25 and says how many there are in all', async () => {
    serve({ offers: offers(61) })
    renderBrowse()

    await waitFor(() => { expect(screen.getAllByRole('listitem')).toHaveLength(25) })
    expect(screen.getByText('Showing 1–25 of 61')).toBeDefined()
  })

  it('reveals the next 25 on demand, and stops offering more once everything is shown', async () => {
    serve({ offers: offers(30) })
    renderBrowse()
    await waitFor(() => { expect(screen.getAllByRole('listitem')).toHaveLength(25) })

    fireEvent.click(screen.getByRole('button', { name: 'Load 25 more' }))

    expect(screen.getAllByRole('listitem')).toHaveLength(30)
    expect(screen.getByText('Showing 1–30 of 30')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Load 25 more' })).toBeNull()
  })

  it('offers no paging at all for a catalogue that fits on one page', async () => {
    serve({ offers: offers(4) })
    renderBrowse()

    await waitFor(() => { expect(screen.getAllByRole('listitem')).toHaveLength(4) })
    expect(screen.queryByRole('button', { name: 'Load 25 more' })).toBeNull()
    expect(screen.queryByText(/Showing/)).toBeNull()
  })

  // A search must narrow the whole catalogue, not only the slice already revealed.
  it('searches the whole catalogue, not just the page on screen', async () => {
    serve({ offers: [...offers(40), { name: 'the-last-one', strain: '1.0.0' }] })
    renderBrowse()
    await waitFor(() => { expect(screen.getAllByRole('listitem')).toHaveLength(25) })

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'the-last-one' } })

    expect(screen.getByText('the-last-one')).toBeDefined()
  })
})

describe('what is already installed here', () => {
  const CATALOGUE: SporeOffer[] = [
    { name: 'rhiza-radarr', strain: '2.1.0' },
    { name: 'rhiza-tautulli', strain: '1.2.0' },
    { name: 'enzyme-radarr-search', strain: '3.1.0' },
  ]
  const HERE: PluginGroups = {
    ...EMPTY_GROUPS,
    rhiza: [plugin('rhiza-radarr', { kind: 'rhiza', strain: '1.8.4' })],
    enzyme: [plugin('enzyme-radarr-search', { kind: 'enzyme', strain: '3.1.0', state: 'dormant' })],
  }

  it('marks each offer against what is installed here', async () => {
    serve({ offers: CATALOGUE, plugins: HERE })
    renderBrowse()

    await waitFor(() => { expect(screen.getByTestId('offer-rhiza-radarr')).toBeDefined() })
    expect(within(screen.getByTestId('offer-rhiza-radarr')).getByText('update · installed 1.8.4')).toBeDefined()
    expect(within(screen.getByTestId('offer-rhiza-tautulli')).getByText('not installed')).toBeDefined()
    expect(within(screen.getByTestId('offer-enzyme-radarr-search')).getByText('installed · dormant')).toBeDefined()
  })

  // The discriminating half: a compare that answers "update" whenever a name is known would
  // pass the row above and lie about the one already at the newest strain.
  it('calls an offer already installed at its newest strain installed, not an update', async () => {
    serve({
      offers: [{ name: 'rhiza-radarr', strain: '1.8.4' }],
      plugins: { ...EMPTY_GROUPS, rhiza: [plugin('rhiza-radarr', { kind: 'rhiza', strain: '1.8.4' })] },
    })
    renderBrowse()

    const row = await screen.findByTestId('offer-rhiza-radarr')
    expect(within(row).getByText('installed · germinated')).toBeDefined()
    expect(within(row).queryByText(/update/)).toBeNull()
  })

  it('tells not-installed, installed and dormant apart by tone, and keeps the update tone', async () => {
    serve({
      offers: [...CATALOGUE, { name: 'enzyme-plain', strain: '1.0.0' }, { name: 'enzyme-off', strain: '1.0.0' }],
      plugins: {
        ...HERE,
        enzyme: [
          ...HERE.enzyme,
          plugin('enzyme-plain', { kind: 'enzyme', strain: '1.0.0' }),
          plugin('enzyme-off', { kind: 'enzyme', strain: '1.0.0', state: 'disabled' }),
        ],
      },
    })
    renderBrowse()

    const tokens = async (row: string, text: string): Promise<string[]> => {
      const el = await within(await screen.findByTestId(row)).findByText(text)
      return el.className.split(/\s+/)
    }
    const absent = await tokens('offer-rhiza-tautulli', 'not installed')
    const present = await tokens('offer-enzyme-plain', 'installed · germinated')
    const dormant = await tokens('offer-enzyme-radarr-search', 'installed · dormant')
    const update = await tokens('offer-rhiza-radarr', 'update · installed 1.8.4')
    expect(absent).toContain('text-idle')
    expect(present.filter((c) => ['text-ok', 'text-warn', 'text-idle'].includes(c))).toEqual([])
    expect(await tokens('offer-enzyme-off', 'installed · disabled')).toContain('text-warn')
    expect(dormant).toContain('text-warn')
    expect(update).toContain('text-ok')
  })

  // The join is decoration: a refused /api/plugins must cost the note, not the listing.
  it('still lists the offers when the installed-plugins join is refused', async () => {
    serve({ offers: CATALOGUE, pluginsFail: true })
    renderBrowse()

    await waitFor(() => { expect(screen.getAllByRole('listitem')).toHaveLength(3) })
    expect(screen.queryByText('not installed')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('a source that answered a refusal, not a silence', () => {
  // Measured on the scratch install's `local` source: it answered in 1 ms and the screen
  // called it "not answering". The sentence the core sends is the one the operator needs.
  it('renders the server’s refusal instead of calling the source unreachable', async () => {
    serve({
      offersRefusal: {
        status: 404,
        message: 'this is a local spores directory: there is nothing to browse,'
          + ' its spores are already installed',
      },
    })
    renderBrowse()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('this is a local spores directory')
    expect(alert.textContent).not.toContain('not answering')
  })

  // The control, and the rule: only a 404 means the source answered and holds nothing here.
  // Any other refusal is still an unreachable source — with the server's words beneath it,
  // rather than instead of the sentence that says what is and is not affected.
  it('keeps the unreachable headline for a refusal that is not a not-found', async () => {
    serve({ offersFail: true })
    renderBrowse()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('not answering')
    expect(screen.getByText('could not read it')).toBeDefined()
  })
})

describe('the detail the core attached to an unreachable source', () => {
  const DETAIL = 'the rate limit is exhausted, resetting at 14:35:39; a token on this source raises it from 60 to 5000 requests an hour'

  it('renders it beneath the designed sentence and the message', async () => {
    serve({ offersFail: true, offersDetail: DETAIL })
    renderBrowse()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('not answering')
    expect(within(alert).getByText('could not read it')).toBeDefined()
    const detail = within(alert).getByText(DETAIL)
    expect(detail.className.split(/\s+/)).toContain('font-mono')
    expect(detail.className.split(/\s+/)).toContain('text-warn')
    const follows = Node.DOCUMENT_POSITION_FOLLOWING
    expect(within(alert).getByText('could not read it').compareDocumentPosition(detail) & follows).toBeTruthy()
    expect(within(alert).getByText(/not answering/).compareDocumentPosition(detail) & follows).toBeTruthy()
  })

  it('ignores a detail that is not a string', async () => {
    serve({ offersFail: true, offersDetail: 42 as unknown as string })
    renderBrowse()

    const alert = await screen.findByRole('alert')
    await within(alert).findByText('could not read it')
    expect(alert.querySelectorAll('p')).toHaveLength(2)
  })

  it('renders no empty element when there is no detail', async () => {
    serve({ offersFail: true })
    renderBrowse()

    const alert = await screen.findByRole('alert')
    await within(alert).findByText('could not read it')
    expect(alert.querySelectorAll('p')).toHaveLength(2)
    expect([...alert.querySelectorAll('p')].every((p) => (p.textContent ?? '') !== '')).toBe(true)
  })
})

// 2f-R2
/** The navigable element: the <li> keeps its listitem role, the link role sits on its child. */
async function rowOf(testId: string): Promise<HTMLElement> {
  return (await screen.findByTestId(testId)).firstElementChild as HTMLElement
}

describe('an offer row navigates as a whole', () => {
  it('exposes the row as a keyboard-focusable link target', async () => {
    serve({ offers: offers(1) })
    renderBrowseRouted()

    const offer = await rowOf('offer-spore-1')
    expect(offer.getAttribute('role')).toBe('link')
    expect(offer.getAttribute('tabindex')).toBe('0')
    expect(offer.className.split(/\s+/)).toContain('cursor-pointer')
  })

  it('routes to the spore detail when the row itself is clicked', async () => {
    serve({ offers: offers(1) })
    renderBrowseRouted()

    fireEvent.click(await rowOf('offer-spore-1'))
    expect(await screen.findByText('spore detail')).toBeDefined()
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/sources/1/spores/spore-1')
  })

  it('routes to the spore detail when the focused row gets Enter', async () => {
    serve({ offers: offers(2) })
    renderBrowseRouted()

    fireEvent.keyDown(await rowOf('offer-spore-2'), { key: 'Enter' })
    expect(await screen.findByText('spore detail')).toBeDefined()
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/sources/1/spores/spore-2')
  })

  it('routes the name link to the same place exactly once, not pushing history twice', async () => {
    serve({ offers: offers(1) })
    renderBrowseRouted()

    fireEvent.click(await screen.findByRole('link', { name: 'spore-1' }))
    expect(await screen.findByText('spore detail')).toBeDefined()
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/sources/1/spores/spore-1')

    fireEvent.click(screen.getByRole('button', { name: 'go back' }))
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/sources/1')
  })

  it('routes on Space for the focused row', async () => {
    serve({ offers: offers(1) })
    renderBrowseRouted()

    fireEvent.keyDown(await rowOf('offer-spore-1'), { key: ' ' })
    expect(await screen.findByText('spore detail')).toBeDefined()
  })

  // Enter on a focused inner link is activated natively by the browser; the row's key handler
  // must not navigate a second time (nor to a second place).
  it('leaves Enter on the name link to the link, so the row does not navigate on it', async () => {
    serve({ offers: offers(1) })
    renderBrowseRouted()

    fireEvent.keyDown(await screen.findByRole('link', { name: 'spore-1' }), { key: 'Enter' })
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/sources/1')
  })
})
