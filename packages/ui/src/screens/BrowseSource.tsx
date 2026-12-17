import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError } from '../api/client.ts'
import { readArray } from '../api/read.ts'
import { Breadcrumb } from '../components/Breadcrumb.tsx'
import { rowLink } from '../components/rowLink.ts'
import { EmptyState } from '../components/EmptyState.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { TONE_CLASSES } from '../components/tone.ts'
import { useT } from '../i18n.tsx'
import { pluginsByName } from '../plugins.ts'
import { isNewerStrain } from '../strains.ts'
import type { PluginDto, PluginGroups, SourceDto, SporeOffer } from '../api/types.ts'
import type { StringKey } from '../../locales/en.ts'

const PER_PAGE = 25

/**
 * Grouping the rows by kind is dropped: `SporeOffer` is `{name, strain}` and the kind lives
 * behind one `driver.detail()` call per spore — 61 requests for a set of headers (brief §7,
 * task 18 step 5).
 */
function OfferRow(
  { id, offer, here }: { id: string, offer: SporeOffer, here: PluginDto | null | undefined },
): React.JSX.Element {
  const t = useT()
  const navigate = useNavigate()
  // `undefined` is "the join answered and does not know this name"; `null` is "the join was
  // refused", which must say nothing rather than claim it is not installed.
  const note = here === null
    ? null
    : here === undefined
      ? { text: t('browse.notInstalled'), tone: 'idle' as const }
      : isNewerStrain(offer.strain, here.strain ?? '')
        ? { text: t('browse.update', { strain: here.strain ?? '' }), tone: 'ok' as const }
        : {
            text: t('browse.installedState', { state: t(`state.${here.state}` as StringKey).toLowerCase() }),
            tone: here.state === 'germinated' ? null : 'warn' as const,
          }

  const to = `/sources/${id}/spores/${offer.name}`

  return (
    // The grid lives on the inner div: a role on the <li> would erase its listitem role.
    <li data-testid={`offer-${offer.name}`}>
      <div
        {...rowLink(navigate, to)}
        className="grid cursor-pointer items-baseline gap-x-3 gap-y-1 p-3 md:grid-cols-[minmax(0,2fr)_6rem_minmax(0,2fr)]"
      >
        <Link to={to} onClick={(e) => { e.stopPropagation() }} className="truncate font-mono">{offer.name}</Link>
        <span className="font-mono text-meta-lg text-text/60">{offer.strain}</span>
        {note !== null && <span className={note.tone === null ? 'text-body' : `text-body ${TONE_CLASSES[note.tone].text}`}>{note.text}</span>}
      </div>
    </li>
  )
}

export function BrowseSource(): React.JSX.Element {
  const t = useT()
  const { id = '' } = useParams()
  const [source, setSource] = useState<SourceDto | null>(null)
  const [offers, setOffers] = useState<readonly SporeOffer[] | null>(null)
  const [groups, setGroups] = useState<PluginGroups | null>(null)
  const [sourceError, setSourceError] = useState(false)
  // A 404 means the source answered and holds nothing to browse — a `local` driver says so in
  // a sentence — so only anything else is an unreachable source, whose own words go beneath
  // the design's sentence rather than replacing it.
  const [offersError, setOffersError] = useState<{ unreachable: boolean, message?: string, detail?: string } | null>(null)
  const [term, setTerm] = useState('')
  const [shown, setShown] = useState(PER_PAGE)

  useEffect(() => {
    api.get<SourceDto>(`/api/sources/${id}`).then(
      (v) => { setSource(v); setSourceError(false) },
      () => { setSourceError(true) },
    )
    api.get<readonly SporeOffer[]>(`/api/sources/${id}/spores`).then(
      (v) => { setOffers(v); setOffersError(null) },
      (e: unknown) => {
        const message = e instanceof ApiError ? e.message : undefined
        const answered = e instanceof ApiError && e.status === 404
        const detail = e instanceof ApiError && typeof e.detail === 'string' ? e.detail : undefined
        setOffersError({
          unreachable: !answered,
          ...(message === undefined ? {} : { message }),
          ...(detail === undefined ? {} : { detail }),
        })
      },
    )
    api.get<PluginGroups>('/api/plugins').then((v) => { setGroups(v) }, () => { setGroups(null) })
  }, [id])

  const all = readArray<SporeOffer>(offers) ?? []
  const installed = pluginsByName(groups)
  const needle = term.trim().toLowerCase()
  const matched = needle === '' ? all : all.filter((o) => o.name.toLowerCase().includes(needle))
  const visible = matched.slice(0, shown)

  return (
    <div className="space-y-4">
      <Breadcrumb trail={[{ label: t('sources.title'), to: '/sources' }]} />
      <PageHeader
        // break-all over truncate: a filesystem path's distinguishing part is often its end.
        title={<span className="break-all font-mono">{source?.label ?? ''}</span>}
        subtitle={offers !== null ? t('sources.catalogue', { count: all.length }) : undefined}
        actions={offers !== null && all.length > 0 ? (
          <input
            type="search"
            value={term}
            aria-label={t('browse.search')}
            placeholder={t('browse.search')}
            onChange={(e) => { setTerm(e.target.value); setShown(PER_PAGE) }}
            className="w-full rounded-md border border-line bg-surface px-3 py-2 text-body md:w-70"
          />
        ) : undefined}
      />

      {/* Priority, not both: a missing source (a stale bookmark, deleted elsewhere) is a
          different fault than a live one that cannot be reached, and only one alert renders. */}
      {sourceError && <p role="alert" className={`text-body ${TONE_CLASSES.warn.text}`}>{t('error.generic')}</p>}
      {!sourceError && offersError !== null && (
        <div role="alert" className="space-y-1">
          <p className={`text-body ${TONE_CLASSES.warn.text}`}>
            {offersError.unreachable ? t('sources.unreachable') : offersError.message ?? t('error.generic')}
          </p>
          {offersError.unreachable && offersError.message !== undefined && (
            <p className="font-mono text-body text-text/70">{offersError.message}</p>
          )}
          {offersError.detail !== undefined && (
            <p className={`font-mono text-body ${TONE_CLASSES.warn.text}`}>{offersError.detail}</p>
          )}
        </div>
      )}

      {!sourceError && offersError === null && offers !== null && (
        matched.length === 0
          ? (
            <EmptyState
              title={needle === '' ? t('browse.empty') : t('browse.noMatch', { term: term.trim() })}
              body={needle === '' ? t('browse.emptyLead') : t('browse.noMatchLead')}
            />
          )
          : (
            <>
              <ul className="divide-y divide-line-soft rounded-lg border border-line">
                {visible.map((offer) => (
                  <OfferRow key={offer.name} id={id} offer={offer} here={installed === null ? null : installed.get(offer.name)} />
                ))}
              </ul>
              {matched.length > PER_PAGE && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-meta-lg text-text/60">
                    {t('paging.showing', { from: 1, to: visible.length, total: matched.length })}
                  </p>
                  {visible.length < matched.length && (
                    <button
                      type="button"
                      onClick={() => { setShown((n) => n + PER_PAGE) }}
                      className="rounded-md border border-line px-3 py-2 text-body"
                    >
                      {t('browse.loadMore', { count: PER_PAGE })}
                    </button>
                  )}
                </div>
              )}
            </>
          )
      )}
    </div>
  )
}
