import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/** Minimal shape of the frame-callback metadata this clock reads. */
interface FrameMetadata {
  mediaTime: number
}

interface Options {
  fps: number
  frameCount: number
  ordinals: number[]
}

export interface PlaybackController {
  frame: number
  maxFrame: number
  frameCount: number
  fps: number
  isPlaying: boolean
  play: () => void
  pause: () => void
  toggle: () => void
  step: (delta: number) => void
  seek: (frame: number) => void
  jumpToStart: () => void
  jumpToEnd: () => void
  register: (ordinal: number, element: HTMLVideoElement | null) => void
}

const UI_PUSH_INTERVAL_MS = 50
const DRIFT_TOLERANCE_FRAMES = 2

/**
 * One frame clock for a set of synchronized videos.
 *
 * The lowest-ordinal video is the leader: its `requestVideoFrameCallback` loop decides the current
 * frame, and every other video is corrected only when it drifts more than two frames. Seeking is
 * issued to every video, so a paused step lands on the same frame everywhere.
 */
export function usePlayback({ fps, frameCount, ordinals }: Options): PlaybackController {
  const maxFrame = Math.max(frameCount - 1, 0)
  const [frame, setFrame] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const frameRef = useRef(0)
  const playingRef = useRef(false)
  const elementsRef = useRef(new Map<number, HTMLVideoElement>())
  const lastPushRef = useRef(0)

  const ordinalKey = ordinals.join(',')
  const leaderOrdinal = useMemo(
    () => (ordinals.length ? Math.min(...ordinals) : -1),
    // ordinals is a fresh array each render; the joined value is the stable identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ordinalKey],
  )

  const pushFrame = useCallback((value: number, force = false) => {
    frameRef.current = value
    const now = performance.now()
    if (force || now - lastPushRef.current >= UI_PUSH_INTERVAL_MS) {
      lastPushRef.current = now
      setFrame(value)
    }
  }, [])

  const pause = useCallback(() => {
    elementsRef.current.forEach((element) => element.pause())
    playingRef.current = false
    setIsPlaying(false)
    setFrame(frameRef.current)
  }, [])

  const seekInternal = useCallback(
    (target: number, pauseFirst: boolean) => {
      const clamped = Math.max(0, Math.min(Math.round(target), maxFrame))
      frameRef.current = clamped
      setFrame(clamped)
      if (pauseFirst && playingRef.current) {
        elementsRef.current.forEach((element) => element.pause())
        playingRef.current = false
        setIsPlaying(false)
      }
      const time = clamped / fps
      elementsRef.current.forEach((element) => {
        if (Math.abs(element.currentTime - time) > 1e-3) {
          try {
            element.currentTime = time
          } catch {
            // Not seekable yet; the next play/seek will land it.
          }
        }
      })
    },
    [fps, maxFrame],
  )

  const register = useCallback(
    (ordinal: number, element: HTMLVideoElement | null) => {
      if (!element) {
        elementsRef.current.delete(ordinal)
        return
      }
      elementsRef.current.set(ordinal, element)
      const time = frameRef.current / fps
      if (Math.abs(element.currentTime - time) > 1e-3) {
        try {
          element.currentTime = time
        } catch {
          // Ignore until metadata is loaded.
        }
      }
      if (playingRef.current) void element.play().catch(() => undefined)
    },
    [fps],
  )

  const play = useCallback(() => {
    const elements = [...elementsRef.current.values()]
    if (!elements.length) return
    if (frameRef.current >= maxFrame) seekInternal(0, false)
    void Promise.all(elements.map((element) => element.play().catch(() => undefined)))
    playingRef.current = true
    setIsPlaying(true)
  }, [maxFrame, seekInternal])

  const toggle = useCallback(() => {
    if (playingRef.current) pause()
    else play()
  }, [pause, play])

  const step = useCallback((delta: number) => seekInternal(frameRef.current + delta, true), [seekInternal])
  const seek = useCallback((target: number) => seekInternal(target, true), [seekInternal])
  const jumpToStart = useCallback(() => seekInternal(0, true), [seekInternal])
  const jumpToEnd = useCallback(() => seekInternal(maxFrame, true), [seekInternal])

  useEffect(() => {
    if (!isPlaying || leaderOrdinal < 0) return
    const leader = elementsRef.current.get(leaderOrdinal)
    if (!leader) return

    const correctFollowers = (leaderTime: number) => {
      const tolerance = DRIFT_TOLERANCE_FRAMES / fps
      elementsRef.current.forEach((element, ordinal) => {
        if (ordinal === leaderOrdinal) return
        if (Math.abs(element.currentTime - leaderTime) > tolerance) {
          try {
            element.currentTime = leaderTime
          } catch {
            // Ignore a transient seek failure.
          }
        }
      })
    }

    const onEnded = () => {
      pause()
      setFrame(maxFrame)
      frameRef.current = maxFrame
    }
    leader.addEventListener('ended', onEnded)

    let handle = 0
    let animationHandle = 0
    const fromMetadata = (metadata: FrameMetadata) => {
      const next = Math.max(0, Math.min(maxFrame, Math.round(metadata.mediaTime * fps)))
      pushFrame(next)
      correctFollowers(leader.currentTime)
    }

    if (typeof leader.requestVideoFrameCallback === 'function') {
      const tick = (_now: number, metadata: FrameMetadata) => {
        fromMetadata(metadata)
        handle = leader.requestVideoFrameCallback!(tick)
      }
      handle = leader.requestVideoFrameCallback(tick)
    } else {
      const tick = () => {
        fromMetadata({ mediaTime: leader.currentTime })
        animationHandle = requestAnimationFrame(tick)
      }
      animationHandle = requestAnimationFrame(tick)
    }

    return () => {
      if (handle && leader.cancelVideoFrameCallback) leader.cancelVideoFrameCallback(handle)
      if (animationHandle) cancelAnimationFrame(animationHandle)
      leader.removeEventListener('ended', onEnded)
    }
  }, [isPlaying, leaderOrdinal, fps, maxFrame, pause, pushFrame])

  return {
    frame,
    maxFrame,
    frameCount,
    fps,
    isPlaying,
    play,
    pause,
    toggle,
    step,
    seek,
    jumpToStart,
    jumpToEnd,
    register,
  }
}
