import { Pause, Play, RotateCcw } from 'lucide-react'
import type { PlaybackState } from '../usePlayback'
import { usePlayerLabels } from './player-ui'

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
