part of 'main.dart';

class _CallSheets {
  static final reviews = <_RelayState>{};
  static final chats = <_RelayState>{};

  static ThemeData sheetTheme(BuildContext context) {
    final brightness = Theme.of(context).brightness;
    return ThemeData(
      brightness: brightness,
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(
        seedColor: const Color(0xff6750d8),
        brightness: brightness,
      ),
      inputDecorationTheme: const InputDecorationTheme(
        border: OutlineInputBorder(
          borderRadius: BorderRadius.all(Radius.circular(16)),
        ),
      ),
    );
  }
}

class _CallChatComposer extends StatefulWidget {
  const _CallChatComposer({required this.enabled, required this.onSend});
  final bool enabled;
  final Future<bool> Function(String) onSend;

  @override
  State<_CallChatComposer> createState() => _CallChatComposerState();
}

class _CallChatComposerState extends State<_CallChatComposer> {
  final compose = TextEditingController();
  bool sending = false;

  @override
  void dispose() {
    compose.dispose();
    super.dispose();
  }

  Future<void> send() async {
    final text = compose.text.trim();
    if (text.isEmpty || sending || !widget.enabled) return;
    setState(() => sending = true);
    try {
      if (await widget.onSend(text) && mounted) compose.clear();
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      TextField(
        controller: compose,
        enabled: widget.enabled && !sending,
        maxLength: 500,
        minLines: 1,
        maxLines: 4,
        onChanged: (_) => setState(() {}),
        decoration: const InputDecoration(hintText: 'Type a message'),
      ),
      FilledButton.icon(
        onPressed: widget.enabled && !sending && compose.text.trim().isNotEmpty
            ? send
            : null,
        icon: const Icon(Icons.send_outlined),
        label: const Text('Send'),
      ),
    ],
  );
}

extension _RelayCall on _RelayState {
  Widget _sheetFrame(BuildContext context, String title, Widget child) {
    final colors = Theme.of(context).colorScheme;
    return SafeArea(
      top: false,
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          10,
          20,
          20 + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 36,
                  height: 4,
                  decoration: BoxDecoration(
                    color: colors.outlineVariant,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Text(
                title,
                style: Theme.of(context).textTheme.headlineSmall
                    ?.copyWith(fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 16),
              child,
            ],
          ),
        ),
      ),
    );
  }

  void showReview() {
    if (!mounted || !connected || !_CallSheets.reviews.add(this)) return;
    _openReview();
  }

  Future<void> _openReview() async {
    try {
      await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        backgroundColor: Colors.transparent,
        builder: (sheetContext) => Theme(
          data: _CallSheets.sheetTheme(context),
          child: Builder(
            builder: (themedContext) => Material(
              color: Theme.of(themedContext).colorScheme.surface,
              borderRadius: const BorderRadius.vertical(
                top: Radius.circular(28),
              ),
              clipBehavior: Clip.antiAlias,
              child: ValueListenableBuilder<int>(
                valueListenable: revision,
                builder: (context, _, _) {
                  Future<void> send(bool voice, bool post) async {
                    await guard(() => deliver(voice, post));
                    if (themedContext.mounted && draft.text.isEmpty && !busy) {
                      Navigator.of(themedContext).pop();
                    }
                  }

                  return _sheetFrame(
                    context,
                    'Review phrase',
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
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
                            labelText: 'Your phrase',
                            hintText: 'Type or edit your words',
                          ),
                        ),
                        if (interim.isNotEmpty)
                          Text('Private preview · $interim'),
                        if (status.isNotEmpty && status != 'Review your phrase')
                          Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: Text(status),
                          ),
                        Wrap(
                          spacing: 8,
                          children: [
                            TextButton.icon(
                              onPressed: busy || paused
                                  ? null
                                  : () {
                                      if (!sample && live && handsFree) {
                                        update(draft.clear);
                                      }
                                      guard(recognize);
                                    },
                              icon: const Icon(Icons.refresh),
                              label: const Text('Re-sign'),
                            ),
                            if (queue.isNotEmpty || draft.text.isNotEmpty)
                              TextButton(
                                onPressed: busy ? null : () => update(advance),
                                child: Text(
                                  queue.isEmpty
                                      ? 'Discard'
                                      : 'Next (${queue.length})',
                                ),
                              ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'Output',
                          style: Theme.of(context).textTheme.labelLarge,
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            OutlinedButton.icon(
                              onPressed: ready && mic
                                  ? () => send(true, false)
                                  : null,
                              icon: const Icon(Icons.volume_up_outlined),
                              label: const Text('Speak'),
                            ),
                            OutlinedButton.icon(
                              onPressed: ready && chat
                                  ? () => send(false, true)
                                  : null,
                              icon: const Icon(Icons.chat_bubble_outline),
                              label: const Text('Chat'),
                            ),
                            FilledButton.icon(
                              onPressed: ready && mic && chat
                                  ? () => send(true, true)
                                  : null,
                              icon: const Icon(Icons.send_outlined),
                              label: const Text('Both'),
                            ),
                          ],
                        ),
                        if (state['audio'] == true && speechOutput)
                          SwitchListTile(
                            contentPadding: EdgeInsets.zero,
                            title: const Text('Enable meeting speech'),
                            subtitle: const Text(
                              'Everyone can hear spoken phrases',
                            ),
                            value: mic,
                            onChanged: paused
                                ? null
                                : (v) => guard(() => enableSpeech(v)),
                          ),
                        if (live && speechOutput)
                          SwitchListTile(
                            contentPadding: EdgeInsets.zero,
                            title: const Text('Auto-speak'),
                            subtitle: const Text(
                              'Speak final phrases without review',
                            ),
                            value: auto,
                            onChanged: paused
                                ? null
                                : (v) => guard(() => setAutomatic(v)),
                          ),
                      ],
                    ),
                  );
                },
              ),
            ),
          ),
        ),
      );
    } finally {
      _CallSheets.reviews.remove(this);
    }
  }

  void showMeetingChat() {
    if (!mounted || !connected || !_CallSheets.chats.add(this)) return;
    _openMeetingChat();
  }

  Future<void> _openMeetingChat() async {
    try {
      await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        backgroundColor: Colors.transparent,
        builder: (sheetContext) => Theme(
          data: _CallSheets.sheetTheme(context),
          child: Builder(
            builder: (themedContext) => Material(
              color: Theme.of(themedContext).colorScheme.surface,
              borderRadius: const BorderRadius.vertical(
                top: Radius.circular(28),
              ),
              clipBehavior: Clip.antiAlias,
              child: ValueListenableBuilder<int>(
                valueListenable: revision,
                builder: (context, _, _) {
                  final messages = state['messages'] as List? ?? const [];
                  return _sheetFrame(
                    context,
                    'Meeting chat',
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (state['chatReadError'] == true)
                          const Text('Unable to read Zoom chat')
                        else if (messages.isEmpty)
                          const Text('No messages yet')
                        else
                          for (final msg in messages)
                            if (msg['audience'] == 'Everyone')
                              Padding(
                                padding: const EdgeInsets.symmetric(
                                  vertical: 10,
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      '${msg['sender']}',
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleSmall,
                                    ),
                                    const SizedBox(height: 4),
                                    Text('${msg['text']}'),
                                  ],
                                ),
                              )
                            else
                              ExpansionTile(
                                tilePadding: EdgeInsets.zero,
                                leading: const Icon(Icons.lock_outline),
                                title: const Text('Private message'),
                                children: [
                                  Text('${msg['sender']} · ${msg['text']}'),
                                ],
                              ),
                        if (chatOutput && chat) ...[
                          const Divider(height: 28),
                          const Text('To everyone'),
                          const SizedBox(height: 8),
                          _CallChatComposer(
                            enabled: !paused && !busy,
                            onSend: (text) async {
                              if (!await confirm('Send to everyone?', text)) {
                                return false;
                              }
                              if (!mounted || !connected || !chat || paused) {
                                return false;
                              }
                              var sent = false;
                              await guard(() async {
                                await _RelayState.native.invokeMethod('chat', {
                                  'text': text,
                                });
                                sent = true;
                                await refresh();
                                message('Chat submitted to Zoom');
                              });
                              return sent;
                            },
                          ),
                        ] else
                          const Padding(
                            padding: EdgeInsets.only(top: 16),
                            child: Text(
                              'Sending to chat is unavailable. You can still read meeting messages.',
                            ),
                          ),
                      ],
                    ),
                  );
                },
              ),
            ),
          ),
        ),
      );
    } finally {
      _CallSheets.chats.remove(this);
    }
  }

  Widget callPage(BuildContext context) {
    const background = Color(0xff101014);
    const panel = Color(0xff28282f);
    const accent = Color(0xffad9cff);
    final dark = ThemeData(
      brightness: Brightness.dark,
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(
        seedColor: const Color(0xff6750d8),
        brightness: Brightness.dark,
      ),
      scaffoldBackgroundColor: background,
    );
    Widget control(IconData icon, String label, VoidCallback? action) {
      return Semantics(
        button: true,
        child: Tooltip(
          message: label,
          child: InkWell(
            onTap: action,
            borderRadius: BorderRadius.circular(18),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 48,
                    height: 48,
                    decoration: const BoxDecoration(
                      color: panel,
                      shape: BoxShape.circle,
                    ),
                    child: Icon(
                      icon,
                      color: action == null ? Colors.white38 : Colors.white,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    label,
                    style: const TextStyle(fontSize: 11, color: Colors.white70),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    final cameras = state['cameras'] as List? ?? const [];
    final participants = state['participants'] as List? ?? const [];
    final galleryExpanded = !preview && !sample
        ? !expandedGallery
        : expandedGallery;
    final shareStatus = pendingShare
        ? 'Camera starting · sharing pending'
        : sharing
        ? (state['sendingVideo'] == true
              ? 'Sharing · frames sent to Zoom'
              : 'Sharing · waiting for frames')
        : state['cameraRequested'] == true
        ? 'Video requested · check host permissions'
        : 'Your Zoom video is off';
    return Theme(
      data: dark,
      child: Scaffold(
        backgroundColor: background,
        body: SafeArea(
          bottom: false,
          child: LayoutBuilder(
            builder: (context, bounds) {
              final height = (bounds.maxHeight - (cameras.isEmpty ? 300 : 425))
                  .clamp(180.0, 620.0)
                  .toDouble();
              return SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.circle, size: 10, color: accent),
                        const SizedBox(width: 8),
                        const Expanded(
                          child: Text(
                            'Zoom connected',
                            style: TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w700,
                              fontSize: 17,
                            ),
                          ),
                        ),
                        IconButton(
                          tooltip: 'Leave meeting',
                          style: IconButton.styleFrom(
                            backgroundColor: const Color(0xffcf394b),
                            foregroundColor: Colors.white,
                          ),
                          onPressed: () => guard(leave),
                          icon: const Icon(Icons.call_end),
                        ),
                      ],
                    ),
                    if (!live)
                      const Padding(
                        padding: EdgeInsets.only(top: 4),
                        child: Text(
                          'Mock translation',
                          style: TextStyle(
                            color: accent,
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    if (cameras.isNotEmpty) ...[
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              'Participants · ${state['others'] ?? 0}',
                              style: const TextStyle(
                                color: Colors.white70,
                                fontSize: 13,
                              ),
                            ),
                          ),
                          TextButton(
                            onPressed: () => update(
                              () => expandedGallery = !expandedGallery,
                            ),
                            child: Text(
                              galleryExpanded
                                  ? 'Compact view'
                                  : 'Expand gallery',
                            ),
                          ),
                        ],
                      ),
                      MeetingGallery(
                        cameras: cameras,
                        compact: !galleryExpanded,
                      ),
                      const SizedBox(height: 8),
                    ] else
                      Text(
                        (state['others'] ?? 0) == 0
                            ? 'Waiting for other participants'
                            : 'Other cameras are off',
                        style: const TextStyle(
                          color: Colors.white60,
                          fontSize: 13,
                        ),
                      ),
                    if (participants.isNotEmpty)
                      ExpansionTile(
                        tilePadding: EdgeInsets.zero,
                        title: Text(
                          'People in meeting · ${participants.length}',
                          style: const TextStyle(color: Colors.white70),
                        ),
                        children: [
                          for (final person in participants)
                            ListTile(
                              dense: true,
                              title: Text(
                                person['name'] as String? ?? 'Participant',
                                style: const TextStyle(color: Colors.white),
                              ),
                              trailing: Text(
                                person['video'] == true
                                    ? 'Camera on'
                                    : 'Camera off',
                                style: const TextStyle(color: Colors.white60),
                              ),
                            ),
                        ],
                      ),
                    if (preview || sample) ...[
                      const SizedBox(height: 8),
                      Text(
                        preview ? 'You · Camera preview' : 'Sample signer',
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 13,
                        ),
                      ),
                      const SizedBox(height: 4),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(20),
                        child: SizedBox(
                          height: height,
                          child: Stack(
                            fit: StackFit.expand,
                            children: [
                              if (preview)
                                cameraSurface()
                              else
                                ColoredBox(
                                  color: panel,
                                  child: SingleChildScrollView(
                                    child: sampleSurface(),
                                  ),
                                ),
                              if (interim.isNotEmpty || draft.text.isNotEmpty)
                                Align(
                                  alignment: Alignment.bottomCenter,
                                  child: Material(
                                    color: const Color(0xd9111115),
                                    child: InkWell(
                                      onTap: draft.text.isNotEmpty
                                          ? showReview
                                          : null,
                                      child: Padding(
                                        padding: const EdgeInsets.all(12),
                                        child: Semantics(
                                          liveRegion: true,
                                          child: Text(
                                            interim.isNotEmpty
                                                ? 'Private · $interim'
                                                : draft.text,
                                            textAlign: TextAlign.center,
                                            maxLines: 3,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                              color: Colors.white,
                                              fontSize: large ? 25 : 19,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ),
                      if (preview)
                        Padding(
                          padding: const EdgeInsets.only(top: 6),
                          child: Center(child: rotationControls()),
                        ),
                    ],
                    const SizedBox(height: 8),
                    Wrap(
                      alignment: WrapAlignment.spaceEvenly,
                      spacing: 4,
                      runSpacing: 4,
                      children: [
                        control(
                          sharing || pendingShare
                              ? Icons.videocam_off_outlined
                              : Icons.videocam_outlined,
                          pendingShare
                              ? 'Cancel start'
                              : sharing
                              ? 'Stop sharing'
                              : 'Share video',
                          videoOutput || sharing || pendingShare
                              ? () => guard(toggleShare)
                              : null,
                        ),
                        control(Icons.edit_note, 'Review', showReview),
                        control(
                          Icons.chat_bubble_outline,
                          'Chat',
                          showMeetingChat,
                        ),
                      ],
                    ),
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        state['video'] != true
                            ? 'Zoom external camera unavailable'
                            : shareStatus,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 13,
                        ),
                      ),
                    ),
                    Wrap(
                      alignment: WrapAlignment.center,
                      spacing: 4,
                      children: [
                        TextButton.icon(
                          onPressed: busy ? null : () => guard(camera),
                          icon: Icon(
                            preview
                                ? Icons.camera_alt_outlined
                                : Icons.add_a_photo_outlined,
                          ),
                          label: Text(
                            preview ? 'Close preview' : 'Camera preview',
                          ),
                        ),
                        TextButton.icon(
                          onPressed: () => guard(toggleListening),
                          icon: Icon(
                            state['listening'] == true
                                ? Icons.volume_up_outlined
                                : Icons.volume_off_outlined,
                          ),
                          label: Text(
                            state['listening'] == true
                                ? 'Mute audio'
                                : state['voip'] == true
                                ? 'Listen'
                                : 'Join audio',
                          ),
                        ),
                        if (state['switchOutput'] == true)
                          TextButton.icon(
                            onPressed: () => guard(() async {
                              await _RelayState.native.invokeMethod(
                                'speaker',
                                state['speaker'] != true,
                              );
                              await refresh();
                            }),
                            icon: const Icon(Icons.speaker_outlined),
                            label: Text(
                              state['speaker'] == true
                                  ? 'Speaker on'
                                  : 'Speaker off',
                            ),
                          ),
                      ],
                    ),
                  ],
                ),
              );
            },
          ),
        ),
        bottomNavigationBar: translationBar(),
      ),
    );
  }
}
