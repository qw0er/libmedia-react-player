// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  type ExternalSubtitleTrack,
  type LibmediaPlaybackPreferences,
  LibmediaPlayer,
  type LibmediaPlayerHandle,
} from '../../src/LibmediaPlayer'
import { TestPlayerRuntime } from './player-runtime'

vi.mock('../../src/bundledPlayer', () => ({
  loadBundledPlayer: async () => ({
    default: TestPlayerRuntime,
    AVPlayerSupportedCodecs: [1],
  }),
  runtimeOptions: {},
}))

const source = '/media'
const sidecar: ExternalSubtitleTrack = {
  id: 'fixture-french',
  label: 'French sidecar',
  language: 'fra',
  content: new Blob([
    '1\n00:00:00,500 --> 00:00:04,000\nFixture sidecar cue\n',
  ]),
  format: 'srt',
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(cleanup)

async function readyPlayer() {
  const player = screen.getByRole('region', { name: 'Video player' })
  await waitFor(() => expect(player.dataset.status).toBe('ready'))
  return player
}

function play(user: ReturnType<typeof userEvent.setup>, player: HTMLElement) {
  const transport = player.querySelector<HTMLElement>('.lmp-transport')
  if (!transport) throw new Error('The transport button is missing.')
  return user.click(transport)
}

it('starts fetching sidecars during media loading and aborts stale results on replacement', async () => {
  const pending = Promise.withResolvers<void>()
  const fetchSidecar = Promise.withResolvers<void>()
  const load = vi
    .spyOn(TestPlayerRuntime.prototype, 'load')
    .mockReturnValueOnce(pending.promise)
  const attach = vi.spyOn(TestPlayerRuntime.prototype, 'loadExternalSubtitle')
  const onReady = vi.fn()
  const receiveSignal = vi.fn()
  const view = render(
    <LibmediaPlayer
      src={source}
      onReady={onReady}
      loadExternalSubtitles={async ({ signal, addTrack }) => {
        receiveSignal(signal)
        await fetchSidecar.promise
        await addTrack(sidecar)
      }}
    />,
  )
  await waitFor(() => expect(receiveSignal).toHaveBeenCalledOnce())
  await waitFor(() => expect(load).toHaveBeenCalledOnce())
  expect(onReady).not.toHaveBeenCalled()

  view.rerender(<LibmediaPlayer src="/replacement" onReady={onReady} />)
  const signal = receiveSignal.mock.calls[0]?.[0] as AbortSignal
  expect(signal.aborted).toBe(true)
  await act(async () => {
    fetchSidecar.resolve()
    pending.resolve()
  })
  await readyPlayer()
  expect(attach).not.toHaveBeenCalled()
  expect(onReady).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ src: '/replacement' }),
  )
  load.mockRestore()
  attach.mockRestore()
})

it('holds a screen wake lock during visible playback', async () => {
  const firstLock = { released: false, release: vi.fn(async () => {}) }
  const resumedLock = { released: false, release: vi.fn(async () => {}) }
  const returnedLock = { released: false, release: vi.fn(async () => {}) }
  const request = vi
    .fn()
    .mockResolvedValueOnce(firstLock)
    .mockResolvedValueOnce(resumedLock)
    .mockResolvedValueOnce(returnedLock)
  vi.stubGlobal('navigator', { wakeLock: { request } })
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible')
  const listen = vi.spyOn(TestPlayerRuntime.prototype, 'on')
  const ref = createRef<LibmediaPlayerHandle>()
  render(<LibmediaPlayer ref={ref} src={source} />)

  const player = await readyPlayer()
  expect(request).not.toHaveBeenCalled()
  await act(async () => {
    await ref.current?.play()
  })
  expect(request).toHaveBeenCalledExactlyOnceWith('screen')

  await act(async () => {
    await ref.current?.pause()
  })
  expect(firstLock.release).toHaveBeenCalledTimes(1)

  await act(async () => {
    await ref.current?.play()
  })
  expect(request).toHaveBeenNthCalledWith(2, 'screen')

  visibility.mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  expect(resumedLock.release).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledTimes(2)

  visibility.mockReturnValue('visible')
  await act(async () => {
    fireEvent(document, new Event('visibilitychange'))
  })
  expect(player.dataset.status).toBe('playing')
  expect(request).toHaveBeenNthCalledWith(3, 'screen')

  const ended = listen.mock.calls.find(([event]) => event === 'ended')?.[1]
  expect(ended).toBeDefined()
  act(() => ended?.())
  expect(player.dataset.status).toBe('ended')
  expect(returnedLock.release).toHaveBeenCalledTimes(1)
})

it.each(['strict', 'legacy'])(
  'keeps playback silent for an unavailable %s audio selection',
  async (mode) => {
    const fallback = { streamIndex: 1 }
    const unavailable = { streamIndex: 999, strict: true }
    const onError = vi.fn()
    const onTrackChange = vi.fn()
    const setVolume = vi.spyOn(TestPlayerRuntime.prototype, 'setVolume')
    const user = userEvent.setup()
    render(
      <LibmediaPlayer
        src={source}
        initialAudio={mode === 'legacy' ? unavailable.streamIndex : undefined}
        initialPlaybackPreferences={{
          audio: mode === 'legacy' ? fallback : unavailable,
        }}
        onError={onError}
        onTrackChange={onTrackChange}
      />,
    )

    const player = await readyPlayer()
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ operation: 'track', fatal: false }),
    )
    await play(user, player)
    expect(player.dataset.status).toBe('playing')
    expect(onTrackChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ audio: null }),
    )
    expect(setVolume).toHaveBeenLastCalledWith(0, true)
  },
)

it.each([
  { requestedPositionMs: 5000, restored: true, positionMs: 5000 },
  { requestedPositionMs: Number.NaN, restored: false, positionMs: 0 },
])(
  'reports the initial seek result for $requestedPositionMs in onReady',
  async ({ requestedPositionMs, restored, positionMs }) => {
    const onReady = vi.fn()
    const onInitialPositionResult = vi.fn()
    const seek = vi.spyOn(TestPlayerRuntime.prototype, 'seek')
    render(
      <LibmediaPlayer
        src={source}
        initialPositionMs={requestedPositionMs}
        onReady={onReady}
        onInitialPositionResult={onInitialPositionResult}
      />,
    )

    await readyPlayer()
    const result = { requestedPositionMs, restored }
    const progress = {
      src: source,
      sessionId: expect.any(String),
      positionMs,
      durationMs: 12_000,
    }
    expect(onInitialPositionResult).toHaveBeenCalledExactlyOnceWith({
      ...progress,
      ...result,
    })
    expect(onReady).toHaveBeenCalledExactlyOnceWith({
      ...progress,
      initialPositionResult: result,
    })
    expect(onReady.mock.calls[0][0].sessionId).toBe(
      onInitialPositionResult.mock.calls[0][0].sessionId,
    )
    expect(onInitialPositionResult.mock.invocationCallOrder[0]).toBeLessThan(
      onReady.mock.invocationCallOrder[0],
    )
    if (restored) expect(seek).toHaveBeenCalledExactlyOnceWith(5000n)
    else expect(seek).not.toHaveBeenCalled()
  },
)

it('updates localized controls and notices without reopening the source', async () => {
  const user = userEvent.setup()
  const ref = createRef<LibmediaPlayerHandle>()
  const onReady = vi.fn()
  const props = { ref, src: source, onReady }
  const { rerender } = render(<LibmediaPlayer {...props} />)
  const player = await readyPlayer()
  await play(user, player)
  const sessionId = ref.current?.getSnapshot().sessionId
  expect(sessionId).toBeTruthy()

  rerender(
    <LibmediaPlayer
      {...props}
      locale="zh-CN"
      labels={{ settings: '播放设置' }}
    />,
  )
  expect(screen.getByRole('region', { name: '视频播放器' })).toBe(player)
  expect(player.lang).toBe('zh-CN')
  await user.click(within(player).getByRole('button', { name: '播放设置' }))
  expect(within(player).getByText('音轨 1')).toBeTruthy()
  expect(within(player).getByText('English')).toBeTruthy()

  await act(async () => {
    await expect(ref.current?.selectAudio(999)).rejects.toThrow()
  })
  expect(screen.getByRole('status').textContent).toBe('无法选择指定音轨。')
  rerender(<LibmediaPlayer {...props} />)
  expect(screen.getByRole('status').textContent).toBe(
    'Could not select the requested audio stream.',
  )
  expect(screen.getByRole('region', { name: 'Video player' })).toBe(player)
  expect(ref.current?.getSnapshot()).toMatchObject({
    sessionId,
    status: 'playing',
  })
  expect(onReady).toHaveBeenCalledTimes(1)
})

it('localizes the failure overlay without retrying or changing the reported error', async () => {
  const ref = createRef<LibmediaPlayerHandle>()
  const onError = vi.fn()
  const load = vi
    .spyOn(TestPlayerRuntime.prototype, 'load')
    .mockRejectedValueOnce(new Error('Load failed'))
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
  )
  const props = { ref, src: source, onError }
  const { rerender } = render(<LibmediaPlayer {...props} />)
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'Authentication is required to play this video.',
    ),
  )
  const sessionId = ref.current?.getSnapshot().sessionId
  expect(sessionId).toBeTruthy()

  rerender(<LibmediaPlayer {...props} locale="zh-CN" />)
  expect(screen.getByRole('alert').textContent).toBe(
    '需要身份验证才能播放此视频。',
  )
  expect(ref.current?.getSnapshot()).toMatchObject({
    sessionId,
    status: 'error',
  })
  expect(load).toHaveBeenCalledTimes(1)
  await waitFor(() =>
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        sessionId,
        operation: 'load',
        reason: 'credentials',
        message: 'Could not load the video.',
      }),
    ),
  )
})

it('reports network failures accurately when the diagnostic range probe still returns 206', async () => {
  const onError = vi.fn()
  vi.spyOn(TestPlayerRuntime.prototype, 'load').mockRejectedValueOnce(
    new Error('open stream failed, ret: -1048573'),
  )
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(null, { status: 206 })),
  )

  render(<LibmediaPlayer src={source} locale="zh-CN" onError={onError} />)
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      '网络连接异常或不稳定，请检查网络后重试。',
    ),
  )
  expect(onError).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      operation: 'load',
      reason: 'network',
      httpStatus: 206,
      fatal: true,
    }),
  )
})

it('restores volume and reports slider changes without treating mute as a preference', async () => {
  const user = userEvent.setup()
  const setVolume = vi.spyOn(TestPlayerRuntime.prototype, 'setVolume')
  const onPlaybackPreferenceChange = vi.fn()
  try {
    render(
      <LibmediaPlayer
        src={source}
        initialPlaybackPreferences={{ volume: 0.4 }}
        onPlaybackPreferenceChange={onPlaybackPreferenceChange}
      />,
    )
    const player = await readyPlayer()
    expect(setVolume).toHaveBeenLastCalledWith(0.4, true)
    await play(user, player)
    expect(onPlaybackPreferenceChange).not.toHaveBeenCalled()

    const [slider] = within(player).getAllByRole<HTMLInputElement>('slider', {
      name: 'Volume',
    })
    if (!slider) throw new Error('The volume slider is missing.')
    expect(slider.value).toBe('0.4')
    fireEvent.change(slider, { target: { value: '0.6' } })
    await user.click(within(player).getByRole('button', { name: 'Mute' }))
    expect(setVolume).toHaveBeenLastCalledWith(0, true)
    await user.click(within(player).getByRole('button', { name: 'Unmute' }))
    expect(setVolume).toHaveBeenLastCalledWith(0.6, true)
    expect(onPlaybackPreferenceChange).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ changes: { volume: 0.6 } }),
    )
  } finally {
    setVolume.mockRestore()
  }
})

it('restores preferences and only reports user choices across retry and source changes', async () => {
  const user = userEvent.setup()
  const ref = createRef<LibmediaPlayerHandle>()
  const onReady = vi.fn()
  const onError = vi.fn()
  const onTrackChange = vi.fn()
  const onPlaybackPreferenceChange = vi.fn()
  const initialPlaybackPreferences: LibmediaPlaybackPreferences = {
    audio: { streamIndex: 999, language: 'jpn' },
    subtitles: {
      enabled: true,
      externalSubtitleId: sidecar.id,
      language: 'eng',
    },
    playbackRate: 1.25,
    subtitleDelayMs: -200,
  }
  const props = {
    ref,
    onReady,
    onError,
    onTrackChange,
    onPlaybackPreferenceChange,
    src: source,
    externalSubtitles: [sidecar],
    initialPlaybackPreferences,
  }
  const { rerender } = render(<LibmediaPlayer {...props} />)
  const player = await readyPlayer()
  const sessionId = ref.current?.getSnapshot().sessionId
  expect(ref.current?.getSnapshot().playbackRate).toBe(1.25)
  expect(onReady).toHaveBeenCalledExactlyOnceWith({
    src: source,
    sessionId,
    positionMs: 0,
    durationMs: 12_000,
  })

  await play(user, player)
  expect(onTrackChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      sessionId,
      audio: expect.objectContaining({ streamIndex: 1 }),
      subtitle: expect.objectContaining({ language: 'fra' }),
    }),
  )
  expect(onPlaybackPreferenceChange).not.toHaveBeenCalled()

  const captions = within(player).getByRole('button', {
    name: 'Subtitles',
  })
  await user.click(captions)
  expect(captions.getAttribute('aria-pressed')).toBe('false')
  await user.click(captions)
  expect(captions.getAttribute('aria-pressed')).toBe('true')
  await user.click(captions)
  await user.click(within(player).getByRole('button', { name: 'Settings' }))
  const settings = within(player).getByRole('region', { name: 'Settings' })
  await user.click(within(settings).getByRole('button', { name: /^Subtitles/ }))
  expect(within(player).getByText('-200 ms')).toBeTruthy()
  await user.click(
    within(player).getByRole('button', { name: 'Increase subtitle delay' }),
  )
  expect(within(player).getByText('-100 ms')).toBeTruthy()
  await user.click(
    within(player).getByRole('button', { name: 'Back to settings' }),
  )
  await user.click(within(settings).getByRole('button', { name: /^Audio/ }))
  const audio = within(player).getByRole('region', { name: 'Audio' })
  await user.click(within(audio).getByRole('button', { name: 'Off' }))
  expect(onTrackChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ audio: null }),
  )
  await user.click(
    within(audio).getByRole('button', { name: 'Back to settings' }),
  )
  await user.click(
    within(settings).getByRole('button', { name: /^Playback speed/i }),
  )
  await user.click(within(player).getByRole('button', { name: '1.5×' }))

  expect(onPlaybackPreferenceChange.mock.calls).toEqual(
    [
      { subtitles: { enabled: false } },
      {
        subtitles: {
          enabled: true,
          externalSubtitleId: sidecar.id,
          language: 'fra',
        },
      },
      { subtitles: { enabled: false } },
      { subtitleDelayMs: -100 },
      { audio: null },
      { playbackRate: 1.5 },
    ].map((changes) => [{ src: source, sessionId, changes }]),
  )

  act(() => ref.current?.retry())
  await readyPlayer()
  const retryId = ref.current?.getSnapshot().sessionId
  expect(retryId).not.toBe(sessionId)
  expect(ref.current?.getSnapshot().playbackRate).toBe(1.5)
  expect(player.dataset.captions).toBe('false')
  await play(user, player)
  expect(onTrackChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      sessionId: retryId,
      audio: null,
      subtitle: null,
    }),
  )

  rerender(
    <LibmediaPlayer
      {...props}
      src="/media?next"
      initialAudio={1}
      initialPlaybackPreferences={{
        audio: null,
        subtitles: {
          enabled: true,
          externalSubtitleId: 'missing',
          language: 'ENG',
        },
      }}
    />,
  )
  const nextPlayer = await readyPlayer()
  expect(ref.current?.getSnapshot()).toMatchObject({
    src: '/media?next',
    playbackRate: 1,
  })
  await play(user, nextPlayer)
  expect(onTrackChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      src: '/media?next',
      audio: expect.objectContaining({ streamIndex: 1 }),
      subtitle: expect.objectContaining({ language: 'eng' }),
    }),
  )
  expect(onPlaybackPreferenceChange).toHaveBeenCalledTimes(6)
  expect(onError).not.toHaveBeenCalled()
})

it('scopes shortcuts to keyboard focus or the last pointer interaction', async () => {
  const user = userEvent.setup()
  const onSeeked = vi.fn()
  render(
    <>
      <LibmediaPlayer src={source} onSeeked={onSeeked} />
      <button type="button">Outside player</button>
    </>,
  )
  const player = await readyPlayer()
  await user.tab()
  expect(document.activeElement).toBe(player)
  await user.keyboard(' ')
  expect(player.dataset.status).toBe('playing')
  await user.keyboard(' ')
  expect(player.dataset.status).toBe('paused')

  await user.click(within(player).getByRole('button', { name: 'Mute' }))
  const unmute = within(player).getByRole('button', { name: 'Unmute' })
  expect(document.activeElement).toBe(unmute)
  await user.keyboard(' ')
  expect(player.dataset.status).toBe('playing')
  expect(within(player).getByRole('button', { name: 'Unmute' })).toBe(unmute)

  const surface = player.querySelector<HTMLElement>('.lmp-surface')
  if (!surface) throw new Error('The playback surface is missing.')
  await user.click(surface)
  expect(document.activeElement).toBe(surface)
  expect(player.dataset.status).toBe('paused')
  await user.keyboard('k')
  expect(player.dataset.status).toBe('playing')
  await user.keyboard(' ')
  expect(player.dataset.status).toBe('paused')
  await user.keyboard('{ArrowRight}')
  expect(onSeeked).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      requestedPositionMs: 5000,
      positionMs: 5000,
    }),
  )

  await user.click(screen.getByRole('button', { name: 'Outside player' }))
  await user.keyboard(' ')
  expect(player.dataset.status).toBe('paused')
})

it('shares the configured skip interval across controls and keeps menu changes across sources', async () => {
  const user = userEvent.setup()
  const onReady = vi.fn()
  const onSeeked = vi.fn()
  const onSeekStepChange = vi.fn()
  const props = { onReady, onSeeked, onSeekStepChange }
  const { rerender } = render(
    <LibmediaPlayer {...props} src={source} seekStepMs={2500} />,
  )
  let player = within(await readyPlayer())
  await user.click(player.getByRole('button', { name: 'Settings' }))
  await user.click(
    player.getByRole('button', { name: /^Skip interval\s*2\.5 seconds$/ }),
  )
  expect(
    player.getByRole('button', { name: '2.5 seconds', pressed: true }),
  ).toBeTruthy()
  await user.click(player.getByRole('button', { name: '10 seconds' }))
  expect(onSeekStepChange).toHaveBeenCalledExactlyOnceWith(10_000)

  await user.keyboard('{Escape}')
  fireEvent.keyDown(player.getByRole('slider', { name: 'Seek' }), {
    key: 'ArrowRight',
  })
  await waitFor(() =>
    expect(onSeeked).toHaveBeenLastCalledWith(
      expect.objectContaining({ requestedPositionMs: 10_000 }),
    ),
  )

  fireEvent.keyDown(player.getByRole('slider', { name: 'Seek' }), {
    key: 'ArrowDown',
  })
  await waitFor(() =>
    expect(onSeeked).toHaveBeenLastCalledWith(
      expect.objectContaining({ requestedPositionMs: 0 }),
    ),
  )
  const root = await readyPlayer()
  fireEvent.keyDown(root, { key: 'ArrowRight' })
  await waitFor(() =>
    expect(onSeeked).toHaveBeenLastCalledWith(
      expect.objectContaining({ requestedPositionMs: 10_000 }),
    ),
  )

  rerender(<LibmediaPlayer {...props} src="/next" seekStepMs={2500} />)
  player = within(await readyPlayer())
  await user.click(player.getByRole('button', { name: 'Settings' }))
  expect(
    player.getByRole('button', { name: /^Skip interval\s*10 seconds$/ }),
  ).toBeTruthy()

  rerender(<LibmediaPlayer {...props} src="/next" seekStepMs={1000} />)
  expect(
    player.getByRole('button', { name: /^Skip interval\s*1 second$/ }),
  ).toBeTruthy()
  expect(onReady).toHaveBeenCalledTimes(2)
  expect(onSeekStepChange).toHaveBeenCalledTimes(1)
})

it.each(['playing', 'paused'])(
  'applies only the last toggle across repeated seeks while %s',
  async (initial) => {
    const ref = createRef<LibmediaPlayerHandle>()
    const user = userEvent.setup()
    render(<LibmediaPlayer ref={ref} src={source} />)
    const player = await readyPlayer()
    const controls = ref.current
    if (!controls) throw new Error('Missing player')
    await play(user, player)
    if (initial === 'paused') await play(user, player)
    const pause = vi.spyOn(TestPlayerRuntime.prototype, 'pause')
    const resume = vi.spyOn(TestPlayerRuntime.prototype, 'play')
    const gate = Promise.withResolvers<bigint>()
    vi.spyOn(TestPlayerRuntime.prototype, 'seek').mockReturnValueOnce(
      gate.promise,
    )
    let first!: Promise<unknown>
    act(() => {
      first = controls.seekTo(1000).catch((error) => error)
    })
    await play(user, player)
    expect(
      player.querySelector('.lmp-transport')?.getAttribute('aria-label'),
    ).toBe(initial === 'playing' ? 'Play' : 'Pause')
    fireEvent.keyDown(player, { key: 'k' })
    expect(
      player.querySelector('.lmp-transport')?.getAttribute('aria-label'),
    ).toBe(initial === 'playing' ? 'Pause' : 'Play')
    let latest!: Promise<number>
    act(() => {
      latest = controls.seekTo(3000)
    })
    await play(user, player)
    expect(await first).toMatchObject({ name: 'AbortError' })
    expect(controls.getSnapshot()).toMatchObject({
      status: initial,
      seeking: true,
    })
    expect(pause).not.toHaveBeenCalled()
    expect(resume).not.toHaveBeenCalled()
    await act(async () => {
      gate.resolve(1000n)
      await latest
    })
    expect(pause).toHaveBeenCalledTimes(initial === 'playing' ? 1 : 0)
    expect(resume).toHaveBeenCalledTimes(initial === 'paused' ? 1 : 0)
    expect(controls.getSnapshot().status).toBe(
      initial === 'playing' ? 'paused' : 'playing',
    )
  },
)

it('cancels replaced playback requests and drops queued play on source change', async () => {
  const ref = createRef<LibmediaPlayerHandle>()
  const gate = Promise.withResolvers<bigint>()
  vi.spyOn(TestPlayerRuntime.prototype, 'seek').mockReturnValueOnce(
    gate.promise,
  )
  const start = vi.spyOn(TestPlayerRuntime.prototype, 'play')
  const { rerender } = render(<LibmediaPlayer ref={ref} src={source} />)
  await readyPlayer()
  const controls = ref.current
  if (!controls) throw new Error('Missing player')
  let requests!: Promise<PromiseSettledResult<unknown>[]>
  act(() => {
    requests = Promise.allSettled([
      controls.seekTo(1000),
      controls.play(),
      controls.pause(),
      controls.play(),
    ])
  })
  rerender(<LibmediaPlayer ref={ref} src="/replacement" />)
  for (const result of await requests)
    expect(result).toMatchObject({
      status: 'rejected',
      reason: { name: 'AbortError' },
    })
  gate.resolve(1000n)
  await readyPlayer()
  expect(start).not.toHaveBeenCalled()
  expect(ref.current?.getSnapshot().seeking).toBe(false)
})

it.each(['success', 'failure'])(
  'uses the newest seek target after a superseded engine seek ends in %s',
  async (outcome) => {
    const ref = createRef<LibmediaPlayerHandle>()
    const onSeeked = vi.fn()
    const onError = vi.fn()
    let finishSeek!: () => void
    const engineSeek = vi
      .spyOn(TestPlayerRuntime.prototype, 'seek')
      .mockImplementationOnce(
        (target) =>
          new Promise<bigint>((resolve, reject) => {
            finishSeek = () => {
              if (outcome === 'success') resolve(target)
              else reject(new Error('Stale seek failed.'))
            }
          }),
      )
    render(
      <LibmediaPlayer
        ref={ref}
        src={source}
        onSeeked={onSeeked}
        onError={onError}
      />,
    )
    const player = within(await readyPlayer())
    const controls = ref.current
    if (!controls) throw new Error('The player handle is missing.')
    const slider = player.getByRole('slider', { name: 'Seek' })

    let first!: Promise<unknown>
    act(() => {
      first = controls.seekTo(1000).catch((error: unknown) => error)
    })
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(controls.getSnapshot()).toMatchObject({
      positionMs: 6000,
      seeking: true,
    })
    fireEvent.keyDown(slider, { key: 'ArrowDown' })
    expect(controls.getSnapshot()).toMatchObject({
      positionMs: 1000,
      seeking: true,
    })

    let latest!: Promise<number>
    act(() => {
      latest = controls.seekTo(8000)
    })
    expect(await first).toMatchObject({ name: 'AbortError' })
    expect(engineSeek).toHaveBeenCalledExactlyOnceWith(1000n)
    expect(onSeeked).not.toHaveBeenCalled()

    await act(async () => {
      finishSeek()
      await expect(latest).resolves.toBe(8000)
    })
    expect(engineSeek.mock.calls).toEqual([[1000n], [8000n]])
    expect(onSeeked).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ requestedPositionMs: 8000, positionMs: 8000 }),
    )
    expect(onError).not.toHaveBeenCalled()
    expect(controls.getSnapshot()).toMatchObject({
      positionMs: 8000,
      seeking: false,
    })
  },
)

it('moves on to a newer seek while diagnosing a failed seek', async () => {
  const ref = createRef<LibmediaPlayerHandle>()
  const onError = vi.fn()
  let diagnosticSignal: AbortSignal | null | undefined
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, options: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          diagnosticSignal = options.signal
          diagnosticSignal?.addEventListener(
            'abort',
            () => reject(diagnosticSignal?.reason),
            { once: true },
          )
        }),
    ),
  )
  vi.spyOn(TestPlayerRuntime.prototype, 'seek').mockRejectedValueOnce(
    new Error('Seek failed.'),
  )
  render(<LibmediaPlayer ref={ref} src={source} onError={onError} />)
  await readyPlayer()
  const controls = ref.current
  if (!controls) throw new Error('The player handle is missing.')

  let first!: Promise<unknown>
  await act(async () => {
    first = controls.seekTo(1000).catch((error: unknown) => error)
  })
  expect(diagnosticSignal?.aborted).toBe(false)

  await act(async () => {
    await expect(controls.seekTo(8000)).resolves.toBe(8000)
  })
  expect(await first).toMatchObject({ name: 'AbortError' })
  expect(diagnosticSignal?.aborted).toBe(true)
  expect(onError).not.toHaveBeenCalled()
})

it('shows prepared media details and restores focus when leaving the settings panel', async () => {
  const user = userEvent.setup()
  render(<LibmediaPlayer src={source} />)
  const player = await readyPlayer()
  const settingsButton = within(player).getByRole('button', {
    name: 'Settings',
  })
  await user.click(settingsButton)
  const mediaInfo = within(player).getByRole('button', { name: /Media info/ })
  await user.click(mediaInfo)
  const panel = within(player).getByRole('region', { name: 'Media info' })
  expect(await within(panel).findByText('Matroska')).toBeTruthy()
  for (const detail of [
    'H.264 / AVC',
    '160 × 90',
    '10 fps',
    '8-bit',
    'Waiting for playback',
  ]) {
    expect(within(panel).getByText(detail)).toBeTruthy()
  }
  await user.click(
    within(panel).getByRole('button', { name: 'Back to settings' }),
  )
  expect(document.activeElement).toBe(
    within(player).getByRole('button', { name: /Media info/ }),
  )
  await user.keyboard('{Escape}')
  expect(document.activeElement).toBe(settingsButton)
  expect(settingsButton.getAttribute('aria-expanded')).toBe('false')
})

it('starts the auto-hide timer whenever controls are released during playback', async () => {
  const ref = createRef<LibmediaPlayerHandle>()
  const { rerender } = render(
    <>
      <LibmediaPlayer ref={ref} src={source} />
      <button type="button">Outside player</button>
    </>,
  )
  const player = await readyPlayer()
  vi.useFakeTimers()
  try {
    await act(async () => {
      await ref.current?.play()
    })
    expect(player.dataset.status).toBe('playing')
    expect(player.dataset.visible).toBe('true')

    act(() => {
      vi.advanceTimersByTime(2599)
    })
    expect(player.dataset.visible).toBe('true')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(player.dataset.visible).toBe('false')

    // Mouse movement reveals controls and resets the 2600ms timer.
    fireEvent.pointerMove(player, { pointerType: 'mouse' })
    expect(player.dataset.visible).toBe('true')
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    fireEvent.pointerMove(player, { pointerType: 'mouse' })
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(player.dataset.visible).toBe('true')
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(player.dataset.visible).toBe('false')

    // Pausing reveals controls; programmatic resume starts a fresh timer.
    await act(async () => {
      await ref.current?.pause()
    })
    expect(player.dataset.visible).toBe('true')
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(player.dataset.visible).toBe('true')
    await act(async () => {
      await ref.current?.play()
    })
    expect(player.dataset.visible).toBe('true')
    act(() => {
      vi.advanceTimersByTime(2600)
    })
    expect(player.dataset.visible).toBe('false')

    // Opening a panel holds controls open; closing via blur starts a fresh timer.
    fireEvent.click(within(player).getByRole('button', { name: 'Settings' }))
    expect(player.dataset.panelOpen).toBe('true')
    expect(player.dataset.visible).toBe('true')
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(player.dataset.visible).toBe('true')
    fireEvent.blur(player, {
      relatedTarget: screen.getByRole('button', { name: 'Outside player' }),
    })
    expect(player.dataset.panelOpen).toBe('false')
    expect(player.dataset.visible).toBe('true')
    act(() => {
      vi.advanceTimersByTime(2600)
    })
    expect(player.dataset.visible).toBe('false')
  } finally {
    vi.useRealTimers()
  }

  // Changing the source remounts playback; programmatic play still auto-hides.
  rerender(
    <>
      <LibmediaPlayer ref={ref} src="/media?next" />
      <button type="button">Outside player</button>
    </>,
  )
  const nextPlayer = await readyPlayer()
  vi.useFakeTimers()
  try {
    await act(async () => {
      await ref.current?.play()
    })
    expect(nextPlayer.dataset.visible).toBe('true')
    act(() => {
      vi.advanceTimersByTime(2600)
    })
    expect(nextPlayer.dataset.visible).toBe('false')
  } finally {
    vi.useRealTimers()
  }
})

it('moves focus out of controls on pointer-scoped seek shortcuts so slow seeks still auto-hide', async () => {
  const user = userEvent.setup()
  const ref = createRef<LibmediaPlayerHandle>()
  let resolveSeek!: (position: bigint) => void
  vi.spyOn(TestPlayerRuntime.prototype, 'seek').mockImplementationOnce(
    () =>
      new Promise<bigint>((resolve) => {
        resolveSeek = resolve
      }),
  )
  render(<LibmediaPlayer ref={ref} src={source} />)
  const player = await readyPlayer()
  await act(async () => {
    await ref.current?.play()
  })

  await user.click(within(player).getByRole('button', { name: 'Mute' }))
  const unmute = within(player).getByRole('button', { name: 'Unmute' })
  expect(document.activeElement).toBe(unmute)

  vi.useFakeTimers()
  try {
    fireEvent.keyDown(unmute, { key: 'ArrowRight' })
    const stage = player.querySelector<HTMLElement>('.lmp-stage')
    expect(document.activeElement).toBe(stage)

    act(() => {
      vi.advanceTimersByTime(2600)
    })
    expect(player.dataset.visible).toBe('false')

    await act(async () => {
      resolveSeek(5000n)
      await Promise.resolve()
    })
    expect(player.dataset.visible).toBe('false')
    expect(document.activeElement).toBe(stage)
  } finally {
    vi.useRealTimers()
  }
})

it('does not return focus to controls after a chapter jump so slow seeks still auto-hide', async () => {
  const ref = createRef<LibmediaPlayerHandle>()
  let resolveSeek!: (position: bigint) => void
  vi.spyOn(TestPlayerRuntime.prototype, 'load').mockImplementationOnce(
    async function (this: TestPlayerRuntime) {
      Object.assign(this, {
        getChapters: () => [
          {
            start: 0n,
            timeBase: { num: 1, den: 1000 },
            metadata: { title: 'Opening' },
          },
          {
            start: 5000n,
            timeBase: { num: 1, den: 1000 },
            metadata: { title: 'Main' },
          },
        ],
      })
    },
  )
  vi.spyOn(TestPlayerRuntime.prototype, 'seek').mockImplementationOnce(
    () =>
      new Promise<bigint>((resolve) => {
        resolveSeek = resolve
      }),
  )

  render(<LibmediaPlayer ref={ref} src={source} />)
  const player = await readyPlayer()
  vi.useFakeTimers()
  try {
    await act(async () => {
      await ref.current?.play()
    })

    fireEvent.click(within(player).getByRole('button', { name: 'Chapters' }))
    expect(player.dataset.panelOpen).toBe('true')
    fireEvent.click(within(player).getByRole('button', { name: /Main/ }))

    const stage = player.querySelector<HTMLElement>('.lmp-stage')
    expect(player.dataset.panelOpen).toBe('false')
    expect(document.activeElement).toBe(stage)

    act(() => {
      vi.advanceTimersByTime(2600)
    })
    expect(player.dataset.visible).toBe('false')

    await act(async () => {
      resolveSeek(5000n)
      await Promise.resolve()
    })
    expect(player.dataset.visible).toBe('false')
    expect(document.activeElement).toBe(stage)
  } finally {
    vi.useRealTimers()
  }
})

it('shows the loading spinner while the source is loading and hides it when ready', async () => {
  let resolveLoad: (() => void) | undefined
  vi.spyOn(TestPlayerRuntime.prototype, 'load').mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resolveLoad = resolve
      }),
  )

  render(<LibmediaPlayer src={source} />)
  const player = screen.getByRole('region', { name: 'Video player' })
  expect(player.dataset.status).toBe('loading')
  expect(player.getAttribute('aria-busy')).toBe('true')
  expect(player.querySelector('.lmp-spinner')).toBeTruthy()

  await waitFor(() => expect(resolveLoad).toBeDefined())
  await act(async () => {
    resolveLoad?.()
  })
  await readyPlayer()
  expect(player.getAttribute('aria-busy')).toBe('false')
  expect(player.querySelector('.lmp-spinner')).toBeNull()
})

it('re-promotes the page-fullscreen popover on orientation changes and ignores same-orientation resizes', async () => {
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const originalWidth = window.innerWidth
  const originalHeight = window.innerHeight
  const setViewport = (width: number, height: number) => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: width,
    })
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: height,
    })
  }

  try {
    setViewport(390, 844)
    render(<LibmediaPlayer src={source} />)
    const player = await readyPlayer()
    const stage = player.querySelector<HTMLElement>('.lmp-stage')
    expect(stage).toBeTruthy()
    if (!stage) return

    const showPopover = vi.fn()
    const hidePopover = vi.fn()
    stage.showPopover = showPopover
    stage.hidePopover = hidePopover

    fireEvent.click(
      within(player).getByRole('button', { name: 'Window fullscreen' }),
    )
    expect(player.dataset.pageFullscreen).toBe('true')
    expect(showPopover).toHaveBeenCalledTimes(1)
    expect(hidePopover).not.toHaveBeenCalled()

    vi.useFakeTimers()

    // Same-orientation resize (e.g. browser toolbar collapse) should not re-promote.
    setViewport(390, 780)
    fireEvent(window, new Event('resize'))
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(hidePopover).not.toHaveBeenCalled()
    expect(showPopover).toHaveBeenCalledTimes(1)

    // Orientation flip to landscape should debounce and re-promote once.
    setViewport(844, 390)
    fireEvent(window, new Event('orientationchange'))
    expect(hidePopover).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(299)
    })
    expect(hidePopover).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(hidePopover).toHaveBeenCalledTimes(1)
    expect(showPopover).toHaveBeenCalledTimes(2)
    expect(hidePopover.mock.invocationCallOrder[0]).toBeLessThan(
      showPopover.mock.invocationCallOrder[1],
    )
    expect(scrollTo).toHaveBeenCalledTimes(1)

    // Flipping back to portrait via resize also triggers re-promotion.
    setViewport(390, 844)
    fireEvent(window, new Event('resize'))
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(hidePopover).toHaveBeenCalledTimes(2)
    expect(showPopover).toHaveBeenCalledTimes(3)

    // Exiting page fullscreen before the debounce finishes cancels the pending resync.
    setViewport(844, 390)
    fireEvent(window, new Event('orientationchange'))
    fireEvent.click(
      within(player).getByRole('button', {
        name: 'Exit window fullscreen',
        hidden: true,
      }),
    )
    expect(player.dataset.pageFullscreen).toBeUndefined()
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(hidePopover).toHaveBeenCalledTimes(2)
    expect(showPopover).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
    scrollTo.mockRestore()
    setViewport(originalWidth, originalHeight)
  }
})
