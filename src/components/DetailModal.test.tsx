// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PARAMS, type TaskRecord } from '../types'
import { useStore } from '../store'
import { createDefaultOpenAIProfile, DEFAULT_SETTINGS, normalizeSettings } from '../lib/apiProfiles'
import { normalizeParamsForSettings } from '../lib/paramCompatibility'
import DetailModal from './DetailModal'

vi.mock('../store', async (importOriginal) => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  const actual = await importOriginal<typeof import('../store')>()
  return {
    ...actual,
    useStore: Object.assign(
      (selector: (state: ReturnType<typeof actual.useStore.getState>) => unknown) => selector(actual.useStore.getState()),
      actual.useStore,
    ),
  }
})

afterAll(() => vi.unstubAllGlobals())

function renderTask(overrides: Partial<TaskRecord>) {
  const task: TaskRecord = {
    id: 'example-task', prompt: 'example', params: DEFAULT_PARAMS,
    inputImageIds: [], outputImages: [], status: 'done', error: null,
    createdAt: 0, finishedAt: 1, elapsed: 1,
    ...overrides,
  }
  useStore.setState({ tasks: [task], detailTaskId: task.id })
  const el = document.createElement('div')
  el.innerHTML = renderToStaticMarkup(<DetailModal />)
  return el.querySelector('.grid.grid-cols-2')!.textContent!
}

describe('任务详情参数', () => {
  it.each([
    { outputImages: ['a', 'b'], visible: true },
    { outputImages: ['a'], outputErrors: [{ requestIndex: 0, error: '没有返回图片' }], visible: true },
    { outputImages: [], outputErrors: [{ requestIndex: 0, error: '失败' }, { requestIndex: 1, error: '失败' }], visible: true },
    { outputImages: ['a'], visible: false },
    { outputImages: [], outputErrors: [{ requestIndex: 0, error: '失败' }], visible: false },
    { outputImages: ['a', 'b'], status: 'running' as const, visible: false },
  ])('按剩余结果显示删除按钮：%j', ({ visible, ...overrides }) => {
    renderTask(overrides)
    const html = renderToStaticMarkup(<DetailModal />)
    expect(html.includes('aria-label="Delete result"')).toBe(visible)
    if (visible && overrides.outputImages.length > 1) {
      expect(html.indexOf('aria-label="Delete result"')).toBeLessThan(html.indexOf('aria-label="Download image"'))
    }
  })

  it('显示任务保存的附加提示词，关闭当前开关不影响旧任务', () => {
    useStore.setState({ settings: { ...useStore.getState().settings, imagePromptHints: false } })
    renderTask({ promptHints: { prefix: '生成图像：', suffix: '请使用 google:search 搜索相关信息。' } })
    const html = renderToStaticMarkup(<DetailModal />)
    expect(html).not.toContain('附加提示词')
    expect(html).toContain('生成图像：\nexample\n请使用 google:search 搜索相关信息。')
    renderTask({})
    expect(renderToStaticMarkup(<DetailModal />)).not.toContain('生成图像：')
  })

  it.each(['example', '生成图像：\nexample\n请使用 google:search 搜索相关信息。'])('附加提示词不导致原文被标记为 API 改写：%s', (revisedPrompt) => {
    renderTask({
      sourceMode: 'agent', apiProvider: 'google', apiModel: 'gemini-nano-banana-2.1',
      promptHints: { prefix: '生成图像：', suffix: '请使用 google:search 搜索相关信息。' },
      outputImages: ['example-image'], revisedPromptByImage: { 'example-image': revisedPrompt },
    })
    const html = renderToStaticMarkup(<DetailModal />)
    expect(html).not.toContain('bg-yellow-100')
  })

  it.each(['google', 'openai', 'custom-example'])('按任务模型显示 Gemini 参数，不受当前配置影响：%s', (apiProvider) => {
    const text = renderTask({
      apiProvider, apiModel: 'gemini-3.1-flash-image',
      params: { ...DEFAULT_PARAMS, aspect_ratio: '16:9', resolution: '2K', thinking_level: 'high', google_search: true, image_search: true, quality: 'high', complexity: 'high', output_format: 'webp' },
    })
    for (const label of ['Aspect ratio', '16:9', 'Resolution', '2K', 'Thinking level', 'Google Search', 'Image Search', 'Count', 'Transparent backgroundfalse']) expect(text).toContain(label)
    for (const label of ['Size', 'Quality', 'Complexity', 'Format', 'Compression', 'Moderation']) expect(text).not.toContain(label)
  })

  it.each(['xai', 'openai', 'custom-example'])('Grok 只在模型支持时显示质量：%s', (apiProvider) => {
    const params = { ...DEFAULT_PARAMS, aspect_ratio: '3:2', resolution: '2K', google_search: true, thinking_level: 'high' as const }
    for (const apiModel of ['grok-imagine-image', 'grok-imagine-image-2.0']) {
      const text = renderTask({ apiProvider, apiModel, params })
      expect(text.includes('Quality')).toBe(apiModel === 'grok-imagine-image-2.0')
      for (const label of ['Aspect ratio', 'Resolution', 'Count', 'Transparent backgroundfalse']) expect(text).toContain(label)
      for (const label of ['Search', 'Thinking level', 'Format', 'Moderation']) expect(text).not.toContain(label)
    }
  })

  it.each(['gemini-3.1-flash-image', 'grok-imagine-image-2.0'])('即使接口返回格式也不显示格式参数，保留透明背景处理状态：%s', (apiModel) => {
    const text = renderTask({ apiProvider: 'openai', apiModel, actualParams: { output_format: 'jpeg' }, transparentOutput: true })
    expect(text).not.toContain('Format')
    expect(text).toContain('Transparent backgroundtrue')
  })

  it('显示 Gemini 默认参数，未启用搜索时隐藏搜索项', () => {
    const text = renderTask({
      apiProvider: 'google', apiModel: 'gemini-nano-banana-2.1',
      params: { ...DEFAULT_PARAMS, aspect_ratio: 'auto', resolution: '1K' },
      paramSupport: { thinking: true, complexity: false },
    })
    for (const value of ['Aspect ratioauto', 'Resolution1K', 'Thinking levelauto', 'Transparent backgroundfalse']) expect(text).toContain(value)
    expect(text).not.toContain('Search')
  })

  it('只显示请求配置支持的搜索和思考参数', () => {
    const text = renderTask({
      apiProvider: 'custom-example', apiModel: 'gemini-example-image',
      params: { ...DEFAULT_PARAMS, google_search: true },
      paramSupport: { thinking: false, complexity: false },
    })
    expect(text).toContain('Google Search')
    expect(text).not.toContain('Image Search')
    expect(text).not.toContain('Thinking level')
  })

  it.each([true, false])('GPT 根据请求能力展示默认复杂度：%s', (complexity) => {
    const text = renderTask({
      apiProvider: 'openai', apiMode: 'responses', apiModel: 'example-text-model',
      paramSupport: { thinking: false, complexity },
    })
    expect(text.includes('Complexityauto')).toBe(complexity)
  })

  it.each([false, true])('显示旧任务的背景开关：%s', (transparent_output) => {
    const text = renderTask({ apiProvider: 'openai', params: { ...DEFAULT_PARAMS, background: undefined, transparent_output } })
    expect(text).toContain(transparent_output ? 'BackgroundTransparent' : 'BackgroundAuto')
  })

  it.each(['png', 'jpeg', 'webp', 'svg', 'gif'] as const)('按格式展示压缩率、透明背景和动画参数：%s', (output_format) => {
    const text = renderTask({ apiProvider: 'openai', params: { ...DEFAULT_PARAMS, output_format } })
    expect(text.includes('CompressionUnset')).toBe(output_format === 'jpeg' || output_format === 'webp')
    expect(text).toContain('BackgroundAuto')
    expect(text.includes('Frames')).toBe(output_format === 'gif')
    expect(text.includes('Frame duration')).toBe(output_format === 'gif')
  })

  it.each(['google', 'openai', 'custom-example'])('Gemini 2.5 仅在原生接口隐藏分辨率：%s', (provider) => {
    const profile = createDefaultOpenAIProfile({ provider, model: 'gemini-2.5-flash-image' })
    const settings = normalizeSettings({ ...DEFAULT_SETTINGS, profiles: [profile], activeProfileId: profile.id,
      customProviders: provider === 'custom-example' ? [{ id: provider, name: 'Example', submit: { path: 'images', body: { resolution: '$params.resolution' } } }] : [],
    })
    const params = normalizeParamsForSettings({ ...DEFAULT_PARAMS, resolution: '1K' }, settings)
    expect(params.resolution).toBe(provider === 'google' ? undefined : '1K')
    const text = renderTask({ apiProvider: provider, apiModel: profile.model, params })
    expect(text.includes('Resolution')).toBe(provider !== 'google')
  })

  it('fal.ai 不展示未发送的压缩率和审核参数', () => {
    const text = renderTask({ apiProvider: 'fal', params: { ...DEFAULT_PARAMS, output_format: 'webp' } })
    expect(text).not.toContain('Compression')
    expect(text).not.toContain('Moderation')
  })

  it.each([{}, { apiProvider: 'openai', apiMode: 'responses', apiModel: 'gemini-example-image' }] as Partial<TaskRecord>[])('旧任务和 Responses 图像工具保留通用参数：%j', (source) => {
    const text = renderTask({ ...source, params: { ...DEFAULT_PARAMS, output_format: 'jpeg', output_compression: 80, complexity: 'high' } })
    for (const label of ['Size', 'Quality', 'Complexity', 'Formatjpeg', 'Compression80', 'Moderation', 'Count']) expect(text).toContain(label)
  })
})
