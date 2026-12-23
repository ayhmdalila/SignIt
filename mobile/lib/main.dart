import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'recognition.dart';
import 'gallery.dart';

part 'stream.dart';
part 'usage.dart';

void main() => runApp(const SignIt());

class SignIt extends StatelessWidget {
  const SignIt({super.key});
  ThemeData theme(Brightness b) => ThemeData(
    colorScheme: ColorScheme.fromSeed(
      seedColor: const Color(0xff006b60),
      brightness: b,
      contrastLevel: .25,
    ),
    inputDecorationTheme: const InputDecorationTheme(
      border: OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(16)),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(minimumSize: const Size(56, 52)),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(minimumSize: const Size(56, 52)),
    ),
  );
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'SignIt',
    debugShowCheckedModeBanner: false,
    theme: theme(Brightness.light),
    darkTheme: theme(Brightness.dark),
    home: const Relay(),
  );
}

class IncomingChat extends StatelessWidget {
  const IncomingChat({super.key, required this.messages, required this.failed});
  final List messages;
  final bool failed;

  @override
  Widget build(BuildContext context) {
    final latest = messages.firstOrNull;
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      leading: const Icon(Icons.chat_bubble_outline),
      title: Text('Meeting chat · ${messages.length}'),
      subtitle: Text(
        failed
            ? 'Unable to read Zoom chat'
            : latest == null
            ? 'No messages yet'
            : latest['audience'] == 'Everyone'
            ? '${latest["sender"]} · ${latest["text"]}'
            : 'Private message · Tap to read',
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
      ),
      children: [
        if (messages.isNotEmpty) ...[
          const Text('Newest first · Replies go to everyone'),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 260),
            child: ListView.builder(
              primary: false,
              shrinkWrap: true,
              itemCount: messages.length,
              itemBuilder: (context, index) {
                final msg = messages[index];
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(
                    '${msg["sender"]} · ${msg["audience"]}',
                    style: Theme.of(context).textTheme.labelLarge,
                  ),
                  subtitle: Text(
                    msg['text'] as String,
                    style: Theme.of(context).textTheme.bodyLarge,
                  ),
                );
              },
            ),
          ),
        ],
      ],
    );
  }
}

class Relay extends StatefulWidget {
  const Relay({super.key});
  @override
  State<Relay> createState() => _RelayState();
}

class _RelayState extends State<Relay> with WidgetsBindingObserver {
  static const native = MethodChannel('signit/meeting');
  final meeting = TextEditingController(),
      name = TextEditingController(),
      pass = TextEditingController(),
      draft = TextEditingController();
  final wallet = Wallet();
  bool streaming = false,
      streamConsent = false,
      waitingCamera = false,
      handsFree = true,
      resumeStream = false,
      teams = false;
  int streamId = 0;
  double counted = 0;
  String streamLabel = '';
  final streamClock = Stopwatch(), teamsClock = Stopwatch();
  final connectClock = Stopwatch();
  int? detectedAt;
  String timing = '';
  final received = <String>{};
  final stops = <String, int>{};
  final queue = <String>[];
  void update(VoidCallback fn) {
    if (mounted) setState(fn);
  }

  void advance() {
    draft.text = queue.isEmpty ? '' : queue.removeAt(0);
  }

  void meterTeams() {
    if (teamsClock.isRunning) {
      wallet.add(teams: teamsClock.elapsedMilliseconds / 1000);
      teamsClock.reset();
    }
  }

  Future<void> chooseServer() async {
    var address = serverUrl == localServer || serverUrl == cloudServer
        ? ''
        : serverUrl;
    var code = '';
    final selected = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('SignIt server'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'Only use a trusted SignIt server. It receives meeting IDs and manual clips. Settings last until restart.',
              ),
              TextFormField(
                initialValue: address,
                decoration: const InputDecoration(
                  labelText: 'HTTPS server URL',
                ),
                onChanged: (v) => address = v.trim(),
              ),
              TextField(
                obscureText: true,
                enableSuggestions: false,
                autocorrect: false,
                decoration: const InputDecoration(
                  labelText: 'SignIt access code',
                ),
                onChanged: (v) => code = v.trim(),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () async {
              final key = await native.invokeMethod<String>('deviceAccess');
              if (!ctx.mounted) return;
              setState(() {
                serverUrl = cloudServer;
                accessCode = key ?? '';
              });
              Navigator.pop(ctx);
            },
            child: const Text('Use SignIt Cloud'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Use USB'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Use HTTPS'),
          ),
        ],
      ),
    );
    if (!mounted || selected == null) return;
    if (selected) {
      final uri = Uri.tryParse(address);
      if (uri == null ||
          uri.scheme != 'https' ||
          uri.host.isEmpty ||
          uri.userInfo.isNotEmpty ||
          uri.port != 443 ||
          uri.hasQuery ||
          uri.hasFragment ||
          (uri.path != '' && uri.path != '/') ||
          code.isEmpty) {
        message('Enter a trusted HTTPS domain and SignIt access code.');
        return;
      }
      serverUrl = uri.origin;
      accessCode = code;
    } else {
      serverUrl = localServer;
      accessCode = '';
    }
    message('Server selection updated.');
  }

  bool pendingShare = false;
  bool sample = true;
  Future<void> chooseInputs() async {
    if (!mounted || workspace) return;
    var video = sample, simulated = !live;
    final applied = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, rebuild) => AlertDialog(
          title: const Text('Choose test inputs'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Mock sign video'),
                  subtitle: Text(
                    video
                        ? 'ASL Hello · camera off'
                        : 'Use your camera on request',
                  ),
                  value: video,
                  onChanged: (v) => rebuild(() => video = v),
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Mock transcription'),
                  subtitle: Text(
                    simulated
                        ? 'Scripted text · no IRIS credits'
                        : 'Live IRIS 5 · uses credits',
                  ),
                  value: simulated,
                  onChanged: (v) => rebuild(() => simulated = v),
                ),
                if (video && !simulated)
                  const Text(
                    'Only confirmed sample uploads use credits. Playback stays local.',
                  ),
              ],
            ),
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Continue'),
            ),
          ],
        ),
      ),
    );
    if (mounted) {
      setState(() {
        sample = applied == true ? video : true;
        live = applied == true && !simulated;
        fail = false;
      });
    }
  }

  bool live =
      const String.fromEnvironment('IRIS_MODE', defaultValue: 'mock') == 'live';
  bool workspace = false,
      preview = false,
      busy = false,
      recording = false,
      paused = false,
      auto = false,
      large = false,
      practice = true;
  bool fail = false, hasLast = false;
  Map<String, String>? joiningDetails;
  final reviewKey = GlobalKey();
  bool transferring = false, clipConsent = false, cameraReady = false;
  Future<void> transfer(bool save) async {
    final field = TextEditingController();
    final phrase = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(save ? 'Back up last meeting' : 'Restore last meeting'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                save
                    ? 'Save an encrypted file outside SignIt before uninstalling. Keep the passphrase separately. Forget does not delete exported files.'
                    : 'Choose your saved file after entering its passphrase. This replaces your saved meeting.',
              ),
              TextField(
                controller: field,
                obscureText: true,
                enableSuggestions: false,
                autocorrect: false,
                maxLength: 256,
                decoration: const InputDecoration(
                  labelText: 'Passphrase',
                  helperText: 'At least 12 characters',
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          ValueListenableBuilder(
            valueListenable: field,
            builder: (_, v, _) => FilledButton(
              onPressed: v.text.trim().length < 12
                  ? null
                  : () => Navigator.pop(ctx, v.text),
              child: const Text('Choose file'),
            ),
          ),
        ],
      ),
    );
    if (phrase == null || !mounted) return;
    setState(() {
      transferring = true;
      status = '';
    });
    try {
      final ok = await native.invokeMethod<bool>(save ? 'backup' : 'restore', {
        'phrase': phrase,
      });
      if (ok == true && mounted) {
        setState(() {
          hasLast = true;
          status = save
              ? 'Encrypted backup saved.'
              : 'Meeting restored. Tap Rejoin last meeting.';
        });
      }
    } finally {
      if (mounted) setState(() => transferring = false);
    }
  }

  Future<void> rejoin() async {
    final details = await native.invokeMapMethod<String, String>("last");
    if (!mounted || details == null || workspace) return;
    meeting.text = details["id"]!;
    name.text = details["name"]!;
    pass.text = details["pass"]!;
    open(false);
  }

  Future<void> forget() async {
    await native.invokeMethod<void>("forget");
    if (mounted) setState(() => hasLast = false);
  }

  int generation = 0, sessionId = 0;
  String status = '', interim = '';
  Map<dynamic, dynamic> state = {};
  Timer? timer;
  bool get connected => state['connected'] == true;
  bool get mic => connected && state['mic'] == true;
  bool get chat => connected && state['chat'] == true;
  bool get sharing => connected && state['camera'] == true;
  bool get ready => !busy && !paused && draft.text.trim().isNotEmpty;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => chooseInputs());
    WidgetsBinding.instance.addObserver(this);
    guard(() async {
      final found = await native.invokeMethod<bool>("hasLast");
      if (mounted && found == true) setState(() => hasLast = true);
    });
    if (Platform.isAndroid) {
      guard(wallet.load);
      if (serverUrl == cloudServer) {
        guard(() async {
          final key = await native.invokeMethod<String>('deviceAccess');
          if (mounted && serverUrl == cloudServer) {
            setState(() => accessCode = key ?? '');
          }
        });
      }
    }
    native.setMethodCallHandler((call) async {
      if (call.method == 'iris') {
        await guard(() => irisEvent(call.arguments as Map));
        return;
      }
      if (mounted && call.method == 'status') {
        if (call.arguments.toString().startsWith('Preview ready')) {
          cameraReady = true;
          if (waitingCamera) guard(startStream);
          if (pendingShare) {
            guard(sendCamera);
          }
        }
        if (call.arguments.toString().startsWith('Camera unavailable')) {
          pendingShare = false;
        }
        message(call.arguments as String);
        await refresh();
      }
    });
  }

  @override
  void dispose() {
    timer?.cancel();
    endStream();
    meterTeams();
    teamsClock.stop();
    native.setMethodCallHandler(null);
    WidgetsBinding.instance.removeObserver(this);
    for (final c in [meeting, name, pass, draft]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused && workspace) {
      pause();
      setState(() {
        pendingShare = cameraReady = preview = false;
      });
    }
  }

  void message(String text) {
    if (mounted) setState(() => status = text);
  }

  Future<void> refresh() async {
    if (!Platform.isAndroid || practice) return;
    final session = sessionId;
    final data = await native.invokeMapMethod('state');
    if (!mounted || data == null || practice || session != sessionId) return;
    if (connected && data['connected'] != true) {
      pause();
      message('Connection interrupted. Review before resuming.');
    }
    setState(() {
      state = data;
      if (!connected) pendingShare = false;
      if (!mic && auto) {
        auto = false;
        guard(() => native.invokeMethod<void>('cancelSpeech'));
      }
      if ((connected || data["joining"] == true) &&
          status == "Zoom join failed (101)") {
        status = "";
      }
    });
    final details = joiningDetails;
    if (details != null && (connected || data["waitingRoom"] == true)) {
      joiningDetails = null;
      await guard(() async {
        await native.invokeMethod<void>("saveLast", details);
        if (mounted) setState(() => hasLast = true);
      });
    } else if (!connected && data["joining"] != true) {
      joiningDetails = null;
    }
  }

  Future<void> guard(Future<void> Function() fn) async {
    try {
      await fn();
    } on MissingPluginException {
      if (Platform.isAndroid) message("Android integration unavailable.");
    } on ServiceError catch (e) {
      message(e.message);
    } on PlatformException catch (e) {
      message(e.message ?? 'Device unavailable.');
    } catch (_) {
      message('Operation unavailable. Please retry.');
    }
  }

  Future<bool> permission(String kind) async {
    if (!Platform.isAndroid) {
      message('Native testing is currently Android only.');
      return false;
    }
    final ok =
        await native.invokeMethod<bool>('permission', {'kind': kind}) ?? false;
    if (!ok) message('Permission denied. Enable it in Settings or use Type.');
    return ok;
  }

  Future<void> sendCamera() async {
    pendingShare = false;
    if (!preview || !cameraReady || !connected) return;
    await native.invokeMethod('camera', true);
    await refresh();
  }

  Future<void> toggleShare() async {
    if (pendingShare) {
      setState(() => pendingShare = false);
      return;
    }
    if (sharing || state['cameraRequested'] == true) {
      await native.invokeMethod('camera', false);
      await refresh();
      return;
    }
    final session = sessionId;
    if (!preview) {
      if (!await confirm(
        'Share your front camera?',
        sample
            ? 'Everyone in Zoom will see your real camera. The sample stays separate for translation.'
            : 'Everyone in Zoom will see your camera. Translation stays under your control.',
      )) {
        return;
      }
      if (!mounted || !connected || sessionId != session) return;
      await camera();
    }
    if (!mounted || sessionId != session || !connected || !preview) return;
    if (cameraReady) {
      await sendCamera();
    } else {
      setState(() => pendingShare = true);
    }
  }

  Future<void> camera() async {
    cameraReady = false;
    if (preview) {
      if (streaming || waitingCamera) pause();
      pendingShare = false;
      if (sharing || state['cameraRequested'] == true) {
        await native.invokeMethod('camera', false);
      }
      setState(() => preview = false);
      return;
    }
    if (await permission('camera') && mounted) setState(() => preview = true);
  }

  void open(bool local) {
    if (!local &&
        (meetingNumber(meeting.text) == null || name.text.trim().isEmpty)) {
      message('Enter your name and a valid Zoom meeting ID or link.');
      return;
    }
    setState(() {
      practice = local;
      workspace = true;
      status = '';
    });
  }

  Future<void> toggleListening() async {
    final session = sessionId;
    final on = state['listening'] != true;
    if (on && state['voip'] != true && !await permission('audio')) return;
    if (!mounted || session != sessionId || !connected) return;
    await native.invokeMethod('listenAudio', on);
    await refresh();
  }

  Future<void> join() async {
    if (busy || connected || state["joining"] == true) return;
    timer?.cancel();
    sessionId++;
    if (!Platform.isAndroid) {
      message('Zoom integration requires Android for this build.');
      return;
    }
    final id = meetingNumber(meeting.text)!;
    setState(() {
      busy = true;
      status = 'Requesting Zoom authorization…';
    });
    final turn = ++generation;
    try {
      final jwt = await request('zoom', utf8.encode(id), 'jwt');
      if (!mounted || generation != turn) return;
      message('Connecting to Zoom…');
      joiningDetails = {'id': id, 'pass': pass.text, 'name': name.text.trim()};
      await native.invokeMethod('join', {
        'id': id,
        'jwt': jwt,
        'pass': pass.text,
        'name': name.text.trim(),
      });
      pass.clear();
      timer?.cancel();
      timer = Timer.periodic(const Duration(seconds: 1), (_) => guard(refresh));
      await refresh();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void pause() {
    if (!paused) resumeStream = streaming || waitingCamera;
    endStream();
    meterTeams();
    teamsClock.stop();
    generation++;
    setState(() {
      auto = false;
      paused = true;
      interim = '';
      busy = false;
      status = 'Translation and speech paused';
    });
    if (recording) guard(() => native.invokeMethod<void>('stop'));
    if (Platform.isAndroid) guard(() => native.invokeMethod<void>('pause'));
  }

  Future<bool> confirm(String title, String detail) async =>
      await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(title),
          content: Text(detail),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Continue'),
            ),
          ],
        ),
      ) ??
      false;
  Future<void> recognize() async {
    if (sample && live) {
      final current = generation;
      if (!await confirm(
            'Translate sample once?',
            'Send the silent Hello sample to Sign-Speak for one paid recognition request? Media and results may remain there for 30 days.',
          ) ||
          !mounted ||
          current != generation ||
          paused ||
          !workspace) {
        return;
      }
    }
    if (!sample && live && handsFree) {
      await startStream();
      return;
    }
    if (!sample && live && !preview) {
      await camera();
      return;
    }
    if (!sample && live && !cameraReady) {
      message('Waiting for camera preview…');
      return;
    }
    if (!sample &&
        live &&
        !clipConsent &&
        !await confirm(
          'Translate signed phrases?',
          'Each tap on Start signing records up to 10 silent seconds. Tap Finish to translate sooner. SignIt sends each clip to Sign-Speak through your server for this session. Job results and media may remain there for 30 days. Only sign with permission.',
        )) {
      return;
    }
    if (!mounted || paused || !workspace) return;
    clipConsent = live;
    final turn = ++generation;
    setState(() {
      busy = true;
      draft.clear();
      interim = '';
      recording = live && !sample;
      status = sample && live
          ? 'Translating sample…'
          : live
          ? 'Recording · up to 10 seconds'
          : 'Mock · recognizing…';
    });
    try {
      Uint8List? bytes;
      if (live && sample) {
        final data = await rootBundle.load('assets/hello.mp4');
        if (!mounted || generation != turn) return;
        bytes = data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes);
      } else if (live) {
        bytes = await native.invokeMethod<Uint8List>('start');
        if (!mounted || generation != turn) return;
        if (bytes == null || bytes.isEmpty) {
          throw const ServiceError(
            'No clip captured. Check the preview and try again.',
          );
        }
        setState(() {
          recording = false;
          status = 'Translating with IRIS 5…';
        });
      }
      final Recognizer engine = live
          ? Iris(onUsage: (s) => wallet.add(recognition: s))
          : Mock(fail: fail, sample: sample);
      await for (final phrase in engine.recognize(bytes)) {
        if (!mounted || generation != turn) return;
        if (!phrase.finalResult) {
          setState(() => interim = phrase.text);
          continue;
        }
        setState(() {
          interim = '';
          draft.text = phrase.text;
          status = 'Review your phrase';
        });
        WidgetsBinding.instance.addPostFrameCallback((_) {
          final target = reviewKey.currentContext;
          if (mounted && target != null && generation == turn && !auto) {
            Scrollable.ensureVisible(target, alignment: .45);
          }
        });
        if (auto && mic && live && !paused) {
          await deliver(true, false, automatic: true);
        }
      }
    } finally {
      if (mounted && generation == turn) {
        setState(() {
          busy = false;
          interim = '';
          recording = false;
        });
      } else if (mounted) {
        setState(() => recording = false);
      }
    }
  }

  Future<void> deliver(bool voice, bool post, {bool automatic = false}) async {
    final text = draft.text.trim();
    if (text.isEmpty || paused || !connected) return;
    final turn = generation;
    if (!automatic &&
        !await confirm(
          post
              ? (voice ? 'Speak and send to everyone?' : 'Send to everyone?')
              : 'Speak to the meeting?',
          text,
        )) {
      return;
    }
    if (turn != generation || paused || !mounted) return;
    setState(() => busy = true);
    var posted = false;
    try {
      if (post) {
        await native.invokeMethod('chat', {'text': text});
        posted = true;
      }
      if (voice && generation == turn && !paused) {
        await native.invokeMethod('speak', {'text': text});
      }
      if (mounted && turn == generation) {
        setState(() {
          advance();
          status = voice
              ? 'Speech requested${posted ? " · chat submitted" : ""}'
              : 'Chat submitted to Zoom';
        });
      }
    } on PlatformException catch (e) {
      message(
        '${posted ? "Chat submitted. Do not resend. " : ""}${e.message ?? "Delivery failed."}',
      );
    } finally {
      if (mounted && turn == generation) setState(() => busy = false);
    }
  }

  Future<void> leave() async {
    endStream();
    meterTeams();
    teamsClock.stop();
    teams = false;
    queue.clear();
    streamConsent = resumeStream = false;
    sessionId++;
    joiningDetails = null;
    pendingShare = clipConsent = cameraReady = false;
    generation++;
    timer?.cancel();
    if (!practice && Platform.isAndroid) await native.invokeMethod('leave');
    if (!mounted) return;
    setState(() {
      state = {};
      workspace = preview = paused = busy = auto = recording = false;
      practice = true;
      draft.clear();
      pass.clear();
      meeting.clear();
      interim = status = '';
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context), colors = theme.colorScheme;
    final pending = state['joining'] == true;
    final actions = Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        FilledButton(
          onPressed: ready && mic
              ? () => guard(() => deliver(true, false))
              : null,
          child: const Text('Speak'),
        ),
        OutlinedButton(
          onPressed: ready && chat
              ? () => guard(() => deliver(false, true))
              : null,
          child: const Text('Send to chat'),
        ),
        OutlinedButton(
          onPressed: ready && chat && mic
              ? () => guard(() => deliver(true, true))
              : null,
          child: const Text('Both'),
        ),
      ],
    );
    return PopScope(
      canPop: !workspace,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) guard(leave);
      },
      child: Scaffold(
        appBar: AppBar(
          title: const Text(
            'SignIt',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          actions: [
            if (!workspace)
              TextButton.icon(
                onPressed: () => guard(() => showWallet(context, wallet)),
                icon: const Icon(Icons.account_balance_wallet_outlined),
                label: const Text('Usage'),
              ),
            if (workspace)
              TextButton.icon(
                onPressed: () => guard(leave),
                icon: const Icon(Icons.logout),
                label: Text(practice ? 'Back' : 'Leave'),
              ),
          ],
        ),
        bottomNavigationBar: workspace
            ? SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 6, 16, 10),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Semantics(
                        liveRegion: true,
                        child: Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Text(
                            paused
                                ? status
                                : streaming
                                ? (interim.isNotEmpty
                                      ? 'Private · $interim'
                                      : streamLabel)
                                : recording
                                ? 'Recording · Finish to translate'
                                : busy
                                ? status
                                : status.isNotEmpty &&
                                      !status.startsWith('Preview ready') &&
                                      status != 'Connected'
                                ? status
                                : sample
                                ? (live
                                      ? 'Sample · One IRIS request per confirmation'
                                      : 'Sample · Scripted text · No IRIS credits')
                                : !live
                                ? 'Simulation only · Camera signing is off'
                                : handsFree
                                ? 'Tap Start live once for automatic detection'
                                : !preview
                                ? 'Open your camera to sign'
                                : !cameraReady
                                ? 'Starting camera…'
                                : 'Preview only · Tap Start signing to translate',
                            textAlign: TextAlign.center,
                            maxLines: 3,
                            overflow: TextOverflow.ellipsis,
                            style: theme.textTheme.titleSmall,
                          ),
                        ),
                      ),
                      Row(
                        children: [
                          Expanded(
                            child: FilledButton.icon(
                              onPressed: streaming || waitingCamera
                                  ? () => setState(() {
                                      endStream();
                                      auto = false;
                                      guard(
                                        () => native.invokeMethod<void>(
                                          'cancelSpeech',
                                        ),
                                      );
                                      status = 'Translation off';
                                    })
                                  : recording
                                  ? () => guard(
                                      () => native.invokeMethod<void>('stop'),
                                    )
                                  : busy || paused
                                  ? null
                                  : () => guard(recognize),
                              icon: Icon(
                                recording
                                    ? Icons.stop
                                    : Icons.sign_language_outlined,
                              ),
                              label: Text(
                                streaming || waitingCamera
                                    ? 'Stop live'
                                    : sample && live
                                    ? 'Translate sample'
                                    : live && handsFree
                                    ? 'Start live'
                                    : recording
                                    ? 'Finish'
                                    : live
                                    ? (!preview
                                          ? 'Open camera'
                                          : !cameraReady
                                          ? 'Starting camera…'
                                          : 'Start signing')
                                    : 'Mock sign',
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          OutlinedButton.icon(
                            onPressed: paused
                                ? () {
                                    setState(() {
                                      paused = false;
                                      status = 'Ready';
                                    });
                                    if (teams) teamsClock.start();
                                    if (resumeStream) guard(startStream);
                                  }
                                : pause,
                            icon: Icon(paused ? Icons.play_arrow : Icons.pause),
                            label: Text(paused ? 'Resume' : 'Pause'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              )
            : null,
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 620),
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (!workspace) ...[
                      Icon(
                        Icons.sign_language_outlined,
                        size: 58,
                        color: colors.primary,
                        semanticLabel: 'Signing hands',
                      ),
                      const SizedBox(height: 18),
                      Text(
                        'Join a conversation',
                        style: theme.textTheme.headlineMedium?.copyWith(
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      const SizedBox(height: 8),
                      const Text(
                        'Review each phrase before sharing it with your Zoom meeting.',
                      ),
                      OutlinedButton.icon(
                        icon: const Icon(Icons.groups_outlined),
                        label: const Text('Microsoft Teams'),
                        onPressed: () => guard(teamsOptions),
                      ),
                      TextButton.icon(
                        onPressed: chooseServer,
                        icon: const Icon(Icons.dns_outlined),
                        label: Text(
                          serverUrl == cloudServer
                              ? (accessCode.isEmpty
                                    ? 'Cloud · Pairing needed'
                                    : 'SignIt Cloud · Paired')
                              : serverUrl == localServer
                              ? 'Server · USB'
                              : 'Server · ${Uri.parse(serverUrl).host}',
                        ),
                      ),
                      if (hasLast) ...[
                        const SizedBox(height: 16),
                        Row(
                          children: [
                            Expanded(
                              child: FilledButton.tonalIcon(
                                onPressed: () => guard(rejoin),
                                icon: const Icon(Icons.history),
                                label: const Text('Rejoin last meeting'),
                              ),
                            ),
                            IconButton(
                              tooltip: 'Forget last meeting',
                              onPressed: () => guard(forget),
                              icon: const Icon(Icons.delete_outline),
                            ),
                          ],
                        ),
                      ],
                      if (Platform.isAndroid)
                        Wrap(
                          spacing: 8,
                          children: [
                            if (hasLast)
                              TextButton.icon(
                                onPressed: transferring
                                    ? null
                                    : () => guard(() => transfer(true)),
                                icon: const Icon(Icons.save_alt),
                                label: const Text('Back up meeting'),
                              ),
                            TextButton.icon(
                              onPressed: transferring
                                  ? null
                                  : () => guard(() => transfer(false)),
                              icon: const Icon(Icons.restore),
                              label: const Text('Restore meeting'),
                            ),
                          ],
                        ),
                      if (transferring) const LinearProgressIndicator(),
                      const SizedBox(height: 24),
                      TextField(
                        controller: meeting,
                        autocorrect: false,
                        enableSuggestions: false,
                        decoration: const InputDecoration(
                          labelText: 'Zoom link or meeting ID',
                        ),
                      ),
                      const SizedBox(height: 14),
                      TextField(
                        controller: name,
                        decoration: const InputDecoration(
                          labelText: 'Your display name',
                        ),
                      ),
                      const SizedBox(height: 14),
                      TextField(
                        controller: pass,
                        obscureText: true,
                        decoration: const InputDecoration(
                          labelText: 'Passcode, if required',
                        ),
                      ),
                      const SizedBox(height: 12),
                      const Text(
                        'Enter the passcode separately for protected links. SignIt saves your last meeting ID, name and passcode encrypted on this phone. Use Forget to remove them.',
                      ),
                      ListTile(
                        title: Text(
                          sample ? 'Mock sign video' : 'Camera input',
                        ),
                        subtitle: Text(
                          live
                              ? 'Live IRIS 5 · uses credits'
                              : 'Mock transcription · no IRIS credits',
                        ),
                        trailing: const Icon(Icons.tune),
                        onTap: chooseInputs,
                      ),
                      if (live && !sample)
                        SwitchListTile(
                          value: handsFree,
                          onChanged: (v) => setState(() => handsFree = v),
                          title: const Text('Hands-free translation'),
                          subtitle: Text(
                            handsFree
                                ? 'Automatic start and stop · Pause anytime'
                                : 'Manual clips · Finish each turn',
                          ),
                        ),
                      if (!live)
                        CheckboxListTile(
                          value: fail,
                          onChanged: (v) => setState(() => fail = v!),
                          title: const Text('Simulate recognition error'),
                        ),
                      FilledButton(
                        onPressed: () => open(false),
                        child: const Text('Preview meeting'),
                      ),
                      TextButton(
                        onPressed: () => open(true),
                        child: const Text('Practice without joining'),
                      ),
                      const Text(
                        'Automated translations can be wrong. Use a qualified interpreter for high-stakes conversations.',
                      ),
                    ] else ...[
                      Text(
                        practice
                            ? (teams
                                  ? 'Teams demo · Offline lobby'
                                  : 'Private practice')
                            : connected
                            ? 'Zoom connected'
                            : state['waitingRoom'] == true
                            ? 'Waiting for the host to admit you'
                            : state['waitingHost'] == true
                            ? 'Waiting for the host to start'
                            : state['reconnecting'] == true
                            ? 'Reconnecting…'
                            : pending
                            ? 'Connecting…'
                            : 'Meeting preview',
                        style: theme.textTheme.headlineSmall,
                      ),
                      Text(
                        live
                            ? sample
                                  ? 'IRIS 5 · Sample upload'
                                  : (handsFree
                                        ? 'IRIS 5 · Hands-free'
                                        : 'IRIS 5 · turn-by-turn clips')
                            : 'MOCK · simulated translation',
                        style: TextStyle(
                          color: colors.primary,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      if (connected) ...[
                        const SizedBox(height: 12),
                        Text(
                          'Other participants · ${state["others"] ?? 0}',
                          style: theme.textTheme.titleMedium,
                        ),
                        FilledButton.icon(
                          onPressed: () => guard(toggleShare),
                          icon: Icon(
                            sharing ? Icons.videocam_off : Icons.videocam,
                          ),
                          label: Text(
                            pendingShare
                                ? 'Cancel camera start'
                                : sharing || state['cameraRequested'] == true
                                ? 'Stop sharing video'
                                : 'Share my camera',
                          ),
                        ),
                        Text(
                          state['video'] != true
                              ? 'Zoom external camera unavailable'
                              : sharing
                              ? (state['sendingVideo'] == true
                                    ? 'Camera frames sent to Zoom'
                                    : 'Zoom camera on · waiting for frames')
                              : state['cameraRequested'] == true
                              ? 'Video not active · check host permissions'
                              : 'Your Zoom camera is off',
                        ),
                        if ((state['cameras'] as List?)?.isNotEmpty == true)
                          MeetingGallery(cameras: state['cameras'] as List)
                        else
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 16),
                            child: Text(
                              (state['others'] ?? 0) == 0
                                  ? 'Waiting for others to join'
                                  : 'Other cameras are off',
                            ),
                          ),
                        Wrap(
                          spacing: 8,
                          children: [
                            OutlinedButton.icon(
                              onPressed: () => guard(toggleListening),
                              icon: Icon(
                                state['listening'] == true
                                    ? Icons.volume_up
                                    : Icons.volume_off,
                              ),
                              label: Text(
                                state['listening'] == true
                                    ? 'Mute incoming audio'
                                    : state['voip'] == true
                                    ? 'Resume listening'
                                    : 'Join audio',
                              ),
                            ),
                            if (state['switchOutput'] == true)
                              FilterChip(
                                label: const Text('Speaker'),
                                selected: state['speaker'] == true,
                                onSelected: (v) => guard(() async {
                                  await native.invokeMethod('speaker', v);
                                  await refresh();
                                }),
                              ),
                          ],
                        ),
                        IncomingChat(
                          messages: state['messages'] as List? ?? const [],
                          failed: state['chatReadError'] == true,
                        ),
                      ],
                      const SizedBox(height: 12),
                      if (sample) ...[
                        SizedBox(
                          height: large ? 300 : 195,
                          child: TickerMode(
                            enabled: !paused,
                            child: Image.asset(
                              'assets/hello.gif',
                              fit: BoxFit.contain,
                              semanticLabel: 'Mock video of Hello in ASL',
                            ),
                          ),
                        ),
                        const Text(
                          'Sample only · Hello1 by E5SUON · CC BY-SA 3.0 · Silent conversion · Wikimedia Commons',
                        ),
                      ],
                      if (preview || (!sample && !connected))
                        ClipRRect(
                          borderRadius: BorderRadius.circular(24),
                          child: ColoredBox(
                            color: colors.surfaceContainerHighest,
                            child: AspectRatio(
                              aspectRatio: large
                                  ? 0.83
                                  : connected
                                  ? 2.45
                                  : 1.55,
                              child: preview
                                  ? const AndroidView(viewType: 'signit/camera')
                                  : const Column(
                                      mainAxisAlignment:
                                          MainAxisAlignment.center,
                                      children: [
                                        Icon(
                                          Icons.videocam_off_outlined,
                                          size: 42,
                                        ),
                                        Text('Camera off'),
                                      ],
                                    ),
                            ),
                          ),
                        ),
                      Wrap(
                        spacing: 6,
                        children: [
                          if (!sample || preview)
                            TextButton.icon(
                              onPressed: busy ? null : () => guard(camera),
                              icon: const Icon(Icons.videocam_outlined),
                              label: Text(
                                preview ? 'Camera off' : 'Preview camera',
                              ),
                            ),
                          IconButton(
                            tooltip: 'Resize preview and text',
                            onPressed: () => setState(() => large = !large),
                            icon: Icon(
                              large
                                  ? Icons.close_fullscreen
                                  : Icons.open_in_full,
                            ),
                          ),
                        ],
                      ),
                      if (!practice && !connected && !pending) ...[
                        const Text(
                          'Join with video and speech off. Zoom receives your name and anything you share. Participants may record or save it. Only join with consent.',
                        ),
                        FilledButton(
                          onPressed: busy ? null : () => guard(join),
                          child: const Text('Agree and join Zoom'),
                        ),
                      ],
                      if (connected) ...[
                        Wrap(
                          spacing: 8,
                          children: [
                            OutlinedButton(
                              onPressed: state['audio'] == true
                                  ? () => guard(() => enableSpeech(!mic))
                                  : null,
                              child: Text(
                                mic ? 'Mute speech' : 'Enable speech',
                              ),
                            ),
                          ],
                        ),
                        Text(
                          chat
                              ? 'Chat audience · Everyone'
                              : 'Chat to everyone unavailable',
                        ),
                        if (live)
                          SwitchListTile(
                            value: auto,
                            onChanged: (v) => guard(() => setAutomatic(v)),
                            title: const Text('Auto-speak final translations'),
                            subtitle: const Text(
                              'Everyone will hear new final phrases without review.',
                            ),
                          ),
                      ],
                      if (streaming && timing.isNotEmpty) Text(timing),
                      if (streaming &&
                          status.isNotEmpty &&
                          !status.startsWith('Preview ready'))
                        Text(status),
                      if (interim.isNotEmpty)
                        Text(
                          'Private preview · $interim',
                          style: theme.textTheme.titleLarge,
                        ),
                      const SizedBox(height: 12),
                      TextField(
                        key: reviewKey,
                        controller: draft,
                        enabled: !busy && !paused,
                        minLines: 2,
                        maxLines: 5,
                        maxLength: 500,
                        style: TextStyle(fontSize: large ? 26 : 20),
                        onChanged: (_) => setState(() {}),
                        decoration: const InputDecoration(
                          labelText: 'Type or edit your phrase',
                          hintText: 'Your words appear here',
                        ),
                      ),
                      if (!practice) actions,
                      if (teams) ...[
                        const Text(
                          'Simulated Teams time and messages only. No delivery. Live IRIS still uses provider minutes.',
                        ),
                        OutlinedButton(
                          onPressed: ready
                              ? () => setState(() {
                                  meterTeams();
                                  wallet.add(messages: 1);
                                  advance();
                                  status = 'Simulated message · Nothing sent';
                                })
                              : null,
                          child: const Text('Simulate Teams chat'),
                        ),
                      ],
                      if (queue.isNotEmpty || draft.text.isNotEmpty)
                        TextButton(
                          onPressed: busy ? null : () => setState(advance),
                          child: Text(
                            queue.isEmpty
                                ? 'Discard phrase'
                                : 'Next phrase (${queue.length} waiting)',
                          ),
                        ),
                      if (draft.text.isNotEmpty)
                        TextButton.icon(
                          onPressed: busy || paused
                              ? null
                              : () {
                                  if (!sample && live && handsFree) {
                                    setState(draft.clear);
                                  }
                                  guard(recognize);
                                },
                          icon: const Icon(Icons.refresh),
                          label: const Text('Re-sign'),
                        ),
                    ],
                    if (status.isNotEmpty && !workspace)
                      Semantics(
                        liveRegion: true,
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          child: Text(
                            status,
                            style: theme.textTheme.titleMedium,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
