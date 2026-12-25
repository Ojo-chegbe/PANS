"use client";
import { useEffect, useRef, useState } from "react";

/** Reload the access-checked app URL to renew an expired R2 playback link. */
export function CourseVideo({
  encrypted = false,
  source,
  initialSource,
  qualities,
  poster,
  captions,
  refreshable,
}: {
  encrypted?: boolean;
  source: string;
  initialSource?: string;
  qualities?: { label: string; url: string }[];
  poster?: string;
  captions?: string;
  refreshable: boolean;
}) {
  const [src, setSrc] = useState(initialSource || source);
  const [message, setMessage] = useState("");
  const video = useRef<HTMLVideoElement | null>(null);
  const pending = useRef<{ position: number; playing: boolean } | null>(null);
  const automaticRetry = useRef(false);
  const loadedAt = useRef(Date.now());
  const wasPlaying = useRef(false);
  const lastPosition = useRef(0);
  useEffect(() => {
    setSrc(initialSource || source);
    automaticRetry.current = false;
    pending.current = null;
    loadedAt.current = Date.now();
    wasPlaying.current = false;
    lastPosition.current = 0;
    setMessage("");
  }, [source, initialSource]);

  const [attempt, reconnect] = useState(0);
  useEffect(() => {
    const player = video.current;
    if (!player || !encrypted) return;
    let disposed = false;
    let destroy = () => {};
    function failed() {
      if (disposed) return;
      pending.current = null;
      setMessage(
        "Playback stopped. Check your connection or sign in again, then retry.",
      );
    }
    if (player.canPlayType("application/vnd.apple.mpegurl")) {
      player.src = src;
      player.addEventListener("error", failed);
    } else {
      void import("hls.js")
        .then(({ default: Hls }) => {
          if (disposed) return;
          if (!Hls.isSupported()) {
            failed();
            return;
          }
          const engine = new Hls({
            maxBufferLength: 24,
            maxMaxBufferLength: 40,
            backBufferLength: 30,
            startPosition: pending.current?.position ?? 0,
          });
          destroy = () => engine.destroy();
          engine.on(Hls.Events.ERROR, (_, data) => {
            if (data.fatal) failed();
          });
          engine.loadSource(src);
          engine.attachMedia(player);
        })
        .catch(failed);
    }
    return () => {
      disposed = true;
      player.removeEventListener("error", failed);
      destroy();
      player.removeAttribute("src");
      player.load();
    };
  }, [encrypted, src, attempt]);
  function changeQuality(index: number) {
    const player = video.current;
    const option = qualities?.[index];
    if (!player || !option || option.url === src) return;
    pending.current = { position: player.currentTime, playing: !player.paused };
    lastPosition.current = player.currentTime;
    automaticRetry.current = false;
    setMessage("");
    setSrc(option.url);
  }
  function renew() {
    const player = video.current;
    if (!player) return;
    pending.current = {
      position: player.error
        ? lastPosition.current
        : Number.isFinite(player.currentTime)
          ? player.currentTime
          : lastPosition.current,
      playing: wasPlaying.current,
    };
    setMessage("Reconnecting to your video…");
    if (encrypted) {
      reconnect((n) => n + 1);
      return;
    }
    if (refreshable) {
      const url = new URL(source, window.location.origin);
      url.searchParams.set("playback", String(Date.now()));
      setSrc(url.href);
    } else player.load();
  }
  const activeQuality = qualities?.findIndex((q) => q.url === src) ?? -1;
  return (
    <>
      <video
        ref={video}
        className="lesson-video"
        controls
        playsInline
        controlsList="nodownload"
        draggable={false}
        onContextMenu={(event) => event.preventDefault()}
        onDragStart={(event) => event.preventDefault()}
        preload="metadata"
        src={encrypted ? undefined : src}
        poster={poster}
        onPlay={() => {
          wasPlaying.current = true;
          if (
            !encrypted &&
            refreshable &&
            Date.now() - loadedAt.current > 105 * 60_000 &&
            !pending.current
          )
            renew();
        }}
        onPause={() => {
          if (!video.current?.error && !pending.current)
            wasPlaying.current = false;
        }}
        onEnded={() => {
          wasPlaying.current = false;
        }}
        onTimeUpdate={() => {
          if (!pending.current && video.current && !video.current.error)
            lastPosition.current = video.current.currentTime;
        }}
        onLoadedMetadata={() => {
          const player = video.current;
          const resume = pending.current;
          loadedAt.current = Date.now();
          pending.current = null;
          setMessage("");
          if (player && resume) {
            player.currentTime = Math.min(
              resume.position,
              Number.isFinite(player.duration)
                ? Math.max(0, player.duration - 0.1)
                : resume.position,
            );
            if (resume.playing)
              void player
                .play()
                .catch(() => setMessage("Press play to continue."));
          }
        }}
        onError={() => {
          if (encrypted) return;
          if (
            refreshable &&
            !automaticRetry.current &&
            video.current?.error?.code !== 3
          ) {
            automaticRetry.current = true;
            const original = qualities?.[qualities.length - 1];
            if (
              original &&
              qualities?.some((q) => q.url === src) &&
              original.url !== src
            ) {
              pending.current = {
                position: lastPosition.current,
                playing: wasPlaying.current,
              };
              setMessage("Loading the original video…");
              setSrc(original.url);
            } else renew();
          } else {
            pending.current = null;
            setMessage(
              video.current?.error?.code === 3
                ? "This browser cannot play this video. Try another browser or contact the course team."
                : "The video could not be loaded. Check your connection and sign in again if your session has expired.",
            );
          }
        }}
      >
        {captions && (
          <track kind="captions" srcLang="en" label="English" src={captions} />
        )}
      </video>
      {qualities && qualities.length > 1 && (
        <label className="wd-quality">
          Video quality
          <select
            value={activeQuality < 0 ? qualities.length - 1 : activeQuality}
            onChange={(e) => changeQuality(Number(e.currentTarget.value))}
          >
            {qualities.map((q, i) => (
              <option key={q.label} value={i}>
                {q.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {message && (
        <p className="form-note" role="status">
          {message}{" "}
          {!pending.current && (
            <button
              type="button"
              className="quiet-link"
              onClick={() => {
                automaticRetry.current = false;
                renew();
              }}
            >
              Try again
            </button>
          )}
        </p>
      )}
    </>
  );
}
