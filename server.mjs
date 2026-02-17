import http from "http";
import next from "next";
import { Server as IOServer } from "socket.io";

const dev = process.env.NODE_ENV !== "production";
const hostname = "localhost";
const port = parseInt(process.env.PORT || "3000", 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

await app.prepare();

const server = http.createServer((req, res) => handle(req, res));

const io = new IOServer(server, {
  path: "/socket.io",
});

io.on("connection", (socket) => {
  socket.on("room:join", ({ roomId }) => {
    socket.data.roomId = roomId;
    socket.join(roomId);

    socket.emit("room:joined", { roomId });
    socket.to(roomId).emit("peer:joined");
  });

  socket.on("webrtc:offer", (payload) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit("webrtc:offer", payload);
  });

  socket.on("webrtc:answer", (payload) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit("webrtc:answer", payload);
  });

  socket.on("webrtc:ice", (payload) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit("webrtc:ice", payload);
  });

  socket.on("webrtc:hangup", () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit("webrtc:hangup");
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit("peer:left");
  });
});

server.listen(port, () => {
  console.log(`> Ready on http://${hostname}:${port}`);
});
