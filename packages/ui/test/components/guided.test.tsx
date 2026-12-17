import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'bun:test'
import { MemoryRouter } from 'react-router'
import { GuidedStart, outstandingSteps } from '../../src/components/GuidedStart.tsx'
import { I18nProvider } from '../../src/i18n.tsx'
import type { SubstrateCounts } from '../../src/components/GuidedStart.tsx'

function renderGuided(counts: SubstrateCounts, plugins = 0): void {
  render(
    <I18nProvider>
      <MemoryRouter><GuidedStart counts={counts} plugins={plugins} /></MemoryRouter>
    </I18nProvider>,
  )
}

function withFrench(body: () => void): void {
  globalThis.localStorage?.setItem('mycelo.locale', 'fr')
  try { body() } finally { globalThis.localStorage?.removeItem('mycelo.locale') }
}

function stepNumbers(): (string | null)[] {
  return screen.getAllByRole('listitem').map((li) => li.querySelector('[data-step-number]')?.textContent ?? null)
}

describe('the guided empty substrate', () => {
  it('names all three moves on a substrate with nothing at all', () => {
    expect(outstandingSteps({ sources: 0, channels: 0, customRoles: 0 }))
      .toEqual(['source', 'channel', 'role'])
  })

  // The steps are ticked off one at a time, which is what makes it a path rather than a list.
  it('drops a step once it is done, keeping the rest', () => {
    expect(outstandingSteps({ sources: 1, channels: 0, customRoles: 0 }))
      .toEqual(['channel', 'role'])
  })

  it('is finished when a source, a channel and a role exist', () => {
    expect(outstandingSteps({ sources: 1, channels: 1, customRoles: 1 })).toEqual([])
  })

  it('renders one card per outstanding move, each with its own call to action', () => {
    renderGuided({ sources: 0, channels: 0, customRoles: 0 })

    expect(screen.getAllByRole('link')).toHaveLength(3)
    expect(screen.getByRole('link', { name: 'Add the default registry' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Browse channels' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Create the default role' })).toBeDefined()
  })

  it('heads the frame with the empty-substrate headline and closes it with the registry note', () => {
    renderGuided({ sources: 0, channels: 0, customRoles: 0 })

    expect(screen.getByText('Nothing is installed yet')).toBeDefined()
    expect(screen.getByText(/A source is a git registry of plugins/)).toBeDefined()
  })

  it('sends each call to action to its screen', () => {
    renderGuided({ sources: 0, channels: 0, customRoles: 0 })

    expect(screen.getByRole('link', { name: 'Add the default registry' }).getAttribute('href')).toBe('/sources')
    expect(screen.getByRole('link', { name: 'Browse channels' }).getAttribute('href')).toBe('/sources')
    expect(screen.getByRole('link', { name: 'Create the default role' }).getAttribute('href')).toBe('/roles')
  })

  it('accents only the first card and its call to action', () => {
    renderGuided({ sources: 0, channels: 0, customRoles: 0 })

    const cards = screen.getAllByRole('listitem').map((li) => li.className.split(/\s+/))
    const ctas = screen.getAllByRole('link').map((a) => a.className.split(/\s+/))
    expect(cards.map((c) => c.includes('border-accent'))).toEqual([true, false, false])
    expect(cards.map((c) => c.includes('border-line'))).toEqual([false, true, true])
    expect(ctas.map((c) => c.includes('bg-accent'))).toEqual([true, false, false])
    expect(ctas.map((c) => c.includes('border-line'))).toEqual([false, true, true])
  })

  it('numbers the three cards 1, 2, 3', () => {
    renderGuided({ sources: 0, channels: 0, customRoles: 0 })

    expect(stepNumbers()).toEqual(['1', '2', '3'])
  })

  // 1b numbers the outstanding set, not the fixed three: with the source done the channel card
  // is step 1. A badge holding each step's rank in the full list would read '2', '3' here.
  it('renumbers from 1 once an earlier step is done', () => {
    renderGuided({ sources: 1, channels: 0, customRoles: 0 })

    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(stepNumbers()).toEqual(['1', '2'])
    expect(screen.getAllByRole('link')).toHaveLength(2)
    expect(screen.queryByText('Add a source')).toBeNull()
  })

  // row 1/34 and the 2026-09-10 ruling: a substrate with plugins is not an empty one, but the
  // steps still outstanding survive the first install, under their own heading.
  it('keeps the card under its own heading on a substrate that already has plugins', () => {
    // count 1, not 10: a mutant of "plugins === 0" into "plugins < 2" survives at 0 but not at 1.
    withFrench(() => {
      renderGuided({ sources: 1, channels: 1, customRoles: 0 }, 1)

      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('La configuration n\u2019est pas termin\u00e9e')
      expect(screen.getByText('Une \u00e9tape reste pour terminer la configuration.')).toBeDefined()
      expect(screen.queryByText(/n\u2019est encore install\u00e9/)).toBeNull()
      expect(screen.getAllByRole('listitem')).toHaveLength(1)
    })
  })

  it('counts the remaining steps in the lead of a substrate that has plugins', () => {
    withFrench(() => {
      renderGuided({ sources: 0, channels: 1, customRoles: 0 }, 3)

      expect(screen.getByText('2 \u00e9tapes restent pour terminer la configuration.')).toBeDefined()
    })
  })

  it('words the remaining-steps card in English, for one step and for several', () => {
    renderGuided({ sources: 0, channels: 1, customRoles: 0 }, 3)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Setup is not finished')
    expect(screen.getByText('2 steps are left to finish the setup.')).toBeDefined()
  })

  it('words the last remaining step in English', () => {
    renderGuided({ sources: 1, channels: 1, customRoles: 0 }, 1)
    expect(screen.getByText('One step is left to finish the setup.')).toBeDefined()
  })

  it('keeps the empty-substrate heading when nothing is installed', () => {
    withFrench(() => {
      renderGuided({ sources: 0, channels: 0, customRoles: 0 }, 0)

      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Rien n\u2019est encore install\u00e9')
    })
  })

  it('renders nothing once no step is left, plugins or not', () => {
    renderGuided({ sources: 1, channels: 1, customRoles: 1 }, 4)

    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('shows the registry note only while the source step is outstanding', () => {
    withFrench(() => {
      renderGuided({ sources: 1, channels: 0, customRoles: 0 }, 1)

      expect(screen.queryByText(/Une source est un d\u00e9p\u00f4t git de plugins/)).toBeNull()
    })
  })

  it('shows the registry note beside the source step, plugins or not', () => {
    withFrench(() => {
      renderGuided({ sources: 0, channels: 1, customRoles: 1 }, 2)

      expect(screen.getByText(/Une source est un d\u00e9p\u00f4t git de plugins/)).toBeDefined()
    })
  })

  it('still guides an empty substrate that has a source but no channel', () => {
    renderGuided({ sources: 1, channels: 0, customRoles: 0 }, 0)

    expect(screen.getByRole('heading', { level: 2 })).toBeTruthy()
  })

  // C7: the lead sentence must name however many steps remain, not a hardcoded "three".
  it('counts down the lead sentence as steps are completed', () => {
    renderGuided({ sources: 1, channels: 0, customRoles: 0 }, 0)

    expect(screen.getByText(/2 steps make it answer\./)).toBeDefined()
  })

  it('uses the singular lead sentence for exactly one remaining step', () => {
    renderGuided({ sources: 1, channels: 1, customRoles: 0 }, 0)

    expect(screen.getByText(/One step makes it answer\./)).toBeDefined()
  })
})
