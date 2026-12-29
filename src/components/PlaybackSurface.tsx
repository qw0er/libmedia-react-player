import { type PointerEvent, useEffect, useRef, useState } from 'react'
import type { PlaybackState } from '../usePlayback'
import { clock, usePlayerText } from './player-ui'

interface Contact {
  id: number
  x: number
  y: number
  fraction: number
  width: number
  height: number
  position: number
  volume: number
  brightness: number
  mode: 'tap' | 'seek' | 'volume' | 'brightness' | 'speed' | 'ignore'
  hold?: number
  restore?: () => void
  target?: number
}

function clamp(value: number, max: number) {
  return Math.max(0, Math.min(value, max))
}

export function PlaybackSurface({
  playback,
  fullscreen,
  locked,
  brightness,
  onBrightness,
  seekStepMs,
  onPlay,
  onToggle,
}: {
  playback: PlaybackState
  fullscreen: boolean
  locked: boolean
  brightness: number
  onBrightness: (value: number) => void
  seekStepMs: number
  onPlay: () => void
  onToggle: () => void
}) {
  const { labels, seekStepDuration } = usePlayerText()
  const { media, transportStatus, position, volume, seekBlocked } = playback
  const playing = transportStatus === 'playing'
  const duration = media?.live || seekBlocked ? 0 : (media?.duration ?? 0)
  const surface = useRef<HTMLButtonElement>(null)
  const contact = useRef<Contact | null>(null)
  const tap = useRef<{ x: number; y: number; timer: number } | null>(null)
  const touch = useRef(false)
  const feedbackTimer = useRef<number>(undefined)
  const [feedback, setFeedback] = useState('')

  function cancelTap() {
    window.clearTimeout(tap.current?.timer)
    tap.current = null
  }

  function release() {
    const start = contact.current
    contact.current = null
    window.clearTimeout(start?.hold)
    start?.restore?.()
    return start
  }

  function cancel() {
    cancelTap()
    release()
    window.clearTimeout(feedbackTimer.current)
    setFeedback('')
  }

  useEffect(() => {
    const element = surface.current
    // Prevent a fullscreen fling from consuming the next tap on a control.
    function preventFling(event: TouchEvent) {
      if (event.cancelable) event.preventDefault()
    }
    function outside(event: globalThis.PointerEvent) {
      if (event.target !== element) cancel()
    }
    if (fullscreen)
      element?.addEventListener('touchmove', preventFling, { passive: false })
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      element?.removeEventListener('touchmove', preventFling)
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
      cancelTap()
      release()
      window.clearTimeout(feedbackTimer.current)
    }
  }, [fullscreen])

  function flash(message: string) {
    window.clearTimeout(feedbackTimer.current)
    setFeedback(message)
    feedbackTimer.current = window.setTimeout(() => setFeedback(''), 650)
  }

  function begin(event: PointerEvent<HTMLButtonElement>) {
    touch.current = event.pointerType === 'touch'
    if (!touch.current) return cancel()
    if (!event.isPrimary || contact.current) {
      cancel()
      return
    }
    const { left, width, height } = event.currentTarget.getBoundingClientRect()
    if (!width || !height) return
    // Measure the double-tap interval at contact, not after the second release.
    window.clearTimeout(tap.current?.timer)
    event.currentTarget.setPointerCapture(event.pointerId)
    const start: Contact = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      fraction: (event.clientX - left) / width,
      width,
      height,
      position,
      volume,
      brightness,
      mode: 'tap',
    }
    contact.current = start
    if (fullscreen && !locked && playing && !media?.live && !seekBlocked) {
      start.hold = window.setTimeout(() => {
        cancelTap()
        start.restore = playback.boostRate()
        start.mode = start.restore ? 'speed' : 'ignore'
        if (!start.restore) return
        window.clearTimeout(feedbackTimer.current)
        setFeedback('2×')
      }, 450)
    }
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const start = contact.current
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = start.y - event.clientY
    if (start.mode === 'tap') {
      if (Math.hypot(dx, dy) < 12) return
      window.clearTimeout(start.hold)
      cancelTap()
      if (!fullscreen || locked) start.mode = 'ignore'
      else if (Math.abs(dx) >= Math.abs(dy))
        start.mode = duration ? 'seek' : 'ignore'
      else if (start.fraction < 0.5) start.mode = 'brightness'
      else start.mode = media?.audio.length ? 'volume' : 'ignore'
    }
    if (start.mode === 'ignore' || start.mode === 'speed') return
    window.clearTimeout(feedbackTimer.current)
    if (start.mode === 'seek') {
      const span = Math.min(duration, 120_000)
      start.target = clamp(start.position + (dx / start.width) * span, duration)
      setFeedback(`${clock(start.target)} / ${clock(duration)}`)
    } else if (start.mode === 'volume') {
      const value = clamp(start.volume + (dy * 1.5) / start.height, 1)
      playback.changeVolume(value)
      setFeedback(`${labels.volume} ${Math.round(value * 100)}%`)
    } else {
      const value = Math.max(
        0.1,
        clamp(start.brightness + (dy * 2) / start.height, 2),
      )
      onBrightness(value)
      setFeedback(`${labels.brightness} ${Math.round(value * 100)}%`)
    }
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    if (contact.current?.id !== event.pointerId) return
    const start = release()
    if (!start) return
    if (start.mode !== 'tap') {
      cancelTap()
      if (start.target !== undefined && duration) playback.seek(start.target)
      setFeedback('')
      return
    }
    if (locked) return onToggle()
    const previous = tap.current
    cancelTap()
    if (
      previous &&
      Math.hypot(previous.x - start.x, previous.y - start.y) < 48
    ) {
      if (
        fullscreen &&
        duration &&
        (start.fraction < 1 / 3 || start.fraction > 2 / 3)
      ) {
        const delta = start.fraction < 0.5 ? -seekStepMs : seekStepMs
        const target = clamp(position + delta, duration)
        playback.seek(target)
        const label = delta < 0 ? labels.skipBackward : labels.skipForward
        flash(
          label.replaceAll('{duration}', seekStepDuration(seekStepMs / 1000)),
        )
      } else onPlay()
      return
    }
    // Wait for a second tap before changing which controls receive touches.
    tap.current = {
      x: start.x,
      y: start.y,
      timer: window.setTimeout(() => {
        tap.current = null
        onToggle()
      }, 260),
    }
  }

  return (
    <>
      <button
        ref={surface}
        className="lmp-surface"
        type="button"
        tabIndex={-1}
        aria-label={
          locked ? labels.unlockControls : playing ? labels.pause : labels.play
        }
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={cancel}
        onLostPointerCapture={(event) => {
          if (contact.current?.id === event.pointerId) cancel()
        }}
        onContextMenu={(event) => {
          if (fullscreen && touch.current) event.preventDefault()
        }}
        onClick={(event) => {
          if (event.detail && touch.current) return
          if (locked) onToggle()
          else onPlay()
        }}
      />
      {feedback && (
        <div className="lmp-gesture" role="status">
          {feedback}
        </div>
      )}
    </>
  )
}
