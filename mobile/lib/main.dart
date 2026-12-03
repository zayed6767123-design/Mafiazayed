import 'package:flutter/material.dart';
import 'package:socket_io_client/socket_io_client.dart' as IO;

void main() {
  runApp(const MafiaApp());
}

class MafiaApp extends StatelessWidget {
  const MafiaApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Mafia',
      theme: ThemeData.dark().copyWith(
        primaryColor: Colors.red[900],
        scaffoldBackgroundColor: Colors.grey[900],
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
  late IO.Socket socket;
  final nameCtrl = TextEditingController();
  final codeCtrl = TextEditingController();
  String status = "غير متصل";

  @override
  void initState() {
    super.initState();
    connectSocket();
  }

  void connectSocket() {
    // الرابط اللي طلع من localhost.run
    socket = IO.io('https://1aa874b66acb37.app.lhr.life', 
      IO.OptionBuilder().setTransports(['websocket']).build());
    
    socket.onConnect((_) {
      setState(() => status = "متصل بالسيرفر");
    });
    socket.onDisconnect((_) {
      setState(() => status = "انقطع الاتصال");
    });
  }

  void createRoom() {
    socket.emit('create_room', {'name': nameCtrl.text}, (response) {
      if (response['ok'] == true) {
        showDialog(
          context: context,
          builder: (c) => AlertDialog(
            title: const Text('تم إنشاء الغرفة'),
            content: Text('كود الغرفة: ${response['code']}'),
            actions: [TextButton(onPressed: () => Navigator.pop(c), child: const Text('تمام'))],
          ),
        );
      } else {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(response['error'] ?? 'خطأ')));
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('المافيا'), centerTitle: true),
      body: Padding(
        padding: const EdgeInsets.all(20.0),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(status, style: const TextStyle(color: Colors.greenAccent, fontSize: 18)),
            const SizedBox(height: 20),
            TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'اسمك', border: OutlineInputBorder())),
            const SizedBox(height: 10),
            ElevatedButton(onPressed: createRoom, child: const Text('إنشاء غرفة جديدة')),
            const SizedBox(height: 20),
            const Divider(),
            const SizedBox(height: 20),
            TextField(controller: codeCtrl, decoration: const InputDecoration(labelText: 'كود الغرفة', border: OutlineInputBorder())),
            const SizedBox(height: 10),
            ElevatedButton(
              onPressed: () {
                socket.emit('join_room', {'name': nameCtrl.text, 'code': codeCtrl.text}, (res) {
                  if (res['ok'] == true) {
                    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('دخلت الغرفة!')));
                  } else {
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(res['error'] ?? 'خطأ')));
                  }
                });
              },
              child: const Text('انضمام لغرفة'),
            ),
          ],
        ),
      ),
    );
  }
}
