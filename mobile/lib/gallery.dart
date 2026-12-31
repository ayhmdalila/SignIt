import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';

class GalleryPages {
  final pins = <int>{};
  int page = 0, count = 1;
  List<int> select(List<int> cameras) {
    pins.removeWhere((id) => !cameras.contains(id));
    final rest = cameras.where((id) => !pins.contains(id)).toList();
    final slots = 4 - pins.length;
    count = slots == 0
        ? 1
        : (rest.length / slots).ceil().clamp(1, cameras.length + 1);
    page = page.clamp(0, count - 1);
    return [...pins, ...rest.skip(page * slots).take(slots)];
  }
}

class MeetingGallery extends StatefulWidget {
  final List cameras;
  final bool compact;
  const MeetingGallery({
    super.key,
    required this.cameras,
    this.compact = false,
  });
  @override
  State<MeetingGallery> createState() => _MeetingGalleryState();
}

class _MeetingGalleryState extends State<MeetingGallery> {
  final pages = GalleryPages();
  final surface = GlobalKey();
  MethodChannel? channel;
  ScrollableState? scroll;
  List<int> visible = [], sent = [];
  double drag = 0;
  bool failed = false;
  String? videoError;
  bool? sentCompact;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    scroll?.position.removeListener(schedule);
    scroll = Scrollable.maybeOf(context);
    scroll?.position.addListener(schedule);
  }

  @override
  void dispose() {
    scroll?.position.removeListener(schedule);
    super.dispose();
  }

  void schedule() {
    WidgetsBinding.instance.addPostFrameCallback((_) => sync());
  }

  Future<void> sync() async {
    if (!mounted || channel == null) return;
    final box = surface.currentContext?.findRenderObject() as RenderBox?;
    final viewport = scroll?.context.findRenderObject() as RenderBox?;
    if (box == null || !box.hasSize) return;
    final bounds = box.localToGlobal(Offset.zero) & box.size;
    final inView =
        viewport == null ||
        bounds.overlaps(viewport.localToGlobal(Offset.zero) & viewport.size);
    final next = inView ? visible : pages.pins.toList();
    if (sentCompact == widget.compact && listEquals(sent, next)) return;
    sentCompact = widget.compact;
    sent = next;
    try {
      await channel!.invokeMethod<void>('show', {
        'ids': next,
        'compact': widget.compact,
      });
      if (mounted && failed) setState(() => failed = false);
    } on PlatformException {
      if (mounted && identical(sent, next)) setState(() => failed = true);
    } on MissingPluginException {
      if (mounted) setState(() => failed = true);
    }
  }

  void move(int delta) {
    setState(() => pages.page = (pages.page + delta).clamp(0, pages.count - 1));
  }

  @override
  Widget build(BuildContext context) {
    final names = {
      for (final person in widget.cameras)
        person['id'] as int: person['name'] as String,
    };
    visible = pages.select(names.keys.toList());
    final cols = widget.compact
            ? visible.length
            : visible.length > 1
            ? 2
            : 1,
        rows = !widget.compact && visible.length > 2 ? 2 : 1;
    schedule();
    return Column(
      children: [
        AspectRatio(
          key: surface,
          aspectRatio: widget.compact ? 4.1 : 1.55,
          child: Stack(
            fit: StackFit.expand,
            children: [
              PlatformViewLink(
                viewType: 'signit/people',
                surfaceFactory: (context, controller) => AndroidViewSurface(
                  controller: controller as AndroidViewController,
                  gestureRecognizers:
                      const <Factory<OneSequenceGestureRecognizer>>{},
                  hitTestBehavior: PlatformViewHitTestBehavior.transparent,
                ),
                onCreatePlatformView: (params) {
                  final controller =
                      PlatformViewsService.initExpensiveAndroidView(
                        id: params.id,
                        viewType: 'signit/people',
                        layoutDirection: Directionality.of(context),
                        onFocus: () => params.onFocusChanged(true),
                      );
                  controller.addOnPlatformViewCreatedListener(
                    params.onPlatformViewCreated,
                  );
                  controller.addOnPlatformViewCreatedListener((id) {
                    if (!mounted) return;
                    channel = MethodChannel('signit/gallery/$id');
                    channel!.setMethodCallHandler((call) async {
                      if (call.method == 'videoError' && mounted) {
                        setState(() {
                          failed = true;
                          videoError = call.arguments?.toString();
                        });
                      }
                    });
                    sent = [];
                    sync();
                  });
                  controller.create();
                  return controller;
                },
              ),
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onHorizontalDragStart: (_) => drag = 0,
                onHorizontalDragUpdate: (d) => drag += d.delta.dx,
                onHorizontalDragEnd: (d) {
                  final speed = d.primaryVelocity ?? 0;
                  if (drag.abs() >= 32 || speed.abs() > 350) {
                    move((speed.abs() > 350 ? speed : drag) < 0 ? 1 : -1);
                  }
                },
                child: LayoutBuilder(
                  builder: (_, size) => Stack(
                    children: [
                      for (final (index, id) in visible.indexed)
                        Positioned(
                          top: index ~/ cols * size.maxHeight / rows,
                          right:
                              (cols - 1 - index % cols) * size.maxWidth / cols,
                          child: IconButton.filled(
                            tooltip:
                                '${pages.pins.contains(id) ? "Unpin" : "Pin"} ${names[id]}',
                            style: IconButton.styleFrom(
                              backgroundColor: Colors.black87,
                              foregroundColor: Colors.white,
                              minimumSize: const Size(48, 48),
                            ),
                            icon: Icon(
                              pages.pins.contains(id)
                                  ? Icons.push_pin
                                  : Icons.push_pin_outlined,
                            ),
                            onPressed: () => setState(() {
                              if (!pages.pins.remove(id)) pages.pins.add(id);
                            }),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
        if (failed)
          TextButton(
            onPressed: () {
              sent = [];
              sync();
            },
            child: Text(
              videoError == null
                  ? 'Retry gallery'
                  : 'Video unavailable ($videoError) · Retry',
            ),
          ),
        if (pages.count > 1 || pages.pins.length == 4 || !widget.compact)
          Row(
            children: [
              IconButton(
                tooltip: 'Previous participants',
                onPressed: pages.page > 0 ? () => move(-1) : null,
                icon: const Icon(Icons.chevron_left),
              ),
              Expanded(
                child: Text(
                  pages.pins.length == 4
                      ? 'Unpin to browse'
                      : 'Page ${pages.page + 1} of ${pages.count} · ${pages.pins.length} pinned',
                  textAlign: TextAlign.center,
                ),
              ),
              IconButton(
                tooltip: 'Next participants',
                onPressed: pages.page + 1 < pages.count ? () => move(1) : null,
                icon: const Icon(Icons.chevron_right),
              ),
            ],
          ),
      ],
    );
  }
}
