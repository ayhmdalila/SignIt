part of 'main.dart';

class Wallet {
  String profile = 'Guest';
  double detection = 0, recognition = 0, teams = 0;
  int messages = 0, credits = 0;
  double get microsoft => teams / 60 * .004 + messages * .0008;
  double get iris => recognition / 60 * .5;
  Future<void> load() async {
    final raw = await _RelayState.native.invokeMethod<String>('loadUsage');
    if (raw == null) return;
    final d = jsonDecode(raw) as Map;
    profile = d['profile'];
    credits = d['credits'];
    messages = d['messages'];
    detection = d['detection'];
    recognition = d['recognition'];
    teams = d['teams'];
  }

  void add({
    double detection = 0,
    double recognition = 0,
    double teams = 0,
    int messages = 0,
    int credits = 0,
  }) {
    this.detection += detection;
    this.recognition += recognition;
    this.teams += teams;
    this.messages += messages;
    this.credits += credits;
    if (Platform.isAndroid) {
      unawaited(
        _RelayState.native
            .invokeMethod<void>('saveUsage', {
              'data': jsonEncode({
                'profile': profile,
                'credits': this.credits,
                'detection': this.detection,
                'recognition': this.recognition,
                'teams': this.teams,
                'messages': this.messages,
              }),
            })
            .catchError((Object _) {}),
      );
    }
  }
}

Future<void> showWallet(BuildContext context, Wallet w) async {
  String minutes(double s) => '${(s / 60).toStringAsFixed(2)} min';
  await showDialog<void>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, rebuild) => AlertDialog(
        title: const Text('Demo usage'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              TextFormField(
                initialValue: w.profile,
                maxLength: 30,
                decoration: const InputDecoration(
                  labelText: 'Local profile name',
                ),
                onChanged: (v) {
                  w.profile = v;
                  w.add();
                },
              ),
              Text(
                '${(w.credits - w.microsoft - w.iris).toStringAsFixed(4)} demo credits',
                style: Theme.of(ctx).textTheme.titleLarge,
              ),
              FilledButton.tonal(
                onPressed: () => rebuild(() => w.add(credits: 10)),
                child: const Text('Fake top-up +10'),
              ),
              const Text(
                'No payment or provider transfer. SignIt fee 0. Demo credits do not recharge IRIS.',
              ),
              const Divider(),
              Text(
                'Microsoft · ${w.microsoft.toStringAsFixed(4)} credits\n${minutes(w.teams)} simulated · ${w.messages} messages\n0.004/min + 0.0008/message',
              ),
              const Divider(),
              Text(
                'Sign-Speak · ${w.iris.toStringAsFixed(4)} credits\n${minutes(w.recognition)} recognized at an illustrative 0.5/min\n${minutes(w.detection)} connected for detection (extra cost excluded, rate unknown)',
              ),
              const Text(
                'Estimates only. One local profile on this phone. Renaming keeps usage.',
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Done'),
          ),
        ],
      ),
    ),
  );
}

extension _Teams on _RelayState {
  Future<void> teamsOptions() async {
    String link = '';
    final choice = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Microsoft Teams'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'Open a meeting outside SignIt. SignIt cannot translate, send or measure that call.',
              ),
              TextField(
                decoration: const InputDecoration(
                  labelText: 'Teams invitation link',
                ),
                onChanged: (v) => link = v.trim(),
              ),
              const SizedBox(height: 12),
              Text(
                'Or try a local demo with simulated Teams minutes and messages. ${live ? "Live IRIS consumes real usage after consent." : "Recognition is simulated."}',
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, 'demo'),
            child: const Text('Try demo'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, 'open'),
            child: const Text('Open Teams'),
          ),
        ],
      ),
    );
    if (!mounted || workspace || choice == null) return;
    if (choice == 'demo') {
      teams = true;
      teamsClock.start();
      open(true);
      return;
    }
    final url = Uri.tryParse(link);
    if (url == null ||
        url.scheme != 'https' ||
        url.userInfo.isNotEmpty ||
        url.port != 443 ||
        !{
          'teams.microsoft.com',
          'teams.live.com',
          'teams.cloud.microsoft',
        }.contains(url.host) ||
        !RegExp(r'^/(meet|l/meetup-join)/[^/]+').hasMatch(url.path)) {
      message('Enter an HTTPS Teams meeting link.');
      return;
    }
    await _RelayState.native.invokeMethod('teams', {'url': url.toString()});
  }
}
