import type { AgentConversation, BatchProgress, TaskRecord } from '../types'

let dataTransfers = 0

export function hasActiveDataOperations(tasks: TaskRecord[], agentConversations: AgentConversation[]) {
  return tasks.some((task) => task.status === 'running' || task.falRecoverable || task.customRecoverable)
    || agentConversations.some((conversation) => conversation.rounds.some((round) => round.status === 'running'))
}

/** fal queue tasks that resume polling on startup. */
export function isFalRecoverableTask(task: TaskRecord) {
  return task.apiProvider === 'fal' && Boolean(task.falRequestId && task.falEndpoint) && (task.status === 'running' || Boolean(task.falRecoverable))
}

/** Custom async tasks that resume polling on startup. */
export function isCustomRecoverableTask(task: TaskRecord) {
  return Boolean(task.customTaskId) && (task.status === 'running' || Boolean(task.customRecoverable))
}

/**
 * Closing interrupts active tasks without recovery, running Agent turns, and data operations.
 * Unsubmitted batch prompts are also lost because the remaining queue is kept only in memory.
 */
export function hasInterruptibleOperations(tasks: TaskRecord[], agentConversations: AgentConversation[], batchProgress: BatchProgress | null) {
  return dataTransfers > 0
    || Boolean(batchProgress && batchProgress.started < batchProgress.total)
    || tasks.some((task) => task.status === 'running' && !isFalRecoverableTask(task) && !isCustomRecoverableTask(task))
    || agentConversations.some((conversation) => conversation.rounds.some((round) => round.status === 'running'))
}

/** Track imports, exports, data clearing, ZIP creation, and image writes so desktop can warn on close. */
export async function trackDataTransfer<T>(run: () => Promise<T>) {
  dataTransfers++
  try {
    return await run()
  } finally {
    dataTransfers--
  }
}
