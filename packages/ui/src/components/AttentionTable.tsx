import { Link, useNavigate } from 'react-router'
import { useT } from '../i18n.tsx'
import { kindLabel } from '../kinds.ts'
import { Dot } from './Dot.tsx'
import { rowLink } from './rowLink.ts'
import { EmptyState } from './EmptyState.tsx'
import { TONE_CLASSES } from './tone.ts'
import type { SporeKind } from '../api/types.ts'
import type { StringKey } from '../../locales/en.ts'

export interface AttentionRow {
  name: string
  kind?: SporeKind
  /** 'dormant' for a plugin, 'unreachable'/'degraded' for a rhiza. */
  state: 'dormant' | 'degraded' | 'unreachable'
  reason: string
  action?: { to: string, label: string }
}

const LABEL: Record<AttentionRow['state'], StringKey> = {
  dormant: 'state.dormant',
  degraded: 'health.pill.degraded',
  unreachable: 'state.unreachable',
}

// R1: crit is the mute bot's alone, so every row here — dormant plugin or silent system — is amber.
const COLUMNS = 'md:grid md:grid-cols-[minmax(0,1fr)_7rem_minmax(0,2fr)_9rem] md:items-center md:gap-4'

function StateWord({ state, className = '' }: { state: AttentionRow['state'], className?: string }): React.JSX.Element {
  const t = useT()
  const { text, bg } = TONE_CLASSES.warn
  return (
    <span
      data-tone="warn"
      className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-0.5 text-meta font-medium ${text} ${bg} ${className}`}
    >
      <Dot tone="warn" />
      {t(LABEL[state])}
    </span>
  )
}

/** 1a's `Needs attention` table: one row per dormant plugin and per connected system that is down. */
export function AttentionTable({ rows }: { rows: readonly AttentionRow[] }): React.JSX.Element {
  const t = useT()
  const navigate = useNavigate()
  // Never the bordered card and its column headers over nothing: §1.7 ships one empty state,
  // a headline and a paragraph, and a headed empty container is not it.
  if (rows.length === 0) {
    return <EmptyState title={t('attention.emptyTitle')} body={t('attention.empty')} />
  }
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      <div
        className={`hidden border-b border-line px-4 py-2 text-meta uppercase tracking-wide text-text/60 ${COLUMNS}`}
      >
        <span>{t('attention.name')}</span>
        <span>{t('attention.state')}</span>
        <span>{t('attention.reason')}</span>
        <span />
      </div>
      <ul className="divide-y divide-line">
        {rows.map((row) => {
          const to = `/plugins/${row.name}`
          return (
            // The grid lives on the inner div: a role on the <li> would erase its listitem role.
            <li key={`${row.state}:${row.name}`} data-testid={`attention-${row.name}`}>
              <div
                {...rowLink(navigate, to)}
                className={`relative grid cursor-pointer gap-2 px-4 py-3 pr-9 md:pr-4 ${COLUMNS}`}
              >
                <div className="min-w-0">
                  <Link to={to} onClick={(e) => { e.stopPropagation() }} className="font-mono text-body">
                    {row.name}
                  </Link>
                  {row.kind !== undefined && (
                    <p data-testid="attention-kind" className="hidden text-meta text-text/60 md:block">
                      {kindLabel(t, row.kind)}
                    </p>
                  )}
                </div>
                <StateWord state={row.state} className="order-2 md:order-none" />
                {/* Row 29: the artboard reads name / reason / state on a phone; `order-*` flips the
                    visual sequence without moving the desktop grid's explicit column assignment. */}
                <p className="order-1 text-body text-text/70 md:order-none">{row.reason}</p>
                {row.action === undefined
                  ? <span className="order-3 md:order-none" />
                  : (
                      <Link
                        to={row.action.to}
                        onClick={(e) => { e.stopPropagation() }}
                        className="order-3 w-fit rounded-md border border-line px-3 py-1.5 text-meta-lg md:order-none"
                      >
                        {row.action.label}
                      </Link>
                    )}
                <span
                  data-testid="attention-chevron"
                  aria-hidden="true"
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-text/40 md:hidden"
                >
                  ›
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
