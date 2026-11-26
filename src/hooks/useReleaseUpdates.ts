import { createRef, useEffect } from 'react'
import { create } from 'zustand'
import type { ReleaseCache, ReleaseInfo } from '../lib/releaseUpdates'
import { CLIENT_UPDATE_MANIFEST_URL, getReleasesApiUrl, isReleaseCacheFresh, RELEASE_CACHE_TTL_MS, mergeReleasePage, parseReleaseCache, parseReleasePage, parseUpdateManifest } from '../lib/releaseUpdates'
import { readLocal, writeLocal } from '../lib/localRecord'
import { apiFetch, isTauri } from '../lib/platform'

const CACHE_KEY = 'release-cache-v1'
const IGNORED_KEY = 'ignored-release-version'

interface ReleaseUpdatesState {
  releases: ReleaseInfo[]
  pages: number
  hasMore: boolean
  ignoredVersion: string
  modalOpen: boolean
  // Keep the most recent check error until a check succeeds.
  checkError: string
}

export const useReleaseUpdates = create<ReleaseUpdatesState>(() => ({
  releases: [],
  pages: 0,
  hasMore: false,
  ignoredVersion: readLocal(IGNORED_KEY) ?? '',
  modalOpen: false,
  checkError: '',
}))

/** Allow the update dialog's scrolling when Settings remains open below it. */
export const updateModalScrollRef = createRef<HTMLDivElement>()

async function fetchReleasePage(page: number) {
  // Desktop requests run in Rust and bypass WebView CSP and browser CORS. The web uses fetch.
  const res = await apiFetch(getReleasesApiUrl(page), { headers: { Accept: 'application/vnd.github+json' } })
  const data: unknown = res.status === 403 ? await res.json().catch(() => null) : null
  const message = data && typeof data === 'object' && 'message' in data && typeof data.message === 'string' ? data.message : ''
  if (res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after') || /rate limit/i.test(message)))) {
    throw new Error('GitHub API rate limit reached. Try again later')
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return parseReleasePage(await res.json())
}

function applyCache(cache: ReleaseCache) {
  useReleaseUpdates.setState({ releases: cache.releases, pages: cache.pages, hasMore: cache.hasMore, checkError: '' })
}

let checking: Promise<ReleaseInfo | undefined> | null = null

/** Reuse the latest release within the TTL, normally one hour. Concurrent checks share a single request. */
export function checkForUpdates(ttl = RELEASE_CACHE_TTL_MS) {
  checking ??= (async () => {
    const cache = parseReleaseCache(readLocal(CACHE_KEY))
    if (isReleaseCacheFresh(cache, Date.now(), ttl)) {
      applyCache(cache)
      return cache.releases[0]
    }
    try {
      // Use the installer manifest for desktop checks to preserve the anonymous Releases API quota. Load history on demand.
      const res = isTauri ? await apiFetch(CLIENT_UPDATE_MANIFEST_URL, { headers: { Accept: 'application/json' } }) : null
      if (res && !res.ok) throw new Error(`Could not load desktop update information (HTTP ${res.status})`)
      const latest = res ? parseUpdateManifest(await res.json()) : null
      const next: ReleaseCache = latest
        ? { fetchedAt: Date.now(), pages: 0, hasMore: true, releases: [latest] }
        : mergeReleasePage(null, 1, await fetchReleasePage(1), Date.now())
      writeLocal(CACHE_KEY, JSON.stringify(next))
      applyCache(next)
      return next.releases[0]
    } catch (err) {
      // Keep stale cached entries visible after a request failure.
      if (cache) applyCache(cache)
      useReleaseUpdates.setState({ checkError: err instanceof Error ? err.message : String(err) })
      throw err
    }
  })().finally(() => {
    checking = null
  })
  return checking
}

let loadingMore: Promise<void> | null = null

/** Append older releases to the cache. Skip pages with no new entries until more entries arrive or history ends. */
export function loadOlderReleases() {
  loadingMore ??= (async () => {
    // Keep the first page's timestamp for all appended pages so the cache expires together.
    const fetchedAt = parseReleaseCache(readLocal(CACHE_KEY))?.fetchedAt ?? Date.now()
    const count = useReleaseUpdates.getState().releases.length
    for (;;) {
      const state = useReleaseUpdates.getState()
      const next = mergeReleasePage({ fetchedAt, pages: state.pages, hasMore: state.hasMore, releases: state.releases }, state.pages + 1, await fetchReleasePage(state.pages + 1), Date.now())
      writeLocal(CACHE_KEY, JSON.stringify(next))
      applyCache(next)
      // Advance each page and stop when the response is shorter than a full page.
      if (next.releases.length > count || !next.hasMore) return
    }
  })().finally(() => {
    loadingMore = null
  })
  return loadingMore
}

export function ignoreReleaseVersion(version: string) {
  writeLocal(IGNORED_KEY, version)
  useReleaseUpdates.setState({ ignoredVersion: version })
}

export function setUpdateModalOpen(modalOpen: boolean) {
  useReleaseUpdates.setState({ modalOpen })
}

let autoChecked = false

/** Check once at startup. A module flag prevents duplicate calls from StrictMode. */
export function useAutoUpdateCheck(enabled: boolean) {
  useEffect(() => {
    if (!enabled || autoChecked) return
    autoChecked = true
    checkForUpdates().catch((err) => console.warn('Could not check for updates:', err))
  }, [enabled])
}
