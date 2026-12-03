import type { RefObject } from 'react'
import { playerLocales } from '../locales'
import type { LibmediaPlayerError, LibmediaPlayerHandle } from '../player-api'
import { isAutoplayBlocked } from './autoplay'
import type { PlaybackSession } from './session'
import { seekTarget } from './source'
import type { StyledSubtitleStatus } from './tracks'

interface CommandCallbacks {
  setBusy: (busy: boolean) => void
  setNotice: (notice: undefined) => void
  setPendingSeek: (positionMs: number | undefined) => void
}

interface SeekRequest {
  requestedPositionMs: number
  target: number
  resolve: (positionMs: number) => void
  reject: (reason: unknown) => void
}

interface SeekBatch {
  session: PlaybackSession
  latest: SeekRequest
  diagnostic?: AbortController
}

// The range input can round its rightmost position down by up to one step.
const endSeekToleranceMs = 100

function abortWithSession<Result>(
  { signal }: PlaybackSession,
  result: Promise<Result>,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) reject(signal.reason)
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    void result.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', abort)
    })
  })
}

export function createPlaybackCommands(
  session: RefObject<PlaybackSession | null>,
  { setBusy, setNotice, setPendingSeek }: CommandCallbacks,
) {
  let activeSeek: SeekBatch | undefined

  function run<Result>(
    operation: LibmediaPlayerError['operation'],
    notice: keyof typeof playerLocales.en.notices,
    action: (current: PlaybackSession) => Promise<Result>,
    fatal = false,
  ): Promise<Result> {
    const current = session.current
    if (!current?.active || current.status === 'error') {
      return Promise.reject(new Error('The player is not ready.'))
    }
    if (current.operation) {
      return Promise.reject(
        new Error('Another playback operation is in progress.'),
      )
    }

    const message = playerLocales.en.notices[notice]
    const previousStatus = current.status
    setBusy(true)
    setNotice(undefined)
    const result = (async () => {
      try {
        const value = await action(current)
        current.signal.throwIfAborted()
        if (current.status === 'error') throw new Error(message)
        return value
      } catch (error) {
        current.signal.throwIfAborted()
        if (
          operation === 'play' &&
          current.status === 'starting' &&
          isAutoplayBlocked(error)
        ) {
          current.setStatus(previousStatus)
          current.reportError(operation, 'autoplayBlocked', false)
          throw error
        }
        if (current.status === 'error') throw new Error(message)
        current.reportError(operation, notice, fatal)
        throw new Error(message)
      } finally {
        if (current.active) {
          current.operation = undefined
          setBusy(false)
        }
      }
    })()
    current.operation = result
    return abortWithSession(current, result)
  }

  async function processSeeks(batch: SeekBatch, duration: number) {
    const current = batch.session
    const message = playerLocales.en.notices.seekFailed
    let progress: ReturnType<PlaybackSession['progress']>
    current.setSeeking(true)
    try {
      while (true) {
        const request = batch.latest
        const { target } = request
        const preparing = current.status === 'ready'
        let actual: number
        try {
          const landed = await current.player.seek(BigInt(target))
          current.signal.throwIfAborted()
          if (current.status === 'error') throw new Error(message)
          if (landed == null) throw new Error('The media seek failed.')
          const reported = Number(current.player.currentTime)
          actual = preparing || reported < 0 ? Number(landed) : reported
        } catch (error) {
          current.signal.throwIfAborted()
          if (request === batch.latest && current.status !== 'error') {
            const diagnostic = new AbortController()
            batch.diagnostic = diagnostic
            const detail = await current.classifyFailure(
              'seek',
              error,
              diagnostic.signal,
            )
            batch.diagnostic = undefined
            current.signal.throwIfAborted()
            if (request === batch.latest) {
              current.reportError('seek', 'seekFailed', false, detail)
              throw new Error(message)
            }
          }
          if (current.status === 'error') throw new Error(message)
          continue
        }

        current.suppressEnd =
          Math.max(target, actual) >= duration - endSeekToleranceMs
        if (request !== batch.latest) {
          // Retain the engine position in case the next seek fails.
          current.updatePosition(actual)
          continue
        }
        current.updatePosition(actual, 'force')
        progress = current.progress()
        break
      }
    } catch (error) {
      batch.latest.reject(error)
      return
    } finally {
      if (activeSeek === batch) activeSeek = undefined
      if (current.active) {
        current.operation = undefined
        setPendingSeek(undefined)
        setBusy(false)
        current.setSeeking(false)
      }
    }
    const { requestedPositionMs, resolve } = batch.latest
    current.emit((events) =>
      events.onSeeked?.({ ...progress, requestedPositionMs }),
    )
    resolve(progress.positionMs)
  }

  const controls: Omit<LibmediaPlayerHandle, 'retry' | 'getSnapshot'> = {
    play() {
      return run(
        'play',
        'playFailed',
        async (current) => {
          if (current.status === 'playing') return
          if (current.status === 'ended') current.suppressEnd = false
          current.setStatus('starting')
          await current.startPlayback()
        },
        true,
      )
    },
    pause() {
      if (
        session.current?.media?.live &&
        session.current.status === 'playing'
      ) {
        return Promise.reject(new Error('Live sources cannot be paused.'))
      }
      return run(
        'pause',
        'pauseFailed',
        async (current) => {
          if (current.status === 'playing') await current.player.pause()
        },
        true,
      )
    },
    seekTo(requestedPositionMs) {
      const current = session.current
      const media = current?.media
      if (!Number.isFinite(requestedPositionMs)) {
        return Promise.reject(
          new RangeError('The seek position must be finite.'),
        )
      }
      const target = seekTarget(media, requestedPositionMs)
      if (target === undefined || !media) {
        return Promise.reject(new Error('The current source is not seekable.'))
      }
      if (!current.active || current.status === 'error') {
        return Promise.reject(new Error('The player is not ready.'))
      }
      const batch = activeSeek?.session === current ? activeSeek : undefined
      if (current.operation && !batch) {
        return Promise.reject(
          new Error('Another playback operation is in progress.'),
        )
      }
      const result = new Promise<number>((resolve, reject) => {
        const request = { requestedPositionMs, target, resolve, reject }
        setPendingSeek(target)
        if (batch) {
          batch.latest.reject(
            new DOMException('A newer seek replaced this one.', 'AbortError'),
          )
          batch.latest = request
          batch.diagnostic?.abort()
          return
        }
        setBusy(true)
        setNotice(undefined)
        activeSeek = { session: current, latest: request }
        current.operation = processSeeks(activeSeek, media.duration)
      })
      return abortWithSession(current, result)
    },
    selectAudio(selection) {
      return run('track', 'audioSelectionFailed', (current) =>
        current.tracks.selectAudio(selection),
      )
    },
  }
  return {
    controls,
    selectSubtitle(id: number) {
      return run('track', 'subtitleSelectionFailed', (current) =>
        current.tracks.selectSubtitle(id),
      )
    },
    subtitleClock: () => session.current?.tracks.subtitleClock(),
    setStyledSubtitleStatus: (id: number, status: StyledSubtitleStatus) =>
      session.current?.tracks.setStyledSubtitleStatus(id, status),
  }
}
