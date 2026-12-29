# Changelog

All notable changes to libmedia-react-player are documented here. Release dates
and changes are based on the corresponding Git tags and commits.

## [1.8.1] - 2026-12-29

### Fixed

- Fixed long delays when resuming or seeking in Matroska files that store
  the keyframe index location in a second SeekHead at the end of the file.

## [1.8.0] - 2026-12-29

### Added

- Double-tap to play or pause on touchscreens. In fullscreen, use edge
  double-taps to skip, swipe to seek or adjust video brightness and volume,
  hold for temporary 2× playback, or lock the controls.

- Let hosts append external subtitle tracks as they become available through
  `loadExternalSubtitles`, while video loading or playback continues.
- Let hosts restore and save volume and subtitle delay through the playback
  preferences API.

### Changed

- Allow hiding touch controls while paused. On phones, keep the
  center clear during playback and pause, move play/pause to the bottom bar,
  and use a single fullscreen button.

### Fixed

- Updated the bundled libmedia engine to keep playback synchronized after
  seeks and audio track switches, preserve the video aspect ratio when resized
  during a stall, and preserve video and subtitle layout across canvas replacement.

## [1.7.6] - 2026-12-27

### Added

- Request a screen wake lock during visible playback. Release it when playback
  pauses or ends, and request it again when the page becomes visible if playback
  is still active.

## [1.7.5] - 2026-12-19

### Fixed

- Allow play and pause during seeking. The play button updates immediately,
  and the player applies the latest choice when the final seek settles.
  Superseded `play()` and `pause()` requests reject with `AbortError`.

## [1.7.4] - 2026-12-16

### Changed

- Open the playback test bench in a browser automatically with `npm run dev`.
  On Linux, `npm run dev:vaapi` launches Chrome with VA-API video decoding enabled.

### Fixed

- Keep the portrait control layout when rotating a touch device to landscape.
- Use bilinear filtering when rendering high-bit-depth video with WebGL.
- Validate HTTP range offsets when resuming interrupted reads and handle stream
  boundaries during recovery.

## [1.7.3] - 2026-12-10

### Fixed

- Re-promote the simulated page-fullscreen popover and flush viewport scroll
  after orientation changes so player controls remain clickable when rotating
  from portrait to landscape in iOS standalone PWAs, and avoid overriding
  `inset: 0` with `100dvh` in `standalone` / `fullscreen` display modes.

## [1.7.2] - 2026-12-09

### Fixed

- Show the loading spinner during startup (`loading` and `starting` states) in
  addition to mid-playback buffering.
- Guard asynchronous styled subtitle resource loading with a 30-second timeout
  before starting the render timeout.
- Updated `deps/libmedia` to skip full-file embedded subtitle scans on remote
  Matroska URLs and cap network seek subtitle recovery scans at 4 MB.

## [1.7.1]

### Changed

- Increased the on-demand prefetch target for URL playback from 4 seconds to
  30 seconds to bridge short interruptions in media delivery.

### Fixed

- Improved seek recovery for remote Matroska with audio and video on the
  non-MSE playback path. During seek synchronization, the bundled engine reads
  packets on demand and resumes background prefetching once the seek settles.
- Keep the newest target when seeks overlap. The player shows that target
  immediately and seeks there once the engine is available. Superseded
  `seekTo()` calls reject with `AbortError`.

## [1.7.0] - 2026-12-01

### Added

- Added a **Skip interval** setting for the skip buttons and arrow keys, with
  options for 5, 10, 15, or 30 seconds. Host applications can set a custom
  interval with `seekStepMs` and save the viewer's choice with
  `onSeekStepChange`.

### Changed

- Updated the bundled libmedia runtime to the v1.4.0 hotfix branch.

### Fixed

- Restored active embedded Matroska subtitle cues when seeking or resuming
  playback at a saved position inside a cue.
- Improved HTTP playback recovery by retrying failed media probes and
  interrupted reads.
- Switched to WebAssembly video decoding when WebCodecs decoding fails and
  applied the configured volume when Media Source Extensions playback starts.

## [1.6.3] - 2026-11-28

### Fixed

- Prevented control focus from blocking auto-hide after seeking.

## [1.6.2] - 2026-11-28

### Changed

- Migrated the demo to plain CSS, removed unused dependencies, and updated
  project dependencies.
- Updated `deps/libmedia`.

### Fixed

- Classified network failures accurately and localized failure messages.

## [1.6.1] - 2026-11-27

### Changed

- Switched the project license to MPL-2.0.

## [1.6.0] - 2026-11-26

### Added

- Added a **Window fullscreen** button that fills the browser's content area
  while keeping the browser toolbar visible. The existing **Fullscreen** button
  and **F** shortcut still use native fullscreen where supported. You can switch
  directly between the two modes.
- Added English and Simplified Chinese labels for the new button. Hosts can
  override them with `labels.windowFullscreen` and `labels.exitWindowFullscreen`.

## [1.5.1] - 2026-11-26

### Fixed

- Started the control and cursor auto-hide timer whenever playback resumes or
  controls are released (including programmatic `play()`, source changes,
  closing a panel via blur, and finishing a timeline scrub).

## [1.5.0] - 2026-11-23

### Added

- Added a media information panel and buffer estimates for Canvas playback.
- Added playback preference inputs and change events for audio, subtitles, and
  playback speed.
- Added Simplified Chinese (`zh-CN`) interface localization.
- Added React Testing Library component tests and ran tests in CI.

### Changed

- Included initial position restoration results in `onReady`. Deprecated
  `onInitialPositionResult` and `initialAudio` in favor of `onReady` and
  `initialPlaybackPreferences.audio`, respectively.

### Fixed

- Updated libmedia to improve Matroska seeking accuracy.

## [1.4.2] - 2026-11-23

### Added

- Added a playback test suite, demo improvements, and CI configuration.

### Changed

- Removed the next-episode button label.

### Fixed

- Corrected player focus and keyboard shortcut behavior.

## [1.4.1] - 2026-11-22

### Added

- Added page fullscreen for iOS and other browsers without element fullscreen.

### Fixed

- Enabled tap-to-seek on the timeline.

## [1.4.0] - 2026-11-22

### Added

- Extended bitmap subtitle support to embedded and external PGS, VobSub, and
  DVB subtitles.

## [1.3.0] - 2026-11-22

### Added

- Added on-demand rendering of embedded ASS subtitles and Matroska PGS subtitles.
- Added media failure classification and a `retry()` command that resumes from
  the current position with an optional new URL or request settings.
- Added playback session IDs to events and `getSnapshot()` for synchronous
  access to playback state.

### Changed

- Switched to the project's libmedia fork.
- Paused playback and exited fullscreen before invoking the next-episode
  chooser.
- Kept manual playback available when autoplay is blocked.

### Fixed

- Cancelled stalled playback work when the source changes.
- Prevented invalid external subtitle URLs from failing playback.
- Restored native captions when styled subtitle rendering fails.
- Restored the final external SRT cue after seeking.

## [1.2.0] - 2026-11-21

### Added

- Added host playback controls and support for external styled subtitles.

## [1.1.0] - 2026-11-21

### Added

- Added source format hints and authenticated media requests.
- Added the `onTrackChange` event and next-episode button and callback.

## [1.0.1] - 2026-11-21

### Fixed

- Fixed the Vite export.

## [1.0.0] - 2026-11-21

### Added

- Initial release of the React player built on libmedia AVPlayer, with a
  responsive interface and WebAssembly SIMD decoding fallback.
- Added chapter navigation, audio and subtitle track selection, external text
  subtitles, a timeline, loading and buffering indicators, and keyboard controls.
- Added playback commands and events for host applications.

[1.8.0]: https://github.com/qw0er/libmedia-react-player/compare/v1.7.6...v1.8.0
[1.7.6]: https://github.com/qw0er/libmedia-react-player/compare/v1.7.5...v1.7.6
[1.7.5]: https://github.com/qw0er/libmedia-react-player/compare/v1.7.4...v1.7.5
[1.7.4]: https://github.com/qw0er/libmedia-react-player/compare/v1.7.3...v1.7.4
[1.7.1]: https://github.com/qw0er/libmedia-react-player/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/qw0er/libmedia-react-player/compare/v1.6.3...v1.7.0
[1.6.0]: https://github.com/qw0er/libmedia-react-player/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/qw0er/libmedia-react-player/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/qw0er/libmedia-react-player/compare/v1.4.2...v1.5.0
[1.4.2]: https://github.com/qw0er/libmedia-react-player/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/qw0er/libmedia-react-player/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/qw0er/libmedia-react-player/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/qw0er/libmedia-react-player/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/qw0er/libmedia-react-player/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/qw0er/libmedia-react-player/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/qw0er/libmedia-react-player/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/qw0er/libmedia-react-player/releases/tag/v1.0.0
