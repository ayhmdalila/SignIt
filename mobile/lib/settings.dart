part of 'main.dart';

class _PreferenceRow extends StatelessWidget {
  const _PreferenceRow({
    required this.icon,
    required this.title,
    this.value,
    this.onTap,
    this.trailing,
    this.subtitle,
  });

  final IconData icon;
  final String title;
  final String? value;
  final VoidCallback? onTap;
  final Widget? trailing;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.colorScheme.onSurfaceVariant;
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 2),
      leading: Icon(icon, size: 23, color: muted),
      title: Text(title, style: theme.textTheme.titleMedium),
      subtitle: subtitle == null ? null : Text(subtitle!),
      trailing:
          trailing ??
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (value != null)
                Text(
                  value!,
                  style: theme.textTheme.bodyMedium?.copyWith(color: muted),
                ),
              const SizedBox(width: 4),
              Icon(Icons.chevron_right, size: 20, color: muted),
            ],
          ),
      onTap: onTap,
    );
  }
}

class _PreferenceHeading extends StatelessWidget {
  const _PreferenceHeading(this.title);
  final String title;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(20, 24, 20, 8),
    child: Text(
      title,
      style: Theme.of(context).textTheme.labelLarge?.copyWith(
        color: Theme.of(context).colorScheme.primary,
        fontWeight: FontWeight.w600,
      ),
    ),
  );
}

Future<T?> _choosePreference<T>(
  BuildContext context,
  String title,
  Map<T, String> options,
  T current,
) => showDialog<T>(
  context: context,
  builder: (ctx) => SimpleDialog(
    title: Text(title),
    children: [
      for (final option in options.entries)
        SimpleDialogOption(
          onPressed: () => Navigator.pop(ctx, option.key),
          child: Row(
            children: [
              Expanded(child: Text(option.value)),
              if (current == option.key)
                Icon(Icons.check, color: Theme.of(ctx).colorScheme.primary),
            ],
          ),
        ),
    ],
  ),
);

extension _Settings on _RelayState {
  Future<void> showSettings() async {
    const themes = {
      ThemeMode.system: 'System',
      ThemeMode.light: 'Light',
      ThemeMode.dark: 'Dark',
    };
    final sizes = {
      0.9: 'Small',
      1.0: 'Standard',
      1.15: 'Large',
      1.3: 'Extra large',
      1.5: 'Largest',
    };
    const rotations = {0: 'Default', 90: '90°', 180: '180°', 270: '270°'};
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (routeContext) => StatefulBuilder(
          builder: (ctx, rebuild) {
            void change(VoidCallback fn) {
              update(fn);
              rebuild(() {});
              guard(saveSettings);
            }

            Future<void> privacy() async {
              await showDialog<void>(
                context: ctx,
                builder: (dialog) => AlertDialog(
                  title: const Text('Translation privacy'),
                  content: const SingleChildScrollView(
                    child: Text(
                      'After you consent, live video goes directly to Sign-Speak. Manual clips pass through your SignIt server. Review your words before sending them to the meeting. Auto-speak is off by default and requires confirmation for each call. Meeting participants may record or save anything you share.',
                    ),
                  ),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(dialog),
                      child: const Text('Done'),
                    ),
                  ],
                ),
              );
            }

            Future<void> forgetMeeting() async {
              final confirmed = await showDialog<bool>(
                context: ctx,
                builder: (dialog) => AlertDialog(
                  title: const Text('Forget last meeting?'),
                  content: const Text(
                    'This removes the saved meeting details from this phone. Exported backups remain available.',
                  ),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(dialog, false),
                      child: const Text('Cancel'),
                    ),
                    FilledButton(
                      onPressed: () => Navigator.pop(dialog, true),
                      child: const Text('Forget'),
                    ),
                  ],
                ),
              );
              if (confirmed == true) {
                await guard(forget);
                if (ctx.mounted) rebuild(() {});
              }
            }

            Future<void> moveMeeting(bool save) async {
              await guard(() => transfer(save));
              if (ctx.mounted) rebuild(() {});
            }

            return Scaffold(
              appBar: AppBar(title: const Text('Settings')),
              body: ListView(
                children: [
                  _PreferenceRow(
                    icon: Icons.palette_outlined,
                    title: 'Appearance',
                    value: themes[themeMode.value] ?? 'System',
                    onTap: () async {
                      final v = await _choosePreference(
                        ctx,
                        'Appearance',
                        themes,
                        themeMode.value,
                      );
                      if (v != null && ctx.mounted) {
                        change(() => themeMode.value = v);
                      }
                    },
                  ),
                  _PreferenceRow(
                    icon: Icons.text_fields,
                    title: 'Text size',
                    value: sizes[textScale.value] ?? 'Custom',
                    onTap: () async {
                      final v = await _choosePreference(
                        ctx,
                        'Text size',
                        sizes,
                        textScale.value,
                      );
                      if (v != null && ctx.mounted) {
                        change(() => textScale.value = v);
                      }
                    },
                  ),
                  _PreferenceRow(
                    icon: Icons.screen_rotation_outlined,
                    title: 'Camera orientation',
                    value: rotations[rotation] ?? 'Default',
                    onTap: () async {
                      final v = await _choosePreference(
                        ctx,
                        'Camera orientation',
                        rotations,
                        rotation,
                      );
                      if (v != null && ctx.mounted) change(() => rotation = v);
                    },
                  ),
                  const Divider(height: 1),
                  _PreferenceRow(
                    icon: Icons.verified_user_outlined,
                    title: 'Translation privacy',
                    value: 'Review first',
                    onTap: privacy,
                  ),
                  const Divider(height: 1),
                  _PreferenceRow(
                    icon: Icons.bar_chart_outlined,
                    title: 'Usage estimate',
                    onTap: () => guard(() => showWallet(ctx, wallet)),
                  ),
                  const _PreferenceHeading('Saved meeting'),
                  _PreferenceRow(
                    icon: Icons.backup_outlined,
                    title: 'Back up meeting',
                    onTap: hasLast ? () => moveMeeting(true) : null,
                    trailing: const Icon(Icons.chevron_right),
                  ),
                  _PreferenceRow(
                    icon: Icons.restore,
                    title: 'Restore meeting',
                    onTap: () => moveMeeting(false),
                  ),
                  _PreferenceRow(
                    icon: Icons.delete_outline,
                    title: 'Forget meeting',
                    onTap: hasLast ? forgetMeeting : null,
                    trailing: const Icon(Icons.chevron_right),
                  ),
                  const Divider(height: 1),
                  _PreferenceRow(
                    icon: Icons.science_outlined,
                    title: 'Debug',
                    subtitle: 'Testing controls',
                    trailing: Switch(
                      value: debugMode,
                      onChanged: (v) => change(() {
                        debugMode = v;
                        if (!v) resetDebug();
                      }),
                    ),
                  ),
                  if (debugMode)
                    _PreferenceRow(
                      icon: Icons.tune,
                      title: 'Debug controls',
                      onTap: () => showDebugSettings(),
                    ),
                  const SizedBox(height: 24),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  Future<void> showDebugSettings() async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => StatefulBuilder(
          builder: (ctx, rebuild) {
            void change(VoidCallback fn) {
              update(fn);
              rebuild(() {});
              guard(saveSettings);
            }

            Widget toggle(
              IconData icon,
              String title,
              bool value,
              ValueChanged<bool> set,
            ) => _PreferenceRow(
              icon: icon,
              title: title,
              trailing: Switch(
                value: value,
                onChanged: (v) => change(() => set(v)),
              ),
            );

            return Scaffold(
              appBar: AppBar(
                title: const Text('Debug'),
                actions: [
                  Padding(
                    padding: const EdgeInsets.only(right: 20),
                    child: Chip(label: Text(live ? 'LIVE' : 'MOCK')),
                  ),
                ],
              ),
              body: ListView(
                children: [
                  toggle(
                    Icons.videocam_outlined,
                    'Mock video',
                    sample,
                    (v) => sample = v,
                  ),
                  toggle(
                    Icons.text_fields,
                    'Mock text',
                    !live,
                    (v) => live = !v,
                  ),
                  _PreferenceRow(
                    icon: Icons.schedule,
                    title: 'Sample duration',
                    value: longSample ? '45 s' : '2 s',
                    onTap: () async {
                      final v = await _choosePreference(
                        ctx,
                        'Sample duration',
                        const {false: '2 s', true: '45 s'},
                        longSample,
                      );
                      if (v != null && ctx.mounted) {
                        change(() => longSample = v);
                      }
                    },
                  ),
                  _PreferenceRow(
                    icon: Icons.settings_input_component,
                    title: 'Recognition mode',
                    value: handsFree ? 'Live' : 'Manual',
                    onTap: () async {
                      final v = await _choosePreference(
                        ctx,
                        'Recognition mode',
                        const {false: 'Manual', true: 'Live'},
                        handsFree,
                      );
                      if (v != null && ctx.mounted) change(() => handsFree = v);
                    },
                  ),
                  toggle(
                    Icons.error_outline,
                    'Simulate recognition error',
                    fail,
                    (v) => fail = v,
                  ),
                  const _PreferenceHeading('Outputs'),
                  toggle(
                    Icons.videocam_outlined,
                    'Video',
                    videoOutput,
                    (v) => videoOutput = v,
                  ),
                  toggle(
                    Icons.volume_up_outlined,
                    'Speak',
                    speechOutput,
                    (v) => speechOutput = v,
                  ),
                  toggle(
                    Icons.chat_bubble_outline,
                    'Chat text',
                    chatOutput,
                    (v) => chatOutput = v,
                  ),
                  const Divider(height: 1),
                  _PreferenceRow(
                    icon: Icons.wifi_outlined,
                    title: 'Connection',
                    value: serverUrl == cloudServer
                        ? 'Cloud'
                        : serverUrl == localServer
                        ? 'USB'
                        : 'HTTPS',
                    onTap: () async {
                      await guard(chooseServer);
                      if (ctx.mounted) rebuild(() {});
                    },
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}
