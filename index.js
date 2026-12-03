import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { nanoid } from "nanoid";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" } });

const rooms = new Map();

// دالة لتوليد كود الغرفة
const makeCode = () => nanoid(4).toUpperCase();

io.on("connection", (socket) => {
  console.log("Player connected:", socket.id);

  socket.on("create_room", ({ name }, cb) => {
    const code = makeCode();
    const room = {
      code,
      hostId: socket.id,
      players: [{ id: socket.id, name, role: null, isAlive: true }],
      state: "lobby", // lobby | night | day | voting | end
      dayCount: 0,
      timer: null,
      timeLeft: 0,
      nightActions: { kill: null, save: null, check: null },
      votes: new Map()
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    cb({ ok: true, code, state: "lobby", players: room.players });
  });

  socket.on("join_room", ({ name, code }, cb) => {
    const room = rooms.get(code);
    if (!room) return cb({ error: "الغرفة غير موجودة" });
    if (room.state !== "lobby") return cb({ error: "اللعبة بدأت بالفعل" });
    
    room.players.push({ id: socket.id, name, role: null, isAlive: true });
    socket.join(code);
    socket.data.roomCode = code;
    io.to(code).emit("room_update", { players: room.players, state: room.state });
    cb({ ok: true, code, state: "lobby", players: room.players });
  });

  socket.on("start_game", () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.hostId !== socket.id) return;
    if (room.players.length < 4) return socket.emit("error_msg", "تحتاج 4 لاعبين على الأقل");

    // توزيع الأدوار
    const shuffled = [...room.players].sort(() => Math.random() - 0.5);
    shuffled[0].role = "mafia";
    shuffled[1].role = "doctor";
    shuffled[2].role = "detective";
    for (let i = 3; i < shuffled.length; i++) shuffled[i].role = "citizen";

    room.state = "night";
    room.dayCount = 1;
    room.players.forEach(p => {
      io.to(p.id).emit("role_assigned", { role: p.role });
    });
    
    startPhase(room, "night", 45);
  });

  socket.on("night_action", ({ action, targetId }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.state !== "night") return;
    const player = room.players.find(p => p.id === socket.id && p.isAlive);
    if (!player) return;

    if (player.role === "mafia" && action === "kill") room.nightActions.kill = targetId;
    if (player.role === "doctor" && action === "save") room.nightActions.save = targetId;
    if (player.role === "detective" && action === "check") {
      const target = room.players.find(p => p.id === targetId);
      if (target) socket.emit("detective_result", { targetName: target.name, isMafia: target.role === "mafia" });
    }
  });

  socket.on("vote", ({ targetId }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.state !== "voting") return;
    const player = room.players.find(p => p.id === socket.id && p.isAlive);
    if (!player) return;

    room.votes.set(socket.id, targetId);
    io.to(room.code).emit("vote_update", { votedCount: room.votes.size, totalAlive: room.players.filter(p=>p.isAlive).length });
    
    if (room.votes.size >= room.players.filter(p=>p.isAlive).length) {
      resolveVoting(room);
    }
  });

  socket.on("disconnect", () => {
    const room = rooms.get(socket.data.roomCode);
    if (room) {
      room.players = room.players.filter(p => p.id !== socket.id);
      io.to(room.code).emit("room_update", { players: room.players, state: room.state });
      if (room.players.length === 0) rooms.delete(room.code);
    }
  });
});

function startPhase(room, phase, seconds) {
  room.state = phase;
  room.timeLeft = seconds;
  room.votes.clear();
  
  io.to(room.code).emit("phase_change", { phase, timeLeft: room.timeLeft, day: room.dayCount });

  clearInterval(room.timer);
  room.timer = setInterval(() => {
    room.timeLeft--;
    io.to(room.code).emit("tick", { timeLeft: room.timeLeft });

    if (room.timeLeft <= 0) {
      clearInterval(room.timer);
      if (phase === "night") resolveNight(room);
      if (phase === "day") startPhase(room, "voting", 30);
      if (phase === "voting") resolveVoting(room);
    }
  }, 1000);
}

function resolveNight(room) {
  let killed = room.nightActions.kill;
  let saved = room.nightActions.save;
  let deadName = null;

  if (killed === saved) {
    io.to(room.code).emit("night_result", { message: "الطبيب أنقذ الموقف! لا أحد مات الليلة." });
  } else if (killed) {
    const victim = room.players.find(p => p.id === killed);
    if (victim) {
      victim.isAlive = false;
      deadName = victim.name;
      io.to(room.code).emit("night_result", { message: `لقينا ${deadName} ميت الصبح.` });
    }
  } else {
    io.to(room.code).emit("night_result", { message: "ليلة هادئة... محدش مات." });
  }

  room.nightActions = { kill: null, save: null, check: null };
  if (checkWin(room)) return;
  startPhase(room, "day", 60);
}

function resolveVoting(room) {
  clearInterval(room.timer);
  const tally = new Map();
  for (const target of room.votes.values()) {
    tally.set(target, (tally.get(target) || 0) + 1);
  }

  let maxVotes = 0;
  let eliminatedId = null;
  let tie = false;

  for (const [id, count] of tally.entries()) {
    if (count > maxVotes) { maxVotes = count; eliminatedId = id; tie = false; }
    else if (count === maxVotes) { tie = true; }
  }

  if (tie || !eliminatedId) {
    io.to(room.code).emit("voting_result", { message: "تعادل في الأصوات! محدش اتنفذ." });
  } else {
    const victim = room.players.find(p => p.id === eliminatedId);
    if (victim) {
      victim.isAlive = false;
      io.to(room.code).emit("voting_result", { message: `تم طرد ${victim.name}. كان دوره: ${victim.role}` });
    }
  }

  if (checkWin(room)) return;
  room.dayCount++;
  startPhase(room, "night", 45);
}

function checkWin(room) {
  const aliveMafia = room.players.filter(p => p.isAlive && p.role === "mafia").length;
  const aliveCitizens = room.players.filter(p => p.isAlive && p.role !== "mafia").length;

  if (aliveMafia === 0) {
    io.to(room.code).emit("game_over", { winner: "citizens", message: "المواطنين فازوا! المافيا اتمسحت." });
    return true;
  }
  if (aliveMafia >= aliveCitizens) {
    io.to(room.code).emit("game_over", { winner: "mafia", message: "المافيا فازت! سيطروا على المدينة." });
    return true;
  }
  return false;
}

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, "0.0.0.0", () => console.log(`Mafia Server running on port ${PORT}`));
