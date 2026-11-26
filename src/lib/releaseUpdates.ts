export const RELEASE_REPO = '88lin/gpt-image-studio'
export const RELEASES_PAGE_URL = `https://github.com/${RELEASE_REPO}/releases`
export const CLIENT_UPDATE_MANIFEST_URL = `${RELEASES_PAGE_URL}/latest/download/latest.json`
export const LICENSE_URL = `https://github.com/${RELEASE_REPO}/blob/main/LICENSE`
export const RELEASES_PER_PAGE = 10
// GitHub limits unauthenticated API access to 60 requests per hour. Reuse local results for an hour.
export const RELEASE_CACHE_TTL_MS = 60 * 60 * 1000
// Reuse cached results for one minute during manual checks to avoid repeat requests from consecutive clicks.
export const MANUAL_CHECK_MIN_INTERVAL_MS = 60 * 1000

export interface ReleaseInfo {
  tag: string
  /** Version number without the leading v. */
  version: string
  body: string
  publishedAt: string
  url: string
}

export interface ReleaseCache {
  fetchedAt: number
  /** Pages already loaded from the API. Zero means only the latest desktop version is known. The next API page is pages + 1. */
  pages: number
  hasMore: boolean
  releases: ReleaseInfo[]
}

export function getReleasesApiUrl(page: number) {
  return `https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=${RELEASES_PER_PAGE}&page=${page}`
}

/** Compare each numeric version segment in order, ignoring the leading v and any prerelease suffix. */
export function compareVersions(a: string, b: string) {
  const toParts = (v: string) => v.trim().replace(/^v/i, '').split(/[-+]/)[0].split('.').map((part) => Number.parseInt(part, 10) || 0)
  const aParts = toParts(a)
  const bParts = toParts(b)
  const length = Math.max(aParts.length, bParts.length)
  for (let i = 0; i < length; i += 1) {
    const diff = (aParts[i] ?? 0) - (bParts[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function normalizeRelease(raw: unknown): ReleaseInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (record.draft === true || record.prerelease === true) return null
  const tag = typeof record.tag_name === 'string' ? record.tag_name.trim() : ''
  if (!tag) return null
  return {
    tag,
    version: tag.replace(/^v/i, ''),
    body: typeof record.body === 'string' ? record.body : '',
    publishedAt: typeof record.published_at === 'string' ? record.published_at : '',
    url: typeof record.html_url === 'string' && record.html_url.startsWith('https://') ? record.html_url : `${RELEASES_PAGE_URL}/tag/${encodeURIComponent(tag)}`,
  }
}

/** Remove a matching version heading such as "## v0.7.17 (2026-10-08)" because the card already shows the version and date. */
export function stripReleaseHeading(body: string, version: string) {
  const lines = body.split(/\r?\n/)
  const idx = lines.findIndex((line) => line.trim())
  const heading = lines[idx]?.match(/^\s*#{1,6}\s+(.*)$/)
  if (!heading) return body
  // Match entire numeric segments so 0.7.1 does not match 0.7.17.
  if (!heading[1].match(/\d+(?:\.\d+)*/g)?.includes(version)) return body
  return lines.slice(idx + 1).join('\n').replace(/^(\s*\n)+/, '')
}

/** Parse one Releases API page. Use rawCount for pagination because the output omits drafts and prereleases. */
export function parseReleasePage(data: unknown) {
  if (!Array.isArray(data)) throw new Error('Invalid release data')
  return {
    rawCount: data.length,
    releases: data.map(normalizeRelease).filter((item): item is ReleaseInfo => item !== null),
  }
}

/** Read the version and release notes from the desktop update manifest. The updater verifies the installer and signature. */
export function parseUpdateManifest(data: unknown): ReleaseInfo {
  if (!data || typeof data !== 'object') throw new Error('Invalid desktop update data')
  const record = data as Record<string, unknown>
  const version = typeof record.version === 'string' ? record.version.trim().replace(/^v/i, '') : ''
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Invalid desktop update data')
  const tag = `v${version}`
  return {
    tag,
    version,
    body: typeof record.notes === 'string' ? record.notes : '',
    publishedAt: typeof record.pub_date === 'string' ? record.pub_date : '',
    url: `${RELEASES_PAGE_URL}/tag/${encodeURIComponent(tag)}`,
  }
}

/** Merge the new page into the cache. Page 1 starts a fresh list. */
export function mergeReleasePage(cache: ReleaseCache | null, page: number, result: ReturnType<typeof parseReleasePage>, now: number): ReleaseCache {
  const base = page === 1 || !cache ? [] : cache.releases
  const seen = new Set(base.map((item) => item.tag))
  return {
    fetchedAt: page === 1 || !cache ? now : cache.fetchedAt,
    pages: page,
    hasMore: result.rawCount >= RELEASES_PER_PAGE,
    releases: [...base, ...result.releases.filter((item) => !seen.has(item.tag))],
  }
}

/** Restore the local cache. Treat invalid data as a cache miss. */
export function parseReleaseCache(raw: string | null): ReleaseCache | null {
  if (!raw) return null
  try {
    const data = JSON.parse(raw) as Partial<ReleaseCache>
    if (typeof data.fetchedAt !== 'number' || typeof data.pages !== 'number' || !Array.isArray(data.releases)) return null
    const releases = parseReleasePage(data.releases.map((item: Partial<ReleaseInfo>) => ({
      tag_name: item?.tag,
      body: item?.body,
      published_at: item?.publishedAt,
      html_url: item?.url,
    }))).releases
    return { fetchedAt: data.fetchedAt, pages: data.pages, hasMore: data.hasMore === true, releases }
  } catch {
    return null
  }
}

export function isReleaseCacheFresh(cache: ReleaseCache | null, now: number, ttl = RELEASE_CACHE_TTL_MS): cache is ReleaseCache {
  // Treat a future timestamp as expired, since the clock may have moved backward.
  return Boolean(cache && (cache.pages > 0 || (cache.pages === 0 && cache.releases.length > 0)) && now >= cache.fetchedAt && now - cache.fetchedAt < ttl)
}

/** Notify only if the latest version is newer than both the current version and any skipped version. */
export function shouldShowUpdate(latest: ReleaseInfo | undefined, currentVersion: string, ignoredVersion: string) {
  if (!latest || compareVersions(latest.version, currentVersion) <= 0) return false
  return !ignoredVersion || compareVersions(latest.version, ignoredVersion) > 0
}
