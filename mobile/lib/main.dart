import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:google_fonts/google_fonts.dart';

void main() => runApp(const MafiaApp());

class MafiaApp extends StatelessWidget {
  const MafiaApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'المافيا',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(scaffoldBackgroundColor: const Color(0xFF1A1A1A)),
      home: const LauncherPage(),
    );
  }
}

class LauncherPage extends StatefulWidget {
  const LauncherPage({super.key});
  @override
  State<LauncherPage> createState() => _LauncherPageState();
}

class _LauncherPageState extends State<LauncherPage> {
  final urlCtrl = TextEditingController();
  String? activeUrl;

  @override
  Widget build(BuildContext context) {
    if (activeUrl != null) return WebViewScreen(url: activeUrl!);

    return Scaffold(
      body: Padding(
        padding: const EdgeInsets.all(20.0),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text('بوابة المافيا', style: GoogleFonts.tajawal(fontSize: 32, color: const Color(0xFFD4AF37), fontWeight: FontWeight.bold)),
            const SizedBox(height: 30),
            TextField(
              controller: urlCtrl,
              style: const TextStyle(color: Colors.white),
              decoration: InputDecoration(
                labelText: 'ضع رابط السيرفر هنا',
                labelStyle: const TextStyle(color: Color(0xFFD4AF37)),
                enabledBorder: const OutlineInputBorder(borderSide: BorderSide(color: Color(0xFFD4AF37))),
                focusedBorder: const OutlineInputBorder(borderSide: BorderSide(color: Color(0xFF660B14))),
              ),
            ),
            const SizedBox(height: 20),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFD4AF37), foregroundColor: const Color(0xFF660B14), minimumSize: const Size(double.infinity, 50)),
              onPressed: () {
                if (urlCtrl.text.isNotEmpty) setState(() => activeUrl = urlCtrl.text.trim());
              },
              child: Text('دخول القصر', style: GoogleFonts.tajawal(fontSize: 18, fontWeight: FontWeight.bold)),
            ),
          ],
        ),
      ),
    );
  }
}

class WebViewScreen extends StatefulWidget {
  final String url;
  const WebViewScreen({super.key, required this.url});
  @override
  State<WebViewScreen> createState() => _WebViewScreenState();
}

class _WebViewScreenState extends State<WebViewScreen> {
  late final WebViewController controller;
  bool isLoading = true;

  @override
  void initState() {
    super.initState();
    controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setNavigationDelegate(NavigationDelegate(
        onPageFinished: (_) => setState(() => isLoading = false),
      ))
      ..loadRequest(Uri.parse(widget.url));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('المافيا'),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), onPressed: () => controller.reload()),
          IconButton(icon: const Icon(Icons.home), onPressed: () => Navigator.pop(context)),
        ],
      ),
      body: Stack(
        children: [
          WebViewWidget(controller: controller),
          if (isLoading) const Center(child: CircularProgressIndicator(color: Color(0xFFD4AF37))),
        ],
      ),
    );
  }
}
