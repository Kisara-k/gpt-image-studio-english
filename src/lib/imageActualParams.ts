import type { TaskParams, TaskRecord } from '../types'
import { getImageModelFamily } from './imageModels'
import { getActualRatioAndResolution } from './size'

/** Derive image dimensions from the saved file because the API can return a requested size or resolution tier. */
export function getImageActualParams(task: TaskRecord, imageSize: string, actualParams = task.actualParams): Partial<TaskParams> {
  const size = imageSize ? imageSize.replace('×', 'x') : undefined
  const family = getImageModelFamily({ provider: task.apiProvider ?? 'openai', apiMode: task.apiMode ?? 'images', model: task.apiModel ?? '' })
  return {
    ...actualParams,
    size,
    aspect_ratio: undefined,
    resolution: undefined,
    ...(family || task.params.aspect_ratio || task.params.resolution ? getActualRatioAndResolution(size, task.params) : {}),
  }
}
