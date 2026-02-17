"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type DeviceOption = { deviceId: string; label: string };

export default function HomePage() {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [cams, setCams] = useState<DeviceOption[]>([]);
  const [mics, setMics] = useState<DeviceOption[]>([]);

  const [camId, setCamId] = useState<string>("");
  const [micId, setMicId] = useState<string>("");

  const [micMuted, setMicMuted] = useState(false);

  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const chunksRef = useRef<BlobPart[]>([]);

  const isRunning = !!stream;

  const constraints = useMemo<MediaStreamConstraints>(
    () => ({
      video: camId
        ? { deviceId: { exact: camId } }
        : { width: 1280, height: 720 },
      audio: micId ? { deviceId: { exact: micId } } : true,
    }),
    [camId, micId],
  );

  async function refreshDevices() {
    // device labels apper after user granted the permission
    const devices = await navigator.mediaDevices.enumerateDevices();
    const camList = devices
      .filter((device) => device.kind === "videoinput")
      .map((device) => ({
        deviceId: device.deviceId,
        label: device.label || `Camera ${device.deviceId.slice(0, 6)}`,
      }));
    const micList = devices
      .filter((device) => device.kind === "audioinput")
      .map((device) => ({
        deviceId: device.deviceId,
        label: device.label || `Microphone ${device.deviceId.slice(0, 6)}`,
      }));

    setCams(camList);
    setMics(micList);

    if (!camId && camList[0]) setCamId(camList[0].deviceId);
    if (!micId && micList[0]) setMicId(micList[0].deviceId);
  }

  async function start() {
    setError(null);
    try {
      // just in case stop the previous one
      stop();

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      setStream(stream);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        // iOS/Safari sometimes requires play() by hand after srcObject
        await videoRef.current.play().catch(() => {});
      }

      await refreshDevices();

      // apply mute to audio tracks
      stream.getAudioTracks().forEach((track) => (track.enabled = !micMuted));
    } catch (error: unknown) {
      if (error instanceof Error) {
        setError(error.message);
      } else {
        setError("Failed to access camera/microphone");
      }
    }
  }

  function stop() {
    // stop recording first
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
    setRecorder(null);
    setRecording(false);
    chunksRef.current = [];

    setStream((prev) => {
      prev?.getTracks().forEach((track) => track.stop());
      return null;
    });

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }

  function toggleMicMute() {
    setMicMuted((prev) => {
      const next = !prev;
      stream?.getAudioTracks().forEach((track) => (track.enabled = !next));
      return next;
    });
  }

  function startRecording() {
    if (!stream) return;

    try {
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream, {
        mimeType: "video/webm;codecs=vp8,opus",
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "video/webm" });
        const url = URL.createObjectURL(blob);

        const a = document.createElement("a");
        a.href = url;
        a.download = `recording-${Date.now()}.webm`;
        a.click();

        setTimeout(() => URL.revokeObjectURL(url), 2000);
        chunksRef.current = [];
        setRecording(false);
      };

      recorder.start();
      setRecorder(recorder);
      setRecording(true);
    } catch (error: unknown) {
      if (error instanceof Error) {
        setError(error.message);
      } else {
        setError("MediaRecorder failed");
      }
    }
  }

  function stopRecording() {
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  // if the user physically connected/disconnected the device
  useEffect(() => {
    if (!navigator.mediaDevices) return;
    const handler = () => refreshDevices().catch(() => {});
    navigator.mediaDevices.addEventListener?.("devicechange", handler);
    return () =>
      navigator.mediaDevices.removeEventListener?.("devicechange", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isRunning) return;
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camId, micId]);

  return (
    <main
      style={{
        maxWidth: 900,
        margin: "0 auto",
        padding: 24,
        fontFamily: "system-ui",
      }}
    >
      <h1 style={{ fontSize: 24, marginBottom: 12 }}>
        Next.js WebRTC — Camera & Mic
      </h1>

      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 16 }}>
        <div
          style={{ border: "1px solid #ddd", borderRadius: 12, padding: 12 }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            style={{ width: "100%", borderRadius: 12, background: "#000" }}
          />
          <div
            style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}
          >
            {!isRunning ? (
              <button onClick={start}>Start</button>
            ) : (
              <button onClick={stop}>Stop</button>
            )}

            <button onClick={toggleMicMute} disabled={!isRunning}>
              {micMuted ? "Unmute mic" : "Mute mic"}
            </button>

            {!recording ? (
              <button onClick={startRecording} disabled={!isRunning}>
                Start recording
              </button>
            ) : (
              <button onClick={stopRecording}>Stop recording</button>
            )}
          </div>

          {error && (
            <p style={{ color: "crimson", marginTop: 10 }}>Error: {error}</p>
          )}
        </div>

        <div
          style={{ border: "1px solid #ddd", borderRadius: 12, padding: 12 }}
        >
          <h2 style={{ fontSize: 16, marginBottom: 8 }}>Devices</h2>

          <div
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}
          >
            <label style={{ display: "grid", gap: 6 }}>
              <span>Camera</span>
              <select value={camId} onChange={(e) => setCamId(e.target.value)}>
                {cams.map((c) => (
                  <option key={c.deviceId} value={c.deviceId}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: "grid", gap: 6 }}>
              <span>Microphone</span>
              <select value={micId} onChange={(e) => setMicId(e.target.value)}>
                {mics.map((m) => (
                  <option key={m.deviceId} value={m.deviceId}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div
            style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}
          >
            <button onClick={() => refreshDevices().catch(() => {})}>
              Refresh devices
            </button>
            <small style={{ opacity: 0.75 }}>
              Labels appear after the first permission (Start).
            </small>
          </div>
        </div>
      </div>
    </main>
  );
}
