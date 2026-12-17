import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, mock } from 'bun:test'
import { MemoryRouter } from 'react-router'
import { ChromeContext } from '../../src/chrome.tsx'
import { HealthContext } from '../../src/health.tsx'
import { I18nProvider } from '../../src/i18n.tsx'
import { Sources } from '../../src/screens/Sources.tsx'
import type { ChromeValue } from '../../src/chrome.tsx'
import type { SourceDto, SporeOffer } from '../../src/api/types.ts'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const CHROME: ChromeValue = { substrate: null, counts: null, host: '' }
const HEALTH = { health: null, error: false, refresh: () => Promise.resolve() }

const OFFICIAL: SourceDto = {
  id: 1,
  label: 'sporangium/core',
  driver: 'github',
  location: 'git@git.mycelo.dev:core.git',
  official: true,
  enabled: true,
}
const THIRD_PARTY: SourceDto = {
  id: 2,
  label: 'sporangium/community',
  driver: 'github',
  location: 'https://github.com/mycelo-community/spores.git',
  official: false,
  enabled: true,
  token: '••••',
}
const DISABLED: SourceDto = {
  id: 3, label: 'Old one', driver: 'github', location: 'https://github.com/c/d', official: false, enabled: false,
}

function offers(count: number): SporeOffer[] {
  return Array.from({ length: count }, (_, i) => ({ name: `spore-${String(i + 1)}`, strain: '1.0.0' }))
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

interface Call { method: string, url: string, body: unknown }

interface Options {
  /** Spore counts per source id; a missing id makes that source's listing refuse. */
  catalogues?: Record<number, number>
  patchRefusal?: string
  /** The `detail` an unreachable source's listing refusal carries. */
  detail?: string
  /** What the listing does once a PATCH has landed: answer, or refuse with no detail. */
  afterPatch?: 'heal' | 'refuse-bare'
}

/**
 * A stateful fake serving the routes Sources.tsx calls, tracking every call it saw. A source
 * with no catalogue entry answers 400, which is how an unreachable one behaves.
 */
function mockApi(initial: readonly SourceDto[], opts: Options = {}): { calls: Call[] } {
  const calls: Call[] = []
  let list = [...initial]
  let patched = false
  globalThis.fetch = mock((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body })

    if (method === 'GET' && url === '/api/sources') return Promise.resolve(json(list))

    const spores = /^\/api\/sources\/(\d+)\/spores$/.exec(url)
    if (method === 'GET' && spores !== null) {
      const count = patched && opts.afterPatch === 'heal' ? 5 : opts.catalogues?.[Number(spores[1])]
      const detail = patched && opts.afterPatch === 'refuse-bare' ? undefined : opts.detail
      return Promise.resolve(count === undefined
        ? json({ error: { message: 'could not be read', ...(detail === undefined ? {} : { detail }) } }, 400)
        : json(offers(count)))
    }

    if (method === 'POST' && url === '/api/sources') {
      const created = { id: list.length + 1, driver: 'github', official: false, enabled: true, ...body as object }
      list = [...list, created as SourceDto]
      return Promise.resolve(json(created))
    }

    const patch = /^\/api\/sources\/(\d+)$/.exec(url)
    if (method === 'PATCH' && patch !== null) {
      if (opts.patchRefusal !== undefined) {
        return Promise.resolve(json({ error: { message: opts.patchRefusal } }, 409))
      }
      patched = true
      const id = Number(patch[1])
      list = list.map((s) => (s.id === id ? { ...s, ...body as object } : s))
      const saved = list.find((s) => s.id === id)
      // toDto (routes/sources.ts) never echoes a stored token back, only the mask.
      return Promise.resolve(json(
        saved === undefined ? undefined : { ...saved, ...(saved.token === undefined ? {} : { token: '••••' }) },
      ))
    }

    return Promise.resolve(json({ error: { message: 'unhandled in test' } }, 404))
  }) as unknown as typeof fetch
  return { calls }
}

function renderSources(): void {
  render(<I18nProvider><HealthContext value={HEALTH}><ChromeContext value={CHROME}><MemoryRouter><Sources /></MemoryRouter></ChromeContext></HealthContext></I18nProvider>)
}

async function openEdit(id: number): Promise<HTMLElement> {
  const row = await screen.findByTestId(`source-${String(id)}`)
  fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
  return screen.getByRole('dialog')
}

describe('the sources list', () => {
  // 2g, 2i, 1b, 2d and 2f draw the header's primary at its neighbours' 13 px, not the 16 px default.
  it('sizes the header primary at text-body', async () => {
    mockApi([OFFICIAL])
    renderSources()

    const button = await screen.findByRole('button', { name: 'Add a source' })
    expect(button.closest('[data-testid="pageheader-actions"]')).not.toBeNull()
    expect(button.className.split(/\s+/)).toContain('text-body')
  })

  it('says something went wrong when the fetch fails, rather than staying blank', async () => {
    globalThis.fetch = mock(() => Promise.resolve(json({ error: { message: 'x' } }, 500)))
    renderSources()

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Something went wrong')
  })

  it('renders the list on success, with no error banner', async () => {
    mockApi([OFFICIAL], { catalogues: { 1: 61 } })
    renderSources()

    await waitFor(() => { expect(screen.getByText('sporangium/core')).toBeDefined() })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // The contrast is the point: an official source and a third-party one must read differently.
  it('badges the official source and a third-party one differently', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61, 2: 112 } })
    renderSources()

    await waitFor(() => { expect(screen.getByText('sporangium/core')).toBeDefined() })
    expect(within(screen.getByTestId('source-1')).getByText('Official')).toBeDefined()
    expect(within(screen.getByTestId('source-2')).getByText('Third-party')).toBeDefined()
  })

  it('badges a disabled source as disabled rather than by its trust level', async () => {
    mockApi([DISABLED], { catalogues: { 3: 0 } })
    renderSources()

    await waitFor(() => { expect(screen.getByText('Old one')).toBeDefined() })
    expect(within(screen.getByTestId('source-3')).getByText('Disabled')).toBeDefined()
    expect(within(screen.getByTestId('source-3')).queryByText('Third-party')).toBeNull()
  })

  // A disabled *official* source: the shipped fixture is third-party, so its tone is grey
  // whichever half of the condition is dropped. Here the two answers differ.
  it('greys a disabled official source rather than painting it trusted', async () => {
    mockApi([{ ...OFFICIAL, enabled: false }], { catalogues: { 1: 0 } })
    renderSources()

    const badge = await waitFor(() => within(screen.getByTestId('source-1')).getByText('Disabled'))
    expect(badge.parentElement?.getAttribute('data-tone')).toBe('idle')
  })

  it('shows each source git url, which is what tells two mirrors apart', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61, 2: 112 } })
    renderSources()

    // Literals, not truncateTail(...) calls: both urls are under the 64-char budget and must
    // render unchanged — the column, not this helper, is what clips a wider one visually.
    await waitFor(() => { expect(screen.getByText('git@git.mycelo.dev:core.git')).toBeDefined() })
    expect(screen.getByText('https://github.com/mycelo-community/spores.git')).toBeDefined()
  })

  it('counts the catalogue of each source and totals them in the header', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61, 2: 112 } })
    renderSources()

    await waitFor(() => { expect(screen.getByText('2 registries · 173 spores visible')).toBeDefined() })
    expect(within(screen.getByTestId('source-1')).getByText('61 spores')).toBeDefined()
    expect(within(screen.getByTestId('source-2')).getByText('112 spores')).toBeDefined()
  })

  // The counts are fired after the list renders, never as a gate on it: one unreachable
  // source blanking the whole page is the failure this ordering exists to prevent.
  it('keeps every row when one source cannot answer for its catalogue', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61 } })
    renderSources()

    await waitFor(() => { expect(within(screen.getByTestId('source-1')).getByText('61 spores')).toBeDefined() })
    expect(screen.getByTestId('source-2')).toBeDefined()
    expect(within(screen.getByTestId('source-2')).queryByText(/\d+ spores/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    // The summary is withheld, never under-summed: `2 registries · 61 spores visible` while
    // one source has not answered is a wrong number with no marker on it.
    expect(screen.queryByText(/registries ·/)).toBeNull()
  })

  // Discriminates withholding from never rendering: the same table with every count in
  // prints the sum.
  it('sums the catalogue only once every source has answered', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61, 2: 4 } })
    renderSources()

    expect(await screen.findByText('2 registries · 65 spores visible')).toBeDefined()
  })

  // The standing singular ruling: '1 registries · 1 spores' is what a plural-only key says.
  it('counts one registry and one spore in the singular', async () => {
    mockApi([OFFICIAL], { catalogues: { 1: 1 } })
    renderSources()

    await waitFor(() => { expect(screen.getByText('1 registry · 1 spores visible')).toBeDefined() })
    expect(within(screen.getByTestId('source-1')).getByText('1 spore')).toBeDefined()
  })

  it('shows the detail the core gave for the source that cannot answer, on its own row', async () => {
    const detail = 'GitHub answered 403 for /tags?per_page=100: the rate limit is exhausted, resetting at 2026-09-14T14:35:39.000Z; a token on this source raises it from 60 to 5000 requests an hour'
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61 }, detail })
    renderSources()

    const line = await within(await screen.findByTestId('source-2')).findByText(detail)
    const row = screen.getByTestId('source-2')
    expect(line.parentElement).toBe(row)
    expect(line.className.split(/\s+/)).toContain('col-span-full')
    expect(line.className.split(/\s+/)).toContain('text-warn')
    expect(line.className.split(/\s+/)).toContain('order-5')
    expect(line.className.split(/\s+/)).toContain('md:order-none')
    expect(line.className.split(/\s+/)).toContain('break-words')
    expect(within(screen.getByTestId('source-1')).queryByText(detail)).toBeNull()
    expect(screen.getByText(/An unreachable source blocks installing/)).toBeDefined()
  })

  it('keeps the detail of every unreachable source, not only the last to answer', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { detail: 'the rate limit is exhausted' })
    renderSources()

    await waitFor(() => { expect(screen.getAllByText('the rate limit is exhausted')).toHaveLength(2) })
    expect(within(screen.getByTestId('source-1')).getByText('the rate limit is exhausted')).toBeDefined()
    expect(within(screen.getByTestId('source-2')).getByText('the rate limit is exhausted')).toBeDefined()
  })

  it('ignores a detail that is not a string', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61 }, detail: 42 as unknown as string })
    renderSources()

    await waitFor(() => { expect(within(screen.getByTestId('source-1')).getByText('61 spores')).toBeDefined() })
    expect(screen.getByTestId('source-2').children).toHaveLength(5)
  })

  it('fires no count request when a local source is saved', async () => {
    const { calls } = mockApi([LOCAL])
    renderSources()
    const sheet = await openEdit(4)

    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'PATCH')).toBe(true) })
    await waitFor(() => { expect(within(sheet).getByLabelText(/Token/)).toBeDefined() })
    expect(calls.filter((c) => c.url.endsWith('/spores'))).toHaveLength(0)
  })

  it.each(['heal', 'refuse-bare'] as const)('drops the stale detail once a save recounts the source (%s)', async (afterPatch) => {
    const { calls } = mockApi([THIRD_PARTY], { detail: 'the rate limit is exhausted', afterPatch })
    renderSources()
    expect(await screen.findByText('the rate limit is exhausted')).toBeDefined()
    const sheet = await openEdit(2)

    fireEvent.change(within(sheet).getByLabelText(/Token/), { target: { value: 'brand-new-token' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.filter((c) => c.url === '/api/sources/2/spores')).toHaveLength(2) })
    await waitFor(() => { expect(screen.queryByText('the rate limit is exhausted')).toBeNull() })
    if (afterPatch === 'heal') expect(await screen.findByText('5 spores')).toBeDefined()
  })

  it('renders nothing in the catalogue cell when the refusal has no detail', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61 } })
    renderSources()

    await waitFor(() => { expect(within(screen.getByTestId('source-1')).getByText('61 spores')).toBeDefined() })
    const row = screen.getByTestId('source-2')
    expect(row.children).toHaveLength(5)
    expect(row.children[3]?.textContent).toBe('')
  })

  it('says what an unreachable source does and does not block', async () => {
    mockApi([OFFICIAL], { catalogues: { 1: 61 } })
    renderSources()

    await waitFor(() => {
      expect(screen.getByText(
        'An unreachable source blocks installing and strain updates only. Nothing that is already germinated is affected.',
      )).toBeDefined()
    })
  })
})

describe("the sources list's header and phone template", () => {
  // The brief's snippet called renderSources() with no mockApi and no await: the list only
  // ever loads once the fetch promise resolves, so the header — inside the loaded-list branch,
  // like People's and Roles' — needs both a mocked fetch and an async find.
  it('labels its columns, as People and Roles do', async () => {
    mockApi([OFFICIAL], { catalogues: { 1: 61 } })
    renderSources()

    expect(await screen.findByText(/^SOURCE$/i)).toBeDefined()
    expect(screen.getByText(/^CATALOGUE$/i)).toBeDefined()
    // The settled deviation from the artboard: this column reads trust, not reachability.
    expect(screen.getByText(/^TRUST$/i)).toBeDefined()
    expect(screen.queryByText(/^STATE$/i)).toBeNull()
  })

  it('hides the header on a phone, where the rows are stacked blocks', async () => {
    mockApi([OFFICIAL], { catalogues: { 1: 61 } })
    renderSources()

    const header = await screen.findByTestId('sources-header')
    // Tokenised, not `.toContain('md:grid')`: that substring also sits inside
    // `md:grid-cols-[...]`, so a deleted `md:grid` display class would leave it green.
    const classes = header.className.split(/\s+/)
    expect(classes).toContain('hidden')
    expect(classes).toContain('md:grid')
  })

  // The pill shares the name's line through the row's two-column phone grid plus `order-1`,
  // with every sibling spanning both columns; a margin cannot do it, since `justify-self-start`
  // leaves an auto margin no free space to consume.
  it('puts the trust pill on the name line on a phone', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61, 2: 112 } })
    renderSources()
    await waitFor(() => { expect(screen.getByText('sporangium/core')).toBeDefined() })

    const row = screen.getByTestId('source-1')
    expect(row.className.split(/\s+/)).toContain('grid-cols-[minmax(0,1fr)_auto]')

    const pill = screen.getAllByTestId('source-trust')[0]
    const pillClasses = pill?.className.split(/\s+/) ?? []
    expect(pillClasses).toContain('order-1')
    expect(pillClasses).toContain('md:order-none')

    const location = within(row).getByTitle(OFFICIAL.location)
    const locationClasses = location.className.split(/\s+/)
    expect(locationClasses).toContain('col-span-2')
    expect(locationClasses).toContain('md:col-span-1')
    expect(locationClasses).toContain('order-2')
    expect(locationClasses).toContain('md:order-none')

    // Every sibling after the pill spans both columns: the catalogue cell and the edit button
    // too, not only the first one.
    const catalogue = within(row).getByText('61 spores').className.split(/\s+/)
    const edit = within(row).getByRole('button', { name: 'Edit' }).className.split(/\s+/)
    for (const classes of [catalogue, edit]) {
      expect(classes).toContain('col-span-2')
      expect(classes).toContain('md:col-span-1')
    }
  })

  // 'Source' and 'Catalogue' read the same in both languages; 'Git URL' and 'Trust' do not.
  it('renders the four column headings in French', async () => {
    globalThis.localStorage?.setItem('mycelo.locale', 'fr')
    try {
      mockApi([OFFICIAL], { catalogues: { 1: 61 } })
      renderSources()

      const header = await screen.findByTestId('sources-header')
      expect(Array.from(header.children, (c) => c.textContent)).toEqual(['Source', 'URL git', 'Confiance', 'Catalogue', ''])
    } finally { globalThis.localStorage?.removeItem('mycelo.locale') }
  })
})

describe('adding a source', () => {
  it('keeps the form behind a sheet rather than sitting open under the list', async () => {
    mockApi([OFFICIAL], { catalogues: { 1: 61 } })
    renderSources()
    await waitFor(() => { expect(screen.getByText('sporangium/core')).toBeDefined() })

    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add a source' }))

    expect(screen.getByRole('dialog', { name: 'Add a source' })).toBeDefined()
  })

  it('adds a source with the fixed github driver and the typed fields', async () => {
    const { calls } = mockApi([])
    renderSources()
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Add a source' })).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Add a source' }))

    const sheet = screen.getByRole('dialog')
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Mirror' } })
    fireEvent.change(within(sheet).getByLabelText('Location'), { target: { value: 'https://github.com/a/b' } })
    fireEvent.change(within(sheet).getByLabelText(/Token/), { target: { value: 'a-token' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'POST')).toBe(true) })
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      label: 'Mirror', driver: 'github', location: 'https://github.com/a/b', token: 'a-token',
    })
  })

  it('omits the token from the add request when none was typed', async () => {
    const { calls } = mockApi([])
    renderSources()
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Add a source' })).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Add a source' }))

    const sheet = screen.getByRole('dialog')
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Mirror' } })
    fireEvent.change(within(sheet).getByLabelText('Location'), { target: { value: 'https://github.com/a/b' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'POST')).toBe(true) })
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      label: 'Mirror', driver: 'github', location: 'https://github.com/a/b',
    })
  })

  it('closes the sheet once the source is added', async () => {
    mockApi([])
    renderSources()
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Add a source' })).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Add a source' }))

    const sheet = screen.getByRole('dialog')
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Mirror' } })
    fireEvent.change(within(sheet).getByLabelText('Location'), { target: { value: 'https://github.com/a/b' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    // Waits on the reloaded row, not on the sheet's absence: a waitFor on the absence hangs
    // in this runner even once the sheet is gone (measured).
    await waitFor(() => { expect(screen.getByTestId('source-1')).toBeDefined() })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('editing a source', () => {
  // The mask round trip: submitting untouched must not overwrite the stored credential, and
  // the chosen shape is sending the mask back verbatim — sources.ts skips a value equal to it.
  it('sends the stored mask back unchanged when the token field is left untouched', async () => {
    const { calls } = mockApi([THIRD_PARTY], { catalogues: { 2: 112 } })
    renderSources()
    const sheet = await openEdit(2)

    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'PATCH')).toBe(true) })
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ token: '••••' })
  })

  it('keeps the sentence that explains why the mask must be left alone', async () => {
    mockApi([THIRD_PARTY], { catalogues: { 2: 112 } })
    renderSources()
    const sheet = await openEdit(2)

    expect(within(sheet).getByText('Leave as •••• to keep the stored token.')).toBeDefined()
  })

  it('sends the typed token when the field is changed', async () => {
    const { calls } = mockApi([THIRD_PARTY], { catalogues: { 2: 112 } })
    renderSources()
    const sheet = await openEdit(2)

    fireEvent.change(within(sheet).getByLabelText(/Token/), { target: { value: 'brand-new-token' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'PATCH')).toBe(true) })
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ token: 'brand-new-token' })
  })

  // A typed PAT must not stay legible in the DOM, and must be re-synced to the mask the
  // PATCH answers with rather than echoing back what was typed.
  it('masks the token field and re-syncs it to the stored mask after saving', async () => {
    mockApi([THIRD_PARTY], { catalogues: { 2: 112 } })
    renderSources()
    const sheet = await openEdit(2)

    const tokenInput = within(sheet).getByLabelText(/Token/)
    fireEvent.change(tokenInput, { target: { value: 'brand-new-token' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect((tokenInput as HTMLInputElement).value).toBe('••••') })
    expect(tokenInput).toHaveProperty('type', 'password')
  })

  // api.sourceOfficialLocation: the core refuses to move the official registry, and the
  // refusal belongs beside the field that caused it, not on the page.
  it('renders the server refusal inside the sheet of the row that caused it', async () => {
    mockApi([OFFICIAL], {
      catalogues: { 1: 61 },
      patchRefusal: "the official sporangium's location cannot be changed",
    })
    renderSources()
    const sheet = await openEdit(1)

    fireEvent.change(within(sheet).getByLabelText('Location'), { target: { value: 'https://elsewhere/x.git' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    const alert = await within(sheet).findByRole('alert')
    expect(alert.textContent).toBe("the official sporangium's location cannot be changed")
    expect(screen.getByRole('dialog')).toBeDefined()
  })

  it('opens each row own sheet, carrying that source values and no other', async () => {
    mockApi([OFFICIAL, THIRD_PARTY], { catalogues: { 1: 61, 2: 112 } })
    renderSources()
    const sheet = await openEdit(2)

    expect(within(sheet).getByLabelText('Name')).toHaveProperty('value', 'sporangium/community')
    expect(within(sheet).getByLabelText('Location'))
      .toHaveProperty('value', 'https://github.com/mycelo-community/spores.git')
  })
})

/** `mycelo.yaml`'s `spores: ./local-spores`, which the core registers as a source. */
const LOCAL: SourceDto = {
  id: 4, label: 'local-spores', driver: 'local', location: './local-spores', official: false, enabled: true,
}

describe('a source there is nothing to browse', () => {
  // Measured: the core answers both browse routes with
  // `404 not-found "this is a local spores directory: there is nothing to browse …"`, so the
  // row linked to a route that can only fail — and it is the first row an operator meets.
  it('renders a local directory as text, never as a link into a route that must fail', async () => {
    mockApi([LOCAL])
    render(<I18nProvider><HealthContext value={HEALTH}><ChromeContext value={CHROME}><MemoryRouter><Sources /></MemoryRouter></ChromeContext></HealthContext></I18nProvider>)

    const row = await screen.findByTestId('source-4')
    expect(within(row).getByText('local-spores')).toBeDefined()
    expect(within(row).queryByRole('link')).toBeNull()
  })

  it('says why the row has no catalogue count instead of leaving the cell blank', async () => {
    mockApi([LOCAL])
    render(<I18nProvider><HealthContext value={HEALTH}><ChromeContext value={CHROME}><MemoryRouter><Sources /></MemoryRouter></ChromeContext></HealthContext></I18nProvider>)

    const row = await screen.findByTestId('source-4')
    expect(within(row).getByText('its spores are already installed')).toBeDefined()
  })

  // The control: a git registry is browsable and keeps its link.
  it('keeps the link on a git source', async () => {
    mockApi([OFFICIAL], { catalogues: { 1: 3 } })
    render(<I18nProvider><HealthContext value={HEALTH}><ChromeContext value={CHROME}><MemoryRouter><Sources /></MemoryRouter></ChromeContext></HealthContext></I18nProvider>)

    const row = await screen.findByTestId('source-1')
    expect(within(row).getByRole('link').getAttribute('href')).toBe('/sources/1')
  })

  // Two local sources sharing a long prefix, the measured defect: happy-dom has no layout, so a
  // plain textContent diff can't see CSS clipping — this pins the row to truncateTail's own
  // output, which is what actually shortens the label pre-fix versus post-fix.
  it('renders two long sibling paths as different, tail-truncated strings', async () => {
    const shared = '/home/njaunet/perso/mycelo/mycelo/.superpowers/'
    const labelA = `${shared}milestone-9.7/spores`
    const labelB = `${shared}design-9.75/spores`
    mockApi([
      { id: 5, label: labelA, driver: 'local', location: labelA, official: false, enabled: true },
      { id: 6, label: labelB, driver: 'local', location: labelB, official: false, enabled: true },
    ])
    render(<I18nProvider><HealthContext value={HEALTH}><ChromeContext value={CHROME}><MemoryRouter><Sources /></MemoryRouter></ChromeContext></HealthContext></I18nProvider>)

    const rowA = await screen.findByTestId('source-5')
    const rowB = await screen.findByTestId('source-6')
    // Literal expectations, not truncateTail(...) calls: this must pin the tail-keeping
    // behaviour independently, or a wrong-direction helper would move both sides together.
    // A local source's label and location are the same path, so the same budget renders it
    // identically in both columns — hence two matches, not one, for each row.
    expect(within(rowA).getAllByText('…e/njaunet/perso/mycelo/mycelo/.superpowers/milestone-9.7/spores')).toHaveLength(2)
    expect(within(rowB).getAllByText('…ome/njaunet/perso/mycelo/mycelo/.superpowers/design-9.75/spores')).toHaveLength(2)
  })
})
