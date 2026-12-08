import { describe, it, expect } from 'vitest'
import fc from "fast-check";
import type { ExerciseTemplate, Mode } from '../src/content/types'
import { keyboardPassage } from '../src/lib/keyboardPassage'
import { isMultilinePassage, isScreenReaderSafePassage, tagMatches, weaknessForTag } from '../src/lib/passageShape'
import { competitiveMinLength, repeatPassage } from '../src/lib/repeatPassage'
import { computeErrorHotspots, updateSkillModelFromRun } from '../src/lib/skillModel'
import {
  loadPersonalBests,
  loadRuns,
  loadSkillModel,
  sanitizePreferences,
  type Preferences,
} from '../src/lib/storage'
import {
  STUDY_NAME_MAX,
  STUDY_PARAGRAPH_MAX,
  STUDY_READER_MAX,
  STUDY_SOURCE_MAX,
  chunkStudyText,
  shuffleStudyDeck,
  studyLibraryFromUnknown,
  studySourceFromText,
} from '../src/lib/studyLibrary'
import { renderTemplateExercise } from '../src/lib/templateRender'
import { clamp, computeStats, formatMs } from '../src/lib/typing'
import { acceptTypingEdit, addedSpan, graphemesOf } from '../src/lib/typingEdit'
import { computeLiveMetrics } from '../src/lib/typingMetrics'

const FOLDABLE_CHARS = ['\u2018', '\u2019', '\u201c', '\u201d', '\u2013', '\u2014', '\u2011', '\u00a0', '\u2026']

describe('property-based fuzz suite', () => {
  it('keyboardPassage is idempotent and removes all non-keyboard punctuation', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 500 }), (text) => {
        const once = keyboardPassage(text)
        const twice = keyboardPassage(once)
        expect(twice).toBe(once)
        for (const ch of FOLDABLE_CHARS) {
          expect(once).not.toContain(ch)
        }
      }),
    )
  })

  it('graphemesOf round-trips arbitrary unicode strings and acceptTypingEdit handles edits/deletes', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (text) => {
        const graphemes = graphemesOf(text)
        expect(graphemes.join('')).toBe(text)
        expect(acceptTypingEdit(text, text)).toBe(true)
        expect(acceptTypingEdit(text, '')).toBe(true)
      }),
    )

    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }),
        fc.nat({ max: 60 }),
        fc.nat({ max: 60 }),
        (prev, a, b) => {
          const g = graphemesOf(prev)
          const idxA = a % (g.length + 1)
          const idxB = b % (g.length + 1)
          const start = Math.min(idxA, idxB)
          const end = Math.max(idxA, idxB)
          const deleted = [...g.slice(0, start), ...g.slice(end)].join('')
          expect(acceptTypingEdit(prev, deleted)).toBe(true)
        },
      ),
    )

    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'b', 'c', '1', ' '), { maxLength: 40 }).map((xs) => xs.join('')),
        fc.constantFrom('x', 'y', 'z'),
        fc.nat({ max: 40 }),
        (prev, ch, pos) => {
          const idx = pos % (prev.length + 1)
          const next = prev.slice(0, idx) + ch + prev.slice(idx)
          expect(acceptTypingEdit(prev, next)).toBe(true)
        },
      ),
    )

    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }),
        fc.string({ maxLength: 60 }),
        (prev, next) => {
          const span = addedSpan(prev, next)
          expect(span.index).toBeGreaterThanOrEqual(0)
          expect(span.index).toBeLessThanOrEqual(next.length)
          expect(acceptTypingEdit(prev, next)).toBe(graphemesOf(span.text).length <= 1)
        },
      ),
    )
  })

  it('typing stats, formatMs, and live metrics remain bounded and well-formed', () => {
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: 0, max: 1_000_000_000 }), { nil: null }),
        fc.integer({ min: 0, max: 1_000_000_000 }),
        fc.integer({ min: 0, max: 50_000 }),
        fc.integer({ min: 0, max: 50_000 }),
        (startedAtMs, nowMs, correctChars, incorrectChars) => {
          const stats = computeStats({ startedAtMs, nowMs, correctChars, incorrectChars })
          expect(stats.elapsedMs).toBeGreaterThanOrEqual(0)
          expect(stats.accuracy).toBeGreaterThanOrEqual(0)
          expect(stats.accuracy).toBeLessThanOrEqual(1)
          expect(stats.wpm).toBeGreaterThanOrEqual(0)
          expect(Number.isFinite(stats.wpm)).toBe(true)
          expect(clamp(stats.accuracy, 0, 1)).toBe(stats.accuracy)
        },
      ),
    )

    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: -1_000_000, max: 1_000_000_000_000 }),
          fc.constant(Number.NaN),
          fc.constant(Number.POSITIVE_INFINITY),
          fc.constant(Number.NEGATIVE_INFINITY),
        ),
        (ms) => {
          expect(formatMs(ms)).toMatch(/^\d+:\d{2}$/)
        },
      ),
    )

    fc.assert(
      fc.property(
        fc.string({ maxLength: 200 }),
        fc.string({ maxLength: 200 }),
        fc.integer({ min: 0, max: 3_600_000 }),
        (target, typed, elapsedMs) => {
          const live = computeLiveMetrics({ target, typed, elapsedMs })
          expect(live.correctChars + live.incorrectChars).toBe(typed.length)
          expect(live.errors).toBe(live.incorrectChars)
          expect(live.accuracy).toBeGreaterThanOrEqual(0)
          expect(live.accuracy).toBeLessThanOrEqual(1)
          expect(Number.isFinite(live.wpm)).toBe(true)
          expect(live.wpm).toBeGreaterThanOrEqual(0)
        },
      ),
    )
  })

  it('repeatPassage and competitiveMinLength preserve length and newline invariants', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 200 }),
        fc.oneof(
          fc.integer({ min: -10, max: 2000 }),
          fc.constant(Number.POSITIVE_INFINITY),
          fc.constant(Number.NaN),
        ),
        (base, minLen) => {
          const out = repeatPassage(base, minLen)
          if (base.length === 0 || !Number.isFinite(minLen)) {
            expect(out).toBe(base)
          } else {
            expect(out.length).toBeGreaterThanOrEqual(Math.max(base.length, minLen))
            if (!base.includes('\n')) {
              expect(out).not.toContain('\n')
            }
          }
        },
      ),
    )

    fc.assert(
      fc.property(fc.option(fc.integer({ min: 0, max: 300_000 }), { nil: undefined }), (dur) => {
        const minLen = competitiveMinLength(dur)
        expect(minLen === 4000 || minLen === 1800).toBe(true)
      }),
    )
  })

  it('renderTemplateExercise never leaks unresolved {slot} tokens and is deterministic', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'b', 'c', 'constructor', 'toString', '__proto__', 'missing'), {
          minLength: 1,
          maxLength: 8,
        }),
        fc.dictionary(
          fc.constantFrom('a', 'b', 'c', 'missing'),
          fc.array(fc.string({ maxLength: 24 }), { maxLength: 6 }),
        ),
        fc.string({ maxLength: 32 }),
        (slotNames, slots, seed) => {
          const template = slotNames.map((name) => `{${name}}`).join(' ')
          const ex: ExerciseTemplate = {
            id: 'fuzz-template',
            mode: 'focus',
            pack: 'fuzz',
            title: 'Fuzz template',
            difficulty: 1,
            estimated_seconds: 30,
            tags: [],
            type: 'template',
            template,
            slots,
          }
          const first = renderTemplateExercise(ex, { seed })
          const second = renderTemplateExercise(ex, { seed })
          expect(first).toBe(second)
          expect(first).not.toMatch(/\{[a-zA-Z0-9_]+\}/)
        },
      ),
    )
  })

  it('studyLibrary chunking, source parsing, unknown hydration, and shuffling uphold bounds', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 2500 }), fc.boolean(), (text, screenReader) => {
        const limit = screenReader ? STUDY_READER_MAX : STUDY_PARAGRAPH_MAX
        const chunks = chunkStudyText(text, screenReader)
        for (const chunk of chunks) {
          expect(chunk.length).toBeGreaterThan(0)
          expect(chunk.length).toBeLessThanOrEqual(limit)
          expect(chunk).not.toContain('\n')
          expect(chunk).toBe(chunk.trim())
        }
      }),
    )

    fc.assert(
      fc.property(
        fc.string({ maxLength: 150 }),
        fc.string({ maxLength: 300 }),
        fc.string({ maxLength: 40 }),
        fc.double({ noDefaultInfinity: false, noNaN: false }),
        (name, text, id, addedAt) => {
          const res = studySourceFromText(name, text, id, addedAt)
          if ('error' in res) {
            expect(typeof res.error).toBe('string')
          } else {
            expect(res.name.length).toBeLessThanOrEqual(STUDY_NAME_MAX)
            expect(res.text).not.toContain('\0')
            expect(Number.isFinite(res.addedAt)).toBe(true)
          }
        },
      ),
    )

    fc.assert(
      fc.property(fc.anything(), (raw) => {
        const lib = studyLibraryFromUnknown(raw)
        expect(lib.sources.length).toBeLessThanOrEqual(STUDY_SOURCE_MAX)
        expect(lib.order === 'in_order' || lib.order === 'random').toBe(true)
        const ids = new Set(lib.sources.map((s) => s.id))
        expect(ids.size).toBe(lib.sources.length)
        if (lib.activeId != null) {
          expect(ids.has(lib.activeId)).toBe(true)
        }
      }),
    )

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 64 }),
        fc.array(fc.double({ noDefaultInfinity: false, noNaN: false }), { minLength: 1, maxLength: 64 }),
        (length, rolls) => {
          let i = 0
          const deck = shuffleStudyDeck(length, () => rolls[i++ % rolls.length] ?? 0)
          expect(deck).toHaveLength(length)
          expect(new Set(deck).size).toBe(length)
          for (const v of deck) {
            expect(Number.isInteger(v)).toBe(true)
            expect(v).toBeGreaterThanOrEqual(0)
            expect(v).toBeLessThan(length)
          }
        },
      ),
    )
  })

  it('sanitizePreferences is idempotent and enforces all ranges and accessibility locks', () => {
    fc.assert(
      fc.property(
        fc.record(
          {
            soundEnabled: fc.anything(),
            volume: fc.anything(),
            keyboardVoice: fc.anything(),
            bellOnCompletion: fc.anything(),
            ambientEnabled: fc.anything(),
            ambientCategory: fc.anything(),
            ambientVolume: fc.anything(),
            ambientPauseOnTyping: fc.anything(),
            fontScale: fc.anything(),
            screenReaderMode: fc.anything(),
            reducedMotion: fc.anything(),
            showLiveWpm: fc.anything(),
            focusMinimalHud: fc.anything(),
            competitiveSprintDurationMs: fc.anything(),
            competitiveGhostEnabled: fc.anything(),
          },
          { withDeletedKeys: true },
        ),
        (raw) => {
          const clean = sanitizePreferences(raw as Partial<Preferences>)
          expect(sanitizePreferences(clean)).toEqual(clean)
          expect(Number.isFinite(clean.volume)).toBe(true)
          expect(clean.volume).toBeGreaterThanOrEqual(0)
          expect(clean.volume).toBeLessThanOrEqual(1)
          expect(Number.isFinite(clean.ambientVolume)).toBe(true)
          expect(clean.ambientVolume).toBeGreaterThanOrEqual(0)
          expect(clean.ambientVolume).toBeLessThanOrEqual(1)
          expect([0.9, 1, 1.1]).toContain(clean.fontScale)
          expect([30_000, 60_000, 120_000]).toContain(clean.competitiveSprintDurationMs)
          if (clean.screenReaderMode) {
            expect(clean.ambientEnabled).toBe(false)
          }
        },
      ),
      { numRuns: 300 },
    )

    // Regression: objects without primitive coercion or Symbols must not throw in Number()
    const nonCoercible = sanitizePreferences({
      volume: Symbol('bad') as unknown as number,
      ambientVolume: [{ toString: 0 }] as unknown as number,
    })
    expect(nonCoercible.volume).toBe(0.5)
    expect(nonCoercible.ambientVolume).toBe(0.5)
  })

  it('passageShape, skillModel, and storage loaders resist prototype keys and malformed values', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ maxLength: 24 }), { maxLength: 8 }),
        fc.oneof(fc.string({ maxLength: 24 }), fc.constantFrom('__proto__', 'constructor', 'toString', 'valueOf')),
        (packTags, skillTag) => {
          expect(typeof tagMatches(packTags, skillTag)).toBe('boolean')
          expect(weaknessForTag(undefined, skillTag)).toBe(0)
          const score = weaknessForTag({ punctuation: 0.4, multiline: 0.6 }, skillTag)
          expect(Number.isFinite(score)).toBe(true)
          expect(score).toBeGreaterThanOrEqual(0)
        },
      ),
    )

    fc.assert(
      fc.property(
        fc.string({ maxLength: 200 }),
        fc.string({ maxLength: 200 }),
        fc.array(fc.constantFrom('__proto__', 'constructor', 'toString', 'punctuation', 'dashes', 'numbers'), {
          maxLength: 6,
        }),
        fc.constantFrom<Mode>('focus', 'real_life', 'competitive'),
        fc.double({ noDefaultInfinity: false, noNaN: false }),
        fc.double({ noDefaultInfinity: false, noNaN: false }),
        fc.double({ noDefaultInfinity: false, noNaN: false }),
        (targetText, typedText, tagsHit, mode, wpm, accuracy, backspaces) => {
          const prev = loadSkillModel()
          const next = updateSkillModelFromRun({
            prev,
            run: {
              exercise_id: 'fuzz-ex',
              timestamp: 1_700_000_000,
              mode,
              wpm,
              accuracy,
              errors: 1,
              backspaces,
              duration_ms: 1000,
              tags_hit: tagsHit,
            },
            exercise: {
              id: 'fuzz-ex',
              mode,
              pack: 'fuzz',
              title: 'Fuzz',
              difficulty: 2,
              estimated_seconds: 30,
              tags: [],
              text: targetText,
            },
            targetText,
            typedText,
            mistakes: computeErrorHotspots({ target: targetText, typed: typedText }),
          })
          expect(Number.isFinite(next.ema.wpm)).toBe(true)
          expect(Number.isFinite(next.ema.accuracy)).toBe(true)
          expect(Number.isFinite(next.ema.backspace_rate)).toBe(true)
          expect(Object.hasOwn(next.weakness_by_tag, 'toString')).toBe(false)
          expect(Object.hasOwn(next.weakness_by_tag, 'constructor')).toBe(false)
          expect(Object.hasOwn(next.weakness_by_tag, '__proto__')).toBe(false)
          expect(isMultilinePassage({ text: targetText })).toBe(targetText.includes('\n'))
          expect(typeof isScreenReaderSafePassage({ text: targetText, estimated_seconds: 30 })).toBe('boolean')
        },
      ),
    )

    if (typeof localStorage !== 'undefined') {
      const protoPayload =
        '{"byKey":{"__proto__":{"exercise_id":"x","wpm":99,"accuracy":1,"timestamp":1},"constructor":{"exercise_id":"x","wpm":99,"accuracy":1,"timestamp":1},"prototype":{"exercise_id":"x","wpm":99,"accuracy":1,"timestamp":1},"ex|0":{"exercise_id":"ex","wpm":72,"accuracy":0.98,"timestamp":10}}}'
      localStorage.setItem('lkt_pbs_v1', protoPayload)
      const pbs = loadPersonalBests()
      expect(Object.getPrototypeOf(pbs.byKey)).toBe(Object.prototype)
      expect(pbs.byKey['ex|0']?.wpm).toBe(72)
      expect(Object.hasOwn(pbs.byKey, 'constructor')).toBe(false)
      expect(Object.hasOwn(pbs.byKey, 'prototype')).toBe(false)

      localStorage.setItem(
        'lkt_skill_v1',
        '{"version":2,"errors_by_class":{"__proto__":1,"constructor":2,"prototype":3,"letters":4},"weakness_by_tag":{"__proto__":0.1,"constructor":0.2,"prototype":0.3,"punctuation":0.4}}',
      )
      const healedSkill = loadSkillModel()
      expect(healedSkill.errors_by_class.letters).toBe(4)
      expect(Object.hasOwn(healedSkill.errors_by_class, 'constructor')).toBe(false)
      expect(Object.hasOwn(healedSkill.weakness_by_tag, 'prototype')).toBe(false)

      localStorage.setItem('lkt_runs_v1', '{not-json')
      expect(loadRuns()).toEqual([])
      localStorage.clear()
    }
  })
})
