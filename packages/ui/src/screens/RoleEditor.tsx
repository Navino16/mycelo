import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError } from '../api/client.ts'
import { readArray } from '../api/read.ts'
import { Breadcrumb } from '../components/Breadcrumb.tsx'
import { Checkbox } from '../components/Checkbox.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { TONE_CLASSES } from '../components/tone.ts'
import { coversPlugin, grants, wildcardsIn } from '../patterns.ts'
import { plural, useLocale, useT } from '../i18n.tsx'
import { flatPlugins } from '../plugins.ts'
import type {
  CommandDto, CommandGroups, ConfigDto, PluginGroups, RoleDto,
} from '../api/types.ts'

interface GroupProps {
  plugin: string
  description?: string
  commands: readonly CommandDto[]
  patterns: readonly string[]
  filter?: string
  onToggle: (qualified: string, granted: boolean) => void
  onSetPlugin?: (plugin: string, granted: boolean) => void
  readOnly?: boolean
}

function matchesFilter(command: CommandDto, needle: string): boolean {
  if (needle === '') return true
  return command.qualified.toLowerCase().includes(needle)
    || command.description.toLowerCase().includes(needle)
}

export function PluginGroup(
  {
    plugin, description, commands, patterns, filter = '', onToggle, onSetPlugin, readOnly = false,
  }: GroupProps,
): React.JSX.Element {
  const t = useT()
  // Collapsed by default (2g-role-editor-desktop.png), which only the `Filter {n} commands`
  // input makes safe: a group matching the filter opens by itself, so no checkbox is
  // unreachable without scrolling fourteen groups.
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLInputElement | null>(null)
  const coverage = coversPlugin(patterns, plugin)
  const granted = commands.filter((c) => grants(patterns, c.qualified)).length
  // Not `coverage === 'all'`: coversPlugin answers 'some' for any explicit pattern, which would
  // leave a fully ticked group indeterminate beside a green `n / n`.
  const full = commands.length > 0 && granted === commands.length
  const needle = filter.trim().toLowerCase()
  const shown = commands.filter((c) => matchesFilter(c, needle))
  const matched = needle !== '' && shown.length > 0

  // `indeterminate` is a DOM property with no React attribute, so partial coverage can only
  // be painted through the node itself.
  useEffect(() => {
    if (box.current !== null) box.current.indeterminate = !full && granted > 0
  }, [full, granted])

  if (patterns.includes('*')) {
    return (
      <section className="rounded-lg border border-line">
        <div className="flex items-baseline justify-between gap-3 p-3">
          <span className="min-w-0">
            <span className="font-mono">{plugin}</span>
            {description !== undefined && (
              <span className="ml-2 text-body text-text/60">{description}</span>
            )}
          </span>
          <span className="text-meta-lg text-text/50">{t('role.covered')}</span>
        </div>
      </section>
    )
  }

  return (
    <section className="rounded-lg border border-line">
      <div className="flex items-center gap-3 p-3">
        <Checkbox
          ref={box}
          aria-label={t('role.groupToggle', { plugin })}
          checked={full}
          disabled={readOnly || onSetPlugin === undefined}
          onChange={(e) => { onSetPlugin?.(plugin, e.target.checked) }}
        />
        <button
          type="button"
          aria-expanded={open || matched}
          onClick={() => { setOpen((o) => !o) }}
          className="grid flex-1 items-baseline gap-x-3 gap-y-0.5 text-left md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_5rem_1rem]"
        >
          <span className="truncate font-mono">{plugin}</span>
          <span className="truncate text-body text-text/60">{description ?? ''}</span>
          <span className="font-mono text-meta-lg text-text/60">
            {coverage === 'all' ? `${plugin}.*` : '—'}
          </span>
          <span className={`font-mono text-meta-lg ${full ? TONE_CLASSES.ok.text : 'text-text/60'}`}>
            {t('role.counter', { granted, total: commands.length })}
          </span>
          <span
            aria-hidden="true"
            className={`text-text/40 md:justify-self-end ${open || matched ? 'rotate-180' : ''}`}
          >
            {'⌄'}
          </span>
        </button>
      </div>

      {(open || matched) && coverage === 'all' && (
        <p className="border-t border-line-soft p-3 text-body text-text/70">{t('role.wildcard')}</p>
      )}

      {(open || matched) && coverage !== 'all' && (
        <ul className="divide-y divide-line-soft border-t border-line-soft">
          {shown.map((c) => (
            <li key={c.qualified} className="flex items-start gap-3 p-3">
              <Checkbox
                id={c.qualified}
                data-testid={c.qualified}
                disabled={readOnly}
                checked={grants(patterns, c.qualified)}
                onChange={(e) => { onToggle(c.qualified, e.target.checked) }}
              />
              <label htmlFor={c.qualified} className="min-w-0">
                <span className="font-mono">{c.command}</span>
                {c.command !== c.declared && (
                  <span className="ml-2 text-meta text-text/60">({c.declared})</span>
                )}
                <p className="text-body text-text/70">{c.description}</p>
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function isCommandGroups(value: unknown): value is CommandGroups {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describedPlugins(groups: PluginGroups): Readonly<Record<string, string>> {
  const map: Record<string, string> = {}
  for (const plugin of flatPlugins(groups)) {
    if (plugin.description !== undefined) map[plugin.name] = plugin.description
  }
  return map
}

export function RoleEditor(): React.JSX.Element {
  const t = useT()
  const { locale } = useLocale()
  const { name = '' } = useParams()
  const navigate = useNavigate()
  const [commands, setCommands] = useState<CommandGroups | null>(null)
  const [role, setRole] = useState<RoleDto | null>(null)
  const [defaultRole, setDefaultRole] = useState<string | undefined>(undefined)
  const [patterns, setPatterns] = useState<readonly string[]>([])
  const [saved, setSaved] = useState<readonly string[]>([])
  const [descriptions, setDescriptions] = useState<Readonly<Record<string, string>>>({})
  const [filter, setFilter] = useState('')
  const [pick, setPick] = useState('')
  const [error, setError] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)

  // allSettled, not all: a refused /api/commands costs the per-command editor, never the
  // role's own name, its holder count or the `*` alert.
  useEffect(() => {
    void Promise.allSettled([
      api.get<CommandGroups>('/api/commands'),
      api.get<RoleDto>(`/api/roles/${name}`),
    ]).then(([c, r]) => {
      setCommands(c.status === 'fulfilled' ? c.value : null)
      if (r.status !== 'fulfilled') { setError(true); return }
      setRole(r.value)
      const held = readArray<string>(r.value.patterns) ?? []
      setPatterns(held)
      setSaved(held)
      setError(false)
    })
  }, [name, locale])

  useEffect(() => {
    api.get<PluginGroups>('/api/plugins').then(
      (g) => { setDescriptions(describedPlugins(g)) },
      () => undefined,
    )
  }, [])

  // Silent on refusal, like the list's own fetch: the delete guard just stays conservative
  // (isDefault undefined-safe to false) rather than costing the whole editor.
  useEffect(() => {
    api.get<ConfigDto>('/api/config').then((c) => { setDefaultRole(c.defaultRole) }, () => undefined)
  }, [])

  function toggle(qualified: string, granted: boolean): void {
    setPatterns((prev) => (granted ? [...prev, qualified] : prev.filter((p) => p !== qualified)))
  }

  function setPlugin(plugin: string, granted: boolean): void {
    setPatterns((prev) => [
      ...prev.filter((p) => !p.startsWith(`${plugin}.`)),
      ...(granted ? [`${plugin}.*`] : []),
    ])
  }

  // Removing a wildcard clears the plugin to nothing rather than guessing which of its
  // commands the operator meant to keep; the operator re-ticks whichever ones they want.
  function removeWildcard(pattern: string): void {
    setPatterns((prev) => prev.filter((p) => p !== pattern))
  }

  function addWildcard(): void {
    if (pick === '') return
    setPlugin(pick, true)
    setPick('')
  }

  async function save(): Promise<void> {
    setSaveError(null)
    try {
      await api.send('PUT', `/api/roles/${name}/commands`, { patterns })
      setSaved(patterns)
      setAcknowledged(true)
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : t('error.generic'))
    }
  }

  async function remove(): Promise<void> {
    setDeleteError(null)
    try {
      await api.send('DELETE', `/api/roles/${name}`)
      void navigate('/roles')
    } catch (e) {
      setDeleteError(e instanceof ApiError ? e.message : t('error.generic'))
    }
  }

  // Derived rather than cleared in each of the four mutators (ruling 21 concern 2): a mutator
  // added later would otherwise leave 'Saved.' standing over an edited form.
  const dirty = patterns.length !== saved.length || patterns.some((p) => !saved.includes(p))

  const groups = isCommandGroups(commands) ? Object.entries(commands) : []
  const wildcards = wildcardsIn(patterns)
  const holdsAll = patterns.includes('*')
  const isDefault = role !== null && role.name === defaultRole

  let total = 0
  let granted = 0
  for (const [, cmds] of groups) {
    const list = readArray<CommandDto>(cmds) ?? []
    total += list.length
    granted += list.filter((c) => grants(patterns, c.qualified)).length
  }

  // One call, two attributes: the aria-label and the placeholder are the same sentence.
  const filterLabel = plural(t, 'role.filter', total, { count: total })

  const crit = TONE_CLASSES.crit
  const ok = TONE_CLASSES.ok
  const warn = TONE_CLASSES.warn

  return (
    <div className="space-y-4">
      <Breadcrumb trail={[{ label: t('roles.title'), to: '/roles' }]} />
      <PageHeader
        title={<span className="font-mono">{name}</span>}
        beside={role === null ? undefined : (
          <span className="text-meta-lg text-text/60">
            {plural(t, 'role.holders', role.holders, { count: role.holders })}
          </span>
        )}
        actions={role === null ? undefined : (
          <div className="flex flex-wrap items-center gap-2">
            {/* Withheld while /api/commands is unknown: `0 / 0` is a count nobody confirmed. */}
            {commands !== null && (
              // Holding '*' warns rather than reassures: the counter must not read as ok
              // beside the wildcard alert it sits above.
              <span className={`font-mono text-title ${holdsAll ? warn.text : ok.text}`}>
                {holdsAll
                  ? t('roles.commandsAll', { total })
                  : t('role.counter', { granted, total })}
              </span>
            )}
            {!role.builtin && (
              <>
                <button
                  type="button"
                  onClick={() => { void save() }}
                  className="rounded-md bg-accent px-3 py-2 font-medium text-accent-ink"
                >
                  {t('role.save')}
                </button>
                <button
                  type="button"
                  onClick={() => { setPatterns(saved); setSaveError(null); setAcknowledged(false) }}
                  className="rounded-md border border-line px-3 py-2 text-body"
                >
                  {t('role.cancel')}
                </button>
              </>
            )}
            {/* Carried from the list (2f-R1): a builtin or default role stays undeletable
                wherever the button lives. */}
            {!role.builtin && !isDefault && (
              <button
                type="button"
                onClick={() => { void remove() }}
                className="rounded-md border border-line px-3 py-2 text-body text-text/70"
              >
                {t('action.delete')}
              </button>
            )}
          </div>
        )}
      />

      {error && <p role="alert" className={`text-body ${warn.text}`}>{t('error.generic')}</p>}
      {deleteError !== null && <p role="alert" className={`text-body ${crit.text}`}>{deleteError}</p>}
      {acknowledged && !dirty && <p role="status" className="text-body">{t('role.saved')}</p>}

      {role !== null && (
        <>
          {role.builtin && <p className="text-body text-text/70">{t('role.builtinReadOnly')}</p>}

          {holdsAll
            ? (
                <section className={`space-y-3 rounded-xl border p-4 ${warn.border} ${warn.bg}`}>
                  <h2 className={`text-title font-semibold ${warn.text}`}>{t('role.holdsAll')}</h2>
                  <p className="max-w-2xl text-body">{t('role.holdsAllLead')}</p>
                  {!role.builtin && (
                    <button
                      type="button"
                      onClick={() => { removeWildcard('*') }}
                      className="rounded-md border border-line bg-surface px-3 py-2 text-body font-medium"
                    >
                      {t('role.removeStar')}
                    </button>
                  )}
                </section>
              )
            : commands !== null && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="search"
                      value={filter}
                      aria-label={filterLabel}
                      placeholder={filterLabel}
                      onChange={(e) => { setFilter(e.target.value) }}
                      className="w-full rounded-md border border-line bg-surface px-3 py-2 text-body md:w-70"
                    />
                    <span className="text-meta-lg text-text/60">{t('role.wildcardsHeld')}</span>
                    {wildcards.map((w) => (
                      <span
                        key={w}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-meta-lg ${ok.bg} ${ok.text}`}
                      >
                        {w}
                        {!role.builtin && (
                          <button
                            type="button"
                            aria-label={t('role.removeWildcard', { pattern: w })}
                            onClick={() => { removeWildcard(w) }}
                          >
                            {'×'}
                          </button>
                        )}
                      </span>
                    ))}
                    {!role.builtin && (
                      <>
                        <select
                          value={pick}
                          aria-label={t('role.wildcardPlugin')}
                          onChange={(e) => { setPick(e.target.value) }}
                          className="rounded-md border border-line bg-surface px-2 py-1 font-mono text-meta-lg"
                        >
                          <option value="">{'—'}</option>
                          {/* The term each choice adds, not the bare plugin name: a plugin
                              already covered has nothing to add and is not offered. */}
                          {groups
                            .filter(([plugin]) => coversPlugin(patterns, plugin) !== 'all')
                            .map(([plugin]) => (
                              <option key={plugin} value={plugin}>{`${plugin}.*`}</option>
                            ))}
                        </select>
                        <button
                          type="button"
                          onClick={addWildcard}
                          className="rounded-full border border-line px-3 py-1 text-meta-lg"
                        >
                          {t('role.addWildcard')}
                        </button>
                      </>
                    )}
                  </div>
                  <p className="text-meta-lg text-text/60">{t('role.wildcardLead')}</p>
                </div>
              )}

          <div className="space-y-2">
            {groups.map(([plugin, cmds]) => (
              <PluginGroup
                key={plugin}
                plugin={plugin}
                {...(descriptions[plugin] === undefined ? {} : { description: descriptions[plugin] })}
                commands={readArray<CommandDto>(cmds) ?? []}
                patterns={patterns}
                filter={filter}
                onToggle={toggle}
                {...(role.builtin ? {} : { onSetPlugin: setPlugin })}
                readOnly={role.builtin}
              />
            ))}
          </div>

          {saveError !== null && <p role="alert" className={`text-body ${crit.text}`}>{saveError}</p>}
        </>
      )}
    </div>
  )
}
