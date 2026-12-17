import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, mock } from 'bun:test'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { ChromeContext } from '../../src/chrome.tsx'
import { HealthContext } from '../../src/health.tsx'
import { I18nProvider } from '../../src/i18n.tsx'
import { BOX_H, GAP_Y } from '../../src/graphLayout.ts'
import {
  Graph,
  MARGIN,
  REASON_CHARS_PER_LINE,
  REASON_DESCENDER,
  REASON_FIRST_BASELINE,
  REASON_LINE_H,
  REASON_LINES,
} from '../../src/screens/Graph.tsx'
import type { ChromeValue } from '../../src/chrome.tsx'
import type { GraphDto } from '../../src/api/types.ts'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const CHROME: ChromeValue = { substrate: null, counts: null, host: '' }
const HEALTH = { health: null, error: false, refresh: () => Promise.resolve() }

const GRAPH: GraphDto = {
  nodes: [
    { name: 'signal', kind: 'hypha', state: 'germinated' },
    { name: 'radarr', kind: 'rhiza', state: 'germinated' },
    { name: 'upcoming', kind: 'enzyme', state: 'germinated' },
    { name: 'orphan', kind: 'enzyme', state: 'dormant', reason: 'radarr2 is not installed' },
  ],
  edges: [{ from: 'upcoming', to: 'radarr', optional: false }],
}

// The four edge cases R4 distinguishes, on the synthetic `core` node task 14 emits.
const EDGES: GraphDto = {
  nodes: [
    { name: 'core', state: 'germinated' },
    { name: 'signal', kind: 'hypha', state: 'germinated' },
    { name: 'radarr', kind: 'rhiza', state: 'germinated' },
    { name: 'sonarr', kind: 'rhiza', state: 'dormant', reason: 'url: Invalid input' },
    { name: 'upcoming', kind: 'enzyme', state: 'germinated' },
    { name: 'orphan', kind: 'enzyme', state: 'dormant', reason: 'radarr2 is not installed' },
  ],
  edges: [
    { from: 'upcoming', to: 'radarr', optional: false },
    { from: 'signal', to: 'core', optional: true },
    { from: 'orphan', to: 'radarr', optional: false },
    { from: 'upcoming', to: 'sonarr', optional: false },
  ],
}

function serve(body: unknown): void {
  globalThis.fetch = mock(() => Promise.resolve(new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })))
}

function serveError(): void {
  globalThis.fetch = mock(() => Promise.resolve(new Response('{"error":{"message":"x"}}', {
    status: 500, headers: { 'content-type': 'application/json' },
  })))
}

// Never resolves, so the component is observed in its pre-fetch state: graph === null, error === false.
function servePending(): void {
  globalThis.fetch = mock(() => new Promise<Response>(() => {}))
}

function renderGraph(): void {
  render(
    <I18nProvider>
      <HealthContext value={HEALTH}>
        <ChromeContext value={CHROME}><MemoryRouter><Graph /></MemoryRouter></ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

function Path(): React.JSX.Element { return <p data-testid="path">{useLocation().pathname}</p> }

function renderRouted(): void {
  render(
    <I18nProvider>
      <HealthContext value={HEALTH}>
        <ChromeContext value={CHROME}>
          <MemoryRouter initialEntries={['/']}>
            <Path />
            <Routes>
              <Route path="/" element={<Graph />} />
              <Route path="/plugins/:name" element={<p>plugin detail</p>} />
            </Routes>
          </MemoryRouter>
        </ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

function edge(from: string, to: string): Element | null {
  return document.querySelector(`[data-edge="${from}->${to}"]`)
}

describe('the anastomosis graph', () => {
  it('says something went wrong when the fetch fails, rather than staying blank', async () => {
    serveError()
    renderGraph()

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Something went wrong')
  })

  it('renders the graph on success, with no error banner', async () => {
    serve(GRAPH)
    renderGraph()

    await waitFor(() => { expect(screen.getAllByText('signal').length).toBeGreaterThan(0) })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // fact 1: a degraded substrate answers { nodes: [], edges: [] }, never a broken node.
  it('says there is nothing to draw when the substrate has nothing germinated', async () => {
    serve({ nodes: [], edges: [] })
    renderGraph()

    expect(await screen.findByText('Nothing to draw')).toBeDefined()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText(/plugins · /)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Only failures' })).toBeNull()
    expect(screen.queryByTestId('pageheader-actions')).toBeNull()
  })

  // brief §5: a dormant node's literal reason must show, not just the word. Scoped to the
  // desktop SVG by testid: getByText only joins direct text children, so an unscoped query
  // on a wrapped <tspan> reason would pass on <title>/mobile alone with no desktop text.
  it('shows the literal reason beside a dormant node, never the word alone', async () => {
    serve(GRAPH)
    renderGraph()

    await waitFor(() => { expect(screen.getAllByText('orphan').length).toBeGreaterThan(0) })
    const desktop = screen.getByTestId('graph-desktop')
    const lines = within(desktop).getAllByTestId('reason-orphan')
    expect(lines.map((line) => line.textContent).join('')).toBe('radarr2 is not installed')
  })

  // The core's most frequent dormancy text (refusal.germination.requiredRhizaMissing) ran to
  // the ellipsis at the old 2-line, 46-char capacity in both locales; 3 lines carry 69.
  it.each([
    ["requires rhiza 'radarr2', which is not installed"],
    ["requiert le rhiza « radarr2 », qui n'est pas installé"],
  ])('fits the most common dormancy reason with no ellipsis: %s', async (reason) => {
    serve({ ...GRAPH, nodes: [...GRAPH.nodes.filter((n) => n.name !== 'orphan'), { name: 'orphan', state: 'dormant', reason }] })
    renderGraph()

    await waitFor(() => { expect(screen.getAllByText('orphan').length).toBeGreaterThan(0) })
    const desktop = screen.getByTestId('graph-desktop')
    const lines = within(desktop).getAllByTestId('reason-orphan')
    expect(lines.map((line) => line.textContent).join('')).toBe(reason)
  })

  // task 4b: a fixed 23-char slice with no word boundary orphaned a single letter on its own
  // line ('installe' / 'd'). No line may end mid-token unless that one token alone is wider
  // than the budget — checked against the space-delimited tokens of the source text.
  it('breaks a wrapped reason at a word boundary, never mid-token', async () => {
    const reason = 'radarr2 is not installed'
    serve({ ...GRAPH, nodes: [...GRAPH.nodes.filter((n) => n.name !== 'orphan'), { name: 'orphan', state: 'dormant', reason }] })
    renderGraph()

    await waitFor(() => { expect(screen.getAllByText('orphan').length).toBeGreaterThan(0) })
    const desktop = screen.getByTestId('graph-desktop')
    const lines = within(desktop).getAllByTestId('reason-orphan')
    const tokens = reason.split(' ')
    for (const line of lines.slice(0, -1)) {
      const trimmed = (line.textContent ?? '').trimEnd()
      const lastWord = trimmed.split(' ').at(-1) ?? ''
      expect(tokens).toContain(lastWord)
    }
  })

  // A Zod refusal runs to hundreds of characters; drawn whole at the node it overlaps its
  // neighbours (plan defect 30). The SVG wraps it under the node, bounded to a few lines, and the
  // full text sits in <title> and on the mobile card.
  it('bounds a long dormant reason across wrapped lines and keeps the full text in a title', async () => {
    const reason = 'configuration rejected: ' + Array.from({ length: 4 }, () => 'url: Invalid input: expected string, received undefined').join('; ')
    serve({ ...GRAPH, nodes: [...GRAPH.nodes.filter((n) => n.name !== 'orphan'), { name: 'orphan', state: 'dormant', reason }] })
    renderGraph()

    await waitFor(() => { expect(screen.getAllByText('orphan').length).toBeGreaterThan(0) })
    const desktop = screen.getByTestId('graph-desktop')
    const lines = within(desktop).getAllByTestId('reason-orphan')
    expect(lines.length).toBe(REASON_LINES)
    for (const line of lines) expect(line.textContent?.length).toBeLessThanOrEqual(REASON_CHARS_PER_LINE)
    expect(lines[lines.length - 1]?.textContent?.endsWith('…')).toBe(true)
    expect(desktop.querySelector('title')?.textContent).toBe(reason)
    expect(within(screen.getByTestId('graph-mobile')).getByText(reason)).toBeDefined()
  })

  // task 9, C9: a viewport scroll cut the reason silently, with no ellipsis. happy-dom has no
  // getBBox (it throws), so the per-rendered-line string length stands in for the geometry check.
  it('keeps every reason within its own node box', async () => {
    const reason = 'health() did not answer within 5000ms'
    serve({ nodes: [{ name: 'stall', kind: 'rhiza', state: 'unreachable', reason }], edges: [] })
    renderGraph()

    const lines = await screen.findAllByTestId(/^reason-stall/)
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      expect(line.textContent?.length).toBeLessThanOrEqual(REASON_CHARS_PER_LINE)
    }
  })

  // Defect: the canvas height formula never accounted for the reason block drawn below the
  // lowest node, clipping it by up to 19 px (task 8b brief).
  it('grows the canvas to fit the lowest node\'s wrapped three-line reason', async () => {
    const reason = 'configuration rejected: ' + Array.from({ length: 4 }, () => 'url: Invalid input: expected string, received undefined').join('; ')
    serve({ nodes: [{ name: 'vault', kind: 'rhiza', state: 'dormant', reason }], edges: [] })
    renderGraph()

    const svg = await screen.findByRole('img')
    expect(within(svg).getAllByTestId('reason-vault').length).toBe(REASON_LINES)
    const height = Number(svg.getAttribute('height'))
    const minHeight = MARGIN + REASON_FIRST_BASELINE + (REASON_LINES - 1) * REASON_LINE_H + REASON_DESCENDER
    expect(height).toBeGreaterThanOrEqual(minHeight)
  })

  // The "actual line count" half: a one-line reason must not buy the three-line budget.
  it('does not grow the canvas by the three-line budget for a one-line reason', async () => {
    serve({ nodes: [{ name: 'vault', kind: 'rhiza', state: 'dormant', reason: 'boom' }], edges: [] })
    renderGraph()

    const svg = await screen.findByRole('img')
    expect(within(svg).getAllByTestId('reason-vault').length).toBe(1)
    const height = Number(svg.getAttribute('height'))
    // Same node, same margins, but a three-line reason instead: the gap is what the extra
    // two lines cost, and a one-line reason must not be charged for it.
    const threeLineHeight = MARGIN * 2 + REASON_FIRST_BASELINE + (REASON_LINES - 1) * REASON_LINE_H + REASON_DESCENDER
    expect(height).toBeLessThan(threeLineHeight)
  })

  it('renders a loading affordance while the graph has not answered', () => {
    servePending()
    renderGraph()

    // "substrat" is a prefix shared by both catalogues' actual copy, unlike the brief's
    // /chargement|loading/i, which matches neither 'Reading the substrate…' nor 'Lecture du substrat…'.
    expect(screen.getByText(/substrat/i)).toBeTruthy()
  })

  // Pure geometry, no render: two same-kind nodes can stack one row apart (row pitch
  // BOX_H + GAP_Y, graphLayout.test.ts's `[0, 79]`); a reason block reaching past that,
  // descenders included, would overlap the box below it.
  it('keeps a reason block, descenders included, inside the row pitch', () => {
    const lastBaseline = REASON_FIRST_BASELINE + (REASON_LINES - 1) * REASON_LINE_H
    expect(lastBaseline + REASON_DESCENDER).toBeLessThanOrEqual(BOX_H + GAP_Y)
  })

  // A component test cannot see a viewport: assert both renderings exist and each carries
  // every node, rather than relying on which one a real browser would hide.
  it('places every node in both the desktop graph and the mobile card list', async () => {
    serve(GRAPH)
    renderGraph()

    const desktop = await screen.findByTestId('graph-desktop')
    const mobile = screen.getByTestId('graph-mobile')
    expect(desktop.className).toContain('hidden')
    expect(desktop.className).toContain('md:block')
    expect(mobile.className).toContain('md:hidden')

    for (const name of ['signal', 'radarr', 'upcoming', 'orphan']) {
      expect(within(desktop).getByText(name)).toBeDefined()
      expect(within(mobile).getByText(name)).toBeDefined()
    }
  })

  // R4, both halves: a dash means a dormant endpoint, and it says so at either end.
  it('dashes a broken edge in amber, whichever end is dormant', async () => {
    serve(EDGES)
    renderGraph()

    await waitFor(() => { expect(edge('orphan', 'radarr')).not.toBeNull() })
    for (const broken of [edge('orphan', 'radarr'), edge('upcoming', 'sonarr')]) {
      expect(broken?.getAttribute('stroke-dasharray')).toBe('6 4')
      expect(broken?.getAttribute('stroke')).toBe('var(--color-warn)')
    }
  })

  // task 9: the brief's "React drops one" premise did not hold under this project's React 19 —
  // see the phase report for the reconciler detail. Forcing the key-map path (a leading sibling
  // removed) does surface a real defect: an orphaned extra node, so assert the count, not the warning.
  it('keeps exactly two edges after a re-render drops a leading, unrelated one', async () => {
    serve({
      nodes: [
        { name: 'admin', kind: 'enzyme', state: 'germinated' },
        { name: 'radarr', kind: 'rhiza', state: 'dormant', reason: 'url: Invalid input' },
        { name: 'signal', kind: 'hypha', state: 'germinated' },
        { name: 'upcoming', kind: 'enzyme', state: 'germinated' },
      ],
      edges: [
        { from: 'signal', to: 'upcoming', optional: false },
        { from: 'admin', to: 'radarr', optional: false },
        { from: 'admin', to: 'radarr', optional: true },
      ],
    })
    renderGraph()

    await waitFor(() => { expect(document.querySelectorAll('[data-edge="admin->radarr"]').length).toBe(2) })
    fireEvent.click(await screen.findByRole('button', { name: 'Only failures' }))
    await waitFor(() => { expect(document.querySelectorAll('[data-edge="signal->upcoming"]').length).toBe(0) })
    expect(document.querySelectorAll('[data-edge="admin->radarr"]').length).toBe(2)
  })

  // The discriminating case: the SPA dashed `optional`, which spent the dash on something
  // that is not a failure at all.
  it('leaves an intact optional edge solid and only quieter', async () => {
    serve(EDGES)
    renderGraph()

    await waitFor(() => { expect(edge('signal', 'core')).not.toBeNull() })
    const optional = edge('signal', 'core')
    expect(optional?.getAttribute('stroke-dasharray')).toBeNull()
    expect(optional?.getAttribute('stroke')).toBe('var(--color-line)')
    expect(optional?.getAttribute('opacity')).toBe('0.6')
  })

  it('draws an intact required edge as a plain full-strength line', async () => {
    serve(EDGES)
    renderGraph()

    await waitFor(() => { expect(edge('upcoming', 'radarr')).not.toBeNull() })
    const intact = edge('upcoming', 'radarr')
    expect(intact?.getAttribute('stroke-dasharray')).toBeNull()
    expect(intact?.getAttribute('stroke')).toBe('var(--color-line)')
    expect(intact?.getAttribute('opacity')).toBeNull()
  })

  // R1: amber is dormancy everywhere; red belongs to the mute bot alone.
  it('paints a dormant node amber and a germinated one green, never red', async () => {
    serve(EDGES)
    renderGraph()

    const desktop = await screen.findByTestId('graph-desktop')
    const box = (name: string): Element | null => desktop.querySelector(`[data-node="${name}"] rect`)

    expect(box('orphan')?.getAttribute('stroke')).toBe('var(--color-warn)')
    expect(box('orphan')?.getAttribute('fill')).toBe('var(--color-warn-bg)')
    expect(box('radarr')?.getAttribute('stroke')).toBe('var(--color-ok)')
    expect(box('radarr')?.getAttribute('fill')).toBe('var(--color-ok-bg)')
    expect(desktop.innerHTML).not.toContain('crit')
  })

  it('renders the core node narrower than a plugin, as the design draws it', async () => {
    serve(EDGES)
    renderGraph()

    const desktop = await screen.findByTestId('graph-desktop')
    const width = (name: string): number =>
      Number(desktop.querySelector(`[data-node="${name}"] rect`)?.getAttribute('width'))

    expect(width('core')).toBe(96)
    expect(width('radarr')).toBe(166)
  })

  // The count is of plugins: `core` is the substrate, and counting it would overstate by one.
  it('summarises the substrate without counting core as a plugin', async () => {
    serve(EDGES)
    renderGraph()

    expect(await screen.findByText('5 plugins · 4 links · 2 broken')).toBeDefined()
  })

  it('gives the marks a legend and the columns their caption', async () => {
    serve(EDGES)
    renderGraph()

    await waitFor(() => { expect(screen.getByText('germinated')).toBeDefined() })
    expect(screen.getByText('dormant')).toBeDefined()
    expect(screen.getByText('unsatisfied link')).toBeDefined()
    expect(screen.getByText('left to right: channels → filters → core → commands → systems'))
      .toBeDefined()
  })

  it('shows the legend from md only', async () => {
    serve(EDGES)
    renderGraph()

    const legend = (await screen.findByRole('button', { name: 'Only failures' })).parentElement
    const tokens = legend?.className.split(/\s+/) ?? []
    expect(tokens).toContain('hidden')
    expect(tokens).toContain('md:flex')
  })

  it('carries the two cards that explain the break and the breakpoint', async () => {
    serve(EDGES)
    renderGraph()

    expect(await screen.findByText('Reading the break')).toBeDefined()
    expect(screen.getByText(/A dashed edge with an amber node/)).toBeDefined()
    expect(screen.getByText('Why this is desktop only')).toBeDefined()
    // The copy names no breakpoint, so it cannot go stale when the breakpoint moves.
    expect(screen.getByText(/the list below carries the same facts/)).toBeDefined()
  })

  // task 14's contract: the synthetic node has no kind, and 'Unrecognised — manifest did not
  // parse' is a lie about the substrate. The desktop box stays.
  it('keeps core out of the phone list while drawing it in the graph', async () => {
    serve(EDGES)
    renderGraph()

    const desktop = await screen.findByTestId('graph-desktop')
    expect(within(desktop).getByText('core')).toBeDefined()
    expect(within(screen.getByTestId('graph-mobile')).queryByText('core')).toBeNull()
    expect(screen.queryByTestId('graph-kind-unknown')).toBeNull()
  })

  // The drawn label has to fit the box it sits in; the full name stays the accessible name.
  it('clips a name too long for its box and keeps the whole one reachable', async () => {
    const name = 'enzyme-grafana-alerts-digest'
    serve({ nodes: [{ name, kind: 'enzyme', state: 'germinated' }], edges: [] })
    renderGraph()

    const mark = await screen.findByRole('button', { name })
    const label = mark.querySelector('text')?.textContent ?? ''
    expect(label.endsWith('…')).toBe(true)
    expect(label.length).toBeLessThanOrEqual(18)
  })

  it('narrows to the failures and back when the chip is pressed', async () => {
    serve(EDGES)
    renderGraph()

    const chip = await screen.findByRole('button', { name: 'Only failures' })
    expect(chip.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(chip)

    const desktop = screen.getByTestId('graph-desktop')
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    expect(within(desktop).getByText('orphan')).toBeDefined()
    expect(within(desktop).getByText('sonarr')).toBeDefined()
    // Kept because a break needs both its ends to be readable.
    expect(within(desktop).getByText('radarr')).toBeDefined()
    expect(within(desktop).queryByText('signal')).toBeNull()
    expect(edge('signal', 'core')).toBeNull()
    expect(edge('orphan', 'radarr')).not.toBeNull()

    fireEvent.click(chip)
    expect(within(screen.getByTestId('graph-desktop')).getByText('signal')).toBeDefined()
  })

  it('keeps the summary counting the whole substrate while narrowed', async () => {
    serve(EDGES)
    renderGraph()

    fireEvent.click(await screen.findByRole('button', { name: 'Only failures' }))

    expect(screen.getByText('5 plugins · 4 links · 2 broken')).toBeDefined()
  })

  // ruling F11: `radarr · Degraded · HTTP 401` on the Overview and a plain intact edge here,
  // measured in the same second. The graph was the one claiming everything was fine.
  it('dashes the edge into a degraded system and counts it as broken', async () => {
    serve({
      nodes: [
        { name: 'radarr', kind: 'rhiza', state: 'degraded', reason: 'HTTP 401' },
        { name: 'upcoming', kind: 'enzyme', state: 'germinated' },
      ],
      edges: [{ from: 'upcoming', to: 'radarr', optional: false }],
    })
    renderGraph()

    await waitFor(() => { expect(screen.getAllByText('radarr').length).toBeGreaterThan(0) })
    expect(edge('upcoming', 'radarr')?.getAttribute('stroke-dasharray')).toBe('6 4')
    expect(screen.getByText('2 plugins · 1 links · 1 broken')).toBeDefined()
    expect(screen.getAllByText('HTTP 401').length).toBeGreaterThan(0)
  })

  it('keeps a degraded system under Only failures, with the dependent that reads from it', async () => {
    serve({
      nodes: [
        { name: 'signal', kind: 'hypha', state: 'germinated' },
        { name: 'radarr', kind: 'rhiza', state: 'degraded', reason: 'HTTP 401' },
        { name: 'upcoming', kind: 'enzyme', state: 'germinated' },
      ],
      edges: [{ from: 'upcoming', to: 'radarr', optional: false }],
    })
    renderGraph()

    fireEvent.click(await screen.findByRole('button', { name: 'Only failures' }))
    const desktop = screen.getByTestId('graph-desktop')

    expect(within(desktop).getByText('radarr')).toBeDefined()
    expect(within(desktop).getByText('upcoming')).toBeDefined()
    expect(within(desktop).queryByText('signal')).toBeNull()
  })

  it('names the state of a degraded node on the phone card, not only its colour', async () => {
    serve({
      nodes: [{ name: 'radarr', kind: 'rhiza', state: 'degraded', reason: 'HTTP 401' }],
      edges: [],
    })
    renderGraph()

    const mobile = await screen.findByTestId('graph-mobile')
    expect(within(mobile).getByText('Degraded')).toBeDefined()
  })

  it('does not throw when an edge names a node absent from the response', async () => {
    serve({ ...GRAPH, edges: [...GRAPH.edges, { from: 'upcoming', to: 'ghost', optional: false }] })
    renderGraph()

    await waitFor(() => { expect(screen.getAllByText('upcoming').length).toBeGreaterThan(0) })
    expect(screen.queryByText('ghost')).toBeNull()
  })

  it('routes to the plugin detail when a mobile card is clicked', async () => {
    serve(GRAPH)
    renderRouted()

    await waitFor(() => { expect(screen.getByRole('link', { name: 'radarr' })).toBeDefined() })
    fireEvent.click(screen.getByRole('link', { name: 'radarr' }))
    expect(await screen.findByText('plugin detail')).toBeDefined()
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/plugins/radarr')
  })

  it('routes to the plugin detail when the desktop mark is activated by keyboard', async () => {
    serve(GRAPH)
    renderRouted()

    const mark = await screen.findByRole('button', { name: 'upcoming' })
    fireEvent.keyDown(mark, { key: 'Enter' })
    expect(await screen.findByText('plugin detail')).toBeDefined()
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/plugins/upcoming')
  })
})

describe('the graph guards the payload it draws', () => {
  // An edge naming a node the payload does not carry: the canvas guards its own coordinates,
  // so the count in the summary is where a dangling edge shows — as a link nobody can see.
  it('counts no link for an edge whose target is not a node', () => {
    serve({
      nodes: [
        { name: 'core', state: 'germinated' },
        { name: 'upcoming', kind: 'enzyme', state: 'germinated' },
      ],
      edges: [
        { from: 'upcoming', to: 'core', optional: false },
        { from: 'upcoming', to: 'vanished', optional: false },
      ],
    })
    renderGraph()

    return waitFor(() => {
      expect(screen.getByText('1 plugins · 1 links · 0 broken')).toBeDefined()
      expect(document.querySelector('[data-edge="upcoming->vanished"]')).toBeNull()
    })
  })
})
