import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, mock } from 'bun:test'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { ChromeContext } from '../../src/chrome.tsx'
import { TONE_CLASSES } from '../../src/components/tone.ts'
import { HealthContext } from '../../src/health.tsx'
import { I18nProvider } from '../../src/i18n.tsx'
import { Roles } from '../../src/screens/Roles.tsx'
import type { ChromeValue } from '../../src/chrome.tsx'
import type { CommandDto, CommandGroups, ConfigDto, RoleDto } from '../../src/api/types.ts'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const CHROME: ChromeValue = { substrate: null, counts: null, host: '' }
const HEALTH = { health: null, error: false, refresh: () => Promise.resolve() }

const CONFIG: ConfigDto = { prefix: '/', defaultLocale: 'en', defaultRole: 'guest' }

const ROLES: readonly RoleDto[] = [
  { name: 'owner', builtin: true, patterns: ['*'], holders: 1 },
  { name: 'guest', builtin: false, patterns: ['help.help'], holders: 0 },
  { name: 'family', builtin: false, patterns: ['radarr.*'], holders: 0 },
]

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

interface Call { method: string, url: string, body: unknown }

function command(plugin: string, name: string): CommandDto {
  return {
    plugin, command: name, declared: name, qualified: `${plugin}.${name}`,
    description: `${plugin} ${name}`, capabilities: [],
  }
}

/** Four commands over two plugins: 'radarr.*' grants two of them, 'help.help' exactly one. */
const COMMANDS: CommandGroups = {
  radarr: [command('radarr', 'search'), command('radarr', 'add')],
  help: [command('help', 'help'), command('help', 'about')],
}

/** A stateful fake serving what Roles.tsx calls, tracking every call it saw. */
function mockApi(
  options: {
    roles?: readonly RoleDto[]
    config?: ConfigDto
    configStatus?: number
    postStatus?: number
    postBody?: unknown
    commands?: CommandGroups
    commandsStatus?: number
    people?: number
  } = {},
): { calls: Call[] } {
  const calls: Call[] = []
  let roles = [...(options.roles ?? ROLES)]
  const config = options.config ?? CONFIG

  globalThis.fetch = mock((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body })

    if (method === 'GET' && url === '/api/roles') return Promise.resolve(json(roles))
    if (method === 'GET' && url === '/api/config') {
      if (options.configStatus !== undefined) {
        return Promise.resolve(json({ error: { message: 'refused' } }, options.configStatus))
      }
      return Promise.resolve(json(config))
    }
    if (method === 'GET' && url === '/api/commands') {
      if (options.commandsStatus !== undefined) {
        return Promise.resolve(json({ error: { message: 'refused' } }, options.commandsStatus))
      }
      return Promise.resolve(json(options.commands ?? COMMANDS))
    }
    if (method === 'GET' && url === '/api/people?perPage=1') {
      return Promise.resolve(json({ items: [], page: 1, perPage: 1, total: options.people ?? 0 }))
    }

    if (method === 'POST' && url === '/api/roles') {
      if (options.postStatus !== undefined) {
        return Promise.resolve(json(options.postBody ?? { error: { message: 'refused' } }, options.postStatus))
      }
      const created = body as { name: string }
      roles = [...roles, { name: created.name, builtin: false, patterns: [], holders: 0 }]
      return Promise.resolve(json({ ok: true }))
    }

    return Promise.resolve(json({ error: { message: 'unhandled in test' } }, 404))
  }) as unknown as typeof fetch
  return { calls }
}

/** ROLES with a per-name holder count overridden, for tests pinning specific counts. */
function withHolders(counts: Readonly<Record<string, number>>): readonly RoleDto[] {
  return ROLES.map((r) => ({ ...r, holders: counts[r.name] ?? r.holders }))
}

function renderRoles(): void {
  render(
    <I18nProvider>
      <HealthContext value={HEALTH}>
        <ChromeContext value={CHROME}><MemoryRouter><Roles /></MemoryRouter></ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

/** The row for one role, so the default role's name in the accent card is never mistaken for it. */
function row(name: string): HTMLElement {
  return screen.getByTestId(`role-${name}`)
}

function Path(): React.JSX.Element { return <p data-testid="path">{useLocation().pathname}</p> }

/** Detail placeholder with its own back control, to prove a routed click pushes history once. */
function RoleDetailProbe(): React.JSX.Element {
  const navigate = useNavigate()
  return (
    <div>
      <p>role detail</p>
      <button type="button" onClick={() => { void navigate(-1) }}>go back</button>
    </div>
  )
}

function renderRolesRouted(): void {
  render(
    <I18nProvider>
      <HealthContext value={HEALTH}>
        <ChromeContext value={CHROME}>
          <MemoryRouter initialEntries={['/roles']}>
            <Path />
            <Routes>
              <Route path="/roles" element={<Roles />} />
              <Route path="/roles/:name" element={<RoleDetailProbe />} />
            </Routes>
          </MemoryRouter>
        </ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

describe('the roles list', () => {
  it('says something went wrong when the fetch fails, rather than staying blank', async () => {
    globalThis.fetch = mock(() => Promise.resolve(json({ error: { message: 'x' } }, 500)))
    renderRoles()

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Something went wrong')
  })

  // I2: a refused /api/config costs the default-role card, never the table — the comment four
  // lines above the holder counts already reasoned that no single refusal may blank the screen.
  it('keeps the roles table when /api/config is refused, losing only the default card', async () => {
    mockApi({ configStatus: 500 })
    renderRoles()

    await waitFor(() => { expect(row('guest')).toBeDefined() })
    expect(row('owner')).toBeDefined()
    expect(screen.queryByText('Default role · what unknown senders get')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('renders the list on success, with no error banner', async () => {
    mockApi()
    renderRoles()

    expect(await screen.findByTestId('role-owner')).toBeDefined()
    expect(row('guest')).toBeDefined()
    expect(row('family')).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // 2g, 2i, 1b, 2d and 2f draw the header's primary at its neighbours' 13 px, not the 16 px default.
  it('sizes the header primary at text-body', async () => {
    mockApi()
    renderRoles()

    const button = await screen.findByRole('button', { name: 'New role' })
    expect(button.closest('[data-testid="pageheader-actions"]')).not.toBeNull()
    expect(button.className.split(/\s+/)).toContain('text-body')
  })

  // The default role does the real work (brief §7C) and must be visible, not buried.
  it('marks the row matching GET /api/config defaultRole, and only that row', async () => {
    mockApi()
    renderRoles()

    expect(await screen.findByTestId('role-guest')).toBeDefined()
    expect(screen.getByText('Default role')).toBeDefined()
    expect(screen.getByText('What an unknown sender gets on first contact.')).toBeDefined()

    // Marked on guest's own row, not on family's or owner's.
    expect(row('family').textContent).not.toContain('Default role')
    expect(row('owner').textContent).not.toContain('Default role')
  })

  it('marks a built-in role, and does not mark an ordinary one', async () => {
    mockApi()
    renderRoles()

    expect((await screen.findByTestId('role-owner')).textContent).toContain('Built in')
    expect(row('family').textContent).not.toContain('Built in')
  })

  // 2f-R1: delete is one mis-aimed click away from destroying a role on a cramped row, so the
  // list offers no delete control at all — the editor is where it now lives.
  it('renders no delete control on any row: delete lives in the editor', async () => {
    mockApi()
    renderRoles()

    expect(await screen.findByTestId('role-family')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('creates a role with the name typed, then lists it', async () => {
    const { calls } = mockApi()
    renderRoles()

    expect(await screen.findByTestId('role-owner')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'New role' }))
    fireEvent.change(screen.getByLabelText('New role'), { target: { value: 'media' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'POST')).toBe(true) })
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'media' })
    await waitFor(() => { expect(screen.getByTestId('role-media')).toBeDefined() })
  })

  it('renders the create refusal in its own alert: an existing name is refused', async () => {
    mockApi({ postStatus: 409, postBody: { error: { message: 'a role named guest already exists' } } })
    renderRoles()

    fireEvent.click(await screen.findByRole('button', { name: 'New role' }))
    fireEvent.change(screen.getByLabelText('New role'), { target: { value: 'guest' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'a role named guest already exists')
  })
})

describe('what each row states about a role', () => {
  // task 14's ?role= filter, rendered. A count read off the unfiltered total would show the
  // whole substrate's population beside every role, which is the failure this catches.
  it('shows a different holder count per role, not the same total twice', async () => {
    mockApi({ roles: withHolders({ family: 9, guest: 98, owner: 1 }), people: 128 })
    renderRoles()

    expect(await screen.findByText('9 people')).toBeDefined()
    expect(screen.getByText('98 people')).toBeDefined()
    expect(within(row('family')).getByText('9 people')).toBeDefined()
    expect(within(row('guest')).getByText('98 people')).toBeDefined()
  })

  it('says one person, not 1 people, for a role a single person holds', async () => {
    mockApi({ roles: withHolders({ owner: 1 }), people: 128 })
    renderRoles()

    expect(within(await screen.findByTestId('role-owner')).getByText('1 person')).toBeDefined()
  })

  // The point of this task: the count comes bundled on the role, so seven roles no longer cost
  // seven extra requests. A test asserting only the two numbers would pass against the old code.
  it('reads the holder count off the role itself, firing no per-role /api/people request', async () => {
    const { calls } = mockApi({ roles: withHolders({ family: 3, guest: 0 }), people: 128 })
    renderRoles()

    expect(await screen.findByText('3 people')).toBeDefined()
    expect(within(row('guest')).getByText('0 people')).toBeDefined()
    expect(calls.some((c) => c.url.includes('role='))).toBe(false)
  })

  // 2f-R4: '4/4' reads as the same measure as the partial case, where the old prose
  // ('all 4 commands') did not. Reading one off the other is the join through patterns.ts this pins.
  it('states the commands each role reaches, counted against the whole registry', async () => {
    mockApi()
    renderRoles()

    expect(within(await screen.findByTestId('role-owner')).getByText('4/4')).toBeDefined()
    expect(within(row('guest')).getByText('1 of 4')).toBeDefined()
    expect(within(row('family')).getByText('2 of 4')).toBeDefined()
  })

  it('states the full reach of a registry holding a single command as 1/1', async () => {
    mockApi({ commands: { help: [command('help', 'help')] } })
    renderRoles()

    expect(within(await screen.findByTestId('role-owner')).getByText('1/1')).toBeDefined()
  })

  it('states the full reach the same way in French', async () => {
    globalThis.localStorage?.setItem('mycelo.locale', 'fr')
    try {
      mockApi()
      renderRoles()

      expect(within(await screen.findByTestId('role-owner')).getByText('4/4')).toBeDefined()
    } finally {
      globalThis.localStorage?.removeItem('mycelo.locale')
    }
  })

  it('lists the wildcards a role holds, and an em dash for a role holding none', async () => {
    mockApi()
    renderRoles()

    expect(within(await screen.findByTestId('role-family')).getByText('radarr.*')).toBeDefined()
    expect(within(row('owner')).getByText('*')).toBeDefined()
    expect(within(row('guest')).getByText('—')).toBeDefined()
  })

  // The default role is also the one holding '*' on a fresh substrate — the case that must
  // outrank isDefault, or the wildcard-all warning is unreachable where it matters most.
  it('warns in amber on a role that is both the default and holds everything', async () => {
    mockApi({
      roles: [{ name: 'owner', builtin: true, patterns: ['*'], holders: 0 }],
      config: { ...CONFIG, defaultRole: 'owner' },
    })
    renderRoles()

    const link = await screen.findByRole('link', { name: 'owner' })
    expect(link.className).toContain(TONE_CLASSES.warn.text)
    expect(link.className).not.toContain(TONE_CLASSES.ok.text)
  })

  it('still paints a default role that holds no wildcard in the ok tone', async () => {
    mockApi({
      roles: [{ name: 'guest', builtin: false, patterns: ['help.help'], holders: 0 }],
      config: { ...CONFIG, defaultRole: 'guest' },
    })
    renderRoles()

    const link = await screen.findByRole('link', { name: 'guest' })
    expect(link.className).toContain(TONE_CLASSES.ok.text)
    expect(link.className).not.toContain(TONE_CLASSES.warn.text)
  })

  it('summarises the substrate above the table', async () => {
    mockApi({ people: 128 })
    renderRoles()

    expect(await screen.findByText('3 roles · 128 people · 4 commands')).toBeDefined()
  })
})

describe('the phone row', () => {
  const tokens = (el: Element): string[] => (el.getAttribute('class') ?? '').split(/\s+/)
  const orderOf = (el: Element): number => {
    const token = tokens(el).find((c) => /^order-\d+$/.test(c))
    return token === undefined ? NaN : Number(token.slice('order-'.length))
  }

  it('stacks name, holders, default lead, commands, wildcards, chevron, in the artboard order', async () => {
    mockApi()
    renderRoles()
    const family = within(await screen.findByTestId('role-family'))
    await waitFor(() => { expect(family.getByText('2 of 4')).toBeDefined() })

    const name = family.getByRole('link', { name: 'family' }).parentElement as HTMLElement
    const holders = family.getByText('0 people')
    const commandsLine = family.getByText('2 of 4')
    const wildcards = family.getByText('radarr.*')
    const chevron = family.getByText('›')
    const orders = [name, holders, commandsLine, wildcards, chevron].map(orderOf)
    expect(orders).toEqual([1, 2, 4, 5, 6])

    const guest = within(row('guest'))
    expect(orderOf(guest.getByText('What an unknown sender gets on first contact.'))).toBe(3)
  })

  it('resets every phone ordering and span at md, so the desktop grid keeps its five columns', async () => {
    mockApi()
    renderRoles()
    const guest = within(await screen.findByTestId('role-guest'))
    await waitFor(() => { expect(guest.getByText('1 of 4')).toBeDefined() })

    const name = guest.getByRole('link', { name: 'guest' }).parentElement as HTMLElement
    const lead = guest.getByText('What an unknown sender gets on first contact.')
    for (const el of [name, guest.getByText('0 people'), guest.getByText('1 of 4'), guest.getByText('—'), lead]) {
      expect(tokens(el)).toContain('md:order-none')
    }
    expect(tokens(guest.getByText('0 people'))).toContain('md:text-left')
    expect(tokens(name)).toContain('md:col-span-1')
    expect(tokens(lead)).toContain('md:col-span-5')
    expect(tokens(guest.getByText('›'))).toContain('md:hidden')
    expect(tokens(guest.getByText('—'))).toContain('md:before:content-none')
  })
})

// A count nobody confirmed is withheld, never rendered as 0: a screen claiming `0 commands`
// states something about the substrate that no route answered. The holder count arrives bundled
// on the role, so only the commands count still has that failure mode.
describe('the phone row, as classes', () => {
  const tokens = (el: Element): string[] => (el.getAttribute('class') ?? '').split(/\s+/)

  it('lays the row out as three phone columns and a pointer, then the five desktop ones', async () => {
    mockApi()
    renderRoles()

    const inner = (await screen.findByTestId('role-guest')).firstElementChild as HTMLElement
    for (const token of ['grid', 'cursor-pointer', 'grid-cols-[auto_minmax(0,1fr)_auto]']) expect(tokens(inner)).toContain(token)
    expect(tokens(inner).some((c) => c.startsWith('md:grid-cols-'))).toBe(true)
  })

  it('right-aligns the holders and hides the chevron from assistive technology', async () => {
    mockApi()
    renderRoles()

    const guest = within(await screen.findByTestId('role-guest'))
    expect(tokens(guest.getByText('0 people'))).toContain('text-right')
    expect(guest.getByText('›').getAttribute('aria-hidden')).toBe('true')
  })

  it('spans the default lead over the three phone columns', async () => {
    mockApi()
    renderRoles()

    const lead = within(await screen.findByTestId('role-guest')).getByText('What an unknown sender gets on first contact.')
    expect(tokens(lead)).toContain('col-span-3')
  })

  it('leads the phone wildcards with a middle dot, dropped at md', async () => {
    mockApi()
    renderRoles()

    const wildcards = within(await screen.findByTestId('role-family')).getByText('radarr.*')
    expect(tokens(wildcards)).toContain("before:content-['·\\00a0']")
  })
})

describe('a count still in flight, or refused', () => {
  it('shows no 0 commands in the summary when /api/commands is refused', async () => {
    mockApi({ commandsStatus: 500, people: 128 })
    renderRoles()

    expect(await screen.findByTestId('role-guest')).toBeDefined()
    expect(screen.queryByText('3 roles · 128 people · 0 commands')).toBeNull()
    expect(screen.queryByText('0 of 4')).toBeNull()
  })
})

describe('the default-role card', () => {
  it('names the default role, what it reaches and who holds it, and states it is read-only', async () => {
    mockApi({ roles: withHolders({ guest: 98 }), people: 128 })
    renderRoles()

    expect(await screen.findByText('Default role · what unknown senders get')).toBeDefined()
    expect(screen.getByText('1 of 4 commands · held by 98 of 128 people')).toBeDefined()
    expect(screen.getByText('The default role is set in mycelo.yaml and cannot be changed from here.')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Edit guest' })).toBeDefined()
  })

  // A substrate whose mycelo.yaml names no default role has no card, and the table alone
  // must still render: a card keyed on `undefined` would match every role or none.
  it('renders no card when mycelo.yaml declares no default role', async () => {
    mockApi({ config: { prefix: '/', defaultLocale: 'en' } })
    renderRoles()

    expect(await screen.findByTestId('role-guest')).toBeDefined()
    expect(screen.queryByText('Default role · what unknown senders get')).toBeNull()
    expect(screen.queryByText('Default role')).toBeNull()
  })
})

// brief §3: 5-10 roles, never three sample rows. build() fills the real order of magnitude so a
// role dropped from the list, or the default marker misapplied, turns a specific assertion red.
function build(count: number): RoleDto[] {
  return Array.from(
    { length: count },
    (_, i) => ({ name: `role-${String(i + 1)}`, builtin: false, patterns: [], holders: 0 }),
  )
}

describe('the roles list at scale', () => {
  it('lists every role at once, with the default marked and no delete control anywhere', async () => {
    const roles = [{ name: 'owner', builtin: true, patterns: ['*'], holders: 1 }, ...build(8)]
    mockApi({ roles, config: { prefix: '/', defaultLocale: 'en', defaultRole: 'role-3' } })
    renderRoles()

    expect(await screen.findByTestId('role-owner')).toBeDefined()
    for (const role of roles) expect(row(role.name)).toBeDefined()

    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(row('role-3').textContent).toContain('Default role')
  })
})

// 2f-R2
/** The navigable element: the <li> keeps its listitem role, the link role sits on its child. */
async function rowOf(testId: string): Promise<HTMLElement> {
  return (await screen.findByTestId(testId)).firstElementChild as HTMLElement
}

describe('a role row navigates as a whole', () => {
  it('exposes the row as a keyboard-focusable link target', async () => {
    mockApi()
    renderRolesRouted()

    const owner = await rowOf('role-owner')
    expect(owner.getAttribute('role')).toBe('link')
    expect(owner.getAttribute('tabindex')).toBe('0')
  })

  it('routes to the role detail when the row itself is clicked', async () => {
    mockApi()
    renderRolesRouted()

    fireEvent.click(await rowOf('role-owner'))
    expect(await screen.findByText('role detail')).toBeDefined()
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/roles/owner')
  })

  it('routes to the role detail when the focused row gets Enter', async () => {
    mockApi()
    renderRolesRouted()

    fireEvent.keyDown(await rowOf('role-family'), { key: 'Enter' })
    expect(await screen.findByText('role detail')).toBeDefined()
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/roles/family')
  })

  it('routes the name link to the same place exactly once, not pushing history twice', async () => {
    mockApi()
    renderRolesRouted()

    fireEvent.click(await screen.findByRole('link', { name: 'owner' }))
    expect(await screen.findByText('role detail')).toBeDefined()
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/roles/owner')

    fireEvent.click(screen.getByRole('button', { name: 'go back' }))
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/roles')
  })

  it('routes on Space for the focused row', async () => {
    mockApi()
    renderRolesRouted()

    fireEvent.keyDown(await rowOf('role-owner'), { key: ' ' })
    expect(await screen.findByText('role detail')).toBeDefined()
  })

  // Enter on a focused inner link is activated natively by the browser; the row's key handler
  // must not navigate a second time (nor to a second place).
  it('leaves Enter on the name link to the link, so the row does not navigate on it', async () => {
    mockApi()
    renderRolesRouted()

    fireEvent.keyDown(await screen.findByRole('link', { name: 'owner' }), { key: 'Enter' })
    expect(screen.getByTestId('path')).toHaveProperty('textContent', '/roles')
  })
})
