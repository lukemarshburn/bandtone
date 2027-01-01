# BandTone

Control a JBL BandBox Solo guitar amp from an Android phone, directly over Bluetooth LE. No computer or account is needed, and it works without internet.

This is an unofficial project. It is not made, approved or supported by JBL or Harman. It is an Android port of [BandBox Studio](https://github.com/opethlike/bandbox-studio) for macOS by opethlike and contributors.

**Status:** early version. 0.1.0 has been confirmed working on a Galaxy S26 Ultra with a real BandBox Solo. The song tones and setlists in 0.2.0 have been tested with a simulated amp only. They have **not been tried on hardware yet**, and the converted tones have not been checked by ear. The [checklist](#hardware-test) lists what to try. Built with help from Claude Opus 5.6.

| Find a song | Try it, then keep it | Play a set |
| --- | --- | --- |
| ![Songs screen](docs/screenshots/412x915-songs-start.png) | ![A song's tone on the amp](docs/screenshots/412x915-songs-tried.png) | ![Play mode](docs/screenshots/412x915-play.png) |

## What it does

- Find a song, tap **Try it**, and its guitar tone is set up on the amp: 1257 tones for about 1150 songs, stored in the app
- Adjust a tone with simple buttons, keep it as a new preset, or go back to your own sound
- Setlists: put presets in order and switch songs with one tap in a full-screen play mode
- Load, save, save as and rename presets, with search and a "My presets" filter
- Change effect models, switch blocks on and off, and adjust their settings
- Set the guitar volume
- Drums, metronome, tuner settings and looper
- Remember a 5-way pickup switch position for each preset, on the phone only
- Share tones and setlists as text
- A demo with a simulated amp, for use without hardware

It supports the **Solo only**. It never deletes presets, resets the amp, changes firmware, or records over or clears a loop.

## Install

Android 12 or newer is required. [Build the APK](#build), copy it to the phone, open it, and allow installing from that source. Or, with USB debugging on:

```sh
adb install -r dist/BandTone-0.2.0.apk
```

## Updates

From the first version that has the updater, the app can update itself. Once a day, when you open it while the phone is online, it asks GitHub whether there is a newer release of this project. If so, a note shows what is new, with **Update**, **Later** and **Skip this version**. Nothing is downloaded until you tap **Update**, and Android asks you to confirm the install. Your data in the app is kept.

- To check yourself, open the menu, then **About**, then **Check for updates**. To stop automatic checks, turn off **Check once a day** there. The app then goes online only when you tap a button.
- The app contacts only GitHub (`api.github.com`, `github.com` and `release-assets.githubusercontent.com`), over HTTPS. It sends its name and version, with no account, identifier or statistics. As with any website, GitHub sees your IP address.
- Before installing, it checks the file's size and SHA-256 checksum, and that it is a newer version of this app signed with the same key.
- The first time, Android asks you to allow this app to install apps. You can take that back in Android's settings at any time.
- Copies that you build and sign yourself do not update themselves. See [docs/RELEASING.md](docs/RELEASING.md).

![Update note](docs/screenshots/412x915-update-1-available.png)

## First use

1. Turn the amp on and close JBL One on every device. The amp may accept only one control app.
2. Open the app, tap **Connect**, and allow the Nearby devices permission.
3. If the amp is not found, press its Bluetooth button and try again.
4. Pick a preset from the bar at the bottom. Loading a preset is what allows editing.

Things to know:

- The app cannot see changes made with the amp's knobs or JBL One. Load the preset again after using them.
- A change counts as done only when the amp acknowledges it and reports the new value. If not, the app says so, sends nothing again, and asks you to read the amp.
- Factory presets cannot be overwritten or renamed. Use **Save as**.
- A new effect model starts with its own settings, and the amp may leave that block off. The app shows what the amp reports.
- The connection is kept when you leave the app or the screen turns off. Swiping the app away disconnects. After any disconnect, load a preset again before editing. Unsaved changes can then no longer be saved from the app.

## Song tones

Most tones come from the [Guitar Tone Dataset](https://guitartoneadapt.com) by GuitarToneAdapt ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). They were converted automatically into settings for the Solo; [how, and where this is weak](docs/tone-conversion.md). Treat them as starting points. Each tone is labelled *Hand-made*, *Researched* (the dataset lists sources) or *Estimated* (it does not).

- **Try it** only makes unsaved changes. No preset is overwritten. If the preset on the amp was not loaded by the app, it is loaded again first, which replaces unsaved knob changes.
- **Keep it** always makes a new preset.
- Setlists are stored on the phone and point at presets on the amp. If a preset is gone or has another name, its song is marked and never loaded.
- Play mode keeps the screen on. A failed switch is shown and never repeated by itself.

## Build

You need a JDK (17 or newer) and the Android SDK with `platforms;android-35` and `build-tools;35.0.0`. There is no Gradle and there are no libraries to download.

```sh
ANDROID_HOME=/path/to/sdk JAVA_HOME=/path/to/jdk ./build.sh
```

The APK is written to `dist/`. Without a release key, the script makes a local debug key and adds `-debug` to the file name. To sign releases, set `KEYSTORE`, `KEYSTORE_PASSWORD_FILE` and `KEY_ALIAS`; the defaults are listed at the top of [build.sh](build.sh). Keep the key and its password outside the repository, and back them up: updates must be signed with the same key.

**Renaming:** the name, app ID and version are set only in [app.conf](app.conf). They feed the launcher label, the title in the app and the APK file name. Where updates come from is set in [update.conf](update.conf). (This README and the screenshots are separate.)

## Tests

```sh
npm test                                   # protocol, simulated amp and updater, needs Node 22 and a JDK
CHROME=/path/to/chrome npm run test:ui     # the screens, in a real Chrome
```

`tests/fixtures` holds results recorded from the original Python code. To record them again, run `python3 tests/make_fixtures.py /path/to/bandbox-studio`. After a change to the tone rules, run `node tools/convert_tones.mjs`.

## How it is built

| Part | Job |
| --- | --- |
| `app/src` | Java: permissions, finding the amp, one Bluetooth connection, showing the page. It does not know what packets mean |
| `app/src`, `Update*.java` | Java: updates from GitHub, the only part that uses the internet |
| `app/assets/www/core` | JavaScript: protocol, request builders, reply checks, the amp's operations, simulated amp. No screen code, so it also runs in Node |
| `app/assets/www` | The screens |
| `tools` | Makes the bundled tones from the dataset |

The page is loaded from inside the app under a fixed address, with a strict content policy. All other addresses are blocked, and the page cannot load anything from the network. The internet permission is there only for updates, which Java handles. The page can ask it to check, download, cancel or install, but cannot name an address or a file.

Differences from the original:

- One lasting connection instead of one per request. Unrelated frames from the amp are sorted out by feature and by when they began. After a change, the app listens 150 ms longer for a contradicting report.
- It answers the amp's heartbeat with the command 4 echo described in the original's protocol notes. That echo has been seen on a Trio but is not confirmed on a Solo.
- If the amp does not say whether a block is on after a model change, the app shows it as unknown.
- If a check fails before anything is sent, for example because no guitar is plugged in, editing stays open.
- Not included: master volume (the Solo never answers it), switching the tuner on (it needs the amp's own tuner page), and "Create a copy" (use Save as).

## Hardware test

Do these in order, and stop at the first surprise. Write down any message shown.

**Reading only**

1. Connect with JBL One closed. Note how long it takes, and whether the amp was playing phone audio at the time.
2. Compare the preset list, order and selected preset with the amp.
3. Open the selected preset's blocks and compare them with JBL One's saved values (then close JBL One and reconnect).
4. Open Volume, then each practice tool. Note any setting that says "No reply from the amp".
5. Leave it connected for 10 minutes, including 5 with the screen off. Check that it is still connected. This also tests the heartbeat answer.
6. Turn the amp off while connected. The app should say that the connection was lost. Repeat with the phone's Bluetooth.
7. Refuse the permission once, then allow it. Rotate the phone, use the back gesture, and open the keyboard in Search.

**Changes that are not stored** (turn the volume down first)

8. Load another preset, then use the arrows.
9. Set the guitar volume one step lower, then back.
10. Change one amp setting by a small amount and listen.
11. Switch one block off and on.
12. Change an effect model. Check that on/off matches the amp and that the settings appear.
13. Turn a knob on the amp and note whether the app notices.
14. Drums and metronome: on, tempo, off.
15. Try to load another preset with unsaved changes. The app should ask first.

**Changes that are stored**

16. Save as a new preset, and check it on the amp.
17. Rename that new preset.
18. Edit and save it, load another preset, and load it again.
19. Looper, only if it is empty: record, stop, play, stop.
20. Set the amp to a factory preset. Save should offer Save as, and Rename should be off.

**Song tones and setlists** (turn the volume down first)

21. Try *Purple Rain*, Rhythm. Note how long it takes, and any loud jump while the amp model changes.
22. Compare every block with what the song page lists under Settings. Then tap Back to my sound.
23. Try a high-gain song, then a clean one. Compare how loud they are.
24. Tap Stop in the middle of a tone, then Back to my sound.
25. Change the preset on the amp while a tone is being sent. The app should stop and say so.
26. Keep a tone. Check that the new preset sounds the same and that the old one did not change.
27. Make a setlist of three presets and switch between them in play mode. Check that the screen stays on, and turns off as usual after you leave.
28. Turn the amp off in play mode, then connect again. The app should return to the same song.
29. Share a tone to a notes app, and import it again as text and as a file.
30. Update from 0.1.0: the pickup choices should still be there.

**Updates** (needs a published release and an older installed version)

31. In About, tap **Check for updates** online and offline. Both should give a clear answer.
32. Update from the older version: refuse the permission once, then allow it, and check that the app goes on by itself.
33. Cancel a download, and cancel Android's install question. The app should say so and still work.
34. Install the update. Check that pickup choices and settings are still there.
35. Try an update on mobile data, and with unsaved changes. The app should ask first.

## Licence

[MIT](LICENSE), the same as the original. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for sources and the OpenJBL notice.
