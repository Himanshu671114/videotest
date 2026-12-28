/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';

type PlaybackPhase = 'start' | 'playingForward' | 'end' | 'playingReverse';

const VIDEO_SRC = '/videos/video.mp4';
const WHEEL_DOWN_THRESHOLD = 10;
const TOUCH_SWIPE_THRESHOLD = 30;
const TRANSITION_COOLDOWN_MS = 350;
const SEEK_STALL_TIMEOUT_MS = 600;
const EPSILON = 0.001;

export default function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const phaseRef = useRef<PlaybackPhase>('start');
  const isReadyRef = useRef(false);
  const hasErrorRef = useRef(false);
  const lastTransitionEndRef = useRef(0);

  const rafIdRef = useRef<number | null>(null);
  const seekTimeoutRef = useRef<number | null>(null);
  const seekingInFlightRef = useRef(false);
  const reverseStartWallRef = useRef(0);
  const reverseStartMediaRef = useRef(0);
  const finishingReverseRef = useRef(false);

  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.defaultMuted = true;
    video.muted = true;
    video.volume = 0;

    const clearSeekTimeout = () => {
      if (seekTimeoutRef.current !== null) {
        window.clearTimeout(seekTimeoutRef.current);
        seekTimeoutRef.current = null;
      }
    };

    const stopReverseLoop = () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      clearSeekTimeout();
      seekingInFlightRef.current = false;
      finishingReverseRef.current = false;
    };

    const finishReverse = () => {
      stopReverseLoop();
      video.pause();
      if (Number.isFinite(video.duration) && video.duration > 0) {
        try {
          if (Math.abs(video.currentTime) > EPSILON) {
            video.currentTime = 0;
          }
        } catch {
          // Ignore seek errors when media is unavailable.
        }
      }
      phaseRef.current = 'start';
      lastTransitionEndRef.current = performance.now();
    };

    const finishForward = () => {
      stopReverseLoop();
      video.pause();
      if (Number.isFinite(video.duration) && video.duration > 0) {
        try {
          if (Math.abs(video.duration - video.currentTime) > EPSILON) {
            video.currentTime = video.duration;
          }
        } catch {
          // Ignore seek errors when media is unavailable.
        }
      }
      phaseRef.current = 'end';
      lastTransitionEndRef.current = performance.now();
    };

    const requestSeek = (time: number) => {
      const clamped = Math.max(0, Math.min(video.duration || 0, time));
      if (Math.abs(video.currentTime - clamped) <= EPSILON) {
        if (clamped <= EPSILON) {
          finishReverse();
        }
        return;
      }
      seekingInFlightRef.current = true;
      clearSeekTimeout();
      // Safety fallback in case a browser skips emitting 'seeked' on a stalled decode.
      seekTimeoutRef.current = window.setTimeout(() => {
        seekingInFlightRef.current = false;
        if (finishingReverseRef.current && phaseRef.current === 'playingReverse') {
          finishReverse();
        }
      }, SEEK_STALL_TIMEOUT_MS);

      try {
        video.currentTime = clamped;
      } catch {
        seekingInFlightRef.current = false;
        clearSeekTimeout();
        finishReverse();
      }
    };

    const stepReverse = (now: number) => {
      if (phaseRef.current !== 'playingReverse') {
        stopReverseLoop();
        return;
      }

      const elapsedSec = Math.max(0, (now - reverseStartWallRef.current) / 1000);
      const targetTime = Math.max(0, reverseStartMediaRef.current - elapsedSec);

      if (targetTime <= EPSILON) {
        if (video.currentTime <= EPSILON) {
          finishReverse();
          return;
        }
        finishingReverseRef.current = true;
        if (!seekingInFlightRef.current) {
          requestSeek(0);
        }
      } else if (!seekingInFlightRef.current) {
        requestSeek(targetTime);
      }

      rafIdRef.current = window.requestAnimationFrame(stepReverse);
    };

    const startForward = () => {
      if (!isReadyRef.current || hasErrorRef.current || !Number.isFinite(video.duration) || video.duration <= 0) {
        return;
      }
      stopReverseLoop();
      phaseRef.current = 'playingForward';
      try {
        if (video.currentTime > EPSILON) {
          video.currentTime = 0;
        }
      } catch {
        // Proceed to play from current position if seek fails.
      }
      const playPromise = video.play();
      if (playPromise !== undefined) {
        playPromise.catch(() => {
          // Restore idle start state if playback is blocked or media fails.
          if (phaseRef.current === 'playingForward') {
            phaseRef.current = 'start';
            lastTransitionEndRef.current = performance.now();
          }
        });
      }
    };

    const startReverse = () => {
      if (!isReadyRef.current || hasErrorRef.current || !Number.isFinite(video.duration) || video.duration <= 0) {
        return;
      }
      stopReverseLoop();
      video.pause();
      const startTime = Math.min(video.duration, Math.max(0, video.currentTime || video.duration));
      if (startTime <= EPSILON) {
        finishReverse();
        return;
      }
      phaseRef.current = 'playingReverse';
      reverseStartWallRef.current = performance.now();
      reverseStartMediaRef.current = startTime;
      finishingReverseRef.current = false;
      seekingInFlightRef.current = false;
      rafIdRef.current = window.requestAnimationFrame(stepReverse);
    };

    const triggerScrollDown = () => {
      if (!isReadyRef.current || hasErrorRef.current) return;
      if (performance.now() - lastTransitionEndRef.current < TRANSITION_COOLDOWN_MS) return;

      if (phaseRef.current === 'start') {
        startForward();
      } else if (phaseRef.current === 'end') {
        startReverse();
      }
    };

    const handleLoadedMetadata = () => {
      hasErrorRef.current = false;
      video.pause();
      if (Number.isFinite(video.duration) && video.duration > 0) {
        try {
          video.currentTime = 0;
        } catch {
          // Ignore seek errors before data arrives.
        }
      }
    };

    const handleLoadedData = () => {
      hasErrorRef.current = false;
      isReadyRef.current = true;
      video.pause();
      setIsVisible(true);
    };

    const handleEnded = () => {
      if (phaseRef.current === 'playingForward') {
        finishForward();
      }
    };

    const handleTimeUpdate = () => {
      if (
        phaseRef.current === 'playingForward' &&
        Number.isFinite(video.duration) &&
        video.duration > 0 &&
        video.duration - video.currentTime <= EPSILON
      ) {
        finishForward();
      }
    };

    const handleSeeked = () => {
      clearSeekTimeout();
      seekingInFlightRef.current = false;

      if (phaseRef.current === 'playingReverse') {
        if (finishingReverseRef.current || video.currentTime <= EPSILON) {
          finishReverse();
        }
      }
    };

    const handleError = () => {
      stopReverseLoop();
      hasErrorRef.current = true;
      isReadyRef.current = false;
      phaseRef.current = 'start';
      setIsVisible(false);
    };

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.deltaY > WHEEL_DOWN_THRESHOLD) {
        triggerScrollDown();
      }
    };

    let touchStartY: number | null = null;
    let touchTriggered = false;

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        touchStartY = null;
        return;
      }
      touchStartY = event.touches[0].clientY;
      touchTriggered = false;
    };

    const handleTouchMove = (event: TouchEvent) => {
      event.preventDefault();
      if (touchStartY === null || touchTriggered || event.touches.length !== 1) {
        return;
      }
      const deltaY = touchStartY - event.touches[0].clientY;
      if (deltaY > TOUCH_SWIPE_THRESHOLD) {
        touchTriggered = true;
        triggerScrollDown();
      }
    };

    const handleTouchEnd = () => {
      touchStartY = null;
      touchTriggered = false;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        triggerScrollDown();
      }
    };

    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('loadeddata', handleLoadedData);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('seeked', handleSeeked);
    video.addEventListener('error', handleError);

    window.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    window.addEventListener('keydown', handleKeyDown);

    // Handle cached video states that already fired before listeners attached.
    if (video.readyState >= 2) {
      handleLoadedData();
    } else if (video.readyState >= 1) {
      handleLoadedMetadata();
    }

    return () => {
      stopReverseLoop();
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('loadeddata', handleLoadedData);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('seeked', handleSeeked);
      video.removeEventListener('error', handleError);

      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <main className="fixed inset-0 h-dvh w-screen overflow-hidden bg-black">
      <video
        ref={videoRef}
        src={VIDEO_SRC}
        muted
        playsInline
        preload="auto"
        disableRemotePlayback
        className={`block h-full w-full bg-black object-cover transition-opacity duration-200 ${
          isVisible ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </main>
  );
}
