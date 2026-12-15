import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { customAlphabet } from "nanoid";
import path from "path";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" }, pingTimeout: 90000, pingInterval: 25000 });

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'index.html')); });

const MONGO_URI = process.env.MONGO_URI;
if (MONGO_URI) {
    mongoose.connect(MONGO_URI).then(() => console.log("MongoDB Connected!")).catch(err => console.log("DB Error:", err));
}

const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    displayName: { type: String, required: true },
    password: { type: String, required: true },
    avatar: { type: String, default: 'https://cdn-icons-png.flaticon.com/512/149/149071.png' },
    friends: { type: [String], default: [] },
    lastUsernameChange: { type: Date, default: Date.now }
});
const User = mongoose.model('User', userSchema);

const isValidUsername = (u) => /^[a-zA-Z0-9_]{3,15}$/.test(u);
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isValidAvatar = (avatar) => {
    if (!avatar) return true;
    if (typeof avatar !== 'string') return false;
    if (avatar.length > 500000) return false;
    if (avatar.startsWith('data:image/')) return /^data:image\/(png|jpeg|jpg|gif|webp);base64,/.test(avatar);
    try {
        const url = new URL(avatar);
        return url.protocol === 'https:' || url.protocol === 'http:';
    } catch { return false; }
};

app.post('/api/register', async (req, res) => {
    try {
        const { username, password, avatar } = req.body;
        if (!username || !password) return res.status(400).json({ error: "اكتب الاسم والباسورد" });
        if (!isValidUsername(username)) return res.status(400).json({ error: "اسم المستخدم لازم يكون إنجليزي وأرقام (3-15 حرف)" });
        if (avatar && !isValidAvatar(avatar)) return res.status(400).json({ error: "صورة غير صالحة" });
        const existingUser = await User.findOne({ username });
        if (existingUser) return res.status(400).json({ error: "اسم المستخدم محجوز!" });
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);
        const newUser = new User({ username, displayName: username, password: hashedPassword, avatar });
        await newUser.save();
        res.json({ ok: true, user: { username, displayName: username, avatar, friends: [] } });
    } catch (err) { res.status(500).json({ error: "خطأ في السيرفر" }); }
});

app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const user = await User.findOne({ username });
        if (!user) return res.status(400).json({ error: "بيانات الدخول غلط!" });
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ error: "بيانات الدخول غلط!" });
        res.json({ ok: true, user: { username: user.username, displayName: user.displayName, avatar: user.avatar, friends: user.friends } });
    } catch (err) { res.status(500).json({ error: "خطأ في السيرفر" }); }
});

app.post('/api/update_profile', async (req, res) => {
    try {
        const { currentUsername, newDisplayName, newUsername, newAvatar } = req.body;
        const user = await User.findOne({ username: currentUsername });
        if (!user) return res.status(400).json({ error: "المستخدم غير موجود" });
        if (newDisplayName) user.displayName = newDisplayName;
        if (newAvatar) {
            if (!isValidAvatar(newAvatar)) return res.status(400).json({ error: "صورة غير صالحة" });
            user.avatar = newAvatar;
        }
        if (newUsername && newUsername !== currentUsername) {
            if (!isValidUsername(newUsername)) return res.status(400).json({ error: "اليوزر لازم إنجليزي وأرقام (3-15 حرف)" });
            const daysSinceLastChange = (Date.now() - user.lastUsernameChange) / (1000 * 60 * 60 * 24);
            if (daysSinceLastChange < 30) return res.status(400).json({ error: `لا يمكنك التغيير إلا بعد ${Math.ceil(30 - daysSinceLastChange)} يوم` });
            const existing = await User.findOne({ username: newUsername });
            if (existing) return res.status(400).json({ error: "اسم المستخدم الجديد محجوز!" });
            user.username = newUsername;
            user.lastUsernameChange = Date.now();
        }
        await user.save();
        res.json({ ok: true, user: { username: user.username, displayName: user.displayName, avatar: user.avatar, friends: user.friends } });
    } catch (err) { res.status(500).json({ error: "خطأ في السيرفر" }); }
});

const rooms = new Map();
const onlineUsers = new Map();
const makeCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 5);

function getSanitizedPlayers(room) {
    return room.players.map(p => ({
        id: p.id, username: p.username, name: p.name, avatar: p.avatar,
        isAlive: p.isAlive, voiceActive: p.voiceActive,
        connected: p.connected !== false
    }));
}

io.on("connection", (socket) => {
    socket.on("user_connected", async (username) => {
        socket.data.username = username;
        onlineUsers.set(username, socket.id);
        socket.broadcast.emit("friend_status_update", { username, online: true });
    });

    socket.on("search_users", async (query, cb) => {
        if (!query || !query.trim()) return cb([]);
        try {
            const safe = escapeRegex(query.trim());
            const results = await User.find({
                $or: [{ username: { $regex: safe, $options: 'i' } }, { displayName: { $regex: safe, $options: 'i' } }],
                username: { $ne: socket.data.username }
            }).limit(10);
            cb(results.map(u => ({ username: u.username, displayName: u.displayName, avatar: u.avatar, online: onlineUsers.has(u.username) })));
        } catch(err) { cb([]); }
    });

    socket.on("get_my_friends", async (cb) => {
        try {
            const user = await User.findOne({ username: socket.data.username });
            if(!user) return cb([]);
            const friendsData = await Promise.all(user.friends.map(async (fName) => {
                const fUser = await User.findOne({ username: fName });
                return fUser ? { username: fUser.username, displayName: fUser.displayName, avatar: fUser.avatar, online: onlineUsers.has(fUser.username) } : null;
            }));
            cb(friendsData.filter(f => f !== null));
        } catch(err) { cb([]); }
    });

    socket.on("add_friend", async (targetUsername, cb) => {
        try {
            const myUser = await User.findOne({ username: socket.data.username });
            if(myUser.friends.includes(targetUsername)) return cb({ error: "الصديق موجود بالفعل" });
            await User.updateOne({ username: socket.data.username }, { $push: { friends: targetUsername } });
            cb({ ok: true });
        } catch(err) { cb({ error: "حدث خطأ" }); }
    });

    socket.on("remove_friend", async (targetUsername, cb) => {
        try {
            await User.updateOne({ username: socket.data.username }, { $pull: { friends: targetUsername } });
            cb({ ok: true });
        } catch(err) { cb({ error: "حدث خطأ" }); }
    });

    socket.on("private_message", ({ to, text, senderName }) => {
        const targetSocketId = onlineUsers.get(to);
        if (targetSocketId) {
            io.to(targetSocketId).emit("private_message", {
                from: socket.data.username,
                fromName: senderName || socket.data.username,
                text
            });
        }
    });

    socket.on("create_room", async ({ username, avatar }, cb) => {
        try {
            const user = await User.findOne({ username });
            const code = makeCode();
            const room = { code, hostId: socket.id, players: [{ id: socket.id, username, name: user.displayName, avatar, role: null, isAlive: true, voiceActive: false, connected: true, actedThisNight: false }], state: "lobby", dayCount: 0, timer: null, timeLeft: 0, nightActions: { kill: null, save: null, check: null }, votes: new Map(), mafiaChat: [] };
            rooms.set(code, room);
            socket.join(code); socket.data.roomCode = code;
            cb({ ok: true, code, state: "lobby", players: getSanitizedPlayers(room), hostId: room.hostId });
        } catch (e) { cb({ error: "Error creating room" }); }
    });

    socket.on("join_room", async ({ username, avatar, code }, cb) => {
        try {
            const room = rooms.get(code.toUpperCase());
            if (!room) return cb({ error: "الغرفة غير موجودة" });
            if (room.state === "ended") return cb({ error: "اللعبة انتهت" });
            if (room.state !== "lobby") return cb({ error: "اللعبة بدأت بالفعل" });
            if (room.players.length >= 14) return cb({ error: "الغرفة ممتلئة" });
            const user = await User.findOne({ username });
            room.players.push({ id: socket.id, username, name: user.displayName, avatar, role: null, isAlive: true, voiceActive: false, connected: true, actedThisNight: false });
            socket.join(room.code); socket.data.roomCode = room.code;
            io.to(room.code).emit("room_update", { players: getSanitizedPlayers(room), hostId: room.hostId });
            cb({ ok: true, code: room.code, state: "lobby", players: getSanitizedPlayers(room), hostId: room.hostId });
        } catch (e) { cb({ error: "Error joining room" }); }
    });

    // ===== RECONNECT — يرجع اللاعب لنفس مكانه =====
    socket.on("reconnect", ({ username, roomCode }, cb) => {
        try {
            const room = rooms.get((roomCode || "").toUpperCase());
            if (!room) return cb({ ok: false, error: "الغرفة انتهت" });
            const player = room.players.find(p => p.username === username);
            if (!player) return cb({ ok: false, error: "اللاعب غير موجود في الغرفة" });
            if (player.connected) return cb({ ok: false, error: "اللاعب متصل بالفعل" });

            const oldId = player.id;
            player.id = socket.id;
            player.connected = true;
            player.disconnectedAt = null;
            if (room.hostId === oldId) room.hostId = socket.id;
            socket.join(room.code);
            socket.data.roomCode = room.code;
            socket.data.username = username;
            onlineUsers.set(username, socket.id);

            let mafiaHistory = [];
            if (player.role === "mafia") mafiaHistory = room.mafiaChat || [];

            let teammates = [];
            if (player.role === "mafia") {
                teammates = room.players.filter(m => m.role === "mafia" && m.id !== socket.id).map(m => ({ id: m.id, name: m.name }));
            }

            cb({
                ok: true,
                roomCode: room.code,
                state: room.state,
                phase: room.state,
                dayCount: room.dayCount,
                timeLeft: room.timeLeft || 0,
                role: player.role,
                isAlive: player.isAlive,
                deathReason: player.deathReason || null,
                hasActed: player.actedThisNight || false,
                players: getSanitizedPlayers(room),
                hostId: room.hostId,
                teammates,
                mafiaChat: mafiaHistory,
                gameOver: room.gameOverData || null,
                votes: room.state === "voting" ? { votedCount: room.votes.size, totalAlive: room.players.filter(p => p.isAlive).length } : null
            });

            io.to(room.code).emit("room_update", { players: getSanitizedPlayers(room), hostId: room.hostId });
        } catch (err) { cb({ ok: false, error: "خطأ في الاتصال" }); }
    });

    socket.on("toggle_voice", ({ roomCode, isActive }) => {
        const room = rooms.get(roomCode);
        if (room) {
            const player = room.players.find(p => p.id === socket.id);
            if (player) {
                player.voiceActive = isActive;
                io.to(roomCode).emit("room_update", { players: getSanitizedPlayers(room), hostId: room.hostId });
            }
        }
    });

    socket.on("mafia_chat_message", ({ text }) => {
        const room = rooms.get(socket.data.roomCode);
        if (!room) return;
        const player = room.players.find(p => p.id === socket.id);
        if (!player || player.role !== "mafia" || !player.isAlive) return;
        if (!text || !text.trim()) return;
        const cleanText = text.trim().replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const msg = { sender: player.name, senderId: socket.id, text: cleanText, ts: Date.now() };
        if (room.mafiaChat.length > 200) room.mafiaChat.shift();
        room.mafiaChat.push(msg);
        room.players.filter(p => p.role === "mafia" && p.isAlive).forEach(m => {
            io.to(m.id).emit("mafia_chat_message", msg);
        });
    });

    socket.on("mafia_chat_get_history", (cb) => {
        const room = rooms.get(socket.data.roomCode);
        if (!room) return cb([]);
        const player = room.players.find(p => p.id === socket.id);
        if (!player || player.role !== "mafia" || !player.isAlive) return cb([]);
        cb(room.mafiaChat || []);
    });

    socket.on("start_game", () => {
        const room = rooms.get(socket.data.roomCode);
        if (!room || room.hostId !== socket.id) return;
        if (room.state !== "lobby") return socket.emit("error_msg", "اللعبة بدأت بالفعل");

        // إزالة اللاعبين المتقطعين قبل البدء
        room.players = room.players.filter(p => p.connected !== false);
        if (room.players.length < 4) return socket.emit("error_msg", "تحتاج 4 لاعبين متصلين على الأقل للبدء");

        const shuffled = [...room.players].sort(() => Math.random() - 0.5);
        shuffled.forEach(p => { p.role = 'citizen'; p.isAlive = true; p.actedThisNight = false; });
        let mafiaCount = shuffled.length >= 9 ? 2 : 1;
        for(let i = 0; i < mafiaCount; i++) shuffled[i].role = 'mafia';
        if (mafiaCount < shuffled.length) shuffled[mafiaCount].role = 'doctor';
        if (mafiaCount + 1 < shuffled.length) shuffled[mafiaCount + 1].role = 'detective';

        room.state = "night"; room.dayCount = 1;
        room.nightActions = { kill: null, save: null, check: null };
        room.votes.clear();
        room.mafiaChat = [];
        room.gameOverData = null;

        room.players.forEach(p => {
            let teammates = p.role === "mafia"
                ? room.players.filter(m => m.role === "mafia" && m.id !== p.id).map(m => ({ id: m.id, name: m.name }))
                : [];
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
        const target = room.players.find(p => p.id === targetId);
        if (!target || !target.isAlive) return socket.emit("error_msg", "الهدف غير متاح");

        if (action === "kill" && targetId === socket.id) return socket.emit("error_msg", "لا يمكنك قتل نفسك");
        if (action === "kill" && target.role === "mafia") return socket.emit("error_msg", "لا يمكنك قتل شريكك");
        if (action === "investigate" && targetId === socket.id) return socket.emit("error_msg", "لا يمكنك التحقيق مع نفسك");

        player.actedThisNight = true;
        if (player.role === "mafia" && action === "kill") room.nightActions.kill = targetId;
        if (player.role === "doctor" && action === "save") room.nightActions.save = targetId;
        if (player.role === "detective" && action === "investigate") {
            socket.emit("detective_result", { targetName: target.name, isMafia: target.role === "mafia" });
        }
    });

    socket.on("vote", ({ targetId }) => {
        const room = rooms.get(socket.data.roomCode);
        if (!room || room.state !== "voting") return;
        const player = room.players.find(p => p.id === socket.id && p.isAlive);
        if (!player) return;
        if (targetId !== 'skip') {
            const target = room.players.find(p => p.id === targetId);
            if (!target || !target.isAlive) return socket.emit("error_msg", "الهدف غير متاح");
            if (targetId === socket.id) return socket.emit("error_msg", "لا يمكنك التصويت على نفسك");
        }
        room.votes.set(socket.id, targetId);
        const aliveConnected = room.players.filter(p => p.isAlive && p.connected !== false).length;
        io.to(room.code).emit("vote_update", { votedCount: room.votes.size, totalAlive: aliveConnected });
        if (room.votes.size >= aliveConnected) resolveVoting(room);
    });

    socket.on("chat_message", ({ roomCode, text, senderName }) => {
        const cleanText = text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
        io.to(roomCode).emit("chat_message", { text: cleanText, senderName, senderId: socket.id });
    });

    socket.on("leave_room", () => {
        const room = rooms.get(socket.data.roomCode);
        if (room) {
            room.players = room.players.filter(p => p.id !== socket.id);
            room.votes.delete(socket.id);
            if (room.players.length === 0) { clearInterval(room.timer); rooms.delete(room.code); }
            else {
                if (room.hostId === socket.id) {
                    const newHost = room.players.find(p => p.connected !== false) || room.players[0];
                    room.hostId = newHost.id;
                }
                io.to(room.code).emit("room_update", { players: getSanitizedPlayers(room), hostId: room.hostId });
                if (room.state !== "lobby" && room.state !== "ended") {
                    if (!checkWin(room)) {
                        if (room.state === "voting") {
                            const aliveConnected = room.players.filter(p => p.isAlive && p.connected !== false).length;
                            if (room.votes.size >= aliveConnected && aliveConnected > 0) resolveVoting(room);
                        }
                    }
                }
            }
            socket.leave(room.code); socket.data.roomCode = null;
        }
    });

    socket.on("disconnect", () => {
        if (socket.data.username) {
            onlineUsers.delete(socket.data.username);
            socket.broadcast.emit("friend_status_update", { username: socket.data.username, online: false });
        }
        const room = rooms.get(socket.data.roomCode);
        if (!room) return;

        const player = room.players.find(p => p.id === socket.id);
        if (!player) return; // اللاعب رجّع بـ socket جديد بالفعل

        // SOFT DISCONNECT — اللاعب يفضل في الغرفة 120 ثانية
        player.connected = false;
        player.disconnectedAt = Date.now();
        room.votes.delete(socket.id);

        // لو في تصويت، نعيد فحص الـ quorum
        if (room.state === "voting") {
            const aliveConnected = room.players.filter(p => p.isAlive && p.connected !== false).length;
            if (aliveConnected > 0 && room.votes.size >= aliveConnected) resolveVoting(room);
        }

        io.to(room.code).emit("room_update", { players: getSanitizedPlayers(room), hostId: room.hostId });
    });
});

// ===== CLEANUP TIMER — إزالة المتقطعين بعد 120 ثانية =====
setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
        const toRemove = room.players.filter(p => p.connected === false && p.disconnectedAt && (now - p.disconnectedAt) > 120000);
        if (toRemove.length === 0) continue;

        toRemove.forEach(p => console.log(`Removing disconnected: ${p.name} from ${code}`));
        room.players = room.players.filter(p => !toRemove.includes(p));

        if (room.players.length === 0) {
            clearInterval(room.timer);
            rooms.delete(code);
            continue;
        }

        // نقل host لو خرج
        if (!room.players.find(p => p.id === room.hostId)) {
            const newHost = room.players.find(p => p.connected !== false) || room.players[0];
            room.hostId = newHost.id;
        }

        io.to(code).emit("room_update", { players: getSanitizedPlayers(room), hostId: room.hostId });

        if (room.state !== "lobby" && room.state !== "ended") {
            if (!checkWin(room)) {
                if (room.state === "voting") {
                    const aliveConnected = room.players.filter(p => p.isAlive && p.connected !== false).length;
                    if (aliveConnected > 0 && room.votes.size >= aliveConnected) resolveVoting(room);
                }
            }
        }
    }
}, 30000);

function startPhase(room, phase, seconds) {
    room.state = phase; room.timeLeft = seconds;
    if (phase === "voting") room.votes.clear();
    if (phase === "night") {
        room.nightActions = { kill: null, save: null, check: null };
        room.players.forEach(p => p.actedThisNight = false);
    }
    io.to(room.code).emit("phase_change", { phase, timeLeft: room.timeLeft, day: room.dayCount });
    clearInterval(room.timer);
    room.timer = setInterval(() => {
        room.timeLeft--;
        io.to(room.code).emit("tick", { timeLeft: room.timeLeft });
        if (room.timeLeft <= 0) {
            clearInterval(room.timer);
            if (phase === "night") resolveNight(room);
            else if (phase === "day") startPhase(room, "voting", 30);
            else if (phase === "voting") resolveVoting(room);
        }
    }, 1000);
}

function resolveNight(room) {
    let killed = room.nightActions.kill; let saved = room.nightActions.save;
    if (killed === saved) {
        io.to(room.code).emit("night_result", { message: "الطبيب أنقذ الموقف! لا أحد مات." });
    } else if (killed) {
        const victim = room.players.find(p => p.id === killed);
        if (victim) {
            victim.isAlive = false;
            victim.deathReason = "قُتلت في الليل";
            io.to(victim.id).emit("player_died", { id: victim.id, reason: victim.deathReason, role: victim.role });
            io.to(room.code).emit("night_result", { message: `لقينا ${victim.name} ميت الصبح.` });
        }
    } else {
        io.to(room.code).emit("night_result", { message: "ليلة هادئة... محدش مات." });
    }
    room.nightActions = { kill: null, save: null, check: null };
    io.to(room.code).emit("room_update", { players: getSanitizedPlayers(room), hostId: room.hostId });
    if (checkWin(room)) return;
    startPhase(room, "day", 120);
}

function resolveVoting(room) {
    clearInterval(room.timer);
    const tally = new Map();
    for (const target of room.votes.values()) tally.set(target, (tally.get(target) || 0) + 1);
    let maxVotes = 0, eliminatedId = null, tie = false;
    for (const [id, count] of tally.entries()) {
        if (id === 'skip') continue;
        if (count > maxVotes) { maxVotes = count; eliminatedId = id; tie = false; }
        else if (count === maxVotes) tie = true;
    }
    const skipVotes = tally.get('skip') || 0;
    if (skipVotes > maxVotes) { eliminatedId = null; tie = false; }
    else if (skipVotes === maxVotes && skipVotes > 0) { eliminatedId = null; tie = true; }

    let result = { message: "تعادل في الأصوات! محدش اتنفذ.", eliminated: null };
    if (!tie && eliminatedId) {
        const victim = room.players.find(p => p.id === eliminatedId);
        if (victim) {
            victim.isAlive = false;
            victim.deathReason = "تم طردك بتصويت الجماعة";
            result = { message: `تم طرد ${victim.name}. كان دوره: ${victim.role}`, eliminated: { id: victim.id, name: victim.name, role: victim.role } };
            io.to(victim.id).emit("player_died", { id: victim.id, reason: victim.deathReason, role: victim.role });
        }
    } else if (skipVotes > 0) {
        result.message = "تم تخطي التصويت! محدش اتنفذ.";
    }

    io.to(room.code).emit("voting_result", result);
    io.to(room.code).emit("room_update", { players: getSanitizedPlayers(room), hostId: room.hostId });
    if (checkWin(room)) return;
    room.dayCount++;
    startPhase(room, "night", 45);
}

function checkWin(room) {
    const aliveMafia = room.players.filter(p => p.isAlive && p.role === "mafia").length;
    const aliveCitizens = room.players.filter(p => p.isAlive && p.role !== "mafia").length;
    if (aliveMafia === 0) {
        clearInterval(room.timer);
        room.state = "ended";
        room.gameOverData = { winner: "citizens", message: "المواطنين فازوا! المافيا اتمسحت." };
        io.to(room.code).emit("game_over", room.gameOverData);
        return true;
    }
    if (aliveMafia >= aliveCitizens) {
        clearInterval(room.timer);
        room.state = "ended";
        room.gameOverData = { winner: "mafia", message: "المافيا فازت! سيطروا على المدينة." };
        io.to(room.code).emit("game_over", room.gameOverData);
        return true;
    }
    return false;
}

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, "0.0.0.0", () => console.log(`Server running on port ${PORT}`));