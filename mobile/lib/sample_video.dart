import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

String sampleCaption(int ms) {
  if (ms < 6000) return 'Hello! ASL stands for American Sign Language.';
  if (ms < 9500) return 'Many Deaf Americans use this visual language.';
  if (ms < 12500) return 'What makes it distinctive?';
  if (ms < 17500) return 'You can fingerspell with one hand.';
  const starts = [
    17500,
    18500,
    19500,
    20500,
    21500,
    22340,
    23340,
    24340,
    25340,
    26190,
    27190,
    28190,
    29060,
    29990,
    30850,
    31750,
    32510,
    33480,
    34190,
    35030,
    35810,
    36510,
    37250,
    38250,
    39020,
    39880,
  ];
  if (ms < 42480) {
    return 'Fingerspelling · ${String.fromCharCode(65 + starts.lastIndexWhere((v) => v <= ms))}';
  }
  return 'That’s the ASL alphabet.';
}

class SampleVideo extends StatefulWidget {
  final bool paused;
  const SampleVideo({super.key, required this.paused});
  @override
  State<SampleVideo> createState() => _SampleVideoState();
}

class _SampleVideoState extends State<SampleVideo> {
  MethodChannel? channel;
  int ms = 0;
  bool failed = false;
  void attach(int id) {
    channel = MethodChannel('signit/sample/$id');
    channel!.setMethodCallHandler((call) async {
      if (!mounted) return;
      setState(() {
        if (call.method == 'position') ms = call.arguments as int;
        if (call.method == 'done') ms = 45130;
        if (call.method == 'error') failed = true;
      });
    });
    channel!.invokeMethod('play', !widget.paused);
  }

  @override
  void didUpdateWidget(SampleVideo oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.paused != widget.paused && ms < 45130) {
      channel?.invokeMethod('play', !widget.paused);
    }
  }

  @override
  void dispose() {
    channel?.setMethodCallHandler(null);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Column(
    children: [
      AspectRatio(
        aspectRatio: 16 / 9,
        child: AndroidView(
          viewType: 'signit/sample',
          onPlatformViewCreated: attach,
        ),
      ),
      LinearProgressIndicator(value: ms.clamp(0, 45130) / 45130),
      Text(
        failed
            ? 'Sample playback unavailable'
            : 'Scripted · ${sampleCaption(ms)}',
      ),
      TextButton(
        onPressed: widget.paused
            ? null
            : () {
                setState(() => ms = 0);
                channel?.invokeMethod('replay');
              },
        child: const Text('Replay 45 s sample'),
      ),
      const Text(
        'Travis Dougherty · Fuzheado / Wikimedia Commons · CC BY-SA 3.0 · Silent, resized',
      ),
    ],
  );
}
