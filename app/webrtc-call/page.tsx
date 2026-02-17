"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

type RoomJoinPayload = { roomId: string };

type OfferPayload = { sdp: RTCSessionDescriptionInit };
type AnswerPayload = { sdp: RTCSessionDescriptionInit };
type IcePayload = { candidate: RTCIceCandidateInit };

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export default function WebRTCCallPage() {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);

  const [roomId, setRoomId] = useState("demo");
  const [joined, setJoined] = useState(false);
  const [peerPresent, setPeerPresent] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);

  const rtcConfig = useMemo<RTCConfiguration>(
    () => ({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    }),
    [],
  );

  const attachStream = useCallback(
    async (
      el: HTMLVideoElement | null,
      stream: MediaStream | null,
      muted?: boolean,
    ) => {
      if (!el) return;
      el.srcObject = stream;
      if (typeof muted === "boolean") el.muted = muted;
      if (stream) await el.play().catch(() => {});
    },
    [],
  );

  const ensureSocket = useCallback(() => {
    if (socketRef.current) return socketRef.current;

    const stream = io({
      path: "/socket.io",
      transports: ["websocket"], // force websocket for demo
    });

    socketRef.current = stream;
    return stream;
  }, []);

  const stopTracks = useCallback((stream: MediaStream | null) => {
    stream?.getTracks().forEach((t) => t.stop());
  }, []);

  const cleanupPeer = useCallback(() => {
    const pc = pcRef.current;
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    pcRef.current = null;

    stopTracks(localStream);
    setLocalStream(null);

    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
  }, [localStream, stopTracks]);

  const ensureLocalMedia = useCallback(async () => {
    if (localStream) return localStream;

    const s = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
    setLocalStream(s);
    await attachStream(localVideoRef.current, s, true);
    return s;
  }, [attachStream, localStream]);

  const createPeerConnection = useCallback(async () => {
    if (pcRef.current) return pcRef.current;

    const pc = new RTCPeerConnection(rtcConfig);
    pcRef.current = pc;

    pc.ontrack = async (event) => {
      console.log("[ontrack]", {
        kind: event.track.kind,
        streams: event.streams.length,
        trackId: event.track.id,
        readyState: event.track.readyState,
        muted: event.track.muted,
      });

      const stream0 = event.streams[0];
      if (stream0 && remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = stream0;
        remoteVideoRef.current.muted = true;
        try {
          await remoteVideoRef.current.play();
        } catch (e) {
          console.log("[remote play blocked]", e);
        }
      }
    };

    const socket = ensureSocket();
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      socket.emit("webrtc:ice", {
        candidate: event.candidate.toJSON(),
      } satisfies IcePayload);
    };

    pc.oniceconnectionstatechange = () =>
      console.log("[ice]", pc.iceConnectionState);
    pc.onconnectionstatechange = () =>
      console.log("[conn]", pc.connectionState);

    return pc;
  }, [ensureSocket, rtcConfig]);

  const joinRoom = useCallback(async () => {
    setError(null);
    try {
      const socket = ensureSocket();

      socket.emit("room:join", { roomId } satisfies RoomJoinPayload);
      setJoined(true);
    } catch (e: unknown) {
      setError(getErrorMessage(e, "Failed to join room"));
    }
  }, [ensureSocket, roomId]);

  const startCall = useCallback(async () => {
    setError(null);
    try {
      const socket = ensureSocket();
      const pc = await createPeerConnection();
      const stream = await ensureLocalMedia();

      // add tracks once
      const senders = pc.getSenders();
      const hasVideo = senders.some((s) => s.track?.kind === "video");
      const hasAudio = senders.some((s) => s.track?.kind === "audio");

      if (!hasVideo)
        stream.getVideoTracks().forEach((t) => pc.addTrack(t, stream));
      if (!hasAudio)
        stream.getAudioTracks().forEach((t) => pc.addTrack(t, stream));

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      socket.emit("webrtc:offer", {
        sdp: pc.localDescription!,
      } satisfies OfferPayload);
    } catch (e: unknown) {
      setError(getErrorMessage(e, "Failed to start call"));
    }
  }, [createPeerConnection, ensureLocalMedia, ensureSocket]);

  const hangUp = useCallback(() => {
    const socket = socketRef.current;
    socket?.emit("webrtc:hangup");
    cleanupPeer();
  }, [cleanupPeer]);

  // socket events
  useEffect(() => {
    const socket = ensureSocket();

    const onPeerJoined = () => setPeerPresent(true);
    const onPeerLeft = () => setPeerPresent(false);

    const onOffer = async ({ sdp }: OfferPayload) => {
      setError(null);
      try {
        const pc = await createPeerConnection();
        const stream = await ensureLocalMedia();

        // add tracks
        const senders = pc.getSenders();
        const hasVideo = senders.some((s) => s.track?.kind === "video");
        const hasAudio = senders.some((s) => s.track?.kind === "audio");
        if (!hasVideo)
          stream.getVideoTracks().forEach((t) => pc.addTrack(t, stream));
        if (!hasAudio)
          stream.getAudioTracks().forEach((t) => pc.addTrack(t, stream));

        await pc.setRemoteDescription(sdp);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        socket.emit("webrtc:answer", {
          sdp: pc.localDescription!,
        } satisfies AnswerPayload);
      } catch (e: unknown) {
        setError(getErrorMessage(e, "Failed to handle offer"));
      }
    };

    const onAnswer = async ({ sdp }: AnswerPayload) => {
      setError(null);
      try {
        const pc = pcRef.current;
        if (!pc) throw new Error("PeerConnection not created");
        await pc.setRemoteDescription(sdp);
      } catch (e: unknown) {
        setError(getErrorMessage(e, "Failed to handle answer"));
      }
    };

    const onIce = async ({ candidate }: IcePayload) => {
      try {
        const pc = pcRef.current;
        if (!pc) return;
        await pc.addIceCandidate(candidate);
      } catch {
        // ignore exceptions in demo
      }
    };

    const onHangup = () => cleanupPeer();

    socket.on("peer:joined", onPeerJoined);
    socket.on("peer:left", onPeerLeft);

    socket.on("webrtc:offer", onOffer);
    socket.on("webrtc:answer", onAnswer);
    socket.on("webrtc:ice", onIce);
    socket.on("webrtc:hangup", onHangup);

    return () => {
      socket.off("peer:joined", onPeerJoined);
      socket.off("peer:left", onPeerLeft);

      socket.off("webrtc:offer", onOffer);
      socket.off("webrtc:answer", onAnswer);
      socket.off("webrtc:ice", onIce);
      socket.off("webrtc:hangup", onHangup);
    };
  }, [cleanupPeer, createPeerConnection, ensureLocalMedia, ensureSocket]);

  return (
    <main
      style={{
        maxWidth: 980,
        margin: "0 auto",
        padding: 24,
        fontFamily: "system-ui",
      }}
    >
      <h1 style={{ fontSize: 22, marginBottom: 8 }}>
        WebRTC Call (Socket.IO signaling)
      </h1>

      <div
        style={{
          display: "flex",
          gap: 12,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          Room:
          <input
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            disabled={joined}
          />
        </label>

        {!joined ? (
          <button onClick={joinRoom}>Join room</button>
        ) : (
          <span style={{ opacity: 0.8 }}>
            Joined ✅ {peerPresent ? "Peer connected ✅" : "Waiting for peer…"}
          </span>
        )}

        <button onClick={startCall} disabled={!joined || !peerPresent}>
          Start call
        </button>

        <button onClick={hangUp}>Hang up</button>
      </div>

      {error && <p style={{ color: "crimson" }}>Error: {error}</p>}

      <div
        style={{
          marginTop: 16,
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 16,
        }}
      >
        <div
          style={{ border: "1px solid #ddd", borderRadius: 12, padding: 12 }}
        >
          <h2 style={{ fontSize: 14, marginTop: 0 }}>Local</h2>
          <video
            ref={localVideoRef}
            playsInline
            autoPlay
            muted
            style={{ width: "100%", background: "#000", borderRadius: 12 }}
          />
        </div>

        <div
          style={{ border: "1px solid #ddd", borderRadius: 12, padding: 12 }}
        >
          <h2 style={{ fontSize: 14, marginTop: 0 }}>Remote</h2>
          <video
            ref={remoteVideoRef}
            playsInline
            autoPlay
            muted
            style={{ width: "100%", background: "#000", borderRadius: 12 }}
          />
        </div>
      </div>

      <ul style={{ marginTop: 16, opacity: 0.8, lineHeight: 1.4 }}>
        <li>1. Open this page on different devices</li>
        <li>2. Input same room name</li>
        <li>3. Enter Join room on both</li>
        <li>4. Enter Start call on any device</li>
      </ul>
    </main>
  );
}
