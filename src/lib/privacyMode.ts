import type { AgentConversation, AgentInputDraft, AppMode, BatchProgress, InputImage, MaskDraft, TaskRecord } from '../types'
import { isEmptyAgentConversation } from './agentConversationState'
import { restoreAgentInputDraftState, restoreGalleryInputDraftState, saveActiveAgentInputDrafts, saveGalleryInputDraft } from './inputDraftState'

/** Restore this composer state when leaving Privacy Mode. Persist this snapshot during Privacy Mode so a refresh preserves it. */
export interface PrivacyInputSnapshot {
  appMode: AppMode
  prompt: string
  inputImages: InputImage[]
  maskDraft: MaskDraft | null
  maskEditorImageId: string | null
  galleryInputDraft: AgentInputDraft | null
  agentInputDrafts: Record<string, AgentInputDraft>
  activeAgentConversationId: string | null
  reusedTaskApiProfileId: string | null
  reusedTaskApiProfileName: string | null
  reusedTaskApiProfileMissing: boolean
  reusedTaskApiModel: string | null
}

export interface PrivacyModeState {
  startedAt: number
  hiddenTaskIds: Set<string>
  /** Hide existing conversations with content and tasks created later by their in-progress turns. */
  hiddenConversationIds: Set<string>
  inputSnapshot: PrivacyInputSnapshot
  /** Report the number of skipped prompts when leaving Privacy Mode if entering it stopped a batch. */
  stoppedBatchPrompts: number
}

type PrivacySourceState = PrivacyInputSnapshot & { tasks: TaskRecord[]; agentConversations: AgentConversation[]; batchProgress: BatchProgress | null }

export function createPrivacyModeState(state: PrivacySourceState, now: number): PrivacyModeState {
  return {
    startedAt: now,
    hiddenTaskIds: new Set(state.tasks.map((task) => task.id)),
    // New Conversation reuses empty conversations and resets their creation time, so they can stay visible.
    hiddenConversationIds: new Set(state.agentConversations.filter((c) => !isEmptyAgentConversation(c)).map((c) => c.id)),
    inputSnapshot: {
      appMode: state.appMode,
      prompt: state.prompt,
      inputImages: state.inputImages,
      maskDraft: state.maskDraft,
      // Leave the mask editor closed when exiting Privacy Mode.
      maskEditorImageId: null,
      galleryInputDraft: state.galleryInputDraft,
      agentInputDrafts: state.agentInputDrafts,
      activeAgentConversationId: state.activeAgentConversationId,
      reusedTaskApiProfileId: state.reusedTaskApiProfileId,
      reusedTaskApiProfileName: state.reusedTaskApiProfileName,
      reusedTaskApiProfileMissing: state.reusedTaskApiProfileMissing,
      reusedTaskApiModel: state.reusedTaskApiModel,
    },
    stoppedBatchPrompts: state.batchProgress ? state.batchProgress.total - state.batchProgress.started : 0,
  }
}

// Hide imported records that predate the start of Privacy Mode.
export function isPrivacyHiddenConversation(privacy: PrivacyModeState | null, conversation: Pick<AgentConversation, 'id' | 'createdAt'>) {
  if (!privacy) return false
  return conversation.createdAt < privacy.startedAt || privacy.hiddenConversationIds.has(conversation.id)
}

export function isPrivacyHiddenTask(privacy: PrivacyModeState | null, task: Pick<TaskRecord, 'id' | 'createdAt' | 'agentConversationId'>) {
  if (!privacy) return false
  return task.createdAt < privacy.startedAt || privacy.hiddenTaskIds.has(task.id) || Boolean(task.agentConversationId && privacy.hiddenConversationIds.has(task.agentConversationId))
}

export function getPrivacySnapshotImageIds(privacy: PrivacyModeState | null) {
  if (!privacy) return []
  const snapshot = privacy.inputSnapshot
  return [snapshot, snapshot.galleryInputDraft, ...Object.values(snapshot.agentInputDrafts)]
    .flatMap((draft) => draft?.inputImages.flatMap((img) => img.markupImageId ? [img.id, img.markupImageId] : [img.id]) ?? [])
}

/** Restore the pre-privacy draft and discard any unsubmitted input from Privacy Mode. */
export function restorePrivacyInputState(snapshot: PrivacyInputSnapshot, current: { appMode: AppMode; activeAgentConversationId: string | null }) {
  const galleryInputDraft = saveGalleryInputDraft(snapshot)
  const agentInputDrafts = saveActiveAgentInputDrafts(snapshot)
  return {
    galleryInputDraft,
    agentInputDrafts,
    ...(current.appMode === 'gallery'
      ? restoreGalleryInputDraftState(galleryInputDraft)
      : restoreAgentInputDraftState(agentInputDrafts, current.activeAgentConversationId)),
    maskEditorImageId: null,
    reusedTaskApiProfileId: snapshot.reusedTaskApiProfileId,
    reusedTaskApiProfileName: snapshot.reusedTaskApiProfileName,
    reusedTaskApiProfileMissing: snapshot.reusedTaskApiProfileMissing,
    reusedTaskApiModel: snapshot.reusedTaskApiModel,
  }
}
