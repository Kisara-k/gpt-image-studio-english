import { invoke } from '@tauri-apps/api/core'
import { attachLogger, LogLevel } from '@tauri-apps/plugin-log'

// Cap individual log entries to avoid dumping large values such as image data URLs.
const MAX_MESSAGE_LENGTH = 10000

function format(args: unknown[]) {
  return args.map((arg) => {
    if (typeof arg === 'string') return arg
    if (arg instanceof Error) return arg.stack ?? `${arg.name}: ${arg.message}`
    try {
      return JSON.stringify(arg) ?? String(arg)
    } catch {
      return String(arg)
    }
  }).join(' ').slice(0, MAX_MESSAGE_LENGTH)
    // Mask API keys in log files that could be attached to feedback. Leave console output intact.
    .replace(/(Bearer\s+|\bsk-)[A-Za-z0-9._-]{8,}/g, '$1***')
}

/**
 * Call the logging command directly. The plugin takes a fixed stack frame that would otherwise point to our console wrapper.
 * Set location to the console.warn or console.error call site. The minified location still distinguishes callers in a release build.
 * Uncaught exceptions and promise rejections carry their original stack in the message, so omit the handler's location.
 */
function write(level: LogLevel, args: unknown[], location?: string) {
  // Avoid calling console here because the wrapper would send the failure back to the log.
  void invoke('plugin:log|log', { level, message: format(args), location }).catch(() => {})
}

/** Convert the wrapper's caller to the plugin's function@file:line:column format. The stack has Error, this function, the wrapper, then the caller. */
function callerLocation() {
  const frame = new Error().stack?.split('\n')[3]?.trim().replace(/^at\s+/, '')
  if (!frame) return
  // V8 omits the name and parentheses for anonymous frames. Supply <anonymous>@ to match the plugin.
  return frame.endsWith(')') ? frame.replace(/^(.*?) \((.*)\)$/, '$1@$2') : `<anonymous>@${frame}`
}

/**
 * Install the desktop hook early so console warnings and errors appear both in the console and in the log file.
 * Also capture uncaught exceptions and unhandled promise rejections.
 */
export function installTauriLog() {
  const rawWarn = console.warn.bind(console)
  const rawError = console.error.bind(console)

  console.warn = (...args) => {
    rawWarn(...args)
    write(LogLevel.Warn, args, callerLocation())
  }
  console.error = (...args) => {
    rawError(...args)
    write(LogLevel.Error, args, callerLocation())
  }
  window.addEventListener('error', (e) => write(LogLevel.Error, ['Uncaught exception:', e.error ?? e.message]))
  window.addEventListener('unhandledrejection', (e) => write(LogLevel.Error, ['Unhandled Promise rejection:', e.reason]))

  // Use the original console for Rust log output to avoid sending it back through the wrapper.
  void attachLogger(({ level, message }) => (level === LogLevel.Error ? rawError : rawWarn)(message))
    .catch((err) => rawError('Could not listen for Rust logs:', err))
}

/** The Rust file target applies the switch. Frontend logging continues and file writes stop when disabled. */
export function setTauriLogEnabled(value: boolean) {
  void invoke('log_set_enabled', { enabled: value }).catch((err) => console.warn('Could not change logging settings:', err))
}

export async function openTauriLogDir() {
  await invoke('log_open_dir')
}
