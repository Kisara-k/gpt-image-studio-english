const DB_NAME = 'gpt-image-playground'
// v4 indexes thumbnailVersion to find missing thumbnails without reading image data.
const DB_VERSION = 4
export const STORE_TASKS = 'tasks'
export const STORE_IMAGES = 'images'
export const STORE_THUMBNAILS = 'thumbnails'
export const STORE_AGENT_CONVERSATIONS = 'agentConversations'
export const THUMBNAIL_VERSION_INDEX = 'thumbnailVersion'

let dbPromise: Promise<IDBDatabase> | null = null
let blocked = false
const blockedListeners = new Set<() => void>()

function setBlocked(value: boolean) {
  if (blocked === value) return
  blocked = value
  for (const listener of blockedListeners) listener()
}

/** An old connection in another tab can block upgrades. The open request resumes automatically when the connection closes. */
export function isDbBlocked() {
  return blocked
}

export function subscribeDbBlocked(listener: () => void) {
  blockedListeners.add(listener)
  return () => {
    blockedListeners.delete(listener)
  }
}

/** Reuse a connection until another tab needs an upgrade. Close it then and open it on the next access. */
export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      setBlocked(false)
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_TASKS)) {
        db.createObjectStore(STORE_TASKS, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORE_IMAGES)) {
        db.createObjectStore(STORE_IMAGES, { keyPath: 'id' })
      }
      const thumbnails = db.objectStoreNames.contains(STORE_THUMBNAILS)
        ? req.transaction!.objectStore(STORE_THUMBNAILS)
        : db.createObjectStore(STORE_THUMBNAILS, { keyPath: 'id' })
      if (!thumbnails.indexNames.contains(THUMBNAIL_VERSION_INDEX)) {
        thumbnails.createIndex(THUMBNAIL_VERSION_INDEX, 'thumbnailVersion')
      }
      if (!db.objectStoreNames.contains(STORE_AGENT_CONVERSATIONS)) {
        db.createObjectStore(STORE_AGENT_CONVERSATIONS, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => {
      setBlocked(false)
      const db = req.result
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      db.onclose = () => {
        dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      setBlocked(false)
      dbPromise = null
      reject(req.error)
    }
    req.onblocked = () => {
      console.warn('The database upgrade is waiting for other tabs to close their connections')
      setBlocked(true)
    }
  })
  return dbPromise
}

/** Wait for transaction commit because quota and Blob errors can happen after the write request succeeds. */
export function dbTransaction<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode)
        const store = tx.objectStore(storeName)
        const req = fn(store)
        if (mode === 'readonly') {
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
          return
        }
        tx.oncomplete = () => resolve(req.result)
        tx.onerror = () => reject(tx.error ?? req.error)
        tx.onabort = () => reject(tx.error ?? req.error)
      }),
  )
}
