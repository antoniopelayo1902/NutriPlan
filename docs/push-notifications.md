# Push notifications

## Status

The architecture is implemented, but it is **not deployed** and **not tested on
physical devices**. No Cloud Function or rule from this work is live, and no
real push has been sent or received. It was checked with unit tests, the
Firebase emulators (FCM replaced by a stub) and local builds.

iOS push is switched off in the Xcode project: it needs a paid Apple Developer
account (see "Turn on iOS push" below). The project does not request the push
entitlement. Signing with a free account was not tried.

## How it works

1. The app saves the change and one `notificationEvents/{id}` document
   (`type`, `actorUid`, `patientUid`, `createdAt`) in the same batch.
2. The `sendNotification` Cloud Function (`app/functions/`) checks the
   relationship between actor and patient on the server, picks the recipient and
   a fixed Spanish text, and sends it to every device in `deviceTokens` for that
   account. It records `status` (`sent`, `rejected` with a `reason`, or
   `failed`) on the event document.
3. `deviceTokens/{token}` links one device to the last account that signed in on
   it. Signing out and deleting the account remove it.

| Change | Who is notified |
|---|---|
| Menu published, portions changed, new measurement | the patient |
| Dish swap, imported plan | the patient's nutritionist |
| QR link | the nutritionist being linked to |

Edits and deletions of measurements, meal check-offs, activity logs, profile
edits, unlinking and manual patients notify nobody. Web registers no token.

### Repeated alerts

The function sends the same alert (same type, actor, patient **and** recipient)
at most once per 60 seconds, measured between the server times of the changes.
A repeat is recorded as `rejected` with reason `throttled`. The slots live in
`notificationThrottles`, which no client can read or write, and are taken in a
transaction, so simultaneous events still send once.

- One action is never held back. Other types, patients, actors and recipients
  have their own slots (linking with a second nutritionist alerts that one).
- Why 60 seconds: the texts are fixed, so a repeat would look the same as the
  push sent less than a minute before, and the app reloads when it is opened.
  A longer window would hide separate visits or corrections.
- The cost: a second change of the same kind within that minute gets no push of
  its own. An app already open does not reload for it until the user pulls to
  refresh, and someone who already dismissed the first push is not told again.
- A send that fails or reaches no device frees the slot. A repeat handled while
  that first send was still running stays held back.

### Signing out a device

Sign-out deletes the device's registration and invalidates its FCM token. If
neither works (no internet), or Firebase ends the session by itself, the app
notes it on the phone and invalidates the token the next time it is signed out
and online, including on a later launch. Until that happens the device can still
get the old account's pushes. If another account signs in first, its
registration replaces the old one and is never removed by this retry.

## Local tests (no real project is touched)

```bash
(cd app/functions && npm install && npm test)

# Firestore rules, the throttle with real transactions and the cleanup script,
# on the emulator (needs the install above). Java comes with Android Studio.
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"
cd app/firestore-rules-tests && npm install && npm test
```

## Manual setup and deploy (not done yet)

1. `firebase login` with an account that can access `nutriplann-e4b0f`. The
   project must be on the Blaze plan.
2. Deploy the function and the rules together:

   ```bash
   cd app/functions && npm install && cd ..
   firebase deploy --only functions,firestore:rules --project nutriplann-e4b0f
   ```

   The function deploys to `us-central1`. If the Firestore database location is
   not compatible with it, set `region` in `functions/index.js`. A first deploy
   of a Firestore trigger can fail while Google grants its permissions; wait a
   few minutes and run it again.
3. Delete the old device tokens (see below).
4. Test on an Android device or an emulator with Play services, and on an iPhone
   once iOS push is on (the simulator gets no APNs token). Sign in as a patient
   and as a nutritionist, and try each change in the table.

If a push does not arrive, read the `status` and `reason` of the event document
in the Firebase console, and the function logs.

## One-time cleanup of old tokens

Older builds saved each device token in `users/{uid}.token`, which every
signed-in account can read. This script deletes `token` and `tokenUpdatedAt`
from every user and prints only counts. Nothing runs it automatically.

It uses admin credentials, not `firebase login`: either
`gcloud auth application-default login`, or `GOOGLE_APPLICATION_CREDENTIALS`
pointing at a service account key. Keep that key outside the repository and
delete it afterwards.

```bash
cd app/functions && npm install
# Dry run: only counts, changes nothing.
node scripts/cleanup-legacy-tokens.js --project nutriplann-e4b0f
# Remove the fields.
node scripts/cleanup-legacy-tokens.js --project nutriplann-e4b0f --apply
```

Run it after the deploy. An old build that is still installed writes the field
again, so update every device first or run it again later (it is safe to
repeat).

What the cleanup cannot undo: a token that someone already copied stays valid
until FCM replaces it, and the rules let any account that knows a token claim
that device (this is how the last sign-in wins on a shared phone). Whoever does
it receives nothing, but that phone stops getting its owner's pushes, and could
get the other account's fixed texts, until its owner opens the app again.
Signing out with internet invalidates the token, so the copy stops working.

## Turn on iOS push (needs a paid Apple Developer account)

A free (personal) team cannot sign the Push Notifications capability, so
`ios/Runner/Runner.entitlements` is kept in the repository but the Xcode project
does not use it. With a paid account:

1. In Xcode, open the Runner target > Build Settings, and set
   **Code Signing Entitlements** to `Runner/Runner.entitlements` for Debug,
   Release and Profile. (In `project.pbxproj` this is
   `CODE_SIGN_ENTITLEMENTS = Runner/Runner.entitlements;` in the three Runner
   configurations.)
2. In Signing & Capabilities, choose the paid team and check that Push
   Notifications is listed. Check that the App ID `mx.iteso.nutriplan` has it
   enabled, and let Xcode refresh the provisioning profile.
3. In Apple Developer, create an APNs authentication key (.p8). Upload it in
   Firebase console > Project settings > Cloud Messaging, with its Key ID and
   Team ID.

`aps-environment` is `development`; Xcode changes it when it exports for
distribution. `Info.plist` already allows remote notifications in background.

## Known limits

- Any signed-in user can still read and write other users' plan, days,
  measurements and profile fields. The rules only protect the nutritionist link,
  another user's `role` and `manual` flag, device tokens and the event outbox.
- An event does not prove a change: a linked patient or nutritionist can create
  events alone. The throttle limits each kind of alert to one a minute; it does
  not limit one patient who links with many different nutritionists.
- Old `users/{uid}.token` values stay until the cleanup runs or that user opens
  the new app.
- Event and throttle documents are never deleted (no TTL policy).
