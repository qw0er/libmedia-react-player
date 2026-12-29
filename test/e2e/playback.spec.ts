import { expect, type Page, test } from '@playwright/test'
import type {
  LibmediaPlaybackProgress,
  LibmediaPlaybackState,
  LibmediaPlayerError,
  LibmediaSeekEvent,
} from 'libmedia-react-player'

async function readOutput<T>(page: Page, name: string): Promise<T | undefined> {
  const text = await page.getByTestId(name).textContent()
  return text ? JSON.parse(text) : undefined
}

function playbackState(page: Page) {
  return readOutput<LibmediaPlaybackState>(page, 'state')
}

async function expectSeek(page: Page, targetMs: number) {
  await expect
    .poll(async () => {
      const seek = await readOutput<LibmediaSeekEvent>(page, 'seek')
      return Math.abs((seek?.requestedPositionMs ?? Infinity) - targetMs)
    })
    .toBeLessThan(200)
  const seek = await readOutput<LibmediaSeekEvent>(page, 'seek')
  expect(seek?.positionMs).toBeGreaterThanOrEqual(targetMs - 1000)
  expect(seek?.positionMs).toBeLessThan(targetMs + 1000)
}

async function timelinePosition(page: Page, targetMs: number) {
  const bounds = await page.locator('.lmp-timeline').boundingBox()
  if (!bounds) throw new Error('The timeline is missing.')
  return {
    position: { x: bounds.width * (targetMs / 12_000), y: bounds.height / 2 },
  }
}

test('plays protected Matroska and seeks when the timeline is clicked', async ({
  context,
  page,
}) => {
  const partialResponses: string[] = []
  context.on('response', (response) => {
    if (
      new URL(response.url()).pathname !== '/media' ||
      response.status() !== 206
    )
      return
    const contentRange = response.headers()['content-range']
    if (contentRange) partialResponses.push(contentRange)
  })

  await page.goto('/test/e2e/')
  await expect
    .poll(() => playbackState(page))
    .toMatchObject({ status: 'ready' })
  const player = page.getByRole('region', { name: 'Video player' })
  await page.keyboard.press('Tab')
  await expect(player).toBeFocused()
  await expect(player).toHaveCSS('outline-style', 'none')
  await player.locator('.lmp-center').click()
  await expect
    .poll(
      async () =>
        (await readOutput<LibmediaPlaybackProgress>(page, 'progress'))
          ?.positionMs ?? 0,
    )
    .toBeGreaterThan(0)
  await expect
    .poll(() => partialResponses)
    .toContainEqual(expect.stringMatching(/^bytes \d+-\d+\/\d+$/))

  const timeline = page.locator('.lmp-timeline')
  await expect(timeline.locator('.lmp-segment-buffer').first()).toBeVisible()
  await timeline.click(await timelinePosition(page, 7000))
  await expectSeek(page, 7000)

  await player.getByRole('button', { name: 'Mute', exact: true }).click()
  const unmute = player.getByRole('button', { name: 'Unmute', exact: true })
  await expect(unmute).toBeFocused()
  await expect(unmute).toHaveCSS('outline-style', 'none')

  const surface = player.locator('.lmp-surface')
  await surface.click({ position: { x: 120, y: 120 } })
  await expect(surface).toBeFocused()
  await expect(surface).toHaveCSS('outline-style', 'none')
  await expect(page.getByTestId('errors')).toHaveText('[]')
})

test('reports the active video decoder during real playback', async ({
  page,
}) => {
  await page.goto('/test/e2e/')
  const player = page.getByRole('region', { name: 'Video player' })
  await expect(player).toHaveAttribute('data-status', 'ready')
  await player.locator('.lmp-center').click()
  await expect(player).toHaveAttribute('data-status', 'playing')
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await player.getByRole('button', { name: /Media info/ }).click()
  const info = player.getByRole('region', { name: 'Media info' })
  await expect(
    info.getByText(
      /^(Browser \(MSE\)|WASM \(software\)|WebCodecs \(prefer (hardware|software)\))$/,
    ),
  ).toBeVisible()
  await expect(info.getByText('48000 Hz', { exact: true })).toBeVisible()
  await expect(info.getByText(/AAC/)).toBeVisible()
})

test('renders the preferred external SRT track during real playback', async ({
  page,
}) => {
  await page.goto('/test/e2e/?sidecar')
  const player = page.getByRole('region', { name: 'Video player' })
  await expect(player).toHaveAttribute('data-status', 'ready')
  await player.locator('.lmp-center').click()
  await expect(
    player.getByText('Fixture sidecar cue', { exact: true }),
  ).toBeVisible()
  await expect(page.getByTestId('errors')).toHaveText('[]')
})

test('restores an external subtitle preference when the sidecar arrives during playback', async ({
  page,
}) => {
  await page.goto('/test/e2e/?late-sidecar')
  const player = page.getByRole('region', { name: 'Video player' })
  await expect(player).toHaveAttribute('data-status', 'ready')
  await player.locator('.lmp-center').click()
  await expect(player).toHaveAttribute('data-status', 'playing')
  const session = (await playbackState(page))?.sessionId
  expect(session).toBeTruthy()

  const cue = player.getByText('Fixture sidecar cue', { exact: true })
  await expect(cue).toBeHidden()
  await page.getByRole('button', { name: 'Release sidecar' }).click()
  await expect(cue).toBeVisible()
  await expect(player).toHaveAttribute('data-status', 'playing')
  expect((await playbackState(page))?.sessionId).toBe(session)
  await expect(page.getByTestId('errors')).toHaveText('[]')
})

test('recovers an embedded SubRip cue across a Matroska cluster seek', async ({
  page,
}) => {
  await page.goto('/test/e2e/')
  const player = page.getByRole('region', { name: 'Video player' })
  const firstCue = player.getByText('First fixture cue', { exact: true })
  const secondCue = player.getByText('Second fixture cue', { exact: true })
  await expect(player).toHaveAttribute('data-status', 'ready')
  await player.locator('.lmp-center').click()
  await expect(firstCue).toBeVisible()

  const timeline = player.locator('.lmp-timeline')
  await timeline.click(await timelinePosition(page, 2400))
  await expectSeek(page, 2400)
  await expect(firstCue).toBeVisible()
  await expect(firstCue).toBeHidden()
  await expect(secondCue).toBeVisible()

  await timeline.click(await timelinePosition(page, 2400))
  await expectSeek(page, 2400)
  await expect(secondCue).toBeHidden()
  await expect(firstCue).toBeVisible()
  await expect(page.getByTestId('errors')).toHaveText('[]')
})

test('recovers an unread embedded SubRip cue at the initial position', async ({
  page,
}) => {
  await page.goto('/test/e2e/?start-inside-subtitle')
  const player = page.getByRole('region', { name: 'Video player' })
  await expect(player).toHaveAttribute('data-status', 'ready')
  await player.locator('.lmp-center').click()
  await expect(
    player.getByText('First fixture cue', { exact: true }),
  ).toBeVisible()
  await expect
    .poll(async () => {
      const progress = await readOutput<LibmediaPlaybackProgress>(
        page,
        'progress',
      )
      return progress?.positionMs ?? 0
    })
    .toBeGreaterThanOrEqual(2400)
  await expect(page.getByTestId('errors')).toHaveText('[]')
})

test('offers separate window and browser fullscreen controls', async ({
  page,
}) => {
  await page.goto('/test/e2e/')
  const player = page.getByRole('region', { name: 'Video player' })
  const stage = player.locator('.lmp-stage')
  const fullscreen = player.getByRole('button', {
    name: 'Fullscreen',
    exact: true,
  })
  const exitFullscreen = player.getByRole('button', {
    name: 'Exit fullscreen',
    exact: true,
  })
  const windowFullscreen = player.getByRole('button', {
    name: 'Window fullscreen',
    exact: true,
  })
  const exitWindowFullscreen = player.getByRole('button', {
    name: 'Exit window fullscreen',
  })
  const nativeFullscreenActive = () =>
    player.evaluate((element) => element === document.fullscreenElement)

  await expect(fullscreen).toBeVisible()
  await expect(windowFullscreen).toBeVisible()
  const embedded = await stage.boundingBox()

  await windowFullscreen.click()
  await expect(exitWindowFullscreen).toBeVisible()
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()
  expect(await stage.boundingBox()).toEqual({
    x: 0,
    y: 0,
    ...page.viewportSize(),
  })

  await page.keyboard.press('Escape')
  await expect(windowFullscreen).toBeVisible()
  expect(await stage.boundingBox()).toEqual(embedded)

  await player.focus()
  await page.keyboard.press('f')
  await expect(exitFullscreen).toBeVisible()
  expect(await nativeFullscreenActive()).toBe(true)

  await windowFullscreen.click()
  await expect(exitWindowFullscreen).toBeVisible()
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()

  await fullscreen.click()
  await expect(exitFullscreen).toBeVisible()
  expect(await nativeFullscreenActive()).toBe(true)
  await expect(windowFullscreen).toBeVisible()

  await exitFullscreen.click()
  await expect(fullscreen).toBeVisible()
  await windowFullscreen.click()
  await exitWindowFullscreen.click()
  await expect(windowFullscreen).toBeVisible()
  expect(await stage.boundingBox()).toEqual(embedded)
})

test.describe('touch controls', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  })

  test.beforeEach(async ({ page }) => {
    await page.goto('/test/e2e/')
    await expect
      .poll(() => playbackState(page))
      .toMatchObject({ status: 'ready' })
    await page.locator('.lmp-center').tap()
    await expect(
      page.getByText('First fixture cue', { exact: true }),
    ).toBeVisible()
    await page.locator('.lmp-transport').tap()
    await expect
      .poll(() => playbackState(page))
      .toMatchObject({ status: 'paused' })
  })

  test('keeps touch targets separate with a next episode at 320px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 680 })
    await page.goto('/test/e2e/?next')
    await expect(page.locator('.lmp-next-episode')).toBeVisible()
    await expect(page.locator('.lmp-transport')).toBeHidden()
    await expect(page.locator('.lmp-window-fullscreen')).toBeHidden()
    const center = await page.locator('.lmp-center').boundingBox()
    const timeline = await page.locator('.lmp-timeline').boundingBox()
    const options = await page.locator('.lmp-options').boundingBox()
    if (!center || !timeline || !options) throw new Error('Missing controls')
    expect(center.y + center.height).toBeLessThanOrEqual(timeline.y)
    expect(center.y).toBeGreaterThanOrEqual(options.y + options.height)
    await page.locator('.lmp-center').tap()
    await expect(page.locator('.lmp-transport')).toHaveAttribute(
      'aria-label',
      'Pause',
    )
    await expect(page.locator('.lmp-center')).toHaveCount(0)
    await page.locator('.lmp-transport').tap()
    await expect(page.locator('.lmp-transport')).toHaveAttribute(
      'aria-label',
      'Play',
    )
    await expect(page.locator('.lmp-center')).toHaveCount(0)
    await expect(page.locator('.lmp-surface')).toBeVisible()
    await page.locator('.lmp-surface').tap()
    await page.locator('.lmp-surface').tap()
    await expect(page.locator('.libmedia-player')).toHaveAttribute(
      'data-status',
      'playing',
    )
  })

  test('hides paused controls and double taps to resume inline', async ({
    page,
  }) => {
    const player = page.locator('.libmedia-player')
    const surface = page.locator('.lmp-surface')
    await expect(surface).toHaveCSS(
      '-webkit-tap-highlight-color',
      'rgba(0, 0, 0, 0)',
    )
    const tap = () => surface.tap({ position: { x: 30, y: 70 } })
    await tap()
    await expect(player).toHaveAttribute('data-visible', 'false')
    await expect(player).toHaveAttribute('data-status', 'paused')
    await tap()
    await tap()
    await expect(player).toHaveAttribute('data-status', 'playing')
  })

  async function enterFullscreen(page: Page) {
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).tap()
    await expect(page.locator('.lmp-lock')).toBeVisible()
    await expect(page.locator('.lmp-surface')).toHaveCSS('touch-action', 'none')
  }

  test('keeps the fullscreen exit reachable on an overflowing page without native fullscreen', async ({
    page,
  }) => {
    await page.evaluate(() => {
      Object.defineProperty(document, 'fullscreenEnabled', { value: false })
      document.body.appendChild(document.createElement('div')).style.width =
        '700px'
    })
    await enterFullscreen(page)
    await expect(page.locator('.lmp-stage')).toHaveCSS('width', '390px')
    await page
      .getByRole('button', { name: 'Exit fullscreen', exact: true })
      .tap()
    await expect(page.locator('.libmedia-player')).not.toHaveAttribute(
      'data-fullscreen',
      'true',
    )
  })

  test('seeks by double tap and locks fullscreen controls', async ({
    page,
  }) => {
    await enterFullscreen(page)
    const tap = () => page.touchscreen.tap(340, 250)
    await tap()
    await tap()
    await expect
      .poll(() => readOutput<LibmediaSeekEvent>(page, 'seek'))
      .toMatchObject({ requestedPositionMs: expect.any(Number) })
    const seek = await readOutput<LibmediaSeekEvent>(page, 'seek')
    expect(seek?.requestedPositionMs).toBeGreaterThanOrEqual(5000)
    await page.locator('.lmp-lock').tap()
    await expect(page.locator('.lmp-controls')).toBeHidden()
    await tap()
    await expect(page.locator('.lmp-lock')).toHaveAttribute(
      'aria-label',
      'Unlock controls',
    )
    await page.locator('.lmp-lock').tap()
    await expect(page.locator('.lmp-controls')).toBeVisible()
    await expect(page.locator('.libmedia-player')).toHaveAttribute(
      'data-status',
      'paused',
    )
  })

  async function touchDriver(page: Page) {
    const session = await page.context().newCDPSession(page)
    return (
      type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
      x?: number,
      y?: number,
    ) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x === undefined ? [] : [{ x, y: y ?? 250 }],
      })
  }

  test('leaves vertical scrolling to the page when embedded', async ({
    page,
  }) => {
    await page.addStyleTag({ content: 'body { min-height: 200vh }' })
    const touch = await touchDriver(page)
    await touch('touchStart', 45, 125)
    await touch('touchMove', 45, 75)
    await touch('touchMove', 45, 25)
    await touch('touchEnd')
    await expect
      .poll(() =>
        page.evaluate(() => window.visualViewport?.pageTop ?? window.scrollY),
      )
      .toBeGreaterThan(0)
    await expect(page.locator('.libmedia-player')).toHaveAttribute(
      'data-visible',
      'true',
    )
    await expect(page.locator('.lmp-viewport')).toHaveCSS('filter', 'none')
    await expect(page.getByTestId('seek')).toBeEmpty()
  })

  test('previews a fullscreen swipe, cancels or commits only on release', async ({
    page,
  }) => {
    await enterFullscreen(page)
    const touch = await touchDriver(page)
    for (const end of ['touchCancel', 'touchEnd'] as const) {
      await touch('touchStart', 60)
      await touch('touchMove', 220)
      await expect(page.locator('.lmp-gesture')).toContainText('/ 0:12')
      await expect(page.getByTestId('seek')).toBeEmpty()
      await touch(end)
      await expect(page.locator('.lmp-gesture')).toHaveCount(0)
    }
    await expect
      .poll(() => readOutput<LibmediaSeekEvent>(page, 'seek'))
      .toBeDefined()
  })

  test('changes video brightness and volume on opposite sides', async ({
    page,
  }) => {
    await enterFullscreen(page)
    const touch = await touchDriver(page)
    for (const [x, label] of [
      [55, 'Video brightness'],
      [340, 'Volume'],
    ] as const) {
      await touch('touchStart', x)
      await touch('touchMove', x, 350)
      await expect(page.locator('.lmp-gesture')).toContainText(label)
      await touch('touchEnd')
    }
    await expect(page.locator('.lmp-viewport')).not.toHaveCSS('filter', 'none')
    await page
      .getByRole('button', { name: 'Exit fullscreen', exact: true })
      .tap()
    await expect(page.locator('.lmp-viewport')).toHaveCSS('filter', 'none')
  })

  test('restores playback speed after a hold or cancellation', async ({
    page,
  }) => {
    await enterFullscreen(page)
    await page.locator('.lmp-transport').tap()
    const touch = await touchDriver(page)
    for (const end of ['touchEnd', 'touchCancel'] as const) {
      await touch('touchStart', 60)
      await expect
        .poll(() => playbackState(page))
        .toMatchObject({ playbackRate: 2 })
      await touch(end)
      await expect
        .poll(() => playbackState(page))
        .toMatchObject({ playbackRate: 1, status: 'playing' })
    }
  })

  test('keeps the portrait controls after rotating to landscape', async ({
    page,
  }) => {
    const player = page.getByRole('region', { name: 'Video player' })
    const options = player.locator('.lmp-options')
    await expect(options).toHaveCSS('position', 'absolute')

    await page.setViewportSize({ width: 844, height: 390 })
    expect((await player.boundingBox())?.width).toBeGreaterThan(480)
    await expect(options).toHaveCSS('position', 'absolute')
    await expect(player.locator('.lmp-volume')).toBeHidden()
    await options.getByRole('button', { name: 'Settings', exact: true }).tap()
    await expect(player.locator('.lmp-touch-volume input')).toBeVisible()
  })

  test('taps to seek while paused and toggles subtitles after resuming', async ({
    page,
  }) => {
    const firstCue = page.getByText('First fixture cue', { exact: true })
    const secondCue = page.getByText('Second fixture cue', { exact: true })
    const timeline = page.locator('.lmp-timeline')
    await timeline.tap(await timelinePosition(page, 5000))
    await expectSeek(page, 5000)
    await expect
      .poll(() => playbackState(page))
      .toMatchObject({ status: 'paused' })
    await expect(firstCue).toBeHidden()

    await page.locator('.lmp-transport').tap()
    await expect(secondCue).toBeVisible()
    const captions = page.getByRole('button', {
      name: 'Subtitles',
      exact: true,
    })
    await captions.tap()
    await expect(captions).toHaveAttribute('aria-pressed', 'false')
    await expect(secondCue).toBeHidden()
    await expect(page.getByTestId('errors')).toHaveText('[]')
  })

  test('renders the active embedded SRT cue when seeking while paused', async ({
    page,
  }) => {
    await page.locator('.lmp-timeline').tap(await timelinePosition(page, 7000))
    await expectSeek(page, 7000)
    await expect
      .poll(() => playbackState(page))
      .toMatchObject({ status: 'paused' })
    await expect(page.getByTestId('errors')).toHaveText('[]')

    await expect(
      page.getByText('Second fixture cue', { exact: true }),
    ).toBeVisible({ timeout: 2000 })
  })
})

test('reports a 401 and recovers with fresh credentials', async ({ page }) => {
  await page.goto('/test/e2e/?expired')
  await expect
    .poll(() => readOutput<LibmediaPlayerError[]>(page, 'errors'))
    .toMatchObject([
      {
        operation: 'load',
        fatal: true,
        reason: 'credentials',
        httpStatus: 401,
      },
    ])
  const failedSession = (await playbackState(page))?.sessionId
  expect(failedSession).toBeTruthy()

  await page
    .getByRole('button', { name: 'Retry with refreshed credentials' })
    .click()
  await expect
    .poll(() => playbackState(page))
    .toMatchObject({
      status: 'ready',
    })
  expect((await playbackState(page))?.sessionId).not.toBe(failedSession)
  await page.locator('.lmp-center').click()
  await expect
    .poll(() => playbackState(page))
    .toMatchObject({ status: 'playing' })
  expect(await readOutput<LibmediaPlayerError[]>(page, 'errors')).toHaveLength(
    1,
  )
})
