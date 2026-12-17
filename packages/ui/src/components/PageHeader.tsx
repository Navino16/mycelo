import { useChrome } from '../chrome.tsx'
import { HealthPill } from '../shell/HealthPill.tsx'
import { LanguageSwitch } from '../shell/LanguageSwitch.tsx'
import { ThemeToggle } from '../shell/ThemeToggle.tsx'

/**
 * `actions` may hold stateful content (Overview's `Search`), so it renders once and is
 * repositioned per breakpoint with `order`/`w-full`, rather than duplicated into two blocks.
 * `beside` qualifies the title (a badge, a count) and stays outside the `<h1>`'s accessible name.
 */
export function PageHeader(
  { title, beside, subtitle, actions }: {
    title: React.ReactNode
    beside?: React.ReactNode
    subtitle?: React.ReactNode
    actions?: React.ReactNode
  },
): React.JSX.Element {
  const { counts } = useChrome()

  return (
    // Below md, baseline keeps the pill on the h1's line when `beside` wraps under it.
    <header className="flex flex-wrap items-center gap-3 max-md:items-baseline">
      {/* flex-1 below md keeps the pill on the title's row however long the title is; min-w-0
          lets a long unbroken title (BrowseSource's path) wrap rather than overflow (row 14). */}
      <div
        data-testid="pageheader-title"
        className="order-1 flex min-w-0 flex-1 flex-wrap items-baseline gap-3 md:flex-initial"
      >
        <h1 className="min-w-0 text-page font-semibold">{title}</h1>
        {beside}
      </div>

      {actions !== undefined && (
        <div
          data-testid="pageheader-actions"
          className="order-5 flex w-full items-center md:order-2 md:w-auto md:flex-1 md:justify-end max-md:has-[>.hidden:only-child]:hidden"
        >
          {actions}
        </div>
      )}

      <div data-testid="pageheader-pill" className="order-2 ml-auto md:order-3">
        <HealthPill plugins={counts?.plugins} />
      </div>

      <div
        data-testid="pageheader-mobile-controls"
        className="order-3 flex w-full items-center justify-end gap-2 md:hidden"
      >
        <LanguageSwitch />
        <ThemeToggle />
      </div>

      {/* No width gate: a caller whose subtitle duplicates something the sidebar foot already
          shows (Overview's uptime) gates it itself; these `has-` tokens, and the actions slot's,
          drop a row whose only child is hidden at that width, or its flex gap would remain. */}
      {subtitle !== undefined && (
        <p className="order-4 w-full text-body text-text/70 md:has-[>[class~='md:hidden']:only-child]:hidden">{subtitle}</p>
      )}
    </header>
  )
}
