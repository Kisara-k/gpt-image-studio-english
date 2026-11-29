export const DEFAULT_BATCH_PROMPT_CONCURRENCY = 10

/** Split batch prompts on at least two blank lines. A single blank line can occur inside a prompt, including image comments. */
export function splitBatchPrompts(text: string) {
  return text
    .split(/\r?\n[ \t]*\r?\n[ \t]*\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function normalizeBatchPromptConcurrency(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_BATCH_PROMPT_CONCURRENCY
  return Math.max(1, Math.round(value))
}

/** Start at most limit concurrent items. Stop starting new work after shouldStop becomes true. */
export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, idx: number) => Promise<void>,
  shouldStop: () => boolean = () => false,
) {
  let next = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !shouldStop()) {
      const idx = next
      next += 1
      await worker(items[idx], idx)
    }
  })
  await Promise.all(runners)
}
