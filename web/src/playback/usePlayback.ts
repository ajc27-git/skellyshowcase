import { useCallback, useEffect, useRef, useState } from 'react'

/** Minimal shape of the frame-callback metadata this clock reads. */
interface FrameMetadata {
  mediaTime: number
}

interface Options {
  fps: number
  frameCount: number
  /** Registration key of the video that drives the clock (the lowest visible ordinal of D1). */
  leaderKey: string
}

export interface PlaybackController {
  frame: number
  maxFrame: number
  frameCount: number
  fps: number
  isPlaying: boolean
  speed: number
  setSpeed: (speed: number) => void
  loop: boolean
  toggleLoop: () => void
  play: () => void
  pause: () => void
  toggle: () => void
  step: (delta: number) => void
  seek: (frame: number) => void
  jumpToStart: () => void
  jumpToEnd: () => void
  register: (key: string, element: HTMLVideoElement | null) => void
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
export function usePlayback({ fps, frameCount, leaderKey }: Options): PlaybackController {
  const maxFrame = Math.max(frameCount - 1, 0)
  const [frame, setFrame] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState(false)
  const [loopEpoch, setLoopEpoch] = useState(0)
  const frameRef = useRef(0)
  const playingRef = useRef(false)
  const speedRef = useRef(1)
  const loopRef = useRef(false)
  const elementsRef = useRef(new Map<string, HTMLVideoElement>())
  const lastPushRef = useRef(0)

  // Apply playback rate and native looping to every registered video.
  useEffect(() => {
    speedRef.current = speed
    elementsRef.current.forEach((element) => {
      element.playbackRate = speed
    })
  }, [speed])

  useEffect(() => {
    loopRef.current = loop
  }, [loop])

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
    (key: string, element: HTMLVideoElement | null) => {
      if (!element) {
        elementsRef.current.delete(key)
        return
      }
      elementsRef.current.set(key, element)
      element.playbackRate = speedRef.current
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

  const toggleLoop = useCallback(() => setLoop((value) => !value), [])

  const step = useCallback((delta: number) => seekInternal(frameRef.current + delta, true), [seekInternal])
  const seek = useCallback((target: number) => seekInternal(target, true), [seekInternal])
  const jumpToStart = useCallback(() => seekInternal(0, true), [seekInternal])
  const jumpToEnd = useCallback(() => seekInternal(maxFrame, true), [seekInternal])

  useEffect(() => {
    if (!isPlaying || !leaderKey) return
    const leader = elementsRef.current.get(leaderKey)
    if (!leader) return

    const correctFollowers = (leaderTime: number) => {
      const tolerance = DRIFT_TOLERANCE_FRAMES / fps
      elementsRef.current.forEach((element, key) => {
        if (key === leaderKey) return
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
      if (loopRef.current) {
        // Restart from the first frame. The epoch bump re-runs this effect, which re-registers
        // requestVideoFrameCallback from the seeked leader so the clock (and charts/3D) resumes.
        seekInternal(0, false)
        playingRef.current = true
        setIsPlaying(true)
        elementsRef.current.forEach((element) => {
          void element.play().catch(() => undefined)
        })
        setLoopEpoch((value) => value + 1)
        return
      }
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
  }, [isPlaying, leaderKey, fps, maxFrame, pause, pushFrame, seekInternal, loopEpoch])

  return {
    frame,
    maxFrame,
    frameCount,
    fps,
    isPlaying,
    speed,
    setSpeed,
    loop,
    toggleLoop,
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
