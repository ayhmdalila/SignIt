part of 'main.dart';

extension _Pages on _RelayState {
  Widget frame(Widget child) => SafeArea(
    child: Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 580),
        child: child,
      ),
    ),
  );
  Widget homePage() {
    final theme = Theme.of(context), c = theme.colorScheme;
    return Scaffold(
      appBar: AppBar(
        actions: [
          if (debugMode)
            TextButton(
              onPressed: () => guard(showSettings),
              child: Text(live ? 'Debug · Live' : 'Debug · Mock'),
            ),
          IconButton(
            tooltip: 'Settings',
            onPressed: () => guard(showSettings),
            icon: const Icon(Icons.settings_outlined),
          ),
          const SizedBox(width: 12),
        ],
      ),
      body: frame(
        SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(26, 12, 26, 40),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'SignIt',
                style: theme.textTheme.displayLarge?.copyWith(
                  fontWeight: FontWeight.w700,
                  letterSpacing: -3,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                'Join a Zoom meeting',
                style: theme.textTheme.titleMedium?.copyWith(
                  color: c.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 40),
              TextField(
                controller: meeting,
                autocorrect: false,
                textInputAction: TextInputAction.done,
                onSubmitted: (_) => beginPreview(),
                decoration: const InputDecoration(
                  prefixIcon: Icon(Icons.link),
                  hintText: 'Meeting link or ID',
                ),
              ),
              const SizedBox(height: 16),
              FilledButton(onPressed: beginPreview, child: const Text('Join')),
              if (status.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Semantics(liveRegion: true, child: Text(status)),
                ),
              const SizedBox(height: 20),
              Wrap(
                alignment: WrapAlignment.spaceEvenly,
                children: [
                  TextButton(
                    onPressed: hasLast ? () => guard(rejoin) : null,
                    child: const Text('Rejoin'),
                  ),
                  TextButton(
                    onPressed: () => open(true),
                    child: const Text('Practice'),
                  ),
                ],
              ),
              const SizedBox(height: 28),
              Center(
                child: TextButton.icon(
                  style: TextButton.styleFrom(
                    foregroundColor: c.onSurfaceVariant,
                  ),
                  onPressed: () => guard(teamsOptions),
                  icon: const Icon(Icons.open_in_new, size: 17),
                  label: const Text('Teams · External or demo'),
                ),
              ),
              if (debugMode)
                Center(
                  child: Text(
                    serverUrl == cloudServer
                        ? (accessCode.isEmpty
                              ? 'Pairing needed'
                              : 'SignIt Cloud · Paired')
                        : serverUrl == localServer
                        ? 'USB'
                        : 'Custom HTTPS',
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  void beginPreview() {
    if (meetingNumber(meeting.text) == null) {
      message('Enter a Zoom link or a 9–11 digit meeting ID.');
      return;
    }
    if (name.text.trim().isEmpty) name.text = 'Guest';
    FocusScope.of(context).unfocus();
    open(false);
  }

  Widget cameraSurface() =>
      AndroidView(key: cameraKey, viewType: 'signit/camera');
  Future<void> rotate(int delta) async {
    final value = (rotation + delta) % 360;
    if (Platform.isAndroid) {
      await _RelayState.native.invokeMethod('rotateCamera', value);
    }
    update(() => rotation = value);
    await saveSettings();
  }

  Widget rotationControls() => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      for (final d in [-90, 90])
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 5),
          child: IconButton.filledTonal(
            tooltip: d < 0 ? 'Rotate left 90°' : 'Rotate right 90°',
            onPressed: recording ? null : () => guard(() => rotate(d)),
            style: IconButton.styleFrom(
              minimumSize: const Size(48, 48),
              backgroundColor: Colors.white,
              foregroundColor: Colors.black,
            ),
            icon: Icon(d < 0 ? Icons.rotate_left : Icons.rotate_right),
          ),
        ),
    ],
  );
  Widget previewSurface() => ClipRRect(
    borderRadius: BorderRadius.circular(24),
    child: ColoredBox(
      color: const Color(0xff17171c),
      child: AspectRatio(
        aspectRatio: large ? 0.83 : 1.24,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (preview)
              cameraSurface()
            else
              Center(
                child: OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: Colors.white,
                  ),
                  onPressed: () => guard(camera),
                  icon: const Icon(Icons.videocam_outlined),
                  label: const Text('Preview camera'),
                ),
              ),
            if (preview) ...[
              Positioned(
                top: 8,
                right: 8,
                child: IconButton.filledTonal(
                  tooltip: 'Camera off',
                  onPressed: () => guard(camera),
                  icon: const Icon(Icons.videocam_off_outlined),
                ),
              ),
              Positioned(
                bottom: 10,
                left: 0,
                right: 0,
                child: Center(child: rotationControls()),
              ),
            ],
          ],
        ),
      ),
    ),
  );
  AppBar pageBar(String title) => AppBar(
    leading: IconButton(
      tooltip: 'Back',
      onPressed: () => guard(leave),
      icon: const Icon(Icons.arrow_back),
    ),
    title: Text(title),
  );
  Widget previewPage() {
    final pending = state['joining'] == true;
    final linkHasPasscode =
        parseZoomMeeting(meeting.text)?.linkPasscode.isNotEmpty == true;
    final info = state['waitingRoom'] == true
        ? 'Waiting for the host to admit you'
        : state['waitingHost'] == true
        ? 'Waiting for the host to start'
        : state['reconnecting'] == true
        ? 'Reconnecting to Zoom…'
        : status;
    return Scaffold(
      appBar: pageBar('Preview'),
      body: frame(
        ListView(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
          children: [
            previewSurface(),
            const SizedBox(height: 16),
            if (!pending) ...[
              TextField(
                controller: name,
                decoration: const InputDecoration(
                  labelText: 'Your name (optional)',
                  hintText: 'Guest',
                ),
                textInputAction: TextInputAction.next,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: pass,
                obscureText: true,
                autocorrect: false,
                enableSuggestions: false,
                decoration: InputDecoration(
                  labelText: 'Passcode, if required',
                  helperText: linkHasPasscode
                      ? 'The link includes a passcode. Enter one here to override it.'
                      : null,
                ),
              ),
              const SizedBox(height: 14),
              const Text(
                'Your camera is private. Join muted with sharing and translation off. Zoom receives your name. Others may record what you share.',
              ),
              const SizedBox(height: 10),
              const Text(
                'SignIt saves the last meeting encrypted on this phone. Manage it in Settings.',
              ),
            ],
            if (info.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: Semantics(liveRegion: true, child: Text(info)),
              ),
            const SizedBox(height: 18),
            if (pending)
              OutlinedButton(
                onPressed: () => guard(leave),
                child: const Text('Cancel join'),
              )
            else
              FilledButton(
                onPressed: busy ? null : () => guard(join),
                child: Text(busy ? 'Connecting…' : 'Agree and join Zoom'),
              ),
          ],
        ),
      ),
    );
  }

  Widget sampleSurface() => longSample && Platform.isAndroid
      ? SampleVideo(paused: paused)
      : Column(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(18),
              child: AspectRatio(
                aspectRatio: 4 / 3,
                child: TickerMode(
                  enabled: !paused,
                  child: Image.asset(
                    'assets/hello.gif',
                    fit: BoxFit.contain,
                    semanticLabel: 'Hello in ASL',
                  ),
                ),
              ),
            ),
            const SizedBox(height: 6),
            Text(
              'Hello1 · E5SUON · CC BY-SA 3.0 · Wikimedia Commons',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ],
        );
  Widget practicePage() => Scaffold(
    appBar: pageBar(teams ? 'Teams demo' : 'Practice'),
    bottomNavigationBar: translationBar(),
    body: frame(
      SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 30),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              live
                  ? 'Live IRIS · Uses credits'
                  : 'Mock transcription · No IRIS credits',
              style: Theme.of(context).textTheme.labelLarge,
            ),
            const SizedBox(height: 12),
            if (sample) ...[
              sampleSurface(),
              const SizedBox(height: 16),
              Center(
                child: SegmentedButton<bool>(
                  segments: const [
                    ButtonSegment(value: false, label: Text('Hello · 2s')),
                    ButtonSegment(value: true, label: Text('ASL · 45s')),
                  ],
                  selected: {longSample},
                  onSelectionChanged: busy
                      ? null
                      : (v) => update(() {
                          longSample = v.first;
                          interim = status = '';
                          draft.clear();
                        }),
                ),
              ),
              if (!debugMode && !teams)
                TextButton.icon(
                  onPressed: () => update(() {
                    sample = false;
                    live = _RelayState.defaultLive;
                    draft.clear();
                    status = '';
                  }),
                  icon: const Icon(Icons.videocam_outlined),
                  label: const Text('Use my camera'),
                ),
            ] else
              previewSurface(),
            if (teams)
              const Text(
                'Simulated Teams time and messages. Nothing is delivered.',
              ),
            if (interim.isNotEmpty)
              Text(
                'Private preview · $interim',
                style: Theme.of(context).textTheme.titleLarge,
              ),
            const SizedBox(height: 16),
            TextField(
              key: reviewKey,
              controller: draft,
              enabled: !busy && !paused,
              minLines: 2,
              maxLines: 5,
              maxLength: 500,
              style: TextStyle(fontSize: large ? 26 : 20),
              onChanged: (_) => update(() {}),
              decoration: const InputDecoration(
                labelText: 'Type or edit your phrase',
              ),
            ),
            if (teams)
              OutlinedButton(
                onPressed: ready
                    ? () => update(() {
                        meterTeams();
                        wallet.add(messages: 1);
                        advance();
                        status = 'Simulated message · Nothing sent';
                      })
                    : null,
                child: const Text('Simulate Teams chat'),
              ),
            if (draft.text.isNotEmpty || queue.isNotEmpty)
              TextButton(
                onPressed: busy ? null : () => update(advance),
                child: Text(
                  queue.isEmpty
                      ? 'Discard phrase'
                      : 'Next phrase (${queue.length} waiting)',
                ),
              ),
            if (debugMode && timing.isNotEmpty) Text(timing),
            const Text(
              'Automatic translations can be wrong. Use a qualified interpreter for high-stakes conversations.',
            ),
          ],
        ),
      ),
    ),
  );
  Widget translationBar() {
    final active = streaming || waitingCamera;
    final hint = paused
        ? status
        : streaming
        ? (interim.isNotEmpty ? 'Private · $interim' : streamLabel)
        : recording
        ? 'Recording · Finish to translate'
        : status.startsWith('Preview ready') || status == 'Connected'
        ? ''
        : status;
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (hint.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    hint,
                    textAlign: TextAlign.center,
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: connected ? Colors.white : null,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ),
            Row(
              children: [
                if (!paused)
                  Expanded(
                    child: FilledButton(
                      onPressed: active
                          ? () => update(() {
                              endStream();
                              auto = false;
                              guard(
                                () => _RelayState.native.invokeMethod<void>(
                                  'cancelSpeech',
                                ),
                              );
                              status = 'Translation off';
                            })
                          : recording
                          ? () => guard(
                              () =>
                                  _RelayState.native.invokeMethod<void>('stop'),
                            )
                          : busy
                          ? null
                          : () => guard(recognize),
                      child: Text(
                        active
                            ? 'Stop live'
                            : recording
                            ? 'Finish'
                            : !live
                            ? 'Mock sign'
                            : sample
                            ? 'Translate sample'
                            : handsFree
                            ? 'Start live'
                            : !preview
                            ? 'Open camera'
                            : 'Start signing',
                      ),
                    ),
                  ),
                if (!paused) const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    style: connected
                        ? OutlinedButton.styleFrom(
                            foregroundColor: Colors.white,
                            side: const BorderSide(color: Colors.white54),
                          )
                        : null,
                    onPressed: paused
                        ? () {
                            update(() {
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
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
