# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

# The slug stays "streeplijst"

`app.json` says `"name": "streepje"` but `"slug": "streeplijst"`. That is deliberate.
The slug is the identifier of the EAS project behind `extra.eas.projectId`, and Expo
does not let you rename a slug. Changing it to "streepje" makes every build fail with
"Slug ... does not match", and re-running `eas init` would hand out a new project with
a new Android keystore -- so the next APK could not install over the ones already on
people's phones. The user-facing name is `name`, not `slug`.

The Android package is `com.scoutingjwf.streepje`, not the `nl.` reverse of the
domain. Google Play locks the package to the app entry forever, so it is Play's
choice, not ours. Changing it orphans the app on Play.

# Every change works on Android and iOS

streepje ships to Google Play and to TestFlight, and Jaimy tests on both an iPhone and
an Android phone. A change is not done until it works on both platforms. Testing on one has
already hidden a failure on the other once: a PIN dialog opened from inside an
`Alert` button can fail to appear on iOS, and Android never shows the problem.

Before calling a change done:

- **Build both JavaScript bundles.** Both work on this Windows PC:
  `npx expo export --platform android` and `npx expo export --platform ios`.
- **Use only APIs that exist on both.** No `ToastAndroid`, `BackHandler`,
  `PermissionsAndroid`, `Alert.prompt` or `ActionSheetIOS`. Where the platforms
  genuinely differ, branch on `Platform.OS` and handle both sides, as the keyboard
  handling in `src/components/modals.tsx` does. One deliberate exception: the tour
  (`src/components/tour.tsx`) blocks the Android back button with `BackHandler`.
  iOS has no back button and the call does nothing there, so leave it in.
- **Open a modal from an `Alert` button through `whenAlertClosed`**, never directly.
- **Add only libraries that support both**, installed with `npx expo install` so the
  version matches the SDK. Check the platform table in the Expo docs first.
- **Handle both sides of `app.json`.** Permissions, icons, identifiers and plugin
  options each have an `ios` and an `android` side, and iOS needs a usage string
  for every permission it asks for.
- **Respect both safe areas:** the Android navigation bar (edge-to-edge is on) and the
  iPhone notch and home indicator. Bottom bars use `useBottomInset`.
- **Test on both phones:** the iPhone and the Android phone, each in the development
  build "streepje (dev)" (`APP_VARIANT=development`, its own app id). **Not in Expo Go:**
  Expo Go follows the newest SDK and does not run this app's SDK. The dev build keeps
  its own storage, apart from the store app, so real lists stay untouched; "Testversie
  leegmaken" (Beheer › Naam en weergave) empties it. Both phones on one list in a test
  group also test sync between the platforms.
  Serve it over `tailscale serve` (tailnet only, never funnel), with one Metro per
  platform: Android fetches assets such as fonts over plain `http://host:port` even when
  the bundle came over https, and hangs on the loading spinner without them. `<host>`
  is the PC's MagicDNS name (`tailscale status --json`, `Self.DNSName`).
  - iPhone: `EXPO_PACKAGER_PROXY_URL=https://<host>:8092` and
    `tailscale serve --bg --https=8092 http://localhost:<port>`. Open
    `https://<host>:8092` in the dev build.
  - Android: `EXPO_PACKAGER_PROXY_URL=http://<host>:8093` and
    `tailscale serve --bg --http=8093 http://localhost:<port>`. Open
    `http://<host>:8093` in the dev build.
  - Both: `APP_VARIANT=development npx expo start --dev-client --port <port>`, with
    the variables from `.env`.
  - Afterwards: `tailscale serve --https=8092 off`, `tailscale serve --http=8093 off`,
    and stop both Metros.
- **Release both:** the Android bundle from `scripts/build-android-local.mjs`, and an
  EAS iOS build submitted to TestFlight.

# Over-the-air updates

From 1.0.3 the app has `expo-updates`. It checks for an update when it opens, downloads
it in the background and applies it the next time it starts. An update replaces only
the JavaScript bundle and its assets.

**Which builds an update reaches.** `runtimeVersion` uses the `appVersion` policy, so the
runtime version is the `version` in `app.json`. An update published from 1.0.3 code only
reaches 1.0.3 builds. Not the fingerprint policy: Android is built on this Windows PC and
iOS on EAS, and both would have to compute the same fingerprint.

**Anything native needs a new version and new store builds, never an update.** That means
adding or upgrading a library with native code, an Expo SDK upgrade, and any change to
the native side of `app.json` (permissions, icons, splash, plugins, identifiers). Bump
`version`, then build both platforms. Publishing JavaScript that expects native code the
installed build does not have crashes the app on launch, on every phone at once.

**The channel is `production` in two places, and both must stay the same.** EAS Build
reads `build.production.channel` in `eas.json`. The local Android build is not made by
EAS Build, so it takes the channel from `updates.requestHeaders.expo-channel-name` in
`app.json`.

**Publishing.** Test the change on both phones first, as for any change. Then:

    npx eas-cli@latest update --channel production --environment production --message "..."

`--environment production` is required from SDK 55 and supplies the Supabase URL and
publishable key, which are stored as EAS environment variables. Without them an update
would switch sharing off on every phone. A bad update is undone by publishing the previous
good commit again (`eas update:republish`) or with `eas update:rollback`.
