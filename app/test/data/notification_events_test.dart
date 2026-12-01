import 'dart:io';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nutriplan/data/notification_events.dart';

/// The quoted names inside the first [open]...`]` block of [path].
Set<String> quotedList(String path, String open) {
  final String source = File(path).readAsStringSync();
  final int start = source.indexOf(open) + open.length;
  final String block = source.substring(start, source.indexOf(']', start));
  return RegExp(r"'(\w+)'")
      .allMatches(block)
      .map((RegExpMatch m) => m.group(1)!)
      .toSet();
}

void main() {
  final Set<String> dartTypes = NotificationEventType.values
      .map((NotificationEventType t) => t.name)
      .toSet();

  test('an event has exactly the fields the rules allow', () {
    for (final NotificationEventType type in NotificationEventType.values) {
      final Map<String, dynamic> event = NotificationEvents.build(
        type: type,
        actorUid: 'actor',
        patientUid: 'patient',
      );
      expect(event.keys, <String>[
        'type',
        'actorUid',
        'patientUid',
        'createdAt',
      ]);
      expect(event['type'], type.name);
      expect(event['actorUid'], 'actor');
      expect(event['patientUid'], 'patient');
      expect(event['createdAt'], isA<FieldValue>());
    }
  });

  test('app, rules and function agree on the event types', () {
    expect(dartTypes, hasLength(6));
    expect(quotedList('firestore.rules', 'data.type in ['), dartTypes);
    expect(<String>{
      ...quotedList('functions/src/events.js', 'NUTRITIONIST_EVENTS = ['),
      ...quotedList('functions/src/events.js', 'PATIENT_EVENTS = ['),
    }, dartTypes);
  });
}
