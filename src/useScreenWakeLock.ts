import { type RefObject, useEffect } from 'react'

export function useScreenWakeLock(
  root: RefObject<HTMLElement | null>,
  playing: boolean,
) {
  useEffect(() => {
    const document = root.current?.ownerDocument
    const wakeLock = document?.defaultView?.navigator.wakeLock
    if (!playing || !document || !wakeLock) return

    let lock: WakeLockSentinel | undefined
    let pending: Promise<WakeLockSentinel> | undefined

    function releaseLock() {
      pending = undefined
      if (lock && !lock.released) void lock.release().catch(() => {})
      lock = undefined
    }

    const syncLock = () => {
      if (document.visibilityState !== 'visible') {
        releaseLock()
        return
      }
      if (pending || (lock && !lock.released)) return

      const request = wakeLock.request('screen')
      pending = request
      void request
        .then((acquired) => {
          if (pending === request) lock = acquired
          else return acquired.release()
        })
        .catch(() => {})
        .finally(() => {
          if (pending === request) pending = undefined
        })
    }

    document.addEventListener('visibilitychange', syncLock)
    syncLock()
    return () => {
      document.removeEventListener('visibilitychange', syncLock)
      releaseLock()
    }
  }, [root, playing])
}
