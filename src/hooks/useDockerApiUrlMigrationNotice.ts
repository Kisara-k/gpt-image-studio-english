import { useEffect } from 'react'
import { useStore } from '../store'
import { readRuntimeEnv } from '../lib/runtimeEnv'

const NOTICE_KEY = 'docker-api-url-migration-notice-v1'

export function useDockerApiUrlMigrationNotice() {
  const setConfirmDialog = useStore((s) => s.setConfirmDialog)

  useEffect(() => {
    if (readRuntimeEnv(import.meta.env.VITE_DOCKER_DEPLOYMENT) !== 'true') return
    if (readRuntimeEnv(import.meta.env.VITE_DOCKER_LEGACY_API_URL_USED) !== 'true') return
    if (localStorage.getItem(NOTICE_KEY) === 'true') return

    const dismiss = () => {
      localStorage.setItem(NOTICE_KEY, 'true')
    }

    setConfirmDialog({
      title: 'Docker configuration changed',
      message: 'The Docker environment variable `API_URL` has been split into `DEFAULT_API_URL` and `API_PROXY_URL`.\n\n`DEFAULT_API_URL` sets the default API address in Settings. `API_PROXY_URL` sets the upstream target for the Nginx API proxy inside the container.\n\n`API_URL` still serves as a fallback for both variables. Update your docker run or docker-compose configuration to set the new variables directly.',
      confirmText: 'Got it',
      showCancel: false,
      icon: 'info',
      minConfirmDelayMs: 3000,
      action: dismiss,
      cancelAction: dismiss,
    })
  }, [setConfirmDialog])
}
