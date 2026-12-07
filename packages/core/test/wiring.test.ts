import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'

const ROOT = join(import.meta.dir, '..', '..', '..')

function rootPackageJson(): { scripts: Record<string, string> } {
  return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>
  }
}

describe('the ui package is wired into the gate', () => {
  // tsconfig.spec.json excludes packages/ui, so without this call nothing typechecks the SPA
  // and `bun run typecheck` passes by not looking (spec §2, point 1).
  it('the root typecheck script runs the ui package own typecheck', () => {
    expect(rootPackageJson().scripts['typecheck']).toContain('bun run --cwd packages/ui typecheck')
  })

  it('tsconfig.spec.json excludes the ui package, which its include would otherwise swallow', () => {
    const spec = JSON.parse(readFileSync(join(ROOT, 'tsconfig.spec.json'), 'utf8')) as {
      exclude?: string[]
    }
    expect(spec.exclude ?? []).toContain('packages/ui/**')
  })

  // The root solution must not reference packages/ui: `prelint: tsc -b` runs it before every
  // lint, so a broken UI reference would break the lint of everything (spec §2, point 3).
  it('the root solution does not reference the ui package', () => {
    const root = readFileSync(join(ROOT, 'tsconfig.json'), 'utf8')
    expect(root).not.toContain('packages/ui')
  })

  it('eslint has a block matching tsx, so the first component does not abort the lint', () => {
    expect(readFileSync(join(ROOT, 'eslint.config.js'), 'utf8')).toContain('packages/ui/**/*.{ts,tsx}')
  })

  // Deleting the build step leaves the suite green (whole-branch fix brief, item 4).
  it('the root ci script builds the ui package', () => {
    const scripts = rootPackageJson().scripts
    expect(scripts['build:ui']).toBe('bun run --cwd packages/ui build')
    expect(scripts['ci']).toContain('bun run build:ui')
  })

  it('the CI workflow builds the ui package', () => {
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
    expect(ci).toMatch(/^\s+build-script: build:ui$/m)
  })

  it('the vendored rjsf-shadcn CSS has no self-referential custom properties', () => {
    const css = readFileSync(join(ROOT, 'packages/ui/src/rjsf-shadcn.css'), 'utf8')
    expect(css).not.toMatch(/--font-(sans|serif|mono):var\(--font-\1\)/)
  })

  // The vendored file is a whole Tailwind build; imported after index.css, its utilities layer
  // re-declares .hidden/.fixed/.flex-col after our md: variants and wins every tie (plan defect 27).
  it('main.tsx imports the vendored rjsf-shadcn CSS before index.css', () => {
    const main = readFileSync(join(ROOT, 'packages/ui/src/main.tsx'), 'utf8')
    const vendored = main.indexOf("import './rjsf-shadcn.css'")
    const own = main.indexOf("import './index.css'")
    expect(vendored).toBeGreaterThan(-1)
    expect(own).toBeGreaterThan(-1)
    expect(vendored).toBeLessThan(own)
  })
})
