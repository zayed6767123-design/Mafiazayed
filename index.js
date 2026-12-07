import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { customAlphabet } from "nanoid";
import path from "path";
import fs from "fs";
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" } });

app.use(express.json({ limit: '10mb' })); // زيادة الحجم عشان الصور
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'index.html')); });

// --- قاعدة البيانات البسيطة (JSON) ---
const DB_FILE = path.join(__dirname, 'db.json');
let db = { users: {} };

if (fs.existsSync(DB_FILE)) {
    try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) { console.log("DB Error", e); }
}

function saveDB() {
    try {
        fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    } catch(e) { console.log("Error saving DB", e); }
}

// API Routes
app.post('/api/register', (req, res) => {
    const { username, password, avatar } = req.body;
    if (!username || !password) return res.status(400).json({ error: "اكتب اسم المستخدم والباسورد" });
    if (db.users[username]) return res.status(400).json({ error: "اسم المستخدم محجوز!" });

    db.users[username] = { username, password, avatar: avatar || 'https://cdn-icons-png.flaticon.com/512/149/149071.png', friends: [] };
    saveDB();
    res.json({ ok: true, user: db.users[username] });
});

app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    const user = db.users[username];
    if (!user || user.password !== password) return res.status(400).json({ error: "بيانات الدخول غلط!" });
    res.json({ ok: true, user });
});

// --- إدارة اللعبة ---
const rooms = new Map();
const makeCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 5);

io.on("connection", (socket) => {
    socket.on("user_connected", (username) => {
        socket.data.username = username;
        // تحديث الحالة
    });

    socket.on("search_users", (query, cb) => {
        if (!query) return cb([]);
        const results = Object.keys(db.users)
            .filter(u => u.toLowerCase().includes(query.toLowerCase()) && u !== socket.data.username)
            .map(u => ({ username: u, avatar: db.users[u].avatar }));
        cb(results);
    });

    socket.on("create_room", ({ username, avatar }, cb) => {
        const code = makeCode();
        const room = { code, hostId: socket.id, players: [{ id: socket.id, name: username, avatar, role: null, isAlive: true }], state: "lobby", dayCount: 0, timer: null, timeLeft: 0, nightActions: { kill: null, save: null, check: null }, votes: new Map() };
        rooms.set(code, room);
        socket.join(code); socket.data.roomCode = code;
        cb({ ok: true, code, state: "lobby", players: room.players, hostId: room.hostId });
    });

    socket.on("join_room", ({ username, avatar, code }, cb) => {
        const room = rooms.get(code.toUpperCase());
        if (!room) return cb({ error: "الغرفة غير موجودة" });
        if (room.state !== "lobby") return cb({ error: "اللعبة بدأت بالفعل" });
        if (room.players.length >= 14) return cb({ error: "الغرفة ممتلئة (الحد الأقصى 14)" });
        
        room.players.push({ id: socket.id, name: username, avatar, role: null, isAlive: true });
        socket.join(room.code); socket.data.roomCode = room.code;
        io.to(room.code).emit("room_update", { players: room.players, hostId: room.hostId });
        cb({ ok: true, code: room.code, state: "lobby", players: room.players, hostId: room.hostId });
    });

    socket.on("start_game", () => {
        const room = rooms.get(socket.data.roomCode);
        if (!room || room.hostId !== socket.id) return;
        if (room.players.length < 4) return socket.emit("error_msg", "تحتاج 4 لاعبين على الأقل للبدء");

        const shuffled = [...room.players].sort(() => Math.random() - 0.5);
        shuffled.forEach(p => p.role = 'citizen');
        
        let mafiaCount = shuffled.length >= 9 ? 2 : 1;
        for(let i = 0; i < mafiaCount; i++) shuffled[i].role = 'mafia';
        if (mafiaCount < shuffled.length) shuffled[mafiaCount].role = 'doctor';
        if (mafiaCount + 1 < shuffled.length) shuffled[mafiaCount + 1].role = 'detective';

        room.state = "night"; room.dayCount = 1;
        
        room.players.forEach(p => {
            let teammates = p.role === "mafia" ? room.players.filter(m => m.role === "mafia" && m.id !== p.id).map(m => m.name) : [];
            io.to(p.id).emit("role_assigned", { role: p.role, teammates });
        });
        
        io.to(room.code).emit("game_started");
        startPhase(room, "night", 45);
    });

    socket.on("night_action", ({ action, targetId }) => {
        const room = rooms.get(socket.data.roomCode);
        if (!room || room.state !== "night") return;
        const player = room.players.find(p => p.id === socket.id && p.isAlive);
        if (!player) return;

        if (player.role === "mafia" && action === "kill") room.nightActions.kill = targetId;
        if (player.role === "doctor" && action === "save") room.nightActions.save = targetId;
        if (player.role === "detective" && action === "investigate") {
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
        if (room.votes.size >= room.players.filter(p=>p.isAlive).length) resolveVoting(room);
    });

    socket.on("chat_message", ({ roomCode, text, senderName }) => {
        io.to(roomCode).emit("chat_message", { text, senderName, senderId: socket.id });
    });

    socket.on("leave_room", () => {
        const room = rooms.get(socket.data.roomCode);
        if (room) {
            room.players = room.players.filter(p => p.id !== socket.id);
            if (room.players.length === 0) { clearInterval(room.timer); rooms.delete(room.code); }
            else {
                if (room.hostId === socket.id) room.hostId = room.players[0].id;
                io.to(room.code).emit("room_update", { players: room.players, hostId: room.hostId });
            }
            socket.leave(room.code); socket.data.roomCode = null;
        }
    });

    socket.on("disconnect", () => {
        const room = rooms.get(socket.data.roomCode);
        if (room) {
            room.players = room.players.filter(p => p.id !== socket.id);
            if (room.players.length === 0) { clearInterval(room.timer); rooms.delete(room.code); }
            else {
                if (room.hostId === socket.id) room.hostId = room.players[0].id;
                io.to(room.code).emit("room_update", { players: room.players, hostId: room.hostId });
            }
        }
    });
});

function startPhase(room, phase, seconds) {
    room.state = phase; room.timeLeft = seconds; room.votes.clear();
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
    let killed = room.nightActions.kill; let saved = room.nightActions.save;
    if (killed === saved) io.to(room.code).emit("night_result", { message: "الطبيب أنقذ الموقف! لا أحد مات." });
    else if (killed) { const victim = room.players.find(p => p.id === killed); if (victim) { victim.isAlive = false; io.to(room.code).emit("night_result", { message: `لقينا ${victim.name} ميت الصبح.` }); } }
    else io.to(room.code).emit("night_result", { message: "ليلة هادئة... محدش مات." });
    room.nightActions = { kill: null, save: null, check: null };
    if (checkWin(room)) return;
    startPhase(room, "day", 120);
}

function resolveVoting(room) {
    clearInterval(room.timer);
    const tally = new Map();
    for (const target of room.votes.values()) tally.set(target, (tally.get(target) || 0) + 1);
    
    let maxVotes = 0, eliminatedId = null, tie = false;
    for (const [id, count] of tally.entries()) {
        if (count > maxVotes) { maxVotes = count; eliminatedId = id; tie = false; }
        else if (count === maxVotes) tie = true;
    }

    if (tie || !eliminatedId || eliminatedId === 'skip') {
        io.to(room.code).emit("voting_result", { message: "تم تخطي التصويت! محدش اتنفذ." });
    } else {
        const victim = room.players.find(p => p.id === eliminatedId);
        if (victim) {
            victim.isAlive = false;
            io.to(room.code).emit("voting_result", { message: `تم طرد ${victim.name}. كان دوره: ${victim.role}` });
        }
    }
    
    if (checkWin(room)) return;
    room.dayCount++; startPhase(room, "night", 45);
}

function checkWin(room) {
    const aliveMafia = room.players.filter(p => p.isAlive && p.role === "mafia").length;
    const aliveCitizens = room.players.filter(p => p.isAlive && p.role !== "mafia").length;
    if (aliveMafia === 0) { io.to(room.code).emit("game_over", { winner: "citizens", message: "المواطنين فازوا! المافيا اتمسحت." }); return true; }
    if (aliveMafia >= aliveCitizens) { io.to(room.code).emit("game_over", { winner: "mafia", message: "المافيا فازت! سيطروا على المدينة." }); return true; }
    return false;
}

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, "0.0.0.0", () => console.log(`Server running on port ${PORT}`));