<p align="center"><img src="docs/logo/rounded.svg" width="160" alt="BandTone logo: a five-way pickup switch with an amber tip"></p>

<h1 align="center">BandTone</h1>

Control a JBL BandBox Solo guitar amp from an Android phone, directly over Bluetooth LE. No computer or account is needed, and it works without internet.

This is an unofficial project. It is not made, approved or supported by JBL or Harman. It is an Android port of [BandBox Studio](https://github.com/opethlike/bandbox-studio) for macOS by opethlike and contributors.

**Status:** early version, tested on a Galaxy S26 Ultra with a real BandBox Solo.

| | On the phone and amp | Only in simulation so far |
| --- | --- | --- |
| 0.1.0 | Connecting, staying connected with the screen off, changing the amp model, sliders, saving | The other functions |
| 0.3.0 | Tuner on a Galaxy S26 Ultra with a Solo: live notes, and the sound coming back after Close, the back gesture, switching apps and turning the screen off. Matching the amp's tempo to a song, corrected tempos kept after a restart, the metronome following a setlist | Everything else about the tuner and song tempos, song keys |
| 0.2.0 | Trying song tones (*Purple Rain* rhythm and solo, *Pride and Joy*, *Enter Sandman*), the loudness balance between them, setlists and play mode | The new design, the response to taps, updates, sharing and importing |

The first loudness balance had clean tones that were too quiet. The new one was checked by ear on those songs and is much closer. That was about loudness: no converted tone has been compared with its record. The [checklist](#phone-checklist) lists what to try. Built with help from Claude Opus 5.6.

| Find a song | Try it, then keep it | Play a set |
| --- | --- | --- |
| ![Songs screen](docs/screenshots/songs.png) | ![A song's tone on the amp](docs/screenshots/song-tried.png) | ![Play mode](docs/screenshots/play.png) |

## What it does

- Find a song, tap **Try it**, and its guitar tone is set up on the amp: 1257 tones for about 1150 songs, stored in the app
- Adjust a tone with simple buttons, keep it as a new preset, or go back to your own sound
- Match the drums or the metronome to a song's tempo with one tap, also at 70, 80 or 90% of it. See [Song tempos and keys](#song-tempos-and-keys)
- Setlists: put presets in order and switch songs with one tap in a full-screen play mode, made to be read from a music stand
- Load, save, save as and rename presets, with search and a "My presets" filter
- Change effect models, switch blocks on and off, and adjust their settings
- Set the guitar volume
- Drums, metronome, tuner settings and looper
- Show the amp's own tuner on the phone, in large type with a needle. See [Tuner](#tuner)
- Remember a 5-way pickup switch position for each preset, on the phone only
- Share tones and setlists as text
- Show and feel every tap: controls change under the finger, and the phone ticks when a tap is taken, when the amp confirms a song, and when it does not. This follows the phone's touch feedback setting
- Update itself from GitHub, if you want it to
- A demo with a simulated amp, for use without hardware

It supports the **Solo only**. It never deletes presets, resets the amp, changes firmware, or records over or clears a loop.

| Sound | Switching songs | Volume |
| --- | --- | --- |
| ![Effect blocks and amp settings](docs/screenshots/sound.png) | ![Play mode while the amp changes to the next song](docs/screenshots/play-switching.png) | ![Guitar volume](docs/screenshots/volume.png) |

## Install

Android 12 or newer is required. Download the APK from [Releases](https://github.com/lukemarshburn/bandtone/releases) or [build it](#build), copy it to the phone, open it, and allow installing from that source. It installs over an older version and keeps your pickup choices. Or, with USB debugging on:

```sh
adb install -r dist/BandTone-0.3.0.apk
```

## Updates

From 0.2.0 on, the app can update itself. Version 0.1.0 has no updater, so install 0.2.0 by hand. Once a day, when you open it while the phone is online, it asks GitHub whether there is a newer release of this project. If so, a note shows what is new, with **Update**, **Later** and **Skip this version**. Nothing is downloaded until you tap **Update**, and Android asks you to confirm the install. Your pickup choices, favourites and setlists are kept.

- To check yourself, open the menu, then **About**, then **Check for updates**. To stop automatic checks, turn off **Check once a day** there. The app then goes online only when you tap a button.
- The app contacts only GitHub (`api.github.com`, `github.com` and `release-assets.githubusercontent.com`), over HTTPS. It sends its name and version, with no account, identifier or statistics. As with any website, GitHub sees your IP address.
- Before installing, it checks the file's size and SHA-256 checksum, and that it is a newer version of this app signed with the same key.
- The first time, Android asks you to allow this app to install apps. You can take that back in Android's settings at any time.
- Copies that you build and sign yourself do not update themselves. See [docs/RELEASING.md](docs/RELEASING.md).

![Update note](docs/screenshots/update.png)

## First use

1. Turn the amp on and close JBL One on every device. The amp may accept only one control app.
2. Open the app, tap **Connect**, and allow the Nearby devices permission.
3. If the amp is not found, press its Bluetooth button and try again.
4. Search a song and tap **Try it**. Or open **Sound** and pick a preset from the bar at the bottom: loading a preset is what allows editing.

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

## Song tempos and keys

- In **Practice**, Drums and Metronome offer **Match** for the song that is on the amp: the one you are trying, the one the preset was kept from, or the current setlist song. Otherwise choose a song. One tap sets the tempo. It never starts the drums or the metronome.
- Wrong tempo? Use **Half**, **Double**, − and +, type it, or tap along. Your tempo is stored on the phone for that song and can be taken back. If a tempo is not known, the app says so.
- The amp takes 30 to 240 BPM, in whole numbers.
- If the looper is recording or playing, the tempo is not changed. With a stored loop, the app asks first.
- A song in a setlist can have its own tempo. The option **Set metronome tempo with each song** is off until you turn it on. It sends the tempo shortly after the amp has confirmed the song, and a problem with it does not affect the song.
- A song's key is shown beside its name. It is the key that sounds. Where a source clearly says that the guitar was tuned down, the app says which shapes to play. Tap the tempo on the song's page to correct the key.
- Tap the key for the pentatonic scales that fit it. A scale opens its page on [guitarscale.org](https://guitarscale.org), an independent site, in the phone's browser, so this needs internet. The scales follow the key that sounds, also when the guitar is tuned down.
- Most values are estimates from CC0 data of [AcousticBrainz](https://acousticbrainz.org), matched with [MusicBrainz](https://musicbrainz.org). On well-known songs that were kept out of the tuning, about one tempo in four was double the one that is felt, which Half corrects; the rest were right. 14 of 16 keys were right. [How they were made](docs/song-tempos.md).

![A song's tempo in Practice](docs/screenshots/tempo.png)

## Tuner

Tap **Tuner** in Practice, or the tuning fork on the Sound screen and in play mode. The amp does the listening and sends its readings over Bluetooth; the phone's microphone is not used.

![Tuner](docs/screenshots/tuner.png)

- **The amp is muted while its tuner is open.** Closing the tuner, going back, leaving the app or turning the screen off closes it on the amp too, and the app checks that this worked. If the amp does not confirm it after three tries, the app says so. After a lost connection, it closes the tuner when you connect again.
- It shows the nearest of all twelve notes. **Standard**, **Half step down** and **Drop D** show the nearest string instead. These choices are only in the app; opening the tuner does not change the amp's own tuner settings. The reference pitch (420 to 460 Hz) is the amp's setting.
- Changes to the tone that are not saved stay as they are.
- It does not open while a loop is being recorded or a tone is being sent.
- If you open the tuner on the amp, the phone shows the readings as well, if the amp sends them.
- The steps were [worked out on a Trio](https://github.com/opethlike/bandbox-studio/blob/main/docs/protocol.md) and give live notes on a Solo too. If it does not work on your amp, tap **Copy tuner details**, also in About, and add the text to your report. It lists the tuner packets of the last try, and no names or addresses.

## Build

You need a JDK (17 or newer) and the Android SDK with `platforms;android-35` and `build-tools;35.0.0`. There is no Gradle and there are no libraries to download.

```sh
ANDROID_HOME=/path/to/sdk JAVA_HOME=/path/to/jdk ./build.sh
```

The APK is written to `dist/`. Without a release key, the script makes a local debug key and adds `-debug` to the file name. To sign releases, set `KEYSTORE`, `KEYSTORE_PASSWORD_FILE` and `KEY_ALIAS`; the defaults are listed at the top of [build.sh](build.sh). Keep the key and its password outside the repository, and back them up: updates must be signed with the same key.

**Renaming:** the name, app ID and version are set only in [app.conf](app.conf). They feed the launcher label, the title in the app and the APK file name. Where updates come from is set in [update.conf](update.conf). (This README and the screenshots are separate.)

## Tests

```sh
npm test                                   # protocol, tones, simulated amp and updater, needs Node 22 and a JDK
CHROME=/path/to/chrome npm run test:ui     # the screens, in a real Chrome
```

`tests/fixtures` holds results recorded from the original Python code. To record them again, run `python3 tests/make_fixtures.py /path/to/bandbox-studio`. After a change to the tone rules, run `node tools/convert_tones.mjs`; after a change to the tempo rules, run `node tools/make_tempos.mjs`. The logo and icons are drawn by `node tools/make_logo.mjs`.

## How it is built

| Part | Job |
| --- | --- |
| `app/src` | Java: permissions, finding the amp, one Bluetooth connection, showing the page. It does not know what packets mean |
| `app/src`, `Update*.java` | Java: updates from GitHub, the only part that uses the internet |
| `app/assets/www/core` | JavaScript: protocol, request builders, reply checks, the amp's operations, simulated amp. No screen code, so it also runs in Node |
| `app/assets/www` | The screens |
| `tools` | Makes the bundled tones, tempos and keys, draws the logo, and checks a release |

The page is loaded from inside the app under a fixed address, with a strict content policy. All other addresses are blocked, and the page cannot load anything from the network. The internet permission is there only for updates, which Java handles. The page can ask it to check, download, cancel or install, but cannot name an address or a file.

Differences from the original:

- One lasting connection instead of one per request. Unrelated frames from the amp are sorted out by feature and by when they began. After a change, the app listens 150 ms longer for a contradicting report.
- It answers the amp's heartbeat with the command 4 echo described in the original's protocol notes. That echo has been seen on a Trio but is not confirmed on a Solo.
- If the amp does not say whether a block is on after a model change, the app shows it as unknown.
- The live tuner, which the original only describes. Its writes are the one exception to "never repeated": switching the tuner off is tried up to three times, because the amp stays muted otherwise.
- If a check fails before anything is sent, for example because no guitar is plugged in, editing stays open.
- Not included: master volume (the Solo never answers it) and "Create a copy" (use Save as).

## Phone checklist

One list for a first run on a phone and amp. Stop at the first surprise, and write down any message shown. Parts marked *confirmed* worked on a Galaxy S26 Ultra with a Solo.

**New in 0.3.0**

1. Install over 0.2.0 without removing it. Favourites, setlists, kept tones and pickup choices should still be there.
2. Try a song, open Practice, and tap Match for Drums and then for Metronome. The amp should take the tempo (*confirmed*), and nothing should start by itself. Turn the drums on and play along with the record.
3. Correct a tempo with each button, by typing and by tapping. It should still be there after closing the app (*confirmed*).
4. Record a short loop, and tap Match while it records, while it plays, and when it is stopped. The app should refuse twice, then ask.
5. Turn on Set metronome tempo with each song for a setlist (*confirmed*). Switch songs slowly, then quickly. Switching should be as fast as before.
6. Check some keys with the guitar.

**New in 0.2.0**

7. Install over 0.1.0 without removing it. The pickup choices should still be there.
8. In play mode, tap Next, Previous and songs in the list. Every tap should show and tick at once, then say which song is coming, then confirm it. Tap again while it switches: that tap should do nothing, without a tick. (Setlists and switching: *confirmed*; the response to taps is new.)
9. Turn off touch feedback in Android's settings. The ticks should stop.
10. Read play mode from a music stand, in bright and in dim light.
11. Scroll long lists. They should move smoothly, and rows should not light up.
12. Look through every screen for cut-off text, also with Android's largest font size and with the phone on its side. Check the app icon, the themed icon and the icon in the status bar.

**Song tones** (turn the volume down first)

13. Try several songs, clean and high-gain, and compare how loud they are. (*Confirmed* for a few songs.) Note any loud jump while the amp model changes.
14. Compare every block with what the song page lists under Settings. Use a few quick changes, then tap Back to my sound.
15. Tap Stop in the middle of a tone, then Back to my sound.
16. Change the preset on the amp while a tone is being sent. The app should stop and say so.
17. Keep a tone. Check that the new preset sounds the same and that the old one did not change.
18. Share a tone to a notes app, and import it again as text and as a file.

**Setlists**

19. Check that the screen stays on in play mode, and turns off as usual after you leave.
20. Turn the amp off in play mode, then connect again. The app should return to the same song.

**Updates**

21. In About, tap **Check for updates** online and offline. Both should give a clear answer.
22. When a newer release exists: refuse the permission once, then allow it, and check that the app goes on by itself. Cancel a download, and cancel Android's install question. Then install, and check that pickups, favourites and setlists are still there.
23. Try an update on mobile data, and with unsaved changes. The app should ask first.

**Tuner** (new, not in 0.2.0)

- In Practice, tap Tuner and pluck the low E string. A note and a moving needle show that the amp sends its readings (*confirmed*). If a message appears instead, tap Copy tuner details and keep the text.
- Tap Close and unmute, and play. The guitar must be heard at once. Do the same with the back gesture, by leaving the app, and by turning the screen off (*all four confirmed*).
- With the metronome following a setlist, tap Next and open the tuner at once. The tuner must stay open, and the metronome should take the tempo after you close it.
- Leave it open for two minutes without playing. It should stay open.
- Compare a few notes with another tuner, also with a different reference pitch.
- Turn the phone's Bluetooth off while the tuner is open, then connect again. The guitar should be heard.
- Change a slider on the Sound screen without saving, then open and close the tuner. The change should still be there and be heard.

**Connection and reading**

24. Connect with JBL One closed (*confirmed*). Note how long it takes, and whether the amp was playing phone audio at the time.
25. Compare the preset list, its order and the selected preset with the amp.
26. Open Volume, then each practice tool. Note any setting that says "No reply from the amp".
27. Leave it connected for 10 minutes, including 5 with the screen off (*confirmed*).
28. Turn the amp off while connected. The app should say that the connection was lost. Repeat with the phone's Bluetooth.
29. Refuse the Nearby devices permission once, then allow it. Rotate the phone, use the back gesture, and open the keyboard in Search.

**Changing the sound**

30. Load another preset, then use the arrows. Set the guitar volume one step lower, then back.
31. Change one setting, an effect model and an on/off switch (*model and sliders confirmed*). Check that on/off matches the amp.
32. Turn a knob on the amp and note whether the app notices.
33. Drums and metronome: on, tempo, off. Looper, only if it is empty: record, stop, play, stop.
34. Try to load another preset with unsaved changes. The app should ask first.
35. Save as a new preset, rename it, edit and save it (*saving confirmed*), load another preset, and load it again.
36. Set the amp to a factory preset. Save should offer Save as, and Rename should be off.

## Licence

[MIT](LICENSE), the same as the original. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for sources and the OpenJBL notice.
