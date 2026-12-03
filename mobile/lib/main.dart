import 'package:flutter/material.dart';
import 'package:socket_io_client/socket_io_client.dart' as IO;
import 'package:google_fonts/google_fonts.dart';

void main() => runApp(const MafiaApp());

class MafiaApp extends StatelessWidget {
  const MafiaApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'المافيا',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        scaffoldBackgroundColor: const Color(0xFF1A1A1A),
        colorScheme: ColorScheme.dark(primary: const Color(0xFFD4AF37), secondary: const Color(0xFF660B14)),
        textTheme: GoogleFonts.tajawalTextTheme(Theme.of(context).textTheme).apply(bodyColor: Colors.white, displayColor: const Color(0xFFD4AF37)),
      ),
      home: const HomePage(),
    );
  }
}

class HomePage extends StatefulWidget {
  const HomePage({super.key});
  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  IO.Socket? socket;
  final nameCtrl = TextEditingController();
  final codeCtrl = TextEditingController();
  String serverUrl = "https://d440be8467599c.app.lhr.life"; // الرابط الافتراضي
  String status = "غير متصل";

  void connect() {
    socket = IO.io(serverUrl, IO.OptionBuilder().setTransports(['websocket']).build());
    socket!.onConnect((_) => setState(() => status = "متصل"));
    socket!.onDisconnect((_) => setState(() => status = "غير متصل"));
  }

  void createRoom() {
    if (nameCtrl.text.isEmpty) return;
    if (socket == null || !socket!.connected) connect();
    
    socket!.emitWithAck('create_room', {'name': nameCtrl.text}, ack: (res) {
      if (res['ok'] == true) {
        Navigator.push(context, MaterialPageRoute(builder: (_) => LobbyPage(socket: socket!, roomCode: res['code'] as String as String, isHost: true, myId: socket!.id)));
      }
    });
  }

  void joinRoom() {
    if (nameCtrl.text.isEmpty || codeCtrl.text.isEmpty) return;
    if (socket == null || !socket!.connected) connect();
    
    socket!.emitWithAck('join_room', {'name': nameCtrl.text, 'code': codeCtrl.text}, ack: (res) {
      if (res['ok'] == true) {
        Navigator.push(context, MaterialPageRoute(builder: (_) => LobbyPage(socket: socket!, roomCode: res['code'] as String as String, isHost: false, myId: socket!.id)));
      } else {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(res['error'])));
      }
    });
  }

  void showSettings() {
    final urlCtrl = TextEditingController(text: serverUrl);
    showDialog(context: context, builder: (c) => AlertDialog(
      backgroundColor: const Color(0xFF2C2C2C),
      title: const Text('إعدادات السيرفر', style: TextStyle(color: Color(0xFFD4AF37))),
      content: TextField(controller: urlCtrl, decoration: const InputDecoration(labelText: 'Server URL')),
      actions: [
        TextButton(onPressed: () { setState(() => serverUrl = urlCtrl.text); Navigator.pop(c); connect(); }, child: const Text('حفظ')),
      ],
    ));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text('المافيا', style: GoogleFonts.tajawal(fontSize: 28, fontWeight: FontWeight.bold, color: const Color(0xFFD4AF37))),
        backgroundColor: Colors.transparent, elevation: 0, centerTitle: true,
        actions: [IconButton(icon: const Icon(Icons.settings, color: Colors.grey), onPressed: showSettings)],
      ),
      body: Padding(
        padding: const EdgeInsets.all(20.0),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            TextField(controller: nameCtrl, style: const TextStyle(color: Colors.white), decoration: const InputDecoration(labelText: 'اسمك', labelStyle: TextStyle(color: Color(0xFFD4AF37)), enabledBorder: OutlineInputBorder(borderSide: BorderSide(color: Color(0xFFD4AF37))))),
            const SizedBox(height: 20),
            ElevatedButton(
              onPressed: createRoom,
              style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFD4AF37), foregroundColor: const Color(0xFF660B14), minimumSize: const Size(double.infinity, 50)),
              child: Text('إنشاء غرفة جديدة', style: GoogleFonts.tajawal(fontWeight: FontWeight.bold, fontSize: 18)),
            ),
            const SizedBox(height: 30),
            TextField(controller: codeCtrl, style: const TextStyle(color: Colors.white), decoration: const InputDecoration(labelText: 'كود الغرفة', labelStyle: TextStyle(color: Color(0xFFD4AF37)), enabledBorder: OutlineInputBorder(borderSide: BorderSide(color: Color(0xFFD4AF37))))),
            const SizedBox(height: 20),
            ElevatedButton(
              onPressed: joinRoom,
              style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFD4AF37), foregroundColor: const Color(0xFF660B14), minimumSize: const Size(double.infinity, 50)),
              child: Text('انضمام للقصر', style: GoogleFonts.tajawal(fontWeight: FontWeight.bold, fontSize: 18)),
            ),
          ],
        ),
      ),
    );
  }
}

class LobbyPage extends StatefulWidget {
  final IO.Socket socket; final String roomCode; final bool isHost; final String myId;
  const LobbyPage({super.key, required this.socket, required this.roomCode, required this.isHost, required this.myId});
  @override
  State<LobbyPage> createState() => _LobbyPageState();
}

class _LobbyPageState extends State<LobbyPage> {
  List<dynamic> players = [];
  
  @override
  void initState() {
    super.initState();
    widget.socket.on('room_update', (data) {
      setState(() => players = data['players']);
    });
    widget.socket.on('game_started', (_) {
      Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => GamePage(socket: widget.socket, myId: widget.myId)));
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text('غرفة ${widget.roomCode}'), centerTitle: true),
      body: Column(
        children: [
          const Padding(padding: EdgeInsets.all(20), child: Text('اللاعبين في القصر:', style: TextStyle(fontSize: 20, color: Color(0xFFD4AF37)))),
          Expanded(
            child: ListView.builder(
              itemCount: players.length,
              itemBuilder: (c, i) => ListTile(
                leading: const Icon(Icons.person, color: Color(0xFFD4AF37)),
                title: Text(players[i]['name']),
              ),
            ),
          ),
          if (widget.isHost)
            Padding(
              padding: const EdgeInsets.all(20),
              child: ElevatedButton(
                onPressed: () => widget.socket.emit('start_game'),
                style: ElevatedButton.styleFrom(backgroundColor: Colors.green, foregroundColor: Colors.white, minimumSize: const Size(double.infinity, 50)),
                child: const Text('ابدأ اللعبة'),
              ),
            ),
        ],
      ),
    );
  }
}

class GamePage extends StatefulWidget {
  final IO.Socket socket; final String myId;
  const GamePage({super.key, required this.socket, required this.myId});
  @override
  State<GamePage> createState() => _GamePageState();
}

class _GamePageState extends State<GamePage> {
  String phase = "night";
  String role = "";
  String message = "جاري بدء اللعبة...";
  int timeLeft = 0;
  List<dynamic> players = []; // هيتملى من السيرفر

  @override
  void initState() {
    super.initState();
    widget.socket.on('role_assigned', (data) => setState(() => role = data['role']));
    widget.socket.on('phase_change', (data) {
      setState(() { phase = data['phase']; timeLeft = data['timeLeft']; });
    });
    widget.socket.on('tick', (data) => setState(() => timeLeft = data['timeLeft']));
    widget.socket.on('night_result', (data) => setState(() => message = data['message']));
    widget.socket.on('game_over', (data) {
      showDialog(context: context, builder: (c) => AlertDialog(title: const Text('نهاية اللعبة'), content: Text(data['message']), actions: [TextButton(onPressed: () => Navigator.pop(c), child: const Text('تمام'))]));
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text('$phase - $timeLeft ثانية')),
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text('دورك: $role', style: const TextStyle(fontSize: 24, color: Color(0xFFD4AF37))),
            const SizedBox(height: 20),
            Text(message, style: const TextStyle(fontSize: 18), textAlign: TextAlign.center),
          ],
        ),
      ),
    );
  }
}
