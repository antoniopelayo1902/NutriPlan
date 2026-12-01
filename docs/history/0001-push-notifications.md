---
id: 0001
date: 2026-12-01
type: feat
status: blocked
branch: push-notifications
run: 20261201-push-notifications
checkpoint: 6c3d7489f311529eff7c50f428a7f85801ad597f
supersedes:
superseded-by:
summary: Add server-validated push notifications for plan changes and patient links
---
# 0001. Push notifications for plan changes and patient links

## Request
Notify patients of plan changes and new data, and nutritionists of patient plan changes and newly linked patients.

## Why (context and problem)
The app asked for notification permission but nothing sent notifications. The course needs the architecture to be present in the code for review, even without live delivery.

## Decision
- The app writes an event document in the same batch as the change; a Cloud Function validates the actor and patient relationship and picks the recipient. Reason: one event per action and no client-chosen recipients.
- Message texts are fixed and generic. Reason: no health data on lock screens.
- A nutritionist is alerted only when a patient links to them.
- One identical alert per 60 seconds. Reason: limit repeated notifications.
- The iOS entitlements file is kept but not wired into the project. Reason: no paid Apple Developer account.

## Alternatives considered
- Firestore triggers per changed document: several sends per action, hard to tell a swap from a check-off.
- Callable function: needs a new app dependency and is not atomic with the write.

## What changed
- Cloud Function, event outbox, device token registration and sign-out cleanup.
- Tighter Firestore rules for roles, nutritionist links, tokens and events.
- Android notification channel and permission; setup guide.
Files: app/functions/, app/firestore.rules, app/lib/data/, docs/push-notifications.md

## Consequences
- Not deployed and not tested on physical devices.
- Compare the live Firestore rules before deploying; the new rules deny unlisted collections.
- Signed-in users can still read and write other users' plan and profile data.
- A copied device token can be claimed; sign-out cleanup is delayed while offline.

## Verification
- DoD-1 to DoD-10: PASS locally (unit tests, emulator with FCM stubbed, builds; DoD-10 revised for iOS).
- DoD-11: PASS by inspection only.
- DoD-12, DoD-13: BLOCKED, not run (no paid Apple account, no Android phone).
- DoD-14: BLOCKED, not run (needs deploy).
- Overall: BLOCKED for live operation; local scope passed.

## Where to change this later
Event types and recipients: app/functions/src/events.js. Texts: app/functions/src/messages.js. Repeat window: app/functions/src/throttle.js. Client events: app/lib/data/notification_events.dart. Ask for "the notification rules".
