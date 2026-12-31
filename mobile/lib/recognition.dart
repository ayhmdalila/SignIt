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
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 12);
  final service = url == localServer ? 'USB server' : 'SignIt Cloud';
  var sent = false;
  int? status;
  try {
    final uri = Uri.parse('$url/$path');
    if (uri.scheme != 'https' && uri.host != '127.0.0.1') {
      throw const ServiceError('HTTPS required.');
    }
    Future<HttpClientRequest> connect() =>
        client.postUrl(uri).timeout(const Duration(seconds: 15));
    late HttpClientRequest req;
    try {
      req = await connect();
    } on SocketException {
      if (path == 'clip' || url == localServer) rethrow;
      await Future<void>.delayed(const Duration(milliseconds: 500));
      req = await connect();
    }
    req.followRedirects = false;
    req.headers.set('X-SignIt', 'mobile');
    if (uri.scheme == 'https') {
      req.headers.set('Authorization', 'Bearer $accessCode');
    }
    sent = true;
    req.add(body);
    final response = await req.close().timeout(const Duration(seconds: 80));
    status = response.statusCode;
    final json = jsonDecode(
      await utf8.decoder
          .bind(response)
          .join()
          .timeout(const Duration(seconds: 15)),
    );
    if (json is! Map<String, dynamic>) throw const FormatException();
    if (response.statusCode != 200 || json[field] is! String) {
      throw ServiceError(
        json['error'] is String
            ? json['error']
            : 'Unexpected response from $service (HTTP $status).',
      );
    }
    return json;
  } on ServiceError {
    rethrow;
  } on TlsException {
    throw ServiceError(
      'Secure connection to $service failed. Check phone time or change networks.',
    );
  } on TimeoutException {
    throw ServiceError(
      sent
          ? '$service took too long to reply.'
          : 'Connection to $service timed out. Try another network.',
    );
  } on SocketException catch (e) {
    if (url == localServer) {
      throw const ServiceError('USB server offline. Select Use SignIt Cloud.');
    }
    if (sent) {
      throw ServiceError('Connection to $service dropped during the request.');
    }
    if (e.message.toLowerCase().contains('host lookup')) {
      throw ServiceError('DNS could not find $service. Try another network.');
    }
    throw ServiceError(
      'Cannot connect to $service (network error ${e.osError?.errorCode ?? "unknown"}). Try switching networks.',
    );
  } on FormatException {
    throw ServiceError('Unreadable response from $service (HTTP $status).');
  } on HttpException {
    throw ServiceError(
      '$service closed the connection before the response completed.',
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
  final bool fail, sample, extended;
  const Mock({this.fail = false, this.sample = false, this.extended = false});
  @override
  Stream<Phrase> recognize(Uint8List? clip) async* {
    yield (
      text: extended
          ? 'Hello! ASL stands for…'
          : sample
          ? 'Hel…'
          : 'Tomorrow morning',
      finalResult: false,
    );
    await Future<void>.delayed(const Duration(milliseconds: 1100));
    if (fail) throw const ServiceError('Mock connection lost. Please retry.');
    yield (
      text: extended
          ? 'Hello! ASL stands for American Sign Language. You can fingerspell the alphabet with one hand.'
          : sample
          ? 'Hello!'
          : 'Tomorrow afternoon works for me.',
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

class ZoomMeeting {
  const ZoomMeeting(this.id, {this.linkPasscode = ''});

  final String id;
  final String linkPasscode;

  String passcodeWithOverride(String manual) =>
      manual.isNotEmpty ? manual : linkPasscode;
}

ZoomMeeting? parseZoomMeeting(String input) {
  final text = input.trim();
  final uri = Uri.tryParse(text);
  if (uri != null &&
      uri.scheme == 'https' &&
      !uri.authority.contains('@') &&
      (!uri.hasPort || uri.port == 443) &&
      (uri.host == 'zoom.us' ||
          uri.host.endsWith('.zoom.us') ||
          uri.host == 'zoom.com' ||
          uri.host.endsWith('.zoom.com'))) {
    final id = RegExp(r'^/(?:j|wc/join)/(\d{9,11})/?$')
        .firstMatch(uri.path)
        ?.group(1);
    if (id == null) return null;
    // Zoom's SDK accepts the pwd value from the invitation URL as-is.
    // Keep percent escapes and '+' intact rather than form-decoding the token.
    final passwords = uri.query
        .split('&')
        .where((pair) => pair.startsWith('pwd='))
        .map((pair) => pair.substring(4))
        .toList();
    if (passwords.length > 1 ||
        (passwords.isNotEmpty && passwords.single.length > 512)) {
      return null;
    }
    return ZoomMeeting(id, linkPasscode: passwords.firstOrNull ?? '');
  }
  final id = text.replaceAll(RegExp(r'[\s-]'), '');
  return RegExp(r'^\d{9,11}$').hasMatch(id) ? ZoomMeeting(id) : null;
}

String? meetingNumber(String input) => parseZoomMeeting(input)?.id;
