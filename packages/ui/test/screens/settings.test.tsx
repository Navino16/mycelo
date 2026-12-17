import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { MemoryRouter, Route, Routes } from 'react-router'
import { ChromeContext } from '../../src/chrome.tsx'
import { TONE_CLASSES } from '../../src/components/tone.ts'
import { HealthContext } from '../../src/health.tsx'
import { I18nProvider } from '../../src/i18n.tsx'
import { SecretField } from '../../src/components/SecretField.tsx'
import { PluginSettings } from '../../src/screens/PluginSettings.tsx'
import type { ChromeValue } from '../../src/chrome.tsx'
import type { FormSchema, PluginDetailDto, SettingsWriteResult } from '../../src/api/types.ts'

const CHROME: ChromeValue = { substrate: null, counts: null, host: '' }
const HEALTH = { health: null, error: false, refresh: () => Promise.resolve() }

/**
 * The widget renders the bare input; the field template renders the label. The test stands in
 * for the template, so a label the widget renders again would be the second one.
 */
function renderSecret(value: string, onChange: (next: string) => void = () => undefined): void {
  render(
    <I18nProvider>
      <label htmlFor="apiKey">API key</label>
      <SecretField id="apiKey" value={value} onChange={onChange} />
    </I18nProvider>,
  )
}

describe('the secret field', () => {
  // The mask must never be readable as a value, and it must never be typed back.
  it('renders a stored credential masked, and does not put it in an input the eye can read', () => {
    renderSecret('\u2022\u2022\u2022\u2022')

    expect(screen.getByLabelText<HTMLInputElement>('API key').type).toBe('password')
  })

  // The whole point of task 10 step 1.
  it('masks a declared secret that has never been filled in', () => {
    renderSecret('')

    expect(screen.getByLabelText<HTMLInputElement>('API key').type).toBe('password')
  })

  // Split from the brief's single test, which typed a value and asserted it was reported —
  // that proves the typed value is reported, not that an untouched field emits nothing.
  it('emits nothing when the operator does not touch it', () => {
    const seen: string[] = []
    renderSecret('\u2022\u2022\u2022\u2022', (v) => seen.push(v))

    expect(seen).toEqual([])
  })

  it('reports the typed value when the operator changes it', () => {
    const seen: string[] = []
    renderSecret('\u2022\u2022\u2022\u2022', (v) => seen.push(v))
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'a-real-key' } })

    expect(seen).toEqual(['a-real-key'])
  })

  it('renders no label of its own, leaving the template label as the only one', () => {
    renderSecret('')

    const input = screen.getByLabelText<HTMLInputElement>('API key')
    expect(input.closest('label')).toBeNull()
    expect(document.querySelectorAll(`label[for="${input.id}"]`)).toHaveLength(1)
  })
})

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const SCHEMA: FormSchema = {
  available: true,
  secrets: ['token'],
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', title: 'URL' },
      token: { type: 'string', title: 'Token' },
    },
  },
}

/** A schema whose one required field discriminates the enable gate's two halves. */
const REQUIRING: FormSchema = {
  available: true,
  secrets: [],
  schema: { type: 'object', required: ['url'], properties: { url: { type: 'string', title: 'URL' } } },
}

const REQUIRING_SECRET: FormSchema = {
  available: true,
  secrets: ['token'],
  schema: { type: 'object', required: ['token'], properties: { token: { type: 'string', title: 'Token' } } },
}

/** The mask is 4 characters; a schema this strict is what 9.6A's milestone measured as unsavable. */
const MIN_LENGTH_SECRET: FormSchema = {
  available: true,
  secrets: ['token'],
  schema: {
    type: 'object',
    required: ['token'],
    properties: { token: { type: 'string', title: 'Token', minLength: 8 } },
  },
}

/** Two credentials, because `dropUntouchedSecretErrors` loops and a singleton fixture cannot see it. */
const TWO_SECRETS: FormSchema = {
  available: true,
  secrets: ['token', 'apiKey'],
  schema: {
    type: 'object',
    required: ['token', 'apiKey'],
    properties: {
      token: { type: 'string', title: 'Token', minLength: 8 },
      apiKey: { type: 'string', title: 'API key', minLength: 8 },
    },
  },
}

/** A never-stored key beside a stored one: `changedEntries` reads `current`, not `baseline`. */
const URL_AND_LABEL: FormSchema = {
  available: true,
  secrets: [],
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', title: 'URL' },
      label: { type: 'string', title: 'Label' },
    },
  },
}

/** One property of every kind the field meta line names (2c's left column). */
const RICH: FormSchema = {
  available: true,
  secrets: ['apiKey'],
  schema: {
    type: 'object',
    required: ['baseUrl', 'apiKey'],
    properties: {
      baseUrl: { type: 'string', title: 'Base URL' },
      apiKey: { type: 'string', title: 'API key' },
      profile: { type: 'string', title: 'Quality profile', enum: ['HD-1080p', 'HD-720p'] },
      timeout: { type: 'number', title: 'Timeout', default: 30 },
      monitored: { type: 'boolean', title: 'Add monitored' },
    },
  },
}

/**
 * Every `default` shape task 7 has to tell apart: absent, empty string, `false` and a real
 * value — `''` and `false` are both falsy, only `''` is not a default worth showing.
 */
const DEFAULTS: FormSchema = {
  available: true,
  secrets: [],
  schema: {
    type: 'object',
    properties: {
      plain: { type: 'string', title: 'Plain' },
      token: { type: 'string', title: 'Token', default: '' },
      enabled: { type: 'boolean', title: 'Enabled', default: false },
      retries: { type: 'number', title: 'Retries', default: 0 },
      url: { type: 'string', title: 'URL', default: 'http://x' },
    },
  },
}

const GERMINATED: PluginDetailDto = {
  name: 'vault', kind: 'enzyme', commands: ['vault'], state: 'germinated', enabled: true, scopes: [],
}
const DISABLED: PluginDetailDto = { ...GERMINATED, state: 'disabled', enabled: false }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

interface Call { method: string, url: string, body: unknown }
interface Failure { status: number, body: unknown }

interface Options {
  schema?: FormSchema
  settings?: unknown
  detail?: PluginDetailDto
  putResult?: 'ok' | Failure | SettingsWriteResult
  enableResult?: 'ok' | Failure
}

/** A stateful fake serving the three GETs, the settings PUT and the enable POST for 'vault'. */
function mockVault(options: Options): { calls: Call[] } {
  const calls: Call[] = []
  globalThis.fetch = mock((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body })

    if (method === 'GET' && url === '/api/plugins/vault/schema') return Promise.resolve(json(options.schema ?? SCHEMA))
    if (method === 'GET' && url === '/api/plugins/vault/settings') return Promise.resolve(json(options.settings ?? {}))
    if (method === 'GET' && url === '/api/plugins/vault') return Promise.resolve(json(options.detail ?? GERMINATED))

    if (method === 'PUT' && url === '/api/plugins/vault/settings') {
      const result = options.putResult ?? 'ok'
      if (result === 'ok') return Promise.resolve(json({ ok: true }))
      if ('status' in result) return Promise.resolve(json(result.body, result.status))
      return Promise.resolve(json(result))
    }
    if (method === 'POST' && url === '/api/plugins/vault/enable') {
      const result = options.enableResult ?? 'ok'
      return Promise.resolve(result === 'ok' ? json({ ok: true }) : json(result.body, result.status))
    }
    return Promise.resolve(json({ error: { message: 'unhandled in test' } }, 404))
  }) as unknown as typeof fetch
  return { calls }
}

function renderSettings(): void {
  render(
    <I18nProvider>
      <HealthContext value={HEALTH}>
        <ChromeContext value={CHROME}>
          <MemoryRouter initialEntries={['/plugins/vault/settings']}>
            <Routes><Route path="/plugins/:name/settings" element={<PluginSettings />} /></Routes>
          </MemoryRouter>
        </ChromeContext>
      </HealthContext>
    </I18nProvider>,
  )
}

describe('the generated settings form', () => {
  it('says something went wrong when the initial fetch fails', async () => {
    globalThis.fetch = mock(() => Promise.resolve(json({ error: { message: 'x' } }, 500)))
    renderSettings()

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Something went wrong')
  })

  // R1's boundary: crit belongs to the mute bot, an inline field error and a destructive
  // action. A load failure is none of the three, and PluginDetail one tab away paints it amber.
  it('paints the load failure amber, never the mute red', async () => {
    globalThis.fetch = mock(() => Promise.resolve(json({ error: { message: 'x' } }, 500)))
    renderSettings()

    const alert = await screen.findByRole('alert')
    expect(alert.className).toContain(TONE_CLASSES.warn.text)
    expect(alert.className).not.toContain(TONE_CLASSES.crit.text)
  })

  // I2: the detail DTO feeds the badge, the trail's kind crumb and the tab count. A refusal of
  // it must not blank the form, which is the screen's whole purpose.
  it('renders the form when the plugin route is refused, losing only the badge', async () => {
    globalThis.fetch = mock((url: string) => {
      if (url === '/api/plugins/vault') return Promise.resolve(json({ error: { message: 'x' } }, 500))
      return Promise.resolve(json(url.endsWith('/schema') ? SCHEMA : { url: 'http://x' }))
    }) as unknown as typeof fetch
    renderSettings()

    expect(await screen.findByLabelText('URL')).toBeDefined()
    expect(screen.queryByText('Germinated')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // The omission convention on the tab strip: the command list lives in the refused DTO, so
  // the Commands tab keeps its label and prints no number — `Commands 0` claims a fact.
  it('withholds the command count when the plugin route is refused', async () => {
    globalThis.fetch = mock((url: string) => {
      if (url === '/api/plugins/vault') return Promise.resolve(json({ error: { message: 'x' } }, 500))
      return Promise.resolve(json(url.endsWith('/schema') ? SCHEMA : { url: 'http://x' }))
    }) as unknown as typeof fetch
    renderSettings()

    await screen.findByLabelText('URL')
    const tab = document.querySelector('[data-tab="commands"]')
    expect(tab?.textContent).toBe('Commands')
  })

  it('renders the command count from the detail DTO when it answers', async () => {
    mockVault({ detail: { ...GERMINATED, commands: ['vault', 'vault-list'] } })
    renderSettings()

    await screen.findByLabelText('URL')
    expect(document.querySelector('[data-tab="commands"]')?.textContent).toBe('Commands2')
  })

  it('renders the form on success, with no error banner', async () => {
    mockVault({ settings: { url: 'http://x', token: '••••' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // available: false is a state, not a fetch failure: no form, no button, no alert —
  // only the sentence and the plugin's own raw reason.
  it('renders the empty-schema state and the raw reason, with no field and no alert', async () => {
    mockVault({ schema: { available: false, reason: 'no toJsonSchema' }, detail: DISABLED })
    renderSettings()

    await waitFor(() => { expect(screen.getByText('no toJsonSchema')).toBeDefined() })
    expect(screen.getByText('Nothing to configure')).toBeDefined()
    expect(screen.getByText(/publishes an empty schema/)).toBeDefined()
    // 2c-config-form-mobile-empty offers Enable here: an empty schema is nothing to fill in,
    // so the plugin can germinate straight away.
    expect(screen.getByRole('button', { name: 'Enable' })).toBeDefined()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Enable' }))

    await waitFor(() => { expect(screen.getByText('Enabled. It takes effect after a restart.')).toBeDefined() })
    expect(screen.queryByRole('button', { name: 'Enable' })).toBeNull()
  })

  // The integration, not the widget alone: a key named in `secrets` must reach RJSF's
  // uiSchema and come out as a password input; an ordinary key must not.
  it('renders a declared secret through the uiSchema, and a plain key as an ordinary input', async () => {
    mockVault({ settings: { url: 'http://x', token: '••••' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    expect(screen.getByLabelText<HTMLInputElement>('URL').type).toBe('text')
    expect(screen.getByLabelText<HTMLInputElement>('Token').type).toBe('password')
  })

  // The core emits z.toJSONSchema output, which declares draft 2020-12; a draft-07 Ajv refuses
  // the whole form with "no schema with key or ref" and nothing is ever PUT (plan defect 28).
  it('saves a schema declaring draft 2020-12, the draft the core actually emits', async () => {
    const draft2020: FormSchema = {
      ...SCHEMA,
      schema: { $schema: 'https://json-schema.org/draft/2020-12/schema', ...SCHEMA.schema as object },
    }
    const { calls } = mockVault({ schema: draft2020, settings: { url: 'http://x', token: '••••' } })
    renderSettings()
    const url = await screen.findByLabelText('URL')
    fireEvent.change(url, { target: { value: 'http://y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => { expect(calls.some((c) => c.method === 'PUT')).toBe(true) })
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ url: 'http://y' })
  })

  it('sends only the field the operator changed, leaving a stored secret at its mask', async () => {
    const { calls } = mockVault({ settings: { url: 'http://x', token: '••••' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'PUT')).toBe(true) })
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ url: 'http://y' })
  })

  // Every other PUT-body test edits a key that is already stored, so `keys(current)` and
  // `keys(baseline)` cannot be told apart. A never-stored key is the only discriminator.
  it('sends a key the operator fills in for the first time', async () => {
    const { calls } = mockVault({ schema: URL_AND_LABEL, settings: { url: 'http://x' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('Label')).toBeDefined() })
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'prod' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'PUT')).toBe(true) })
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ label: 'prod' })
  })

  // The post-save baseline is the whole form, not the diff that was sent: rebased on the diff,
  // a stored secret the operator never touched reads as changed and the second save posts the
  // 4-character mask as the credential's value.
  it('does not resend a stored secret at its mask on a second consecutive save', async () => {
    const { calls } = mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    const url = await screen.findByLabelText('URL')
    fireEvent.change(url, { target: { value: 'http://y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => { expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1) })

    fireEvent.change(url, { target: { value: 'http://z' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => { expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2) })

    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body))
      .toEqual([{ url: 'http://y' }, { url: 'http://z' }])
  })

  // Discriminates equalValues' object-deep-equal branch from a bare `===`: a nested object
  // field the operator never touched must not be resent just because RJSF gave it a new
  // object reference on every render.
  it('omits an untouched nested-object field from the PUT body', async () => {
    const nestedSchema: FormSchema = {
      available: true,
      secrets: [],
      schema: {
        type: 'object',
        properties: {
          url: { type: 'string', title: 'URL' },
          meta: { type: 'object', properties: { tag: { type: 'string', title: 'Tag' } } },
        },
      },
    }
    const { calls } = mockVault({ schema: nestedSchema, settings: { url: 'http://x', meta: { tag: 'a' } } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'PUT')).toBe(true) })
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ url: 'http://y' })
  })

  it('renders the field message from a 400 beside the field, not the generic error', async () => {
    mockVault({
      settings: { url: 'http://x', token: '••••' },
      putResult: {
        status: 400,
        body: {
          error: {
            message: 'refused',
            detail: [{ key: 'url', messages: ['must start with http:// or https://'] }],
          },
        },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(screen.queryByText('must start with http:// or https://')).not.toBeNull() })
    expect(screen.queryByText('Something went wrong')).toBeNull()
  })

  // The message belongs to the input column of its own field's row, beside the control, and
  // not to the label column nor to another field's row.
  it('places the field message in the input column of its own row', async () => {
    mockVault({
      schema: URL_AND_LABEL,
      settings: { url: 'http://x', label: 'a' },
      putResult: {
        status: 400,
        body: { error: { message: 'refused', detail: [{ key: 'url', messages: ['must start with http://'] }] } },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const message = await screen.findByText('must start with http://')
    const row = screen.getByLabelText('URL').closest<HTMLElement>('[data-testid="field-row"]')
    expect(row).not.toBeNull()
    const [labelColumn, inputColumn] = Array.from(row?.children ?? [])
    expect(inputColumn?.contains(message)).toBe(true)
    expect(labelColumn?.contains(message)).toBe(false)
    const other = screen.getByLabelText('Label').closest<HTMLElement>('[data-testid="field-row"]')
    expect(within(other as HTMLElement).queryByText('must start with http://')).toBeNull()
  })

  // Task 12: the server now sends whole sentences, so there is no message-less case of its
  // own any more. What can still cross the wire malformed is a non-string entry in `messages`
  // (a proxy, a version skew) — the filter must drop it, not render it literally.
  it('filters a non-string entry out of messages, keeping the rest', async () => {
    mockVault({
      settings: { url: 'http://x', token: '••••' },
      putResult: {
        status: 400,
        body: {
          error: {
            message: 'refused',
            detail: [{ key: 'url', messages: ['must start with http://', 42] }],
          },
        },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryAllByText('must start with http://').length).toBeGreaterThan(0)
    })
    expect(screen.queryByText('42')).toBeNull()
  })

  // The plural case: joining with '; ' collapsed two refusals on one field into one sentence.
  // A test that would still pass keeping only `messages[0]` is not testing this.
  it('shows every message on one key, not only the first', async () => {
    mockVault({
      settings: { url: 'http://x', token: '••••' },
      putResult: {
        status: 400,
        body: {
          error: {
            message: 'refused',
            detail: [{ key: 'url', messages: ['trop petit', 'doit être un multiple de 5'] }],
          },
        },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(screen.queryByText('trop petit')).not.toBeNull() })
    expect(screen.getByText('doit être un multiple de 5')).toBeDefined()
  })

  // Defensive about the wire, not about a plugin any more: a proxy or a version skew can
  // still deliver something that is not the array the client expects, and a thrown render
  // would lose the operator's unsaved edits.
  it('leaves the form usable when detail is not the shape the client expects', async () => {
    const { calls } = mockVault({
      settings: { url: 'http://x', token: '••••' },
      putResult: { status: 400, body: { error: { message: 'refused', detail: 'not an array' } } },
    })
    renderSettings()

    const url = await waitFor(() => screen.getByLabelText<HTMLInputElement>('URL'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => { expect(calls.some((c) => c.method === 'PUT')).toBe(true) })

    await screen.findByRole('alert')
    fireEvent.change(url, { target: { value: 'http://y' } })
    expect(url.value).toBe('http://y')
  })

  // Both halves. The first alone passes for a switch that is always off; the second alone
  // passes for one that is never gated (brief §7B step 5).
  it('refuses the switch while a required field is unset, and allows it once it is saved', async () => {
    const { calls } = mockVault({ schema: REQUIRING, detail: DISABLED, settings: {} })
    renderSettings()

    const url = await screen.findByLabelText('URL')
    expect(screen.getByRole<HTMLButtonElement>('switch').disabled).toBe(true)
    expect(screen.getByText(/Cannot be switched on: url required and currently unset/)).toBeDefined()

    fireEvent.change(url, { target: { value: 'http://x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => { expect(calls.some((c) => c.method === 'PUT')).toBe(true) })

    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>('switch').disabled).toBe(false) })
    expect(screen.queryByText(/Cannot be switched on/)).toBeNull()
  })

  it('refuses the switch in French, in the catalogue\'s own words', async () => {
    globalThis.localStorage?.setItem('mycelo.locale', 'fr')
    try {
      mockVault({ schema: REQUIRING, detail: DISABLED, settings: {} })
      renderSettings()

      await screen.findByLabelText('URL')
      expect(screen.getByText(/Impossible à activer : url requis et non renseigné\./)).toBeDefined()
    } finally {
      globalThis.localStorage?.removeItem('mycelo.locale')
    }
  })

  // config/lifecycle.ts refuses on the STORED settings, so a typed-but-unsaved value opening the
  // switch would put the operator straight into the server refusal step 5 exists to prevent.
  it('keeps the switch shut for a required value typed but not saved', async () => {
    mockVault({ schema: REQUIRING, detail: DISABLED, settings: {} })
    renderSettings()

    const url = await screen.findByLabelText('URL')
    fireEvent.change(url, { target: { value: 'http://x' } })

    expect(screen.getByRole<HTMLButtonElement>('switch').disabled).toBe(true)
    expect(screen.getByText(/Cannot be switched on: url required and currently unset/)).toBeDefined()
  })

  // A stored credential arrives as the mask, which is a value: a plugin whose only required
  // field is already stored must not be locked out of germinating.
  it('reads a stored secret at its mask as a satisfied required field', async () => {
    mockVault({ schema: REQUIRING_SECRET, detail: DISABLED, settings: { token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('Token')).toBeDefined() })
    expect(screen.getByRole<HTMLInputElement>('switch').disabled).toBe(false)
  })

  it('enables the plugin through the switch and says the restart is what applies it', async () => {
    const { calls } = mockVault({ detail: DISABLED, settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('switch'))

    await waitFor(() => { expect(screen.getByText('Enabled. It takes effect after a restart.')).toBeDefined() })
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/plugins/vault/enable')).toBe(true)
    // Checked and inert, not gone: the operator must see the state the click produced.
    const settled = screen.getByRole<HTMLInputElement>('switch')
    expect(settled.getAttribute('aria-checked')).toBe('true')
    expect(settled.disabled).toBe(true)
  })

  // Measured on `links`: the switch turned checked and inert with "Enabled. It takes effect
  // after a restart." while the header badge two lines above still read `Disabled`. The
  // plugins list, reloaded, reads `Awaiting restart` — the header renders from a stale join.
  it('moves the header badge to Awaiting restart, not leaving it on Disabled', async () => {
    mockVault({ detail: DISABLED, settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByText('Disabled')).toBeDefined() })
    fireEvent.click(screen.getByRole('switch'))

    expect(await screen.findByText('Awaiting restart')).toBeDefined()
    expect(screen.queryByText('Disabled')).toBeNull()
  })

  it('never offers Enable for an already germinated plugin with an empty schema', async () => {
    mockVault({ schema: { available: false, reason: 'no toJsonSchema' }, detail: GERMINATED })
    renderSettings()

    await waitFor(() => { expect(screen.getByText('no toJsonSchema')).toBeDefined() })
    expect(screen.queryByRole('button', { name: 'Enable' })).toBeNull()
  })

  it('never offers the switch for an already enabled plugin', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    expect(screen.queryByRole('switch')).toBeNull()
  })

  // A dormant plugin is enabled \u2014 it germinated and failed \u2014 so gating on `!enabled` alone
  // hides the card in exactly the population that reaches this screen.
  it('offers the enable card on a dormant plugin, which is enabled and did not germinate', async () => {
    mockVault({ detail: { ...GERMINATED, state: 'dormant' }, settings: {}, schema: MIN_LENGTH_SECRET })
    renderSettings()

    expect(await screen.findByRole('switch')).toBeTruthy()
  })

  // The same dormant-but-enabled population reaches the empty-schema branch too, e.g. a plugin
  // dormant on an unsatisfied `requires:` that also takes no configuration.
  it('offers Enable for a dormant plugin with an empty schema, not just a disabled one', async () => {
    mockVault({ schema: { available: false, reason: 'requires rhiza \'radarr2\'' }, detail: { ...GERMINATED, state: 'dormant' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByText('requires rhiza \'radarr2\'')).toBeDefined() })
    expect(screen.getByRole('button', { name: 'Enable' })).toBeDefined()
  })

  // RJSF passes formData through as `value`, undefined for a never-stored key; typing then
  // makes it defined, the uncontrolled-to-controlled transition React warns about (plan defect 1).
  it('masks a never-filled secret with an empty value and no React controlled-input warning', async () => {
    const errorSpy = spyOn(console, 'error')
    try {
      mockVault({ settings: { url: 'http://x' } })
      renderSettings()

      await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
      const tokenInput = screen.getByLabelText<HTMLInputElement>('Token')
      expect(tokenInput.type).toBe('password')
      expect(tokenInput.value).toBe('')

      fireEvent.change(tokenInput, { target: { value: 'a-real-key' } })

      expect(errorSpy.mock.calls.some((c) => String(c[0]).includes('uncontrolled'))).toBe(false)
    } finally {
      errorSpy.mockRestore()
    }
  })

  // 9.6A's milestone, concern A/B: a `minLength: 8` secret left at its 4-character mask must
  // still save — the PUT must fire.
  it('saves a secret left at its mask even when the schema requires a longer one', async () => {
    const { calls } = mockVault({ schema: MIN_LENGTH_SECRET, settings: { token: '••••' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('Token')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'PUT')).toBe(true) })
  })

  // A never-stored secret has `undefined` on both sides, so the untouched test held and every
  // ajv error was dropped — `required` included. Save then fired a PUT without the key, the server
  // judged only the keys present, and task 5's banner said Saved on a credential nobody set.
  it('blocks Save on a required secret that was never stored, instead of reporting it saved', async () => {
    const errorSpy = spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { calls } = mockVault({ schema: MIN_LENGTH_SECRET, settings: {} })
      renderSettings()

      await waitFor(() => { expect(screen.getByLabelText('Token')).toBeDefined() })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        expect(screen.getByText("must have required property 'Token'")).toBeDefined()
      })
      expect(calls.some((c) => c.method === 'PUT')).toBe(false)
    } finally {
      errorSpy.mockRestore()
    }
  })

  // The plural case. Every other fixture here declares one secret, so the loop over `secrets`
  // was a singleton and its plural behaviour was dead to the suite: collapsing it to either end
  // leaves the other credential's `minLength` error standing and the plugin unsavable.
  it('saves two stored secrets left at their masks, not only the first', async () => {
    const { calls } = mockVault({
      schema: TWO_SECRETS,
      settings: { token: '\u2022\u2022\u2022\u2022', apiKey: '\u2022\u2022\u2022\u2022' },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('API key')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => { expect(calls.some((c) => c.method === 'PUT')).toBe(true) })
    expect(screen.queryByText('must NOT have fewer than 8 characters')).toBeNull()
  })

  // The other direction: a secret the operator retypes is a real value, and must still be
  // validated against the plugin's own schema.
  it('still validates a secret the operator retypes against the schema', async () => {
    // RJSF's own onSubmit default logs a blocked submission; the block itself is what this
    // test asserts, so the log is expected noise, not a signal to leave in the test output.
    const errorSpy = spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { calls } = mockVault({ schema: MIN_LENGTH_SECRET, settings: { token: '••••' } })
      renderSettings()

      const token = await screen.findByLabelText('Token')
      fireEvent.change(token, { target: { value: 'abc' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        expect(screen.getByText('must NOT have fewer than 8 characters')).toBeDefined()
      })
      expect(calls.some((c) => c.method === 'PUT')).toBe(false)
    } finally {
      errorSpy.mockRestore()
    }
  })

  // The server renders the whole sentence (§3), field name included, and the SPA shows it
  // verbatim — so the fixture is a real `refusal.config.incomplete` rendering with its
  // `issueAt` prefix, and the assertion is what proves the field name survives to the screen.
  it('renders the refusal naming the missing field when enabling fails', async () => {
    mockVault({
      detail: DISABLED,
      settings: { url: 'http://x', token: '••••' },
      enableResult: {
        status: 400,
        body: {
          error: {
            message: 'refused',
            detail: 'configuration is incomplete: token: expected string, received undefined',
          },
        },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('switch'))

    await waitFor(() => {
      const shown = screen.getByText('configuration is incomplete: token: expected string, received undefined')
      // The field name, not only the sentence: a detail rendered with the path stripped out
      // reaches the operator naming nothing to fix.
      expect(shown.textContent).toContain('token')
    })
  })

  // The other half of R1's boundary: enabling a plugin is not a destructive action, so its
  // refusal is amber like every other action failure on the branch.
  it('paints the enable refusal amber, never the mute red', async () => {
    mockVault({
      detail: DISABLED,
      settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' },
      enableResult: { status: 400, body: { error: { message: 'refused', detail: 'it said no' } } },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('switch'))

    const alert = await screen.findByRole('alert')
    expect(alert.className).toContain(TONE_CLASSES.warn.text)
    expect(alert.className).not.toContain(TONE_CLASSES.crit.text)
  })

  // The boundary in the other direction: 2c draws the server's save rejection in crit, and
  // that is the designer's own exception — it must not be swept amber with the rest.
  it('keeps the save rejection crit, which is the designer\'s own exception', async () => {
    mockVault({
      settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' },
      putResult: {
        status: 400,
        body: { error: { message: 'refused', detail: [{ key: 'url', messages: ['not a URL'] }] } },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const summary = await screen.findByText('Rejected by vault — nothing was saved')
    expect(summary.closest('[role="alert"]')?.className).toContain(TONE_CLASSES.crit.border)
  })
})

describe("the generated form's page frame", () => {
  it('carries the plugin header and the tab strip, with Configuration the active tab', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    expect(screen.getByRole('heading', { name: 'vault' })).toBeDefined()
    expect(screen.getByText('Germinated')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Configuration' }).getAttribute('aria-pressed')).toBe('true')
  })

  // 2c draws the state badge 12 px from the name, not at the far end of the actions slot.
  it('puts the state badge beside the title, outside the heading', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    const badge = await screen.findByText('Germinated')
    const heading = screen.getByRole('heading', { level: 1, name: 'vault' })
    expect(heading.contains(badge)).toBe(false)
    expect(badge.closest('[data-testid="pageheader-title"]')).toBe(heading.parentElement)
    expect(badge.closest('[data-testid="pageheader-actions"]')).toBeNull()
  })

  // Each sibling names its own panel: three links to the bare detail route all landed on
  // Diagnosis, and the count on the Commands tab makes the promise explicit.
  it('sends the Diagnosis tab to the diagnosis panel', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    expect(screen.getByRole('link', { name: 'Diagnosis' }).getAttribute('href'))
      .toBe('/plugins/vault?panel=diagnosis')
  })

  it('sends the Requirements tab to the requirements panel, not to Diagnosis', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    const href = screen.getByRole('link', { name: 'Requirements' }).getAttribute('href')
    expect(href).toBe('/plugins/vault?panel=requirements')
    expect(href).not.toBe(screen.getByRole('link', { name: 'Diagnosis' }).getAttribute('href'))
  })

  it('sends the Commands tab to the commands panel, not to Diagnosis', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    const href = screen.getByRole('link', { name: /^Commands/ }).getAttribute('href')
    expect(href).toBe('/plugins/vault?panel=commands')
    expect(href).not.toBe(screen.getByRole('link', { name: 'Diagnosis' }).getAttribute('href'))
  })

  // I9: one trail shape for the plugin's two screens, so navigating between the tabs does not
  // swap one crumb for another of a different type.
  it('trails Plugins, the kind and the plugin, in that order', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    const trail = screen.getByLabelText('breadcrumb')
    expect(trail.textContent).toBe('Plugins\u203aEnzymes \u00b7 commands\u203avault')
  })

  it('drops the kind crumb while the plugin route has not answered', async () => {
    mockVault({ schema: { available: false, reason: 'none' }, detail: undefined })
    globalThis.fetch = mock((url: string) => (
      url === '/api/plugins/vault'
        ? Promise.resolve(json({ error: { message: 'x' } }, 500))
        : Promise.resolve(json(url.endsWith('/schema') ? SCHEMA : {}))
    )) as unknown as typeof fetch
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('breadcrumb')).toBeDefined() })
    expect(screen.getByLabelText('breadcrumb').textContent).toBe('Plugins\u203avault')
  })

  it('counts the schema properties under the title', async () => {
    mockVault({ schema: RICH, detail: DISABLED, settings: {} })
    renderSettings()

    expect(await screen.findByText("5 fields from the plugin's schema")).toBeDefined()
  })

  // Singular key at exactly one, the project's convention: '1 fields' is what it exists to stop.
  it('counts a one-property schema in the singular', async () => {
    mockVault({ schema: REQUIRING, detail: DISABLED, settings: {} })
    renderSettings()

    expect(await screen.findByText("1 field from the plugin's schema")).toBeDefined()
  })

  // 2c's left column: the type word, then required or the default. Read from the schema alone,
  // with `secrets` overriding the type — a secret is a string the operator must not read back.
  it('names each field type and whether it is required or defaulted', async () => {
    mockVault({ schema: RICH, detail: DISABLED, settings: {} })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('Base URL')).toBeDefined() })
    expect(screen.getByText('text \u00b7 required')).toBeDefined()
    expect(screen.getByText('secret \u00b7 required')).toBeDefined()
    // I10: a catalogue key each, not the JSON word - the rank beside them is translated, so
    // the line read `text \u00b7 Obligatoire` in French.
    expect(screen.getByText('choice')).toBeDefined()
    expect(screen.getByText('number \u00b7 default 30')).toBeDefined()
    expect(screen.getByText('yes/no')).toBeDefined()
    // The checkbox widget renders its own label, so the template must not render a second one.
    const monitored = screen.getByLabelText<HTMLInputElement>('Add monitored')
    expect(document.querySelectorAll(`label[for="${monitored.id}"]`)).toHaveLength(1)
  })

  // Ruling 2c-R2: an empty-string default is no default, but a falsy scalar default (`false`,
  // and by the same rule `0`) is a real one and must still render.
  it('treats an empty-string default as no default, unlike a falsy one', async () => {
    mockVault({ schema: DEFAULTS, detail: DISABLED, settings: {} })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('Plain')).toBeDefined() })
    // `plain` (no default key) and `token` (default: '') both render the bare type word —
    // the empty string must not show up as a rank of its own.
    expect(screen.getAllByText('text')).toHaveLength(2)
    expect(screen.getByText('yes/no · default false')).toBeDefined()
    expect(screen.getByText('number · default 0')).toBeDefined()
    expect(screen.getByText('text · default http://x')).toBeDefined()
  })

  it('says a described field once, whether or not the widget owns its label', async () => {
    mockVault({
      schema: {
        available: true,
        secrets: [],
        schema: {
          type: 'object',
          properties: {
            address: { type: 'string', title: 'Address', description: 'Where it lives' },
            notify: { type: 'boolean', title: 'Notify', description: 'Ping me' },
          },
        },
      },
      detail: DISABLED,
      settings: {},
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('Address')).toBeDefined() })
    expect(screen.getAllByText('Where it lives')).toHaveLength(1)
    expect(screen.getAllByText('Ping me')).toHaveLength(1)
  })

  // 2c-1: the artboard draws each field as a bordered row, label+meta left and the input
  // right at md, collapsing to one column below it.
  it('splits a field into a label column and an input column at md, with a hairline divider', async () => {
    mockVault({ schema: RICH, detail: DISABLED, settings: {} })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('Base URL')).toBeDefined() })
    const row = screen.getAllByTestId('field-row')[0]
    const tokens = row?.className.split(/\s+/) ?? []
    expect(tokens).toContain('md:grid-cols-[18rem_minmax(0,1fr)]')
    expect(tokens).toContain('md:border-b')
    expect(tokens).not.toContain('border-b')
  })

  // No fixed width survives an arbitrary plugin-authored title: the label column must shrink
  // and the label must wrap, not force the grid track wider.
  it('lets a long label wrap inside its column instead of widening it', async () => {
    mockVault({ schema: RICH, detail: DISABLED, settings: {} })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('Base URL')).toBeDefined() })
    const row = screen.getAllByTestId('field-row')[0]
    const labelCell = row?.firstElementChild
    expect(labelCell?.className.split(/\s+/) ?? []).toContain('min-w-0')
    const label = screen.getByText('Base URL')
    expect(label.className.split(/\s+/)).toContain('break-words')
  })

  // The only assertion that can fail I10: `text`, `secret`, `number` and `boolean` are the
  // same word in English whether they come from the JSON schema or the catalogue.
  it('names each field type in French, beside the French rank word', async () => {
    globalThis.localStorage?.setItem('mycelo.locale', 'fr')
    try {
      mockVault({ schema: RICH, detail: DISABLED, settings: {} })
      renderSettings()

      await waitFor(() => { expect(screen.getByLabelText('Base URL')).toBeDefined() })
      expect(screen.getByText('texte \u00b7 requis')).toBeDefined()
      expect(screen.getByText('secret \u00b7 requis')).toBeDefined()
      expect(screen.getByText('choix')).toBeDefined()
      expect(screen.getByText('oui/non')).toBeDefined()
      expect(screen.queryByText('enum')).toBeNull()
    } finally {
      globalThis.localStorage?.removeItem('mycelo.locale')
    }
  })

  it('heads a rejected save with the summary naming the plugin and how many fields failed', async () => {
    mockVault({
      settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' },
      putResult: {
        status: 400,
        body: {
          error: {
            message: 'refused',
            detail: [{ key: 'url', messages: ['must start with http://'] }],
          },
        },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Rejected by vault — nothing was saved')).toBeDefined()
    expect(screen.getByText(/1 of 2 fields failed validation on the server/)).toBeDefined()
  })

  it('words the rejection summary in French', async () => {
    globalThis.localStorage?.setItem('mycelo.locale', 'fr')
    try {
      mockVault({
        settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' },
        putResult: {
          status: 400,
          body: { error: { message: 'refused', detail: [{ key: 'url', messages: ['must start with http://'] }] } },
        },
      })
      renderSettings()

      await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
      fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

      expect(await screen.findByText(/1 champs sur 2 ont été refusés par le serveur\./)).toBeDefined()
    } finally {
      globalThis.localStorage?.removeItem('mycelo.locale')
    }
  })

  // The route throws before its transaction (routes/plugins.ts:247 vs :254), so a rejection
  // saves nothing. The banner said 'Saved, but rejected' (9.6A milestone, concern C).
  it('says nothing was saved when the plugin refuses the value', async () => {
    mockVault({
      settings: { url: 'http://x', token: '••••' },
      putResult: {
        status: 400,
        body: {
          error: {
            message: 'refused',
            detail: [{ key: 'url', messages: ['must start with http://'] }],
          },
        },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const title = await screen.findByText('Rejected by vault — nothing was saved')
    const banner = title.closest('[role="alert"]')
    expect(banner?.textContent).not.toContain('Saved')
    expect(banner?.textContent).toContain('Rejected')
  })

  // Discriminates a summary rendered whenever a save happened from one rendered on a refusal.
  // The acknowledgement is the anchor: asserting the negatives alone would pass before the click.
  it('acknowledges a successful save, and heads it with no rejection summary', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    expect(screen.queryByRole('status')).toBeNull()

    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect((await screen.findByRole('status')).textContent).toBe('Saved.')
    expect(screen.queryByText('Rejected by vault — nothing was saved')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // Task 3 (88bc838) made the PUT answer `unchanged` for a masked secret the mask guard
  // dropped; the plain 'Saved.' told the operator it wrote a credential it never touched.
  it('names the keys the server left as stored, instead of a plain saved message', async () => {
    mockVault({
      settings: { url: 'http://x', token: '••••' },
      putResult: { ok: true, unchanged: ['token'] },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect((await screen.findByRole('status')).textContent).toBe(
      'Saved, except token: a mask is not a value, so nothing was written for them.',
    )
  })

  // A join collapsed to unchanged[0] would still pass every test above: this is the plural case.
  it('names every key the server left as stored, not only the first', async () => {
    mockVault({
      settings: { url: 'http://x', token: '••••' },
      putResult: { ok: true, unchanged: ['token', 'url'] },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect((await screen.findByRole('status')).textContent).toBe(
      'Saved, except token, url: a mask is not a value, so nothing was written for them.',
    )
  })

  it('drops the acknowledgement as soon as the operator edits again', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('status')

    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://z' } })

    expect(screen.queryByRole('status')).toBeNull()
  })

  // A refused save must not read as one that landed.
  it('shows no acknowledgement when the server refuses the save', async () => {
    mockVault({
      settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' },
      putResult: {
        status: 400,
        body: {
          error: {
            message: 'refused',
            detail: [{ key: 'url', messages: ['must start with http://'] }],
          },
        },
      },
    })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await screen.findByText('Rejected by vault — nothing was saved')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('puts the form back to the fetched baseline when the operator discards', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    const url = await screen.findByLabelText<HTMLInputElement>('URL')
    fireEvent.change(url, { target: { value: 'http://y' } })
    expect(screen.getByLabelText<HTMLInputElement>('URL').value).toBe('http://y')

    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))

    await waitFor(() => { expect(screen.getByLabelText<HTMLInputElement>('URL').value).toBe('http://x') })
  })

  it('states the secret rule the API enforces', async () => {
    mockVault({ settings: { url: 'http://x', token: '\u2022\u2022\u2022\u2022' } })
    renderSettings()

    await waitFor(() => { expect(screen.getByLabelText('URL')).toBeDefined() })
    expect(screen.getByText('About secrets')).toBeDefined()
    expect(screen.getByText(/never returned by the API, and excluded from exports/)).toBeDefined()
  })
})

/**
 * `links` — the only shipped spore with an array field, and the one step 2 installs from the
 * official sporangium. No artboard draws an array and no other fixture has one, which is why
 * the vendor theme's own chrome shipped on this screen.
 */
const WITH_ARRAY: FormSchema = {
  available: true,
  secrets: [],
  schema: {
    type: 'object',
    properties: {
      services: {
        type: 'array',
        items: {
          type: 'object',
          required: ['label', 'url'],
          properties: {
            label: { type: 'string', title: 'Label' },
            url: { type: 'string', title: 'URL' },
            note: { type: 'string', title: 'Note' },
          },
        },
      },
    },
  },
}

const ONE_SERVICE = { services: [{ label: 'Plex', url: 'http://plex', note: '' }] }

describe('an array field on the generated form', () => {
  async function renderArray(): Promise<void> {
    mockVault({ schema: WITH_ARRAY, settings: ONE_SERVICE })
    renderSettings()
    await waitFor(() => { expect(screen.getByLabelText('Label')).toBeDefined() })
  }

  // Both vendor buttons sat outside the token set on a shipped screen: `⊕ Add Item` in the
  // theme's outline variant (a white border) and the remove control as a red-bordered trash.
  it('paints the add control in the token set, with words of its own', async () => {
    await renderArray()
    const add = screen.getByRole('button', { name: 'Add an entry' })

    expect(add.className).toContain('border-line')
    expect(screen.queryByRole('button', { name: /Add Item/i })).toBeNull()
  })

  it('paints the remove control in the token set too', async () => {
    await renderArray()
    const remove = screen.getByRole('button', { name: 'Remove this entry' })

    expect(remove.className).toContain('border-line')
    expect(remove.className).not.toContain('destructive')
  })

  // 2c's rule is one row per field: the label left, the mono meta right. The array's meta line
  // rendered above a separate plain `services` heading, splitting the row across two templates.
  it('gives the array one row, its label beside its own meta line', async () => {
    await renderArray()
    const row = screen.getByTestId('array-field-root_services')

    expect(within(row).getByText('services')).toBeDefined()
    expect(within(row).getByText('list')).toBeDefined()
  })

  // metaLine answered for top-level ids only, so every nested field had no meta line at all.
  it('gives each nested field the same meta line as a top-level one', async () => {
    await renderArray()
    const item = screen.getByTestId('array-item-0')

    expect(within(item).getAllByText('text · required')).toHaveLength(2)
    expect(within(item).getByText('text')).toBeDefined()
  })

  // RJSF titles an item `<name>-<index>`; the operator reads a numbered entry instead.
  it('numbers the item in its own words, not as RJSF’s services-1', async () => {
    await renderArray()

    expect(screen.queryByText('services-1')).toBeNull()
    expect(screen.getByText('Entry 1')).toBeDefined()
  })

  // The measured misplacement: the remove control was centred against the whole item block,
  // so it landed beside a random field rather than on the item's own header row.
  it('puts the remove control on the item’s header row, beside its number', async () => {
    await renderArray()
    const header = screen.getByTestId('array-item-header-0')

    expect(within(header).getByText('Entry 1')).toBeDefined()
    expect(within(header).getByRole('button', { name: 'Remove this entry' })).toBeDefined()
  })

  it('adds and removes an entry through its own controls', async () => {
    await renderArray()

    fireEvent.click(screen.getByRole('button', { name: 'Add an entry' }))
    await waitFor(() => { expect(screen.getByTestId('array-item-1')).toBeDefined() })

    fireEvent.click(within(screen.getByTestId('array-item-1')).getByRole('button', { name: 'Remove this entry' }))

    await waitFor(() => { expect(screen.queryByTestId('array-item-1')).toBeNull() })
    expect(screen.getByTestId('array-item-0')).toBeDefined()
  })
})
