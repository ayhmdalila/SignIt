import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

const cloudServer =
    'https://iwdzobnaptwioangmofi.supabase.co/functions/v1/signit';
const localServer = 'http://127.0.0.1:8787';
String serverUrl = const String.fromEnvironment(
  'BACKEND_URL',
  defaultValue: cloudServer,
);
String accessCode = '';

class ServiceError implements Exception {
  final String message;
  const ServiceError(this.message);
}

Future<String> request(String path, List<int> body, String field) async =>
    (await providerRequest(path, body, field))[field] as String;

Future<Map<String, dynamic>> providerRequest(
  String path,
  List<int> body,
  String field,
) async {
  final url = serverUrl;
  if (url == cloudServer && accessCode.isEmpty) {
    throw const ServiceError(
      'This phone needs one-time SignIt pairing. No USB is needed after pairing.',
    );
  }
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
  try {
    final uri = Uri.parse('$url/$path');
    if (uri.scheme != 'https' && uri.host != '127.0.0.1') {
      throw const ServiceError('HTTPS required.');
    }
    final req = await client.postUrl(uri);
    req.followRedirects = false;
    req.headers.set('X-SignIt', 'mobile');
    if (uri.scheme == 'https') {
      req.headers.set('Authorization', 'Bearer $accessCode');
    }
    req.add(body);
    final response = await req.close().timeout(const Duration(seconds: 80));
    final json = jsonDecode(await utf8.decoder.bind(response).join());
    if (response.statusCode != 200 || json[field] is! String) {
      throw ServiceError(json['error'] ?? 'Request failed.');
    }
    return json as Map<String, dynamic>;
  } on ServiceError {
    rethrow;
  } catch (_) {
    throw ServiceError(
      url == localServer
          ? 'Local SignIt server unavailable. Connect the development phone or choose a hosted server.'
          : 'Cannot reach the hosted SignIt server. Check your connection and server address.',
    );
  } finally {
    client.close(force: true);
  }
}

typedef Phrase = ({String text, bool finalResult});

abstract interface class Recognizer {
  Stream<Phrase> recognize(Uint8List? clip);
}

class Mock implements Recognizer {
  final bool fail, sample;
  const Mock({this.fail = false, this.sample = false});
  @override
  Stream<Phrase> recognize(Uint8List? clip) async* {
    yield (text: sample ? 'Hel…' : 'Tomorrow morning', finalResult: false);
    await Future<void>.delayed(const Duration(milliseconds: 1100));
    if (fail) throw const ServiceError('Mock connection lost. Please retry.');
    yield (
      text: sample ? 'Hello!' : 'Tomorrow afternoon works for me.',
      finalResult: true,
    );
  }
}

class Iris implements Recognizer {
  final void Function(double)? onUsage;
  Iris({this.onUsage});
  @override
  Stream<Phrase> recognize(Uint8List? clip) async* {
    if (clip == null) throw const ServiceError('Record a clip first.');
    final data = await providerRequest('clip', clip, 'text');
    if (data['seconds'] is num) {
      onUsage?.call((data['seconds'] as num).toDouble());
    }
    yield (text: data['text'] as String, finalResult: true);
  }
}

String? meetingNumber(String input) {
  final text = input.trim();
  final uri = Uri.tryParse(text);
  if (uri != null &&
      uri.scheme == 'https' &&
      (uri.host == 'zoom.us' ||
          uri.host.endsWith('.zoom.us') ||
          uri.host == 'zoom.com' ||
          uri.host.endsWith('.zoom.com'))) {
    return RegExp(r'^/j/(\d{9,11})/?$').firstMatch(uri.path)?.group(1);
  }
  final id = text.replaceAll(RegExp(r'[ -]'), '');
  return RegExp(r'^\d{9,11}$').hasMatch(id) ? id : null;
}
