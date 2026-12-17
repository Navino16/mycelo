import type { KeyboardEvent } from 'react'
import type { NavigateFunction } from 'react-router'

/**
 * Props that make a whole list row navigate, shaped like Graph.tsx's node mark. Inner links
 * and buttons stop their own click propagation; the key handler ignores keys pressed on them,
 * since Enter on an inner Link already activates it natively.
 */
export function rowLink(navigate: NavigateFunction, to: string) {
  return {
    role: 'link',
    tabIndex: 0,
    onClick: () => { void navigate(to) },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
      e.preventDefault()
      void navigate(to)
    },
  } as const
}
