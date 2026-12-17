import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'bun:test'
import { ChromeContext } from '../../src/chrome.tsx'
import { PageHeader } from '../../src/components/PageHeader.tsx'
import { HealthContext } from '../../src/health.tsx'
import { I18nProvider } from '../../src/i18n.tsx'
import type { ChromeValue } from '../../src/chrome.tsx'
import type { RuntimeHealth } from '../../src/api/types.ts'
import type { ReactNode } from 'react'

const HEALTHY: RuntimeHealth = {
  mode: 'germinated', dormant: [], enforcingBlocked: [], rhizas: [], hyphae: [], blockedSinceBoot: 0,
}

const CHROME: ChromeValue = { substrate: null, counts: { plugins: 4 }, host: '' }

function renderHeader(
  props: { title?: ReactNode, beside?: ReactNode, subtitle?: ReactNode, actions?: ReactNode } = {},
  chrome: ChromeValue = CHROME,
): void {
  render(
    <I18nProvider>
      <HealthContext value={{ health: HEALTHY, error: false, refresh: () => Promise.resolve() }}>
        <ChromeContext value={chrome}>
          <PageHeader title="Overview" {...props} />
        </ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

describe('PageHeader', () => {
  it('renders the passed title node in the h1', () => {
    renderHeader({ title: <span>Substrate</span> })

    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading.textContent).toBe('Substrate')
  })

  it('shows the health pill', () => {
    renderHeader()

    expect(screen.getByRole('status')).toBeDefined()
  })

  // Pins the wiring itself, not just the pill's own suppression rule: a healthy substrate with
  // a confirmed-zero plugin count renders no pill (ruling F16) only if counts.plugins actually
  // reaches HealthPill — <HealthPill /> with no prop would pass every other test here too.
  it('hands the pill the chrome plugin count, so a confirmed-empty substrate shows none', () => {
    renderHeader({}, { substrate: null, counts: { plugins: 0 }, host: '' })

    expect(screen.queryByRole('status')).toBeNull()
  })

  // happy-dom evaluates no media query, so both variants are always in the DOM: assert on the
  // token, never on visibility, and tokenise or 'md:hidden' would pass against 'max-md:hidden'.
  it('carries the language switch and theme toggle, hidden above md', () => {
    renderHeader()

    const select = screen.getByRole('combobox')
    const toggle = screen.getByRole('button')
    const wrapper = select.closest('[data-testid="pageheader-mobile-controls"]')

    expect(wrapper).not.toBeNull()
    expect(wrapper?.contains(toggle)).toBe(true)
    expect(wrapper?.className.split(/\s+/)).toContain('md:hidden')
  })

  it('renders no actions slot when none are passed, and the slot when they are', () => {
    renderHeader()
    expect(screen.queryByTestId('pageheader-actions')).toBeNull()

    renderHeader({ actions: <button type="button">Search</button> })
    expect(screen.getByTestId('pageheader-actions')).toBeDefined()
    expect(screen.getAllByText('Search').some((el) => el.tagName === 'BUTTON')).toBe(true)
  })

  // Ruling reversed after task 3: only Overview's uptime duplicates the sidebar foot, and only
  // Overview knows that — so the caller gates, not the slot.
  it('shows the subtitle at every width, with no gate of its own', () => {
    renderHeader({ subtitle: 'up 14d 03h' })

    const subtitle = screen.getByText('up 14d 03h')
    expect(subtitle.className.split(/\s+/)).not.toContain('md:hidden')
  })

  // 2c, 1c, 2g and 2i draw the qualifier on the title's row: beside the h1, never inside it.
  it('renders the qualifier beside the h1, outside its accessible name', () => {
    renderHeader({ title: 'vault', beside: <span>Dormant</span> })

    const heading = screen.getByRole('heading', { level: 1, name: 'vault' })
    const badge = screen.getByText('Dormant')
    expect(heading.contains(badge)).toBe(false)
    expect(heading.parentElement).toBe(screen.getByTestId('pageheader-title'))
    expect(badge.parentElement).toBe(screen.getByTestId('pageheader-title'))
  })

  // Every desktop artboard puts the actions against the pill at the right edge (1a, 1b, 2d, 2f).
  it('right-aligns the actions above md', () => {
    renderHeader({ actions: <button type="button">Search</button> })

    const tokens = screen.getByTestId('pageheader-actions').className.split(/\s+/)
    expect(tokens).toContain('md:justify-end')
    expect(tokens).not.toContain('md:justify-center')
  })

  // 1a-mobile and 2f-mobile: title and pill on the first row, so the pill is its own flex item
  // next to the title and only the full-width controls row wraps. `order` never moves the DOM,
  // so the order is read off the tokens.
  it('puts the pill on the title row below md and the controls on a row of their own', () => {
    renderHeader({ subtitle: 'up 14d 03h', actions: <button type="button">Search</button> })

    expect(screen.getByRole('status').closest('[data-testid="pageheader-mobile-controls"]')).toBeNull()
    const expected: [HTMLElement, string[]][] = [
      [screen.getByTestId('pageheader-title'), ['order-1', 'flex-1']],
      [screen.getByTestId('pageheader-pill'), ['order-2', 'ml-auto']],
      [screen.getByTestId('pageheader-mobile-controls'), ['order-3', 'w-full']],
      [screen.getByText('up 14d 03h'), ['order-4']],
      [screen.getByTestId('pageheader-actions'), ['order-5', 'md:order-2']],
    ]
    for (const [element, tokens] of expected) {
      for (const token of tokens) expect(element.className.split(/\s+/)).toContain(token)
    }
  })

  it('sizes the header rows: title group shrinkable, full-width phone rows, desktop pill last', () => {
    renderHeader({ subtitle: 'up 14d 03h', actions: <button type="button">Search</button> })

    const expected: [HTMLElement, string[]][] = [
      [screen.getByTestId('pageheader-title'), ['min-w-0', 'md:flex-initial', 'items-baseline']],
      [screen.getByTestId('pageheader-actions'), ['w-full', 'md:w-auto', 'md:flex-1']],
      [screen.getByTestId('pageheader-pill'), ['md:order-3']],
      [screen.getByTestId('pageheader-mobile-controls'), ['justify-end']],
      [screen.getByText('up 14d 03h'), ['w-full', 'text-body']],
    ]
    for (const [element, tokens] of expected) {
      for (const token of tokens) expect(element.className.split(/\s+/)).toContain(token)
    }
  })

  // RoleEditor's holder count wraps under the name at 390; centring put the pill between the
  // two lines, baseline keeps it on the h1's.
  it('aligns the phone row on the baseline, so the pill stays on the h1 line', () => {
    renderHeader({ beside: <span>9 people hold this role</span> })

    expect(screen.getByRole('banner').className.split(/\s+/)).toContain('max-md:items-baseline')
  })

  // A row whose only child is hidden at that width still takes a flex line, and its 12 px gap.
  it('drops the subtitle row above md when its only child is md:hidden', () => {
    renderHeader({ subtitle: <span className="md:hidden">up 14d 03h</span> })

    const row = screen.getByText('up 14d 03h').parentElement
    expect(row?.className.split(/\s+/)).toContain("md:has-[>[class~='md:hidden']:only-child]:hidden")
  })

  it('drops the actions row below md when its only child is hidden there', () => {
    renderHeader({ actions: <div className="hidden md:flex">legend</div> })

    expect(screen.getByTestId('pageheader-actions').className.split(/\s+/))
      .toContain('max-md:has-[>.hidden:only-child]:hidden')
  })
})
