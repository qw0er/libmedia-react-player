import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react'
import type { PlaybackState } from '../usePlayback'
import { usePlayerLabels, usePlayerText } from './player-ui'

const playIcons = { play: Play, pause: Pause, replay: RotateCcw }

export function PlayButton({
  className,
  status,
  disabled,
  onClick,
}: {
  className: string
  status: PlaybackState['status']
  disabled: boolean
  onClick: () => void
}) {
  const labels = usePlayerLabels()
  const action =
    status === 'ended' ? 'replay' : status === 'playing' ? 'pause' : 'play'
  const Icon = playIcons[action]
  const label = labels[action]
  return (
    <button
      className={className}
      type="button"
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon aria-hidden="true" />
    </button>
  )
}

function SeekButton({
  direction,
  seekStepMs,
  disabled,
  onClick,
}: {
  direction: 'backward' | 'forward'
  seekStepMs: number
  disabled: boolean
  onClick: () => void
}) {
  const { labels, seekStepDuration } = usePlayerText()
  const Icon = direction === 'backward' ? RotateCcw : RotateCw
  const seconds = seekStepMs / 1000
  const label = (
    direction === 'backward' ? labels.skipBackward : labels.skipForward
  ).replaceAll('{duration}', seekStepDuration(seconds))
  return (
    <button
      className="lmp-skip"
      type="button"
      aria-label={label}
      title={label}
      data-wide-step={String(seconds).length > 2 || undefined}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
    >
      <Icon aria-hidden="true" />
      <span aria-hidden="true">{seconds}</span>
    </button>
  )
}

export function CenterControls({
  status,
  busy,
  seekBlocked,
  time,
  seekDuration,
  seekStepMs,
  onPlay,
  onSeek,
}: Pick<PlaybackState, 'status' | 'busy' | 'seekBlocked'> & {
  time: number
  seekDuration: number
  seekStepMs: number
  onPlay: () => void
  onSeek: (time: number) => void
}) {
  return (
    <div className="lmp-center-controls">
      {seekDuration > 0 && (
        <SeekButton
          direction="backward"
          seekStepMs={seekStepMs}
          disabled={seekBlocked || time <= 0}
          onClick={() => onSeek(time - seekStepMs)}
        />
      )}
      <PlayButton
        className="lmp-center"
        status={status}
        disabled={busy}
        onClick={onPlay}
      />
      {seekDuration > 0 && (
        <SeekButton
          direction="forward"
          seekStepMs={seekStepMs}
          disabled={seekBlocked || time >= seekDuration - 1}
          onClick={() => onSeek(time + seekStepMs)}
        />
      )}
    </div>
  )
}

export function VolumeSlider({
  volume,
  changeVolume,
}: Pick<PlaybackState, 'volume' | 'changeVolume'>) {
  const labels = usePlayerLabels()
  return (
    <input
      type="range"
      aria-label={labels.volume}
      min={0}
      max={1}
      step={0.05}
      value={volume}
      onChange={(event) => changeVolume(Number(event.currentTarget.value))}
    />
  )
}
