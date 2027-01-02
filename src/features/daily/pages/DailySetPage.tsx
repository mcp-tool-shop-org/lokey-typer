import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { findExercise } from '@content'
import type { Exercise } from '@content'
import {
  dailyResumeIndex,
  generateDailySet,
  getOrCreateUserId,
  isTemplateExercise,
  keyboardPassage,
  loadDailyProgress,
  localDateKey,
  loadRuns,
  loadSkillModel,
  renderTemplateExercise,
  saveDailyProgress,
  type DailyItemResult,
  type DailyProgress,
  type DailySessionType,
  type DailySet,
  type DailySetItemKind,
} from '@lib'
import { usePreferences } from '@app'
import { Icon, type IconName } from '@app/components/Icon'
import { useDocumentTitle } from '@app/useDocumentTitle'
import { TypingSession } from '@features/typing'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function kindLabel(kind: DailySetItemKind) {
  if (kind === 'confidence') return 'Confidence win'
  if (kind === 'targeted') return 'Targeted practice'
  if (kind === 'challenge') return 'Challenge'
  if (kind === 'real_life') return 'Real-life scenario'
  return 'Mix'
}

function kindIcon(kind: DailySetItemKind): IconName {
  if (kind === 'confidence') return 'kind-confidence'
  if (kind === 'targeted') return 'kind-targeted'
  if (kind === 'challenge') return 'kind-challenge'
  if (kind === 'real_life') return 'kind-real-life'
  return 'kind-mix'
}

function sessionLabel(type: DailySessionType) {
  if (type === 'reset') return 'Short set'
  if (type === 'deep') return 'Long set'
  return 'Standard set'
}

const SESSION_LENGTHS: DailySessionType[] = ['reset', 'mix', 'deep']

function LengthLinks({ sessionType }: { sessionType: DailySessionType }) {
  return (
    <div className="mt-4 flex flex-wrap justify-center gap-2">
      {SESSION_LENGTHS.map((key) => (
        <Link
          key={key}
          to={`/daily?type=${key}`}
          className={
            'no-underline rounded-full border px-4 py-2 text-xs font-semibold outline-none transition-all duration-150 hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 ' +
            (sessionType === key
              ? 'border-slate-600/70 bg-zinc-900 text-zinc-50'
              : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200')
          }
        >
          {sessionLabel(key)}
        </Link>
      ))}
    </div>
  )
}

function computeDaysPracticed(runs: ReturnType<typeof loadRuns>) {
  const days = new Set<string>()
  for (const r of runs) {
    days.add(localDateKey(new Date(r.timestamp * 1000)))
  }
  return days
}

function calendarDayIndex(key: string): number {
  const [year, month, day] = key.split('-').map(Number)
  if (!year || !month || !day) return Number.NaN
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000)
}

function computeBestWeek(days: Set<string>) {
  const dayNumbers = Array.from(days)
    .map(calendarDayIndex)
    .filter((day) => Number.isFinite(day))
    .sort((a, b) => a - b)
  if (dayNumbers.length === 0) return 0
  let best = 1
  let i = 0
  for (let j = 0; j < dayNumbers.length; j++) {
    while (dayNumbers[j] - dayNumbers[i] > 6) i++
    best = Math.max(best, j - i + 1)
  }
  return best
}

function progressFor(
  dateKey: string,
  userId: string,
  sessionType: DailySessionType,
  screenReaderMode: boolean,
): DailyProgress {
  const existing = loadDailyProgress(dateKey, userId, sessionType, screenReaderMode)
  if (existing && existing.sessionType === sessionType) return existing
  return {
    dateKey,
    userId,
    sessionType,
    completedItems: [],
    startedAt: Date.now(),
  }
}

function resolveExerciseText(exercise: Exercise, seed: string): string {
  const raw = isTemplateExercise(exercise)
    ? renderTemplateExercise(exercise, { seed })
    : (exercise.text_short ?? exercise.text ?? exercise.text_long ?? '')
  return keyboardPassage(raw)
}

function resultForSlot(exerciseId: string, index: number, results: DailyItemResult[]) {
  const byId = results.find((result) => result.exerciseId === exerciseId)
  if (byId) return byId
  const positional = results[index]
  if (positional && !positional.exerciseId) return positional
  return undefined
}

function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000)
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  if (min === 0) return `${sec}s`
  return `${min}m ${sec}s`
}

const DEFAULT_AUTO_ADVANCE_MS = 1500
const EXTEND_AUTO_ADVANCE_MS = 10_000
const AUTO_ADVANCE_STORAGE_KEY = 'lokey_daily_auto_advance'

function readAutoAdvancePref(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_ADVANCE_STORAGE_KEY)
    if (raw === 'off') return false
    if (raw === 'on') return true
  } catch {
    // Ignore storage access errors
  }
  return true
}

function writeAutoAdvancePref(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_ADVANCE_STORAGE_KEY, enabled ? 'on' : 'off')
  } catch {
    // Ignore storage access errors
  }
}

function prefersReducedMotionActive(reducedMotionPref: boolean): boolean {
  if (reducedMotionPref) return true
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// ---------------------------------------------------------------------------
// Page state
// ---------------------------------------------------------------------------

type PagePhase =
  | 'idle'
  | 'typing'
  | 'transition'
  | 'summary'

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function DailySetPage() {
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const { prefs } = usePreferences()

  const type = (search.get('type') ?? '') as DailySessionType
  const sessionType: DailySessionType = type === 'reset' || type === 'mix' || type === 'deep' ? type : 'mix'

  const userId = useMemo(() => getOrCreateUserId(), [])
  const skill = useMemo(() => loadSkillModel(), [])

  const daily: DailySet = useMemo(() => {
    return generateDailySet({
      userId,
      sessionType,
      weakTags: skill.weak_tags,
      skill,
      screenReaderMode: prefs.screenReaderMode,
    })
  }, [userId, sessionType, skill, prefs.screenReaderMode])

  // ---- Progress persistence ----

  const progressIdentity = `${daily.dateKey}|${userId}|${sessionType}|${prefs.screenReaderMode ? 'sr' : 'plain'}`
  const [progress, setProgress] = useState<DailyProgress>(() =>
    progressFor(daily.dateKey, userId, sessionType, prefs.screenReaderMode),
  )
  const [seenIdentity, setSeenIdentity] = useState(progressIdentity)

  const currentIndex = dailyResumeIndex(daily.items, progress.completedItems)
  const isFinished = currentIndex >= daily.items.length

  const [progressSaveFailed, setProgressSaveFailed] = useState(false)

  const [phase, setPhase] = useState<PagePhase>(() => (isFinished ? 'summary' : 'idle'))

  // A different set (screen reader, session type, or day) must not keep the previous summary.
  if (seenIdentity !== progressIdentity) {
    const next = progressFor(daily.dateKey, userId, sessionType, prefs.screenReaderMode)
    const finished = next.completedItems.length >= daily.items.length
    setSeenIdentity(progressIdentity)
    setProgress(next)
    setPhase(finished ? 'summary' : 'idle')
  }

  const [sessionKey, setSessionKey] = useState(0)
  const [autoAdvanceEnabled, setAutoAdvanceEnabled] = useState<boolean>(() => readAutoAdvancePref())
  const [transitionPaused, setTransitionPaused] = useState(false)
  const [transitionDelayMs, setTransitionDelayMs] = useState(DEFAULT_AUTO_ADVANCE_MS)
  const [transitionVersion, setTransitionVersion] = useState(0)
  const phaseRef = useRef<HTMLDivElement>(null)

  const reducedMotionActive = prefersReducedMotionActive(Boolean(prefs.reducedMotion))
  const manualAdvanceOnly = Boolean(prefs.screenReaderMode || reducedMotionActive || !autoAdvanceEnabled)

  const handleAdvanceNext = useCallback(() => {
    setTransitionPaused(false)
    setTransitionDelayMs(DEFAULT_AUTO_ADVANCE_MS)
    setSessionKey((k) => k + 1)
    setPhase('typing')
  }, [])

  const handleToggleAutoAdvance = useCallback((enabled: boolean) => {
    setAutoAdvanceEnabled(enabled)
    writeAutoAdvancePref(enabled)
    if (!enabled) {
      setTransitionPaused(false)
    }
  }, [])

  const handleExtendTransition = useCallback(() => {
    setTransitionPaused(false)
    setTransitionDelayMs((prev) => prev + EXTEND_AUTO_ADVANCE_MS)
    setTransitionVersion((v) => v + 1)
  }, [])

  // Scroll phase content into view on transitions.
  // An explicit scrollIntoView behavior is not stopped by the CSS reduced-motion rules.
  useEffect(() => {
    if (phase === 'transition' || phase === 'summary') {
      phaseRef.current?.scrollIntoView({
        behavior: reducedMotionActive ? 'auto' : 'smooth',
        block: 'start',
      })
    }
  }, [phase, reducedMotionActive])

  // ---- Current exercise ----

  const currentItem = daily.items[currentIndex] ?? null
  const currentExercise = currentItem ? findExercise(currentItem.exerciseId) : null
  useDocumentTitle(
    phase === 'typing' && currentExercise ? `${currentExercise.title} — LoKey Typer` : 'Daily — LoKey Typer',
  )

  // ---- Stats (for idle phase) ----

  const daysPracticed = useMemo(() => computeDaysPracticed(loadRuns()), [])
  const bestWeek = useMemo(() => computeBestWeek(daysPracticed), [daysPracticed])

  // ---- Handlers ----

  const handleBegin = useCallback(() => {
    setPhase('typing')
  }, [])

  const handleComplete = useCallback(
    (result: { wpm: number; accuracy: number; durationMs: number; skipped?: boolean }) => {
      const item: DailyItemResult = {
        wpm: result.wpm,
        accuracy: result.accuracy,
        durationMs: result.durationMs,
        completedAt: Date.now(),
        ...(currentItem ? { exerciseId: currentItem.exerciseId } : {}),
        ...(result.skipped ? { skipped: true } : {}),
      }

      const nextCompleted = [...progress.completedItems, item]
      const isLast = nextCompleted.length >= daily.items.length

      const nextProgress: DailyProgress = {
        ...progress,
        completedItems: nextCompleted,
        finishedAt: isLast ? Date.now() : undefined,
      }

      if (!saveDailyProgress(nextProgress, prefs.screenReaderMode)) {
        setProgressSaveFailed(true)
        return
      }
      setProgressSaveFailed(false)
      setProgress(nextProgress)

      if (isLast) {
        setPhase('summary')
      } else {
        setTransitionPaused(false)
        setTransitionDelayMs(DEFAULT_AUTO_ADVANCE_MS)
        setTransitionVersion((v) => v + 1)
        setPhase('transition')
      }
    },
    [progress, daily.items.length, prefs.screenReaderMode, currentItem],
  )

  const handleExit = useCallback(() => {
    navigate('/')
  }, [navigate])

  const handleRestart = useCallback(() => {
    setProgressSaveFailed(false)
    setSessionKey((k) => k + 1)
  }, [])

  // ---- Transition auto-advance (WCAG 2.2 SC 2.2.1 Timing Adjustable) ----
  // Disabled automatically for screen reader mode, reduced motion, or user opt-out,
  // and pausable/extendable whenever active.

  useEffect(() => {
    if (phase !== 'transition' || manualAdvanceOnly || transitionPaused) return
    const id = window.setTimeout(() => {
      setSessionKey((k) => k + 1)
      setPhase('typing')
    }, transitionDelayMs)
    return () => window.clearTimeout(id)
  }, [phase, manualAdvanceOnly, transitionPaused, transitionDelayMs, transitionVersion])

  // ---- Render ----

  return (
    <div className="mx-auto max-w-3xl space-y-14">
      {/* Screen reader phase announcement */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {phase === 'typing' && currentExercise
          ? `Exercise ${currentIndex + 1} of ${daily.items.length}: ${currentExercise.title}`
          : phase === 'transition'
            ? `Exercise complete. ${currentIndex} of ${daily.items.length} done.`
            : phase === 'summary'
              ? 'Daily set complete.'
              : null}
      </div>

      {progressSaveFailed ? (
        <p role="status" className="text-center text-sm text-zinc-300">
          Today's set didn't keep this exercise. Try again.
        </p>
      ) : null}

      {/* CTA — same position as every other tab (idle only) */}
      {phase === 'idle' ? (
        <div className="text-center">
          <button
            type="button"
            onClick={handleBegin}
            className="group inline-flex items-center gap-2.5 rounded-2xl border border-zinc-700/50 bg-zinc-800/80 px-12 py-4 text-base font-semibold text-zinc-300 transition-all duration-150 hover:bg-zinc-700 hover:border-zinc-600 hover:scale-[1.01] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
          >
            <Icon name="play" size={20} className="text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5" />
            {currentIndex > 0 ? 'Continue' : 'Begin'}
          </button>
          <div className="mt-3 text-xs text-zinc-400">
            {daily.items.length} exercises • {sessionLabel(sessionType)}
          </div>
          <LengthLinks sessionType={sessionType} />
          {!prefs.screenReaderMode && !reducedMotionActive ? (
            <div className="mt-3 flex justify-center">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
                <input
                  type="checkbox"
                  checked={autoAdvanceEnabled}
                  onChange={(e) => handleToggleAutoAdvance(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-zinc-600 bg-zinc-900 accent-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                />
                Auto-advance between exercises
              </label>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Progress bar — shown during typing/transition */}
      {phase === 'typing' || phase === 'transition' ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Exercise {currentIndex + 1} of {daily.items.length}</span>
            <span>{sessionLabel(sessionType)}</span>
          </div>
          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800"
            role="progressbar"
            aria-valuenow={currentIndex}
            aria-valuemin={0}
            aria-valuemax={daily.items.length}
            aria-label="Exercise progress"
          >
            <div
              className="h-full rounded-full bg-slate-500/80 transition-all duration-700 ease-out"
              style={{ width: `${(currentIndex / daily.items.length) * 100}%` }}
            />
          </div>
        </div>
      ) : null}

      {/* ---- IDLE PHASE ---- */}
      {phase === 'idle' ? (
        <>
          {/* Stats cards */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex items-start gap-3 rounded-2xl bg-zinc-900/40 p-6 text-sm text-zinc-300">
              <Icon name="stat-days" size={20} className="mt-0.5 shrink-0 text-zinc-500" />
              <div>
                <div className="text-xs font-medium text-zinc-400">Days practiced</div>
                <div className="mt-1 text-lg font-semibold leading-tight text-zinc-50 tabular-nums">{daysPracticed.size}</div>
                <div className="mt-1 text-xs leading-relaxed text-zinc-400">Every day you show up counts.</div>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-2xl bg-zinc-900/40 p-6 text-sm text-zinc-300">
              <Icon name="stat-streak" size={20} className="mt-0.5 shrink-0 text-zinc-500" />
              <div>
                <div className="text-xs font-medium text-zinc-400">Best week</div>
                <div className="mt-1 text-lg font-semibold leading-tight text-zinc-50 tabular-nums">{bestWeek}/7 days</div>
                <div className="mt-1 text-xs leading-relaxed text-zinc-400">Most days typed in any 7-day window.</div>
              </div>
            </div>
          </div>

          {/* Exercise preview list */}
          <div className="rounded-3xl bg-zinc-900/40 p-5 sm:p-8">
            <h2 className="text-sm font-semibold text-zinc-50">Today's exercises</h2>

            <div className="mt-5 grid gap-1.5">
              {daily.items.map((it, idx) => {
                const ex = findExercise(it.exerciseId)
                if (!ex) return null
                const done = idx < currentIndex
                const result = resultForSlot(it.exerciseId, idx, progress.completedItems)
                return (
                  <div
                    key={`${daily.dateKey}-${idx}`}
                    className={
                      'flex items-center gap-3 rounded-xl px-5 py-3.5 transition-all duration-200 ' +
                      (done
                        ? 'bg-zinc-800/30 text-zinc-500'
                        : 'bg-zinc-900/30 text-zinc-300 hover:bg-zinc-800/40 hover:scale-[1.005] active:scale-[0.995]')
                    }
                  >
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-zinc-700 text-xs font-semibold text-zinc-400">
                      {done ? (
                        <Icon name="checkmark-circle" size={14} className="text-slate-500" />
                      ) : (
                        idx + 1
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                        <Icon name={kindIcon(it.kind)} size={14} className="shrink-0 text-zinc-500" />
                        {kindLabel(it.kind)}
                      </div>
                      <div className="mt-0.5 truncate text-sm font-semibold tracking-tight text-zinc-200">{ex.title}</div>
                    </div>
                    {done ? (
                      <div className="text-xs tabular-nums text-zinc-500">
                        {result?.skipped ? 'Skipped' : `${Math.round(result?.wpm ?? 0)} wpm`}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </div>
        </>
      ) : null}

      {/* ---- TYPING PHASE: missing exercise fallback ---- */}
      {phase === 'typing' && currentItem && !currentExercise ? (
        <div className="flex flex-col items-center gap-4 rounded-3xl bg-zinc-900/40 px-6 py-8 text-center sm:px-8 sm:py-12">
          <Icon name="search" size={28} className="text-zinc-500" />
          <div>
            <div className="text-sm font-semibold text-zinc-200">Exercise unavailable</div>
            <div className="mt-1 text-xs text-zinc-400">
              Couldn't load exercise <span className="font-mono text-zinc-400">{currentItem.exerciseId}</span>.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              handleComplete({ wpm: 0, accuracy: 0, durationMs: 0, skipped: true })
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/50 bg-zinc-800/80 px-5 py-2.5 text-sm font-semibold text-zinc-300 transition duration-150 hover:bg-zinc-700 hover:border-zinc-600 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
          >
            Skip to next
          </button>
        </div>
      ) : null}

      {/* ---- TYPING PHASE ---- */}
      {phase === 'typing' && currentExercise && currentItem ? (
        <div className="space-y-4">
          {/* Exercise kind label */}
          <div className="flex items-center gap-2 text-sm text-zinc-400">
            <Icon name={kindIcon(currentItem.kind)} size={16} className="shrink-0 text-zinc-500" />
            <span className="font-medium">{kindLabel(currentItem.kind)}</span>
            <span className="text-zinc-400">•</span>
            <span className="text-zinc-400">{currentExercise.title}</span>
          </div>

          <TypingSession
            key={`daily-${currentExercise.id}-${currentIndex}-${sessionKey}-${prefs.screenReaderMode ? 'sr' : 'plain'}`}
            mode={currentItem.mode}
            exercise={currentExercise}
            targetText={resolveExerciseText(
              currentExercise,
              `daily|${daily.dateKey}|${userId}|${currentExercise.id}|${currentIndex}`,
            )}
            prefs={prefs}
            showCompetitiveHud={false}
            ghostEnabled={false}
            onExit={handleExit}
            onRestart={handleRestart}
            onComplete={handleComplete}
          />
        </div>
      ) : null}

      {/* ---- TRANSITION PHASE ---- */}
      {phase === 'transition' ? (() => {
        const nextIndex = currentIndex
        const nextItem = daily.items[nextIndex]
        const nextExercise = nextItem ? findExercise(nextItem.exerciseId) : null
        const delaySeconds = Math.ceil(transitionDelayMs / 1000)
        return (
          <div ref={phaseRef} className="flex flex-col items-center gap-4 rounded-3xl bg-zinc-900/40 px-6 py-10 text-center animate-fade-in sm:px-8 sm:py-16">
            <Icon name="checkmark-circle" size={32} className="text-slate-500" />
            <h2 className="text-lg font-semibold text-zinc-200">Nice!</h2>
            {nextItem && nextExercise ? (
              <div className="text-sm text-zinc-400">
                Next up: <span className="font-medium text-zinc-300">{kindLabel(nextItem.kind)}</span>
                <span className="text-zinc-400"> — </span>
                <span className="text-zinc-400">{nextExercise.title}</span>
              </div>
            ) : null}
            <p className="text-xs text-zinc-400">
              {manualAdvanceOnly
                ? 'Take your time — continue when ready.'
                : transitionPaused
                  ? 'Auto-advance paused.'
                  : `Continuing in about ${delaySeconds}s.`}
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleAdvanceNext}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-600 bg-zinc-800 px-4 py-2 text-xs font-semibold text-zinc-100 transition duration-150 hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
              >
                Continue to next exercise
              </button>
              {!manualAdvanceOnly ? (
                <>
                  <button
                    type="button"
                    onClick={() => setTransitionPaused((p) => !p)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-300 transition duration-150 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
                  >
                    {transitionPaused ? 'Resume timer' : 'Pause timer'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExtendTransition}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-300 transition duration-150 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
                  >
                    Extend +10s
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleAutoAdvance(false)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-300 transition duration-150 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
                  >
                    Turn off auto-advance
                  </button>
                </>
              ) : null}
            </div>
          </div>
        )
      })() : null}

      {/* ---- SUMMARY PHASE ---- */}
      {phase === 'summary' ? (() => {
        const typedItems = progress.completedItems.filter((result) => !result.skipped)
        const avgWpm = typedItems.length > 0 ? Math.round(typedItems.reduce((s, r) => s + r.wpm, 0) / typedItems.length) : null
        const avgAccuracy = typedItems.length > 0 ? typedItems.reduce((s, r) => s + r.accuracy, 0) / typedItems.length : null
        const totalMs = typedItems.reduce((s, r) => s + r.durationMs, 0)

        return (
          <div ref={phaseRef} className="mx-auto max-w-3xl space-y-14 animate-fade-in">
            {/* Summary header */}
            <div className="flex flex-col items-center gap-3 rounded-3xl bg-zinc-900/40 px-6 py-10 text-center sm:px-8 sm:py-14">
              <Icon name="trophy" size={28} className="text-slate-400" />
              <h1 className="text-xl font-semibold text-zinc-100">Daily Set Complete — {sessionLabel(sessionType)}</h1>
              <div className="mt-2 flex flex-wrap justify-center gap-6 text-sm">
                <div>
                  <div className="text-xs font-medium text-zinc-400">Avg WPM</div>
                  <div className="mt-1 text-2xl font-semibold leading-tight tabular-nums text-zinc-100">{avgWpm == null ? '\u2014' : avgWpm}</div>
                </div>
                <div>
                  <div className="text-xs font-medium text-zinc-400">Avg Accuracy</div>
                  <div className="mt-1 text-2xl font-semibold leading-tight tabular-nums text-zinc-100">
                    {avgAccuracy == null ? '\u2014' : `${(avgAccuracy * 100).toFixed(1)}%`}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-zinc-400">Total Time</div>
                  <div className="mt-1 text-2xl font-semibold leading-tight tabular-nums text-zinc-100">{formatDuration(totalMs)}</div>
                </div>
              </div>
            </div>

            {/* Per-exercise results */}
            <div className="rounded-3xl bg-zinc-900/40 p-5 sm:p-8">
              <h2 className="text-sm font-semibold text-zinc-200">Exercise breakdown</h2>
              <div className="mt-5 grid gap-1.5">
                {daily.items.map((it, idx) => {
                  const ex = findExercise(it.exerciseId)
                  const result = resultForSlot(it.exerciseId, idx, progress.completedItems)
                  if (!result) return null
                  return (
                    <div
                      key={`summary-${idx}`}
                      className="flex items-center gap-3 rounded-xl bg-zinc-900/30 px-5 py-3.5 transition-all duration-200 hover:bg-zinc-800/40"
                    >
                      <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-zinc-700 text-xs font-semibold text-zinc-400">
                        {idx + 1}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                          <Icon name={kindIcon(it.kind)} size={14} className="shrink-0 text-zinc-500" />
                          {kindLabel(it.kind)}
                        </div>
                        <div className="mt-0.5 truncate text-sm text-zinc-300">{ex?.title ?? it.exerciseId}</div>
                      </div>
                      {result.skipped ? (
                        <div className="text-xs text-zinc-300">This exercise was not available and was skipped.</div>
                      ) : (
                        <div className="flex gap-4 text-xs tabular-nums text-zinc-400">
                          <span>{Math.round(result.wpm)} wpm</span>
                          <span>{(result.accuracy * 100).toFixed(1)}%</span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Other lengths stay reachable after this one is finished. */}
            <div className="flex flex-col items-center gap-4 text-center">
              <LengthLinks sessionType={sessionType} />
              <button
                type="button"
                onClick={() => navigate('/')}
                className="inline-flex items-center gap-2 rounded-2xl border border-zinc-700/50 bg-zinc-800/80 px-6 py-3 text-sm font-semibold text-zinc-300 transition duration-150 hover:bg-zinc-700 hover:border-zinc-600 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
              >
                Back to Home
              </button>
            </div>
          </div>
        )
      })() : null}
    </div>
  )
}
