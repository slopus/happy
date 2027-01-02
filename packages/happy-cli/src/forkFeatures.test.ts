/**
 * Keeps fork-features.json true. An upstream merge that takes upstream's side
 * of a file can delete fork code and its tests together, leaving every other
 * test green; this one fails when any of them disappears.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

interface Feature {
    id: string
    summary: string
    sources: Record<string, string[]>
    sentinels: Record<string, string[]>
    forkCheck: string[]
}

const root = resolve(__dirname, '..')
const read = (path: string) => (existsSync(resolve(root, path)) ? readFileSync(resolve(root, path), 'utf8') : '')
/** Without comments, so commented-out code does not count as present. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const { features } = JSON.parse(read('fork-features.json')) as { features: Feature[] }

describe('fork features', () => {
    it('still registers every feature', () => {
        // Listed here too, so an entry cannot vanish from the JSON alone.
        expect(features.map((feature) => feature.id)).toEqual(['model-list'])
    })

    describe.each(features)('$id', (feature) => {
        it('keeps its source code', () => {
            expect(Object.keys(feature.sources).length).toBeGreaterThan(0)
            const missing = Object.entries(feature.sources).flatMap(([path, markers]) => {
                expect(markers.length).toBeGreaterThan(0)
                return markers.filter((marker) => !code(path).includes(marker)).map((marker) => `${path}: ${marker}`)
            })
            expect(missing).toEqual([])
        })

        it('keeps its sentinel tests, none skipped', () => {
            expect(Object.keys(feature.sentinels).length).toBeGreaterThan(0)
            for (const [path, names] of Object.entries(feature.sentinels)) {
                expect(names.length).toBeGreaterThan(0)
                const source = code(path)
                // Only a plain it('name') runs; it.skip, it.todo, xit do not match.
                const missing = names.filter((name) => !["'", '"', '`'].some((quote) =>
                    new RegExp(`(^|\\s)(it|test)\\(${quote}${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${quote}`).test(source)))
                expect(missing, path).toEqual([])
                expect(source, path).not.toMatch(/\b(describe|it|test)\.(skip|todo|only|fails)\b|\bx(it|describe)\(/)
            }
        })

        it('keeps its checks of the built CLI', () => {
            const script = code('scripts/fork-check.mjs')
            expect(feature.forkCheck.length).toBeGreaterThan(0)
            expect(feature.forkCheck.filter((name) => !script.includes(`'${name}'`))).toEqual([])
        })
    })
})
