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
const io = new Server(httpServer, { 
    cors: { origin: "*" },
    pingTimeout: 60000,
    pingInterval: 25000
});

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

app.post('/api/register', async (req, res) => {
    try {
        const { username, password, avatar } = req.body;
        if (!username || !password) return res.status(400).json({ error: "اكتب الاسم والباسورد" });
        if (!isValidUsername(username)) return res.status(400).json({ error: "اسم المستخدم لازم يكون إنجليزي وأرقام (3-15 حرف)" });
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
        if (newAvatar) user.avatar = newAvatar;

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
        if (targetSocketId) io.to(targetSocketId).emit("private_message", { from: senderName, text });
    });

    socket.on("create_room", async ({ username, avatar }, cb) => {
        try {
            const user = await User.findOne({ username });
            const code = makeCode();
            const room = { code, hostId: socket.id, players: [{ id: socket.id, username, name: user.displayName, avatar, role: null, isAlive: true, voiceActive: false }], state: "lobby", dayCount: 0, timer: null, timeLeft: 0, nightActions: { kill: null, save: null, check: null }, votes: new Map() };
            rooms.set(code, room);
            socket.join(code); socket.data.roomCode = code;
            cb({ ok: true, code, state: "lobby", players: room.players, hostId: room.hostId });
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
            room.players.push({ id: socket.id, username, name: user.displayName, avatar, role: null, isAlive: true, voiceActive: false });
            socket.join(room.code); socket.data.roomCode = room.code;
            io.to(room.code).emit("room_update", { players: room.players, hostId: room.hostId });
            cb({ ok: true, code: room.code, state: "lobby", players: room.players, hostId: room.hostId });
        } catch (e) { cb({ error: "Error joining room" }); }
    });

    socket.on("toggle_voice", ({ roomCode, isActive }) => {
        const room = rooms.get(roomCode);
        if (room) {
            const player = room.players.find(p => p.id === socket.id);
            if (player) {
                player.voiceActive = isActive;
                io.to(roomCode).emit("room_update", { players: room.players, hostId: room.hostId });
            }
        }