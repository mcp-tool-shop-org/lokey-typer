import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Mode } from '@content'
import {
  getOrCreateUserId,
  getPoolStatus,
  loadSkillModel,
  modeLabel,
  pickNextExercise,
  saveLastMode,
  topCompetitiveRuns,
  type ContentEngineResult,
  type SprintDurationMs,
} from '@lib'
import { usePreferences } from '@app'
import { Icon } from '@app/components/Icon'
import { useDocumentTitle } from '@app/useDocumentTitle'
import { TypingSession } from '@features/typing'

const SPRINT_LENGTHS = [30_000, 60_000, 120_000] as const

function otherLengthsWithRuns(selectedMs: SprintDurationMs): SprintDurationMs[] {
  return SPRINT_LENGTHS.filter(
    (duration) => duration !== selectedMs && topCompetitiveRuns({ durationMs: duration, limit: 1 }).length > 0,
  )
}

function otherLengthsLine(durations: readonly SprintDurationMs[]): string | null {
  if (durations.length === 0) return null
  const names = durations.map((duration) => `${duration / 1000}s`)
  if (names.length === 1) return `${names[0]} has runs.`
  return `${names[0]} and ${names[1]} have runs.`
}

function startFailureCopy(err: unknown): string {
  const message = err instanceof Error ? err.message : ''
  if (
    message === 'No screen-reader-safe exercise for this mode' ||
    message.startsWith('No exercises available for mode')
  ) {
    return 'No exercise is available for this mode. Try again, or switch mode.'
  }
  return 'Couldn\u2019t load an exercise. Try again.'
}

function StartError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div role="status" className="flex items-center gap-3 rounded-2xl bg-rose-950/40 px-5 py-4 text-sm text-rose-400">
      <Icon name="info" size={16} className="shrink-0" />
      {message}
    </div>
  )
}

function EmptyBoard({ selectedMs }: { selectedMs: SprintDurationMs }) {
  const other = otherLengthsLine(otherLengthsWithRuns(selectedMs))
  return (
    <>
      <div className="mt-2 text-center text-zinc-400">
        No {selectedMs / 1000}s runs yet — finish a sprint to get on the board.
      </div>
      {other ? <div className="mt-1 text-center text-zinc-400">{other}</div> : null}
    </>
  )
}

export function ModePage({ mode }: { mode: Mode }) {
  const [search, setSearch] = useSearchParams()
  const { prefs, setPrefs, patchPrefs } = usePreferences()
  const userId = useMemo(() => getOrCreateUserId(), [])

  // Session state
  const [session, setSession] = useState<ContentEngineResult | null>(null)
  const [sessionKey, setSessionKey] = useState(0)
  const [startError, setStartError] = useState<string | null>(null)
  // Tracks the autostart value we last handled (to detect re-navigation to same route).
  const handledAutostart = useRef<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Competitive sprint config (inline on this page)
  const sprintDurationMs = prefs.competitiveSprintDurationMs
  const ghostEnabled = prefs.competitiveGhostEnabled

  const startSession = useCallback(() => {
    try {
      setStartError(null)
      const skill = loadSkillModel()
      const result = pickNextExercise({ mode, userId, skill, prefs })
      saveLastMode(mode)
      setSession(result)
      setSessionKey((k) => k + 1)
    } catch (err) {
      console.error('[ModePage] startSession failed:', err)
      setStartError(startFailureCopy(err))
    }
  }, [mode, userId, prefs])

  useDocumentTitle(
    session ? `${session.exercise.title} — LoKey Typer` : `${modeLabel(mode)} — LoKey Typer`,
  )

  // Handle ?autostart=<timestamp> from HomePage.
  // HomePage sends a unique timestamp each click, so we can detect re-navigation.
  useEffect(() => {
    const ts = search.get('autostart')
    if (!ts) return
    if (ts === handledAutostart.current) return
    handledAutostart.current = ts
    // Remove autostart param from URL without a full navigation.
    setSearch((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('autostart')
      return next
    }, { replace: true })
    queueMicrotask(() => {
      if (mountedRef.current) startSession()
    })
  }, [search, setSearch, startSession])

  function handleExit() {
    setSession(null)
  }

  function handleRestart() {
    setSessionKey((k) => k + 1)
  }

  // If running, show TypingSession inline
  if (session) {
    const showCompetitiveHud = mode === 'competitive'

    return (
      <div className="mx-auto max-w-3xl space-y-14">
        <StartError message={startError} />
        <TypingSession
          key={`${session.exercise.id}-${sessionKey}`}
          mode={mode}
          exercise={session.exercise}
          targetText={session.renderedText}
          prefs={prefs}
          sprintDurationMs={mode === 'competitive' ? (sprintDurationMs as SprintDurationMs) : undefined}
          showCompetitiveHud={showCompetitiveHud}
          ghostEnabled={mode === 'competitive' ? ghostEnabled : false}
          onExit={handleExit}
          onRestart={handleRestart}
        />

        {/* "Next" button below the typing session */}
        <div className="flex justify-center">
          <button
            type="button"
            onClick={startSession}
            className="group inline-flex items-center gap-2 rounded-2xl border border-zinc-700/50 bg-zinc-800/80 px-6 py-3 text-sm font-semibold text-zinc-300 transition-all duration-150 hover:bg-zinc-700 hover:border-zinc-600 hover:scale-[1.01] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
          >
            <Icon name="play" size={16} className="shrink-0 text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5" />
            Next exercise
          </button>
        </div>
      </div>
    )
  }

  // Idle state. Recomputes fresh from storage when returning from a session.
  const pool = getPoolStatus(mode, { screenReaderMode: prefs.screenReaderMode })
  const top3 = mode === 'competitive' ? topCompetitiveRuns({ durationMs: sprintDurationMs, limit: 3 }) : []

  return (
    <div className="mx-auto max-w-3xl space-y-14">
      <h1 className="text-center text-xl font-semibold tracking-tight text-zinc-100">{modeLabel(mode)}</h1>
      {/* CTA — same position as every other tab */}
      <div className="text-center">
        <button
          type="button"
          onClick={startSession}
          className="group inline-flex items-center gap-2.5 rounded-2xl border border-zinc-700/50 bg-zinc-800/80 px-12 py-4 text-base font-semibold text-zinc-300 transition-all duration-150 hover:bg-zinc-700 hover:border-zinc-600 hover:scale-[1.01] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
        >
          <Icon name="play" size={20} className="text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5" />
          Start typing
        </button>
        <div className="mt-3 text-xs leading-relaxed text-zinc-400">
          {pool.remaining > 0
            ? `${pool.remaining} of ${pool.total} exercises left`
            : `All ${pool.total} exercises done — starting fresh`}
        </div>
      </div>

      <StartError message={startError} />

      {/* Competitive: inline sprint config */}
      {mode === 'competitive' ? (
        <div className="rounded-2xl bg-zinc-900/40 p-6">
          <div className="flex flex-col items-center space-y-4">
            <div className="flex flex-col items-center">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-50">
                <Icon name="timer" size={14} className="shrink-0 text-zinc-500" />
                Sprint duration
              </div>
              <div className="mt-2 flex gap-2" role="group" aria-label="Sprint duration">
                {([30_000, 60_000, 120_000] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={sprintDurationMs === d}
                    onClick={() => patchPrefs({ competitiveSprintDurationMs: d as SprintDurationMs })}
                    className={
                      'min-h-10 rounded-full border px-4 py-2.5 text-sm font-semibold outline-none transition-all duration-150 hover:scale-[1.02] active:scale-95 focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 ' +
                      (sprintDurationMs === d
                        ? 'border-slate-600/70 bg-zinc-900 text-zinc-50'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-900')
                    }
                  >
                    {d / 1000}s
                  </button>
                ))}
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-zinc-300 transition duration-150 hover:bg-zinc-900 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-slate-400/50 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-zinc-950">
              <input
                type="checkbox"
                checked={ghostEnabled}
                onChange={(e) => setPrefs({ ...prefs, competitiveGhostEnabled: e.target.checked })}
                className="accent-zinc-500"
              />
              <Icon name="ghost" size={14} className="shrink-0 text-zinc-500" />
              Race your best
            </label>

            <div className="w-full max-w-48 text-xs text-zinc-400">
              <div className="flex items-center justify-center gap-1.5">
                <Icon name="trophy" size={14} className="shrink-0 text-zinc-500" />
                Top runs ({sprintDurationMs / 1000}s)
              </div>
              {top3.length > 0 ? (
                <div className="mt-2 grid gap-1">
                  {top3.map((r, i) => {
                    const medalIcon = i === 0 ? 'medal-gold' as const : i === 1 ? 'medal-silver' as const : 'medal-bronze' as const
                    return (
                      <div key={`${r.timestamp}-${i}`} className="flex items-center justify-between rounded-lg px-2 py-1 transition-colors duration-200 hover:bg-zinc-800/40">
                        <div className="flex items-center gap-1.5 text-zinc-400">
                          <Icon name={medalIcon} size={14} className="shrink-0" />
                          #{i + 1}
                        </div>
                        <div className="text-zinc-200">{Math.round(r.wpm)} WPM</div>
                        <div className="text-zinc-400">{Math.round(r.accuracy * 1000) / 10}%</div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <EmptyBoard selectedMs={sprintDurationMs} />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
