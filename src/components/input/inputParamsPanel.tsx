import { useEffect, useRef, useState } from 'react'
import { GIF_FRAME_COUNT_RANGE, GIF_FRAME_DURATION_RANGE, IMAGE_COMPLEXITIES, type ApiProfile, type AppSettings, type BatchProgress, type BatchPromptMode, type CustomProviderImageSize, type ImageParameterControl, type ParamDisabledReasons, type TaskParams } from '../../types'
import { DEFAULT_BATCH_PROMPT_CONCURRENCY, normalizeBatchPromptConcurrency } from '../../lib/batchPrompts'
import { isTauri } from '../../lib/platform'
import { getImageModelFamily } from '../../lib/imageModels'
import { getImageModelOptions, getImageModelParams } from '../../lib/imageModelParams'
import { getImageSearchSupport, getImageThinkingSupport } from '../../lib/imageSearch'
import type { ApiProfileModelGroup } from '../../lib/apiProfiles'
import { useHintTooltip } from '../../hooks/useHintTooltip'
import { dismissAllTooltips } from '../../lib/tooltipDismiss'
import Select, { type SelectOption } from '../Select'
import ModelPicker from './ModelPicker'
import ButtonTooltip from './buttonTooltip'
import ParamPopoverChip, { CHIP_BASE_CLASS, CHIP_IDLE_CLASS } from './paramPopoverChip'

const CHIP_CLASS = `${CHIP_BASE_CLASS} ${CHIP_IDLE_CLASS}`
const CHIP_DISABLED_CLASS = 'h-8 px-3.5 rounded-full bg-black/[0.03] dark:bg-white/[0.04] opacity-50 cursor-not-allowed text-xs text-gray-700 dark:text-gray-200'
// Match the dropdown height so spacing stays consistent across control rows.
const ROW_CLASS = 'relative flex min-h-[30px] items-center justify-between gap-3'
const ROW_LABEL_CLASS = 'text-gray-500 dark:text-gray-400'
const CONTROL_DISABLED_CLASS = 'px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.04] opacity-50 cursor-not-allowed text-xs transition-all duration-200'

type BatchSettingsPatch = Partial<Pick<AppSettings, 'batchPromptEnabled' | 'batchPromptMode' | 'batchPromptConcurrencyLimited' | 'batchPromptConcurrency'>>

function ImageSearchToggle({ label, hint: hintText, checked, reason, onToggle }: { label: string; hint: string; checked: boolean; reason?: string; onToggle: () => void }) {
  const hint = useHintTooltip()
  return (
    <div
      className={ROW_CLASS}
      onMouseEnter={hint.show}
      onMouseLeave={hint.hide}
      onTouchStart={hint.startTouch}
      onTouchEnd={hint.clearTimer}
      onTouchCancel={hint.hide}
      onClick={reason ? hint.show : undefined}
      onFocus={hint.show}
      onBlur={hint.hide}
      tabIndex={reason ? 0 : undefined}
    >
      <span className={ROW_LABEL_CLASS}>{label}</span>
      <Switch label={label} checked={!reason && checked} disabled={Boolean(reason)} onToggle={onToggle} />
      <ButtonTooltip
        visible={hint.visible}
        text={reason ?? hintText}
      />
    </div>
  )
}

function Switch({ checked, disabled, label, onToggle }: { checked: boolean; disabled?: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      className={`relative inline-flex h-4 w-7 flex-shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
    >
      <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
    </button>
  )
}

/** Keep the saved value if the input is empty or invalid. */
function parseConcurrency(input: string, fallback: number) {
  const parsed = Number(input)
  return input.trim() && Number.isFinite(parsed) ? normalizeBatchPromptConcurrency(parsed) : fallback
}

/** Initialize the concurrency field on popup open and warn about high values while typing. */
function ConcurrencyInput({ value, disabled, onCommit }: { value: number; disabled: boolean; onCommit: (value: number) => void }) {
  const [input, setInput] = useState(String(value))
  const [focused, setFocused] = useState(false)
  const latestRef = useRef({ input, value, onCommit })
  latestRef.current = { input, value, onCommit }

  // Commit on unmount because dismissing the popup does not blur its input first.
  useEffect(() => () => {
    const latest = latestRef.current
    const next = parseConcurrency(latest.input, latest.value)
    if (next !== latest.value) latest.onCommit(next)
  }, [])

  const commit = () => {
    const next = parseConcurrency(input, value)
    setInput(String(next))
    if (next !== value) onCommit(next)
  }

  return (
    <>
      <input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          commit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        disabled={disabled}
        type="number"
        min={1}
        className={`w-28 px-3 py-1.5 rounded-xl border border-transparent focus:border-blue-300 dark:focus:border-blue-500/50 focus:outline-none text-xs transition-all duration-200 ${
          disabled ? 'bg-black/[0.03] dark:bg-white/[0.04] opacity-50 cursor-not-allowed' : 'bg-black/[0.04] dark:bg-white/[0.06]'
        }`}
      />
      <ButtonTooltip
        visible={focused && Number(input) > DEFAULT_BATCH_PROMPT_CONCURRENCY}
        text={`More than ${DEFAULT_BATCH_PROMPT_CONCURRENCY} simultaneous requests may slow down the ${isTauri ? 'desktop app' : 'browser'} or hit provider rate limits`}
      />
    </>
  )
}

/** Clamp GIF frame values to the limits and retain the saved value for empty or invalid input. */
function GifParamInput({ value, range, onCommit }: {
  value: number
  range: { min: number; max: number }
  onCommit: (value: number) => void
}) {
  const [input, setInput] = useState(String(value))
  const latestRef = useRef({ input, value, onCommit })
  latestRef.current = { input, value, onCommit }

  const parse = (text: string, fallback: number) => {
    const parsed = Number(text)
    if (!text.trim() || !Number.isFinite(parsed)) return fallback
    return Math.min(range.max, Math.max(range.min, Math.round(parsed)))
  }

  // Commit on unmount because dismissing the popup does not blur its input first.
  useEffect(() => () => {
    const latest = latestRef.current
    const next = parse(latest.input, latest.value)
    if (next !== latest.value) latest.onCommit(next)
  }, [])

  return (
    <input
      value={input}
      onChange={(e) => setInput(e.target.value)}
      onBlur={() => {
        const next = parse(input, value)
        setInput(String(next))
        if (next !== value) onCommit(next)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      type="number"
      min={range.min}
      max={range.max}
      className="w-28 px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] focus:border-blue-300 dark:focus:border-blue-500/50 focus:outline-none text-xs transition-all duration-200"
    />
  )
}

interface HintTooltipState {
  visible: boolean
  show: () => void
  hide: () => void
  clearTimer: () => void
  startTouch: () => void
}

export default function InputParamsPanel({
  params,
  setParams,
  activeProfile,
  imageSize,
  searchSupport,
  thinkingSupport,
  modelGroups,
  activeProfileId,
  canSwitchProfile,
  onModelChange,
  onOpenSettings,
  isFalProvider,
  displaySize,
  qualityOptions,
  parameterControls,
  selectClass,
  transparentOutputAvailable,
  showTransparentOutputControl,
  transparentOutputHint,
  onTransparentOutputMenuOpenChange,
  compressionHint,
  compressionDisabled,
  outputCompressionInput,
  setOutputCompressionInput,
  commitOutputCompression,
  moderationHint,
  moderationDisabled,
  complexityHint,
  disabledReasons,
  hasInputImages,
  agentAutoImageCount,
  outputImageLimit,
  nInput,
  setNInputFocused,
  commitN,
  handleNInputChange,
  handleNLimitIncreaseAttempt,
  showAgentNHint,
  hideNLimitHint,
  startAgentNHintTouch,
  clearAgentNHintTouchTimer,
  nLimitHint,
  nLimitHintText,
  streamConcurrentByN,
  streamConcurrentHint,
  sizeHint,
  qualityHint,
  onOpenSizePicker,
  showBatch,
  batchEnabled,
  batchMode,
  batchConcurrencyLimited,
  batchConcurrency,
  batchPromptCount,
  batchProgress,
  onBatchChange,
  onStopBatch,
}: {
  params: TaskParams
  setParams: (patch: Partial<TaskParams>) => void
  activeProfile: ApiProfile
  imageSize?: CustomProviderImageSize
  searchSupport: ReturnType<typeof getImageSearchSupport>
  thinkingSupport: ReturnType<typeof getImageThinkingSupport>
  modelGroups: ApiProfileModelGroup[]
  activeProfileId: string
  canSwitchProfile: boolean
  onModelChange: (profileId: string, model: string) => void
  onOpenSettings: () => void
  isFalProvider: boolean
  displaySize: string
  qualityOptions: SelectOption[]
  parameterControls: Record<keyof TaskParams, ImageParameterControl>
  selectClass: string
  transparentOutputAvailable: boolean
  showTransparentOutputControl: boolean
  transparentOutputHint: HintTooltipState
  onTransparentOutputMenuOpenChange: (open: boolean) => void
  compressionHint: HintTooltipState
  compressionDisabled: boolean
  outputCompressionInput: string
  setOutputCompressionInput: (value: string) => void
  commitOutputCompression: () => void
  moderationHint: HintTooltipState
  moderationDisabled: boolean
  complexityHint: HintTooltipState
  disabledReasons: ParamDisabledReasons
  hasInputImages: boolean
  agentAutoImageCount: boolean
  outputImageLimit: number
  nInput: string
  setNInputFocused: (focused: boolean) => void
  commitN: () => void
  handleNInputChange: (value: string) => void
  handleNLimitIncreaseAttempt: (preventDefault: () => void) => void
  showAgentNHint: () => void
  hideNLimitHint: () => void
  startAgentNHintTouch: () => void
  clearAgentNHintTouchTimer: () => void
  nLimitHint: HintTooltipState
  nLimitHintText: string
  streamConcurrentByN: boolean
  streamConcurrentHint: HintTooltipState
  sizeHint: HintTooltipState
  qualityHint: HintTooltipState
  onOpenSizePicker: () => void
  showBatch: boolean
  batchEnabled: boolean
  batchMode: BatchPromptMode
  batchConcurrencyLimited: boolean
  batchConcurrency: number
  batchPromptCount: number
  batchProgress: BatchProgress | null
  onBatchChange: (patch: BatchSettingsPatch) => void
  onStopBatch: () => void
}) {
  // The collapsed summary includes current values for supported controls.
  const family = getImageModelFamily(activeProfile)
  const sizeFamily = imageSize ? imageSize.mode === 'pixels' ? null : 'custom' : family
  const modelOptionsForImage = getImageModelOptions(activeProfile, imageSize)
  const modelParams = getImageModelParams(activeProfile, params, imageSize)
  const resolutionHint = useHintTooltip({ enabled: () => !modelOptionsForImage.resolutions.length })
  const thinkingHint = useHintTooltip({ enabled: () => Boolean(thinkingSupport.reason) })
  const qualityDisabled = Boolean(parameterControls.quality.disabledReason)
  const formatDisabled = Boolean(parameterControls.output_format.disabledReason)
  const formatHint = useHintTooltip({ enabled: () => formatDisabled })
  const thinkingValue = thinkingSupport.levels.includes(params.thinking_level ?? '') ? params.thinking_level! : 'auto'
  const isGif = params.output_format === 'gif'
  const background = params.background ?? 'auto'
  const backgroundProps = {
    value: background,
    options: parameterControls.background.options ?? [],
    onChange: (val: string) => setParams({ background: val as TaskParams['background'], transparent_output: val === 'transparent' }),
    onOpenChange: onTransparentOutputMenuOpenChange,
  }
  const backgroundHintEvents = {
    onMouseEnter: transparentOutputHint.show,
    onMouseLeave: transparentOutputHint.hide,
    onTouchStart: transparentOutputHint.startTouch,
    onTouchEnd: transparentOutputHint.clearTimer,
    onTouchCancel: transparentOutputHint.hide,
    onClick: transparentOutputHint.show,
  }
  const backgroundHint = parameterControls.background.hint && <ButtonTooltip visible={transparentOutputHint.visible} text={parameterControls.background.hint} />
  const moreSummary = (
    family === 'gemini'
      ? [
          thinkingSupport.reason ? null : `Thinking level: ${thinkingValue}`,
          params.google_search && !searchSupport.googleSearch ? 'Google Search' : null,
          params.image_search && !searchSupport.imageSearch ? 'Image Search' : null,
          transparentOutputAvailable ? `Transparency: ${Boolean(params.transparent_output)}` : null,
        ]
      : [
          disabledReasons.complexity ? null : `Complexity: ${params.complexity}`,
          params.output_format.toUpperCase(),
          isGif ? `${params.frame_count} frames` : null,
          transparentOutputAvailable ? `Background: ${backgroundProps.options.find((option) => option.value === background)?.label ?? 'Auto'}` : null,
          showTransparentOutputControl || compressionDisabled ? null : `Compression: ${outputCompressionInput || 'Default'}`,
          moderationDisabled ? null : `Moderation: ${params.moderation}`,
        ]
  ).filter(Boolean).join(' · ')
  const prefix = (text: string) => <span className="mr-1.5 text-gray-400 dark:text-gray-500">{text}</span>

  const batchSummary = batchProgress
    ? `${batchProgress.finished}/${batchProgress.total}`
    : batchEnabled ? `${batchPromptCount} prompts` : undefined

  return (
    <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0 text-xs">
      <div className="min-w-0 max-w-full max-sm:flex-auto">
        <ModelPicker
          value={activeProfile.model}
          groups={modelGroups}
          activeProfileId={activeProfileId}
          canSwitchProfile={canSwitchProfile}
          onChange={onModelChange}
          onOpenSettings={onOpenSettings}
        />
      </div>
      {sizeFamily && sizeFamily !== 'seedream' && (
        <>
          <div className="max-sm:flex-auto sm:shrink-0">
            <Select
              value={modelParams.aspect_ratio}
              onChange={(value) => setParams({ aspect_ratio: String(value) })}
              options={parameterControls.aspect_ratio.options ?? []}
              prefix={prefix('Aspect ratio')}
              menuClassName="min-w-max"
              className={CHIP_CLASS}
            />
          </div>
          <div
            className="relative max-sm:flex-auto sm:shrink-0"
            onMouseEnter={resolutionHint.show}
            onMouseLeave={resolutionHint.hide}
            onTouchStart={resolutionHint.startTouch}
            onTouchEnd={resolutionHint.clearTimer}
            onTouchCancel={resolutionHint.hide}
            onClick={resolutionHint.show}
          >
            <Select
              value={modelParams.resolution ?? 'auto'}
              onChange={(value) => setParams({ resolution: String(value) })}
              options={parameterControls.resolution.options ?? []}
              disabled={!modelOptionsForImage.resolutions.length}
              prefix={prefix('Resolution')}
              menuClassName="min-w-max"
              className={modelOptionsForImage.resolutions.length ? CHIP_CLASS : CHIP_DISABLED_CLASS}
            />
            <ButtonTooltip visible={!modelOptionsForImage.resolutions.length && resolutionHint.visible} text="This model does not support the resolution setting" />
          </div>
        </>
      )}
      {family === 'grok' && (
        <div
          className="relative max-sm:flex-auto sm:shrink-0"
          onMouseEnter={qualityHint.show}
          onMouseLeave={qualityHint.hide}
          onTouchStart={qualityHint.startTouch}
          onTouchEnd={qualityHint.clearTimer}
          onTouchCancel={qualityHint.hide}
          onClick={qualityHint.show}
        >
          <Select
            value={modelParams.quality ?? 'auto'}
            onChange={(value) => setParams({ quality: value as TaskParams['quality'] })}
            options={qualityOptions}
            disabled={qualityDisabled}
            prefix={prefix('Quality')}
            menuClassName="min-w-max"
            className={qualityDisabled ? CHIP_DISABLED_CLASS : CHIP_CLASS}
          />
          <ButtonTooltip visible={qualityDisabled && qualityHint.visible} text="This model does not support the quality setting" />
        </div>
      )}
      {(!sizeFamily || sizeFamily === 'seedream') && (
        <div
          className="relative max-sm:flex-auto sm:shrink-0"
          onMouseEnter={sizeHint.show}
          onMouseLeave={sizeHint.hide}
          onTouchStart={sizeHint.startTouch}
          onTouchEnd={sizeHint.clearTimer}
          onTouchCancel={sizeHint.hide}
          onClick={sizeHint.show}
        >
          <button
            type="button"
            onClick={() => { dismissAllTooltips(); onOpenSizePicker() }}
            className={`flex w-full items-center ${CHIP_CLASS}`}
          >
            {prefix('Size')}
            <span className="font-mono">{displaySize}</span>
          </button>
          <ButtonTooltip
            visible={(Boolean(disabledReasons.autoSize) || activeProfile.codexCli) && sizeHint.visible}
            text={disabledReasons.autoSize ?? 'Codex CLI passes the size as a prompt instruction'}
          />
        </div>
      )}
      {!family && (
        <div
          className="relative max-sm:flex-auto sm:shrink-0"
          onMouseEnter={qualityHint.show}
          onMouseLeave={qualityHint.hide}
          onTouchStart={qualityHint.startTouch}
          onTouchEnd={qualityHint.clearTimer}
          onTouchCancel={qualityHint.hide}
          onClick={qualityHint.show}
        >
          <Select
            value={activeProfile.codexCli ? 'auto' : isFalProvider && params.quality === 'auto' ? 'high' : params.quality}
            onChange={(val) => {
              if (!activeProfile.codexCli) setParams({ quality: val as TaskParams['quality'] })
            }}
            options={qualityOptions}
            disabled={activeProfile.codexCli}
            prefix={prefix('Quality')}
            menuClassName="min-w-max"
            className={activeProfile.codexCli ? CHIP_DISABLED_CLASS : CHIP_CLASS}
          />
          <ButtonTooltip
            visible={activeProfile.codexCli && qualityHint.visible}
            text="Codex CLI does not support the quality setting"
          />
        </div>
      )}
      <label
        className={`relative flex items-center max-sm:flex-auto sm:shrink-0 ${agentAutoImageCount ? CHIP_DISABLED_CLASS : `${CHIP_CLASS} cursor-text`}`}
        onMouseEnter={() => { showAgentNHint(); streamConcurrentHint.show() }}
        onMouseLeave={() => { hideNLimitHint(); streamConcurrentHint.hide() }}
        onTouchStart={() => { startAgentNHintTouch(); streamConcurrentHint.startTouch() }}
        onTouchEnd={() => { clearAgentNHintTouchTimer(); streamConcurrentHint.clearTimer() }}
        onTouchCancel={() => {
          clearAgentNHintTouchTimer()
          hideNLimitHint()
          streamConcurrentHint.hide()
        }}
        onClick={() => { showAgentNHint(); streamConcurrentHint.show() }}
      >
        {prefix('Count')}
        <input
          value={nInput}
          onChange={(e) => handleNInputChange(e.target.value)}
          onFocus={() => setNInputFocused(true)}
          onBlur={() => {
            setNInputFocused(false)
            commitN()
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              handleNLimitIncreaseAttempt(() => e.preventDefault())
            }
          }}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              handleNLimitIncreaseAttempt(() => e.preventDefault())
            }
          }}
          disabled={agentAutoImageCount}
          type={agentAutoImageCount ? 'text' : 'number'}
          min={agentAutoImageCount ? undefined : 1}
          max={agentAutoImageCount ? undefined : outputImageLimit}
          style={{ width: `${Math.max(1, nInput.length)}ch` }}
          className="bg-transparent text-xs focus:outline-none disabled:cursor-not-allowed [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <ButtonTooltip visible={nLimitHint.visible} text={nLimitHintText} />
        <ButtonTooltip visible={streamConcurrentByN && streamConcurrentHint.visible && !nLimitHint.visible} text="Requests for more than one image run as separate requests in parallel" />
      </label>

      {family === 'seedream' && (
        <>
          <div className="max-sm:flex-auto sm:shrink-0">
            <Select
              value={params.output_format === 'jpeg' ? 'jpeg' : 'png'}
              onChange={(val) => {
                const format = val as TaskParams['output_format']
                setParams({ output_format: format, ...(format === 'jpeg' ? { transparent_output: false, background: params.background === 'transparent' ? 'opaque' as const : params.background } : {}) })
              }}
              options={parameterControls.output_format.options ?? []}
              prefix={prefix('Format')}
              className={CHIP_CLASS}
            />
          </div>
          {transparentOutputAvailable && (
            <div className="relative max-sm:flex-auto sm:shrink-0" {...backgroundHintEvents}>
              <Select {...backgroundProps} prefix={prefix('Background')} className={CHIP_CLASS} />
              {backgroundHint}
            </div>
          )}
          <div className="max-sm:flex-auto sm:shrink-0">
            <Select
              value={String(params.watermark ?? false)}
              onChange={(val) => setParams({ watermark: val === 'true' })}
              options={[{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }]}
              prefix={prefix('Watermark')}
              className={CHIP_CLASS}
            />
          </div>
        </>
      )}
      {family === 'grok' && transparentOutputAvailable && (
        <div
          className="relative max-sm:flex-auto sm:shrink-0"
          onMouseEnter={transparentOutputHint.show}
          onMouseLeave={transparentOutputHint.hide}
          onTouchStart={transparentOutputHint.startTouch}
          onTouchEnd={transparentOutputHint.clearTimer}
          onTouchCancel={transparentOutputHint.hide}
          onClick={transparentOutputHint.show}
        >
          <Select
            value={params.transparent_output ? 'on' : 'off'}
            onChange={(value) => setParams({ transparent_output: value === 'on' })}
            options={[
              { label: 'false', value: 'off' },
              { label: 'true', value: 'on' },
            ]}
            prefix={prefix('Transparent background')}
            menuClassName="min-w-max"
            className={CHIP_CLASS}
            onOpenChange={onTransparentOutputMenuOpenChange}
          />
          <ButtonTooltip visible={transparentOutputHint.visible} text="This model uses local post-processing to make the background transparent" />
        </div>
      )}
      {family !== 'grok' && family !== 'seedream' && (
        // Use 5rem as the wrapping minimum and let the summary grow to fill the row before truncating.
        <ParamPopoverChip label="More" summary={moreSummary} className="sm:basis-20 sm:grow sm:max-w-max">
          {family === 'gemini' && (
            <>
              <div
                className={ROW_CLASS}
                onMouseEnter={thinkingHint.show}
                onMouseLeave={thinkingHint.hide}
                onTouchStart={thinkingHint.startTouch}
                onTouchEnd={thinkingHint.clearTimer}
                onTouchCancel={thinkingHint.hide}
                onClick={thinkingHint.show}
              >
                <span className={ROW_LABEL_CLASS}>Thinking level</span>
                <div className="w-28">
                  <Select
                    value={thinkingValue}
                    onChange={(value) => setParams({ thinking_level: value as TaskParams['thinking_level'] })}
                    options={parameterControls.thinking_level.options ?? []}
                    disabled={Boolean(thinkingSupport.reason)}
                    className={thinkingSupport.reason ? CONTROL_DISABLED_CLASS : selectClass}
                  />
                </div>
                <ButtonTooltip visible={Boolean(thinkingSupport.reason) && thinkingHint.visible} text={thinkingSupport.reason} />
              </div>
              <ImageSearchToggle
                label="Google Search"
                hint="Search the web for context to use in image generation"
                checked={Boolean(params.google_search)}
                reason={searchSupport.googleSearch}
                onToggle={() => setParams({ google_search: !params.google_search })}
              />
              <ImageSearchToggle
                label="Image Search"
                hint="Search the web for visual references"
                checked={Boolean(params.image_search)}
                reason={searchSupport.imageSearch}
                onToggle={() => setParams({ image_search: !params.image_search })}
              />
            </>
          )}
          {family === 'gemini' && transparentOutputAvailable && (
            <div
              className={ROW_CLASS}
              onMouseEnter={transparentOutputHint.show}
              onMouseLeave={transparentOutputHint.hide}
              onTouchStart={transparentOutputHint.startTouch}
              onTouchEnd={transparentOutputHint.clearTimer}
              onTouchCancel={transparentOutputHint.hide}
              onClick={transparentOutputHint.show}
            >
              <span className={ROW_LABEL_CLASS}>Transparent background</span>
              <div className="w-28">
                <Select
                  value={params.transparent_output ? 'on' : 'off'}
                  onChange={(value) => setParams({ transparent_output: value === 'on' })}
                  options={[
                    { label: 'false', value: 'off' },
                    { label: 'true', value: 'on' },
                  ]}
                  className={selectClass}
                  onOpenChange={onTransparentOutputMenuOpenChange}
                />
              </div>
              <ButtonTooltip
                visible={transparentOutputHint.visible}
                text="This model uses local post-processing to make the background transparent"
              />
            </div>
          )}
          {!family && (
            <>
              <div
                className={ROW_CLASS}
                onMouseEnter={complexityHint.show}
                onMouseLeave={complexityHint.hide}
                onTouchStart={complexityHint.startTouch}
                onTouchEnd={complexityHint.clearTimer}
                onTouchCancel={complexityHint.hide}
                onClick={complexityHint.show}
              >
                <span className={ROW_LABEL_CLASS}>Complexity</span>
                <div className="w-28">
                  <Select
                    value={disabledReasons.complexity ? 'auto' : params.complexity}
                    onChange={(val) => {
                      if (!disabledReasons.complexity) setParams({ complexity: val as TaskParams['complexity'] })
                    }}
                    options={IMAGE_COMPLEXITIES.map((value) => ({ label: value, value }))}
                    disabled={Boolean(disabledReasons.complexity)}
                    className={disabledReasons.complexity ? CONTROL_DISABLED_CLASS : selectClass}
                  />
                </div>
                <ButtonTooltip
                  visible={Boolean(disabledReasons.complexity) && complexityHint.visible}
                  text={disabledReasons.complexity}
                />
              </div>
              <div
                className={ROW_CLASS}
                onMouseEnter={formatHint.show}
                onMouseLeave={formatHint.hide}
                onTouchStart={formatHint.startTouch}
                onTouchEnd={formatHint.clearTimer}
                onTouchCancel={formatHint.hide}
                onClick={formatHint.show}
              >
                <span className={ROW_LABEL_CLASS}>Format</span>
                <div className="w-28">
                  <Select
                    value={formatDisabled ? 'png' : params.output_format}
                    onChange={(val) => {
                      if (formatDisabled) return
                      setParams({
                        output_format: val as TaskParams['output_format'],
                        ...(val === 'png' || val === 'svg' || val === 'gif' ? { output_compression: null } : {}),
                        ...(val === 'jpeg' && background === 'transparent' ? { transparent_output: false, background: 'opaque' } : {}),
                      })
                    }}
                    options={parameterControls.output_format.options ?? []}
                    disabled={formatDisabled}
                    className={formatDisabled ? CONTROL_DISABLED_CLASS : selectClass}
                  />
                </div>
                <ButtonTooltip visible={formatDisabled && formatHint.visible} text={parameterControls.output_format.disabledReason} />
              </div>
              {isGif && (
                <>
                  <label className={ROW_CLASS}>
                    <span className={ROW_LABEL_CLASS}>Frames</span>
                    <GifParamInput
                      value={params.frame_count}
                      range={GIF_FRAME_COUNT_RANGE}
                      onCommit={(frame_count) => setParams({ frame_count })}
                    />
                  </label>
                  <label className={ROW_CLASS}>
                    <span className={ROW_LABEL_CLASS}>Frame duration (ms)</span>
                    <GifParamInput
                      value={params.frame_duration_ms}
                      range={GIF_FRAME_DURATION_RANGE}
                      onCommit={(frame_duration_ms) => setParams({ frame_duration_ms })}
                    />
                  </label>
                </>
              )}
              {transparentOutputAvailable && (
                <div className={ROW_CLASS} {...backgroundHintEvents}>
                  <span className={ROW_LABEL_CLASS}>Background</span>
                  <div className="w-28">
                    <Select {...backgroundProps} className={selectClass} />
                  </div>
                  {backgroundHint}
                </div>
              )}
              {!showTransparentOutputControl && (
                <label
                  className={ROW_CLASS}
                  onMouseEnter={compressionHint.show}
                  onMouseLeave={compressionHint.hide}
                  onTouchStart={compressionHint.startTouch}
                  onTouchEnd={compressionHint.clearTimer}
                  onTouchCancel={compressionHint.hide}
                  onClick={compressionHint.show}
                >
                  <span className={ROW_LABEL_CLASS}>Compression</span>
                  <input
                    value={outputCompressionInput}
                    onChange={(e) => setOutputCompressionInput(e.target.value)}
                    onBlur={commitOutputCompression}
                    disabled={compressionDisabled}
                    type="number"
                    min={0}
                    max={100}
                    placeholder="0-100"
                    className={`w-28 px-3 py-1.5 rounded-xl border border-transparent focus:border-blue-300 dark:focus:border-blue-500/50 focus:outline-none text-xs transition-all duration-200 ${
                      compressionDisabled
                        ? 'bg-black/[0.03] dark:bg-white/[0.04] opacity-50 cursor-not-allowed'
                        : 'bg-black/[0.04] dark:bg-white/[0.06]'
                      }`}
                  />
                  <ButtonTooltip
                    visible={compressionHint.visible}
                    text={parameterControls.output_compression.disabledReason}
                  />
                </label>
              )}
              <div
                className={ROW_CLASS}
                onMouseEnter={moderationHint.show}
                onMouseLeave={moderationHint.hide}
                onTouchStart={moderationHint.startTouch}
                onTouchEnd={moderationHint.clearTimer}
                onTouchCancel={moderationHint.hide}
                onClick={moderationHint.show}
              >
                <span className={ROW_LABEL_CLASS}>Moderation</span>
                <div className="w-28">
                  <Select
                    value={moderationDisabled ? 'auto' : params.moderation}
                    onChange={(val) => {
                      if (!moderationDisabled) setParams({ moderation: val as TaskParams['moderation'] })
                    }}
                    options={[
                      { label: 'auto', value: 'auto' },
                      { label: 'low', value: 'low' },
                    ]}
                    disabled={moderationDisabled}
                    className={moderationDisabled ? CONTROL_DISABLED_CLASS : selectClass}
                  />
                </div>
                <ButtonTooltip
                  visible={moderationDisabled && moderationHint.visible}
                  text={parameterControls.moderation.disabledReason}
                />
              </div>
            </>
          )}
        </ParamPopoverChip>
      )}
      {showBatch && (
        <ParamPopoverChip label="Batch" summary={batchSummary} active={batchEnabled || Boolean(batchProgress)} className="sm:shrink-0">
          <div className={ROW_CLASS}>
            <span className={ROW_LABEL_CLASS}>Submit multiple prompts</span>
            <Switch
              checked={batchEnabled}
              disabled={Boolean(batchProgress)}
              label="Submit multiple prompts"
              onToggle={() => onBatchChange({ batchPromptEnabled: !batchEnabled })}
            />
          </div>
          {batchEnabled && (
            <>
              <div className={ROW_CLASS}>
                <span className={ROW_LABEL_CLASS}>Execution</span>
                <div className="w-28">
                  <Select
                    value={batchMode}
                    onChange={(val) => onBatchChange({ batchPromptMode: val as BatchPromptMode })}
                    options={[
                      { label: 'Queue', value: 'queue' },
                      { label: 'Parallel', value: 'concurrent' },
                    ]}
                    disabled={Boolean(batchProgress)}
                    className={batchProgress ? CONTROL_DISABLED_CLASS : selectClass}
                  />
                </div>
              </div>
              {batchMode === 'concurrent' && (
                <div className={ROW_CLASS}>
                  <span className={ROW_LABEL_CLASS}>Limit concurrent requests</span>
                  <Switch
                    checked={batchConcurrencyLimited}
                    disabled={Boolean(batchProgress)}
                    label="Limit concurrent requests"
                    onToggle={() => onBatchChange({ batchPromptConcurrencyLimited: !batchConcurrencyLimited })}
                  />
                </div>
              )}
              {batchMode === 'concurrent' && batchConcurrencyLimited && (
                <label className={ROW_CLASS}>
                  <span className={ROW_LABEL_CLASS}>Concurrent requests</span>
                  <ConcurrencyInput
                    value={batchConcurrency}
                    disabled={Boolean(batchProgress)}
                    onCommit={(value) => onBatchChange({ batchPromptConcurrency: value })}
                  />
                </label>
              )}
              {batchMode === 'concurrent' && !batchConcurrencyLimited && (
                <p className="rounded-lg bg-amber-500/[0.1] px-2.5 py-2 text-[11px] leading-relaxed text-amber-700 dark:bg-amber-500/[0.14] dark:text-amber-400/90">
                  With no limit, all requests start at once. Large batches can make the{isTauri ? 'desktop app' : 'browser'} slow or unresponsive and can hit provider rate limits.
                </p>
              )}
              <p className="text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
                Separate prompts with two blank lines. Current count: {batchPromptCount} . The same reference images and settings apply to every prompt.
              </p>
            </>
          )}
          {batchProgress && (
            <div className={ROW_CLASS}>
              <span className={ROW_LABEL_CLASS}>
                Completed {batchProgress.finished} / {batchProgress.total}
              </span>
              <button
                type="button"
                onClick={onStopBatch}
                className="rounded-xl bg-red-500/[0.12] px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/[0.18] dark:bg-red-500/[0.18] dark:text-red-400/90 dark:hover:bg-red-500/[0.25]"
              >
                Stop batch
              </button>
            </div>
          )}
        </ParamPopoverChip>
      )}
    </div>
  )
}
