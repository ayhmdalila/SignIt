part of 'main.dart';

extension _Streaming on _RelayState {
  Future<void> startStream() async {
    if (streaming || paused || !live || !workspace) return;
    if (!streamConsent) {
      final consent = await confirm(
        'Turn on hands-free translation?',
        'While active, your camera streams directly to Sign-Speak, even between phrases. No microphone audio is sent to IRIS. Automatic detection costs connected time plus recognition usage. Pause disconnects IRIS. Only continue with permission.',
      );
      if (!consent || !mounted || !workspace || paused) return;
      streamConsent = true;
    }
    if (!preview) {
      await camera();
      if (!preview || !mounted || !workspace || paused) return;
    }
    if (!cameraReady) {
      waitingCamera = true;
      message('Starting camera…');
      return;
    }
    waitingCamera = false;
    final id = ++streamId;
    received.clear();
    stops.clear();
    counted = 0;
    timing = '';
    detectedAt = null;
    connectClock
      ..reset()
      ..start();
    streamClock.reset();
    update(() {
      streaming = true;
      streamLabel = 'Connecting to IRIS…';
      status = '';
    });
    try {
      final response = await providerRequest(
        'realtime',
        const [],
        'clientSecret',
      );
      if (!mounted || id != streamId || !streaming) return;
      await _RelayState.native.invokeMethod('stream', {
        'turn': id,
        'token': response['clientSecret'],
        'ice': response['iceServers'],
      });
    } catch (_) {
      if (id == streamId) endStream();
      rethrow;
    }
  }

  void endStream() {
    waitingCamera = false;
    connectClock.stop();
    streamId++;
    if (streaming) {
      streamClock.stop();
      wallet.add(detection: streamClock.elapsedMilliseconds / 1000);
      streamClock.reset();
      unawaited(
        guard(() => _RelayState.native.invokeMethod<void>('endStream')),
      );
    }
    streaming = false;
    streamLabel = '';
    interim = '';
  }

  Future<void> irisEvent(Map<dynamic, dynamic> event) async {
    if (!mounted || !streaming || paused || event['turn'] != streamId) return;
    final type = event['type'], id = event['id'] as String? ?? '';
    final text = (event['text'] as String? ?? '').trim();
    switch (type) {
      case 'opened':
        if (!streamClock.isRunning) streamLabel = 'Connected · Starting IRIS…';
      case 'waiting':
        streamClock.start();
        streamLabel = (int.tryParse(text) ?? 0) > 0
            ? 'IRIS queue · Position $text'
            : 'Waiting for IRIS admission…';
      case 'ready':
        streamClock.start();
        connectClock.stop();
        timing =
            'Connected in ${(connectClock.elapsedMilliseconds / 1000).toStringAsFixed(1)}s';
        streamLabel = 'Ready · Sign toward the camera';
      case 'signing':
      case 'slr.started':
        detectedAt ??= streamClock.elapsedMilliseconds;
        streamLabel = 'Signing detected';
      case 'idle':
      case 'slr.stopped':
        stops[id] = streamClock.elapsedMilliseconds;
        detectedAt = null;
        streamLabel = 'Finishing translation…';
      case 'usage':
        final seconds = (event['seconds'] as num).toDouble();
        if (seconds.isFinite && seconds > counted) {
          wallet.add(recognition: seconds - counted);
          counted = seconds;
        }
      case 'slr.transcript.delta':
        if (!received.contains(id)) {
          if (text.isNotEmpty && detectedAt != null) {
            timing =
                'Detection to preview · ${((streamClock.elapsedMilliseconds - detectedAt!) / 1000).toStringAsFixed(1)}s';
            detectedAt = null;
          }
          interim = text;
        }
      case 'slr.transcript.done':
        if (id.isEmpty || !received.add(id)) return;
        if (received.length > 512) received.remove(received.first);
        final stop = stops.remove(id) ?? stops.remove('');
        final latency = stop == null
            ? ''
            : ' · ${((streamClock.elapsedMilliseconds - stop) / 1000).toStringAsFixed(1)}s to final';
        interim = '';
        streamLabel = text.isEmpty
            ? 'No phrase recognized · Try again'
            : 'Ready for the next phrase$latency';
        if (text.isNotEmpty) {
          if (draft.text.isEmpty && !busy) {
            draft.text = text;
            reviewFinal();
            if (auto && mic && connected) {
              await deliver(true, false, automatic: true);
            }
          } else {
            if (queue.length >= 20) {
              pause();
              message('Review pending phrases before restarting.');
              return;
            }
            queue.add(text);
          }
        }
      case 'error':
        pause();
        message(text);
        return;
    }
    if (mounted) update(() {});
  }

  Future<void> enableSpeech(bool on) async {
    if (on && !speechOutput) {
      message('Speech output is off in Debug.');
      return;
    }
    if (!on) {
      update(() => auto = false);
      await _RelayState.native.invokeMethod('mic', false);
      await refresh();
      return;
    }
    if (!await permission('audio') || !mounted || !connected) return;
    final session = sessionId;
    bool requested = false;
    final turn = generation;
    for (int i = 0; i < 24; i++) {
      if (!mounted ||
          !connected ||
          session != sessionId ||
          turn != generation ||
          paused ||
          mic) {
        return;
      }
      if (state['audio'] != true) {
        if (i == 0) await _RelayState.native.invokeMethod('retryAudio');
        await Future<void>.delayed(const Duration(milliseconds: 250));
        if (!mounted || session != sessionId) return;
        await refresh();
        continue;
      }
      if (i == 0 ||
          (!requested && state['voip'] == true && state['muted'] == true)) {
        requested = state['voip'] == true;
        await _RelayState.native.invokeMethod('mic', true);
      }
      await Future<void>.delayed(const Duration(milliseconds: 250));
      if (!mounted || session != sessionId) return;
      await refresh();
    }
    if (!mic) {
      message(
        state['audio'] != true
            ? (state['audioError'] as String? ?? '').isNotEmpty
                  ? state['audioError'] as String
                  : 'Zoom external audio is not ready. Retry after joining audio.'
            : 'Zoom has not enabled the external microphone. Check host mute permissions.',
      );
    }
  }

  Future<void> setAutomatic(bool on) async {
    if (!on) {
      update(() => auto = false);
      await _RelayState.native.invokeMethod('cancelSpeech');
      return;
    }
    if (paused) {
      message('Resume translation first.');
      return;
    }
    final turn = generation;
    if (!await confirm(
      'Speak final translations automatically?',
      'This enables synthesized speech for everyone in this meeting. New final phrases may be heard without review. Pause stops speech.',
    )) {
      return;
    }
    if (!mounted || paused || !connected) return;
    if (!mic) await enableSpeech(true);
    if (mounted && mic && !paused && generation == turn) {
      update(() => auto = true);
    }
  }
}
