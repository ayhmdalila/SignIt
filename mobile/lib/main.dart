import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart' show kReleaseMode;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'recognition.dart';
import 'gallery.dart';
import 'sample_video.dart';

part 'stream.dart';
part 'usage.dart';
part 'settings.dart';
part 'call.dart';
part 'pages.dart';

const irisMode = String.fromEnvironment(
  'IRIS_MODE',
  defaultValue: kReleaseMode ? 'live' : 'mock',
);

void main() {
  if (irisMode != 'mock' && irisMode != 'live') {
    throw StateError('IRIS_MODE must be mock or live.');
  }
  runApp(const SignIt());
}

final themeMode = ValueNotifier(ThemeMode.system);
final textScale = ValueNotifier(1.0);

class SignIt extends StatelessWidget {
  const SignIt({super.key});
  ThemeData theme(Brightness b) {
    final dark = b == Brightness.dark;
    final scheme =
        ColorScheme.fromSeed(
          seedColor: const Color(0xff6042d6),
          brightness: b,
        ).copyWith(
          primary: Color(dark ? 0xffc7baff : 0xff5836ca),
          onPrimary: Color(dark ? 0xff201445 : 0xffffffff),
          surface: Color(dark ? 0xff141419 : 0xfffdfdff),
          onSurface: Color(dark ? 0xfff5f4fa : 0xff19181f),
          surfaceContainerLow: Color(dark ? 0xff202026 : 0xfff2f2f7),
        );
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(16),
    );
    final border = OutlineInputBorder(
      borderRadius: BorderRadius.circular(16),
      borderSide: BorderSide(color: scheme.outlineVariant),
    );
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: scheme.surface,
      appBarTheme: AppBarTheme(
        backgroundColor: scheme.surface,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: scheme.onSurface,
          fontWeight: FontWeight.w600,
          fontSize: 22,
          letterSpacing: -.6,
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: scheme.surfaceContainerLow,
        border: border,
        enabledBorder: border,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 18,
          vertical: 18,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(52, 54),
          shape: shape,
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 17),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(48, 50),
          shape: shape,
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: const Size(48, 48),
          textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([themeMode, textScale]),
    builder: (_, child) => MaterialApp(
      title: 'SignIt',
      debugShowCheckedModeBanner: false,
      themeMode: themeMode.value,
      theme: theme(Brightness.light),
      darkTheme: theme(Brightness.dark),
      builder: (ctx, child) {
        final m = MediaQuery.of(ctx);
        return MediaQuery(
          data: m.copyWith(
            textScaler: TextScaler.linear(
              m.textScaler.scale(16) / 16 * textScale.value,
            ),
          ),
          child: child!,
        );
      },
      home: const Relay(),
    ),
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
  bool longSample = false;
  final revision = ValueNotifier<int>(0);
  final cameraKey = GlobalKey();
  bool expandedGallery = false;
  bool debugMode = false,
      videoOutput = true,
      speechOutput = true,
      chatOutput = true;
  int rotation = 0;
  static const defaultLive = irisMode == 'live';
  void resetDebug() {
    live = defaultLive;
    sample = !live;
    fail = false;
    handsFree = videoOutput = speechOutput = chatOutput = true;
    longSample = false;
  }

  Future<void> saveSettings() async {
    if (!Platform.isAndroid) return;
    await native.invokeMethod(
      'savePreferences',
      jsonEncode({
        'theme': themeMode.value.name,
        'scale': textScale.value,
        'rotation': rotation,
        'debug': debugMode,
        'live': live,
        'sample': sample,
        'long': longSample,
        'handsFree': handsFree,
        'video': videoOutput,
        'speech': speechOutput,
        'chat': chatOutput,
        'large': large,
        'fail': fail,
      }),
    );
  }

  Future<void> loadSettings() async {
    final raw = await native.invokeMethod<String>('loadPreferences');
    if (raw == null || !mounted || workspace) return;
    final p = jsonDecode(raw) as Map;
    themeMode.value = ThemeMode.values.byName(p['theme']);
    textScale.value = (p['scale'] as num).toDouble();
    setState(() {
      rotation = p['rotation'];
      large = p['large'] == true;
      debugMode = p['debug'] == true;
      if (debugMode) {
        live = p['live'];
        sample = p['sample'];
        longSample = p['long'];
        handsFree = p['handsFree'];
        videoOutput = p['video'];
        speechOutput = p['speech'];
        chatOutput = p['chat'];
        fail = p['fail'] == true;
      }
    });
  }

  @override
  void setState(VoidCallback fn) {
    super.setState(fn);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) revision.value++;
    });
  }

  void reviewFinal() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && connected && !paused && !auto && draft.text.isNotEmpty) {
        showReview();
      }
    });
  }

  bool live = defaultLive;
  bool sample = !defaultLive;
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
    pass.text = details["pass"] ?? '';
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
  bool get mic => speechOutput && connected && state['mic'] == true;
  bool get chat => chatOutput && connected && state['chat'] == true;
  bool get sharing => connected && state['camera'] == true;
  bool get ready => !busy && !paused && draft.text.trim().isNotEmpty;
  @override
  void initState() {
    super.initState();
    if (Platform.isAndroid) guard(loadSettings);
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
    revision.dispose();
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
    if (!videoOutput || !preview || !cameraReady || !connected) return;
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
    if (!videoOutput) {
      message('Video output is off in Debug.');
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
    final session = sessionId;
    if (await permission('camera') &&
        mounted &&
        workspace &&
        session == sessionId) {
      await native.invokeMethod('rotateCamera', rotation);
      if (mounted && workspace && session == sessionId) {
        setState(() => preview = true);
      }
    }
  }

  void open(bool local) {
    if (!local && parseZoomMeeting(meeting.text) == null) {
      message('Enter a valid Zoom meeting ID or link.');
      return;
    }
    setState(() {
      if (local && !debugMode && !teams) {
        sample = true;
        live = false;
        longSample = Platform.isAndroid;
      }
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
    final meetingDetails = parseZoomMeeting(meeting.text);
    if (meetingDetails == null) {
      message('Enter a valid Zoom meeting ID or link.');
      return;
    }
    final id = meetingDetails.id;
    final displayName = name.text.trim().isEmpty ? 'Guest' : name.text.trim();
    final passcode = meetingDetails.passcodeWithOverride(pass.text);
    setState(() {
      busy = true;
      status = 'Requesting Zoom authorization…';
    });
    final turn = ++generation;
    try {
      final jwt = await request('zoom', utf8.encode(id), 'jwt');
      if (!mounted || generation != turn) return;
      message('Connecting to Zoom…');
      joiningDetails = {'id': id, 'pass': passcode, 'name': displayName};
      await native.invokeMethod('join', {
        'id': id,
        'jwt': jwt,
        'pass': passcode,
        'name': displayName,
      });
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
            'Send the silent ${longSample ? "45-second ASL" : "2-second Hello"} sample to Sign-Speak for one paid recognition request? Media and results may remain there for 30 days.',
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
        final data = await rootBundle.load(
          longSample ? 'assets/alphabet.mp4' : 'assets/hello.mp4',
        );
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
          : Mock(fail: fail, sample: sample, extended: sample && longSample);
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
        reviewFinal();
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
    if ((voice && !speechOutput) || (post && !chatOutput)) {
      message('Output disabled in Debug.');
      return;
    }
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
    expandedGallery = false;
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
      if (!debugMode) resetDebug();
      draft.clear();
      pass.clear();
      meeting.clear();
      interim = status = '';
    });
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !workspace,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop) guard(leave);
    },
    child: connected
        ? callPage(context)
        : !workspace
        ? homePage()
        : practice
        ? practicePage()
        : previewPage(),
  );
}
