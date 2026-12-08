// Public lib API: UI/features should import only from `@lib`.
// Internal modules (storage, engines, implementation details) are not stable.

export * from '../effectivePrefs'
export * from '../feedback'
export * from '../mode'
export * from '../typing'
export * from '../typingMetrics'

export { ambientPlayer } from '../ambient'
export { typewriterAudio } from '../audio'
export { keyboardPassage } from '../keyboardPassage'
export { KEYBOARD_VOICE_CHOICES, type KeyboardVoice } from '../keyboardVoice'
export { competitiveMinLength, repeatPassage } from '../repeatPassage'
export { acceptTypingEdit, addedSpan, graphemesOf } from '../typingEdit'

export { isTemplateExercise, renderTemplateExercise } from '../templateRender'

export {
  dailyResumeIndex,
  generateDailySet,
  loadDailyProgress,
  localDateKey,
  saveDailyProgress,
  type DailyItemResult,
  type DailyProgress,
  type DailySessionType,
  type DailySet,
  type DailySetItem,
  type DailySetItemKind,
} from '../dailySet'

export {
  pickNextExercise,
  getPoolStatus,
  type ContentEngineResult,
  type PoolStatus,
} from '../contentEngine'

// preferredQuickstartMode is now re-exported from ../mode (via export * above)

export { noteMistake, updateSkillModelFromRun, type MistakeCounts } from '../skillModel'

export {
  getNextRecommendations,
  type Recommendation,
  type RecommendationContext,
  type RecommendationPrefs,
} from '../recommendations'

export {
  appendRun,
  bestAccuracyForExercise,
  bestWpmForExercise,
  getOrCreateUserId,
  getPersonalBest,
  loadRuns,
  loadSkillModel,
  maybeUpdatePersonalBest,
  pushRecent,
  resetPreferencesToDefaults,
  saveLastMode,
  saveSkillModel,
  topCompetitiveRuns,
  type Preferences,
  type RunResult,
  type SprintDurationMs,
  type UserSkillModel,
} from '../storage'

export {
  STUDY_READER_MAX,
  STUDY_SOURCE_MAX,
  STUDY_TEXT_MAX,
  activeStudySource,
  addStudySource,
  advanceStudyPlace,
  chunkStudyText,
  emptyStudyLibrary,
  ensureStudyDeck,
  openStudySource,
  projectStudy,
  removeStudySource,
  restartStudySource,
  setStudyOrder,
  studyLibraryFromUnknown,
  studyNameFromFile,
  studySourceFromText,
  type StudyLibrary,
  type StudyOrder,
  type StudyProjection,
  type StudySource,
} from '../studyLibrary'

export { createIndexedDbStudyStore, createMemoryStudyStore, type StudyLoad, type StudyStore } from '../studyStore'
