import 'package:flutter/material.dart';
import 'package:socket_io_client/socket_io_client.dart' as IO;
import 'package:google_fonts/google_fonts.dart';

void main() {
  runApp(const MafiaApp());
}

class MafiaApp extends StatelessWidget {
  const MafiaApp({super.key});
  @override
  Widget build(BuildContext context) {
    const Color burgundy = Color(0xFF660B14);
    const Color gold = Color(0xFFD4AF37);
    const Color beige = Color(0xFFF5EFE6);

    return MaterialApp(
      title: 'المافيا',
      theme: ThemeData(
        scaffoldBackgroundColor: const Color(0xFF1A1A1A),
        primaryColor: burgundy,
        colorScheme: ColorScheme.dark(
          primary: gold,
          secondary: burgundy,
          surface: beige,
        ),
        textTheme: GoogleFonts.tajawalTextTheme(Theme.of(context).textTheme).apply(
          bodyColor: beige,
          displayColor: gold,
        ),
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
  String status = "جاري الاتصال...";

  @override
  void initState() {
    super.initState();
    connectSocket();
  }

  void connectSocket() {
    socket = IO.io('https://d440be8467599c.app.lhr.life', 
      IO.OptionBuilder().setTransports(['websocket']).build());
    
    socket.onConnect((_) {
      setState(() => status = "متصل بالقصر");
    });
    socket.onDisconnect((_) {
      setState(() => status = "انقطع الاتصال");
    });
  }

  void createRoom() {
    socket.emitWithAck('create_room', {'name': nameCtrl.text}, ack: (response) {
      if (response['ok'] == true) {
        showDialog(
          context: context,
          builder: (c) => AlertDialog(
            backgroundColor: const Color(0xFF2C2C2C),
            title: Text('تم إنشاء القصر', style: TextStyle(color: Color(0xFFD4AF37))),
            content: Text('كود الغرفة: ${response['code']}', style: TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.bold)),
            actions: [TextButton(onPressed: () { Navigator.pop(c); }, child: Text('تمام', style: TextStyle(color: Color(0xFFD4AF37))))],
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
      appBar: AppBar(
        title: Text('المافيا', style: GoogleFonts.tajawal(fontSize: 28, fontWeight: FontWeight.bold, color: const Color(0xFFD4AF37))),
        backgroundColor: Colors.transparent,
        elevation: 0,
        centerTitle: true,
      ),
      body: Padding(
        padding: const EdgeInsets.all(20.0),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            AnimatedContainer(
              duration: const Duration(milliseconds: 500),
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: status == "متصل بالقصر" ? Colors.green.withOpacity(0.2) : Colors.red.withOpacity(0.2),
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: status == "متصل بالقصر" ? Colors.green : Colors.red),
              ),
              child: Text(status, style: TextStyle(color: status == "متصل بالقصر" ? Colors.green : Colors.red, fontSize: 16)),
            ),
            const SizedBox(height: 40),
            TextField(
              controller: nameCtrl, 
              style: const TextStyle(color: Colors.white),
              decoration: InputDecoration(
                labelText: 'اسمك', 
                labelStyle: const TextStyle(color: Color(0xFFD4AF37)),
                enabledBorder: OutlineInputBorder(borderSide: const BorderSide(color: Color(0xFFD4AF37))),
                focusedBorder: OutlineInputBorder(borderSide: const BorderSide(color: Color(0xFF660B14), width: 2)),
              )
            ),
            const SizedBox(height: 20),
            ElevatedButton(
              onPressed: createRoom,
              style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFD4AF37), foregroundColor: const Color(0xFF660B14), minimumSize: const Size(double.infinity, 50)),
              child: Text('إنشاء غرفة جديدة', style: GoogleFonts.tajawal(fontWeight: FontWeight.bold, fontSize: 18)),
            ),
            const SizedBox(height: 30),
            TextField(
              controller: codeCtrl, 
              style: const TextStyle(color: Colors.white),
              decoration: InputDecoration(
                labelText: 'كود الغرفة', 
                labelStyle: const TextStyle(color: Color(0xFFD4AF37)),
                enabledBorder: OutlineInputBorder(borderSide: const BorderSide(color: Color(0xFFD4AF37))),
                focusedBorder: OutlineInputBorder(borderSide: const BorderSide(color: Color(0xFF660B14), width: 2)),
              )
            ),
            const SizedBox(height: 20),
            ElevatedButton(
              onPressed: () {
                socket.emitWithAck('join_room', {'name': nameCtrl.text, 'code': codeCtrl.text}, ack: (res) {
                  if (res['ok'] == true) {
                    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('دخلت القصر!')));
                  } else {
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(res['error'] ?? 'خطأ')));
                  }
                });
              },
              style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFD4AF37), foregroundColor: const Color(0xFF660B14), minimumSize: const Size(double.infinity, 50)),
              child: Text('انضمام للقصر', style: GoogleFonts.tajawal(fontWeight: FontWeight.bold, fontSize: 18)),
            ),
          ],
        ),
      ),
    );
  }
}
