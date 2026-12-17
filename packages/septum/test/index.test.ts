import { expect, test } from 'bun:test'
import { septumCompat } from '../src/index.js'
import type { SeptumCompat } from '../src/index.js'

// index.ts is the package's only public surface; every other test imports from the module itself.
test('septumCompat and its type are reachable from the package barrel', () => {
  const result: SeptumCompat = septumCompat('^1.0', '1.0.0')
  expect(result).toEqual({ ok: true })
})
