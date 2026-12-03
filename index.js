import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" } });

io.on("connection", (socket) => {
  console.log("لاعب جديد اتصل:", socket.id);
  
  socket.on("disconnect", () => {
    console.log("لاعب خرج:", socket.id);
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`المافيا بدأت.. السيرفر شغال على بورت ${PORT}`);
});
