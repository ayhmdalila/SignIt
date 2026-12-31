import 'package:signit/sample_video.dart';
import 'package:signit/gallery.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:signit/main.dart';
import 'package:signit/recognition.dart';

Future<void> openDebug(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Settings'));
  await tester.pumpAndSettle();
  await tester.scrollUntilVisible(
    find.byType(Switch),
    150,
    scrollable: find.byType(Scrollable).last,
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byType(Switch));
  await tester.pumpAndSettle();
  await tester.scrollUntilVisible(
    find.text('Debug controls'),
    150,
    scrollable: find.byType(Scrollable).last,
  );
  await tester.pumpAndSettle();
  await tester.tap(find.text('Debug controls'));
  await tester.pumpAndSettle();
}

Future<void> closeDebug(WidgetTester tester) async {
  await tester.pageBack();
  await tester.pumpAndSettle();
  await tester.pageBack();
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('Light and dark home, private camera preview and call review', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(380, 780));
    addTearDown(() {
      themeMode.value = ThemeMode.system;
      return tester.binding.setSurfaceSize(null);
    });
    await tester.pumpWidget(const SignIt());
    for (final mode in [ThemeMode.light, ThemeMode.dark]) {
      themeMode.value = mode;
      await tester.pumpAndSettle();
      expect(
        Theme.of(tester.element(find.text('SignIt'))).brightness,
        mode == ThemeMode.dark ? Brightness.dark : Brightness.light,
      );
    }
    await tester.enterText(find.byType(TextField), '123456789');
    await tester.tap(find.text('Join'));
    await tester.pumpAndSettle();
    expect(find.text('Preview camera'), findsOneWidget);
    final dynamic relay = tester.state(find.byType(Relay));
    relay.update(() {
      relay.state = <dynamic, dynamic>{
        'connected': true,
        'audio': false,
        'others': 0,
        'chat': false,
      };
      relay.sample = false;
    });
    await tester.pumpAndSettle();
    await tester.tap(find.text('Review'));
    await tester.pumpAndSettle();
    expect(find.text('Review phrase'), findsOneWidget);
    expect(find.text('Both'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
    'Long offline sample decodes its timeline and corrects the draft',
    (tester) async {
      final bytes = await tester.runAsync(
        () => rootBundle.load('assets/alphabet.mp4'),
      );
      expect(
        String.fromCharCodes(
          bytes!.buffer.asUint8List(bytes.offsetInBytes + 4, 4),
        ),
        'ftyp',
      );
      expect(
        {
          for (int ms = 17500; ms < 41000; ms += 100)
            sampleCaption(ms).split(' ').last,
        }.join(),
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
      );
      expect(sampleCaption(45000), contains('alphabet'));
      final phrases = <Phrase>[];
      const Mock(
        sample: true,
        extended: true,
      ).recognize(null).listen(phrases.add);
      await tester.pump(const Duration(seconds: 2));
      await tester.pump(const Duration(seconds: 2));
      expect(phrases.map((p) => p.finalResult), [false, true]);
      expect(phrases.last.text, contains('fingerspell'));
    },
  );
  test('Gallery shares four slots across pins, pages and departures', () {
    final pages = GalleryPages(), ids = List.generate(9, (i) => i + 1);
    expect(pages.select(ids), [1, 2, 3, 4]);
    pages.pins.add(2);
    pages.page = 1;
    expect(pages.select(ids), [2, 5, 6, 7]);
    pages.pins.addAll([5, 6, 7]);
    expect(pages.select(ids), [2, 5, 6, 7]);
    expect(pages.count, 1);
    pages.pins.remove(7);
    pages.page = 5;
    expect(pages.select(ids), [2, 5, 6, 9]);
    expect(pages.select([1, 5, 6]), [5, 6, 1]);
    expect(pages.page, 0);
  });
  testWidgets(
    'Private Zoom chat is concealed until expanded and clears on removal',
    (tester) async {
      Widget panel(List rows) => MaterialApp(
        home: Scaffold(body: IncomingChat(messages: rows, failed: false)),
      );
      await tester.pumpWidget(
        panel([
          {
            'sender': 'Sam',
            'audience': 'Private to you',
            'text': 'Private example',
          },
        ]),
      );
      expect(find.text('Private example'), findsNothing);
      await tester.tap(find.text('Meeting chat · 1'));
      await tester.pumpAndSettle();
      expect(find.text('Sam · Private to you'), findsOneWidget);
      expect(find.text('Private example'), findsOneWidget);
      await tester.pumpWidget(panel([]));
      expect(find.text('Private example'), findsNothing);
    },
  );
  testWidgets('Mock sample stays local and live sample requires consent', (
    tester,
  ) async {
    await tester.pumpWidget(const SignIt());
    await tester.pumpAndSettle();
    expect(find.text('Choose test inputs'), findsNothing);
    expect(find.text('Join'), findsOneWidget);
    await tester.tap(find.text('Practice'));
    await tester.pump();
    await tester.tap(find.text('Mock sign'));
    await tester.pump(const Duration(seconds: 2));
    expect(find.text('Hello!'), findsOneWidget);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    await openDebug(tester);
    await tester.tap(find.byType(Switch).at(1));
    await closeDebug(tester);
    await tester.ensureVisible(find.text('Practice'));
    await tester.tap(find.text('Practice'));
    await tester.pump();
    await tester.tap(find.text('Translate sample'));
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('Translate sample once?'), findsOneWidget);
  });
  test('Demo top-ups keep detection separate from known usage', () {
    final w = Wallet()
      ..add(teams: 60, messages: 2, recognition: 30, detection: 90)
      ..add(credits: 10);
    expect(w.microsoft, closeTo(.0056, .00001));
    expect(w.iris, .25);
    expect(w.detection, 90);
    expect(w.credits, 10);
  });
  testWidgets('Rejoin restores details but waits for explicit consent', (
    tester,
  ) async {
    const channel = MethodChannel('signit/meeting');
    final calls = <String>[];
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'hasLast') return true;
      if (call.method == 'last') {
        return {'id': '123456789', 'name': 'Tester', 'pass': 'test-only'};
      }
      return null;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await tester.binding.setSurfaceSize(const Size(420, 1100));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const SignIt());
    await tester.pumpAndSettle();
    await tester.tap(find.text('Rejoin'));
    await tester.pumpAndSettle();
    expect(find.text('Agree and join Zoom'), findsOneWidget);
    expect(
      tester.widget<EditableText>(find.byType(EditableText).last).obscureText,
      isTrue,
    );
    expect(calls, ['hasLast', 'last']);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Settings'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('Forget meeting'),
      150,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Forget meeting'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Forget'));
    await tester.pumpAndSettle();
    expect(calls.last, 'forget');
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<TextButton>(find.widgetWithText(TextButton, 'Rejoin'))
          .onPressed,
      isNull,
    );
  });
  test('Only Zoom meeting links and numeric IDs are accepted', () {
    expect(
      meetingNumber('https://us02web.zoom.us/j/123456789?pwd=test'),
      '123456789',
    );
    expect(meetingNumber('123 456 7890'), '1234567890');
    expect(
      meetingNumber('https://zoom.us/wc/join/1234567890?pwd=token'),
      '1234567890',
    );
    expect(meetingNumber('123\t456-7890'), '1234567890');
    expect(meetingNumber('https://notzoom.us/j/123456789'), isNull);
  });
  test('Zoom link passcodes are preserved and manual passcodes override', () {
    final link = parseZoomMeeting(
      'https://us02web.zoom.us/j/123456789?utm_source=invite&pwd=ab%2F+c%3D',
    )!;
    expect(link.id, '123456789');
    expect(link.linkPasscode, 'ab%2F+c%3D');
    expect(link.passcodeWithOverride(''), 'ab%2F+c%3D');
    expect(link.passcodeWithOverride('123456'), '123456');
    expect(parseZoomMeeting('123 456 7890')!.passcodeWithOverride(''), '');
    expect(
      parseZoomMeeting('123 456 7890')!.passcodeWithOverride('654321'),
      '654321',
    );
    for (final input in [
      'http://zoom.us/j/123456789?pwd=x',
      'https://zoom.us.evil.example/j/123456789?pwd=x',
      'https://zoom.us@evil.example/j/123456789?pwd=x',
      'https://evil.example@zoom.us/j/123456789?pwd=x',
      'https://zoom.us:8443/j/123456789?pwd=x',
      'https://zoom.us/j/123456789?pwd=one&pwd=two',
      'https://zoom.us/j/1234567890/extra?pwd=x',
    ]) {
      expect(parseZoomMeeting(input), isNull, reason: input);
    }
  });
  testWidgets('A Zoom link opens preview with optional name and passcode', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(420, 1100));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const SignIt());
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byType(TextField),
      'https://zoom.us/j/123456789?pwd=token',
    );
    await tester.tap(find.text('Join'));
    await tester.pumpAndSettle();
    expect(find.text('Your name (optional)'), findsOneWidget);
    expect(find.textContaining('The link includes a passcode'), findsOneWidget);
    expect(find.text('Agree and join Zoom'), findsOneWidget);
    await tester.enterText(find.byType(TextField).first, '');
    await tester.pump();
    expect(
      tester
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Agree and join Zoom'),
          )
          .onPressed,
      isNotNull,
    );
  });
  test('Live recognition cannot generate mock output', () async {
    await expectLater(Iris().recognize(null), emitsError(isA<ServiceError>()));
  });
  testWidgets(
    'Interim stays private until corrected final, pause cancels re-sign',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(420, 1100));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(const SignIt());
      await tester.pumpAndSettle();
      await openDebug(tester);
      await tester.tap(find.byType(Switch).first);
      await closeDebug(tester);
      await tester.ensureVisible(find.text('Practice'));
      await tester.tap(find.text('Practice'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Mock sign'));
      await tester.pump();
      expect(find.textContaining('Tomorrow morning'), findsOneWidget);
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        isEmpty,
      );
      await tester.pump(const Duration(seconds: 2));
      expect(find.text('Tomorrow afternoon works for me.'), findsOneWidget);
      await tester.tap(find.text('Mock sign'));
      await tester.pump();
      await tester.tap(find.text('Pause'));
      await tester.pump(const Duration(seconds: 2));
      expect(find.text('Tomorrow afternoon works for me.'), findsNothing);
      expect(find.text('Resume'), findsOneWidget);
    },
  );
}
