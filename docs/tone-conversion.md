# How song tones are made and applied

`node tools/convert_tones.mjs` reads the [Guitar Tone Dataset](../tools/data/README.md) and five hand-made tones, and writes `app/assets/www/tones/library.json`. The same input always gives the same file, and a test fails when the bundled file is out of date. The rules are in [tools/tone_rules.mjs](../tools/tone_rules.mjs).

**These rules are judgements.** The dataset describes other amps with knobs from 0 to 10. Nobody has compared the results with the records by ear; only the loudness of a few songs was checked on a Solo. The model names on the Solo suggest what they are for, but JBL does not say what they are based on.

## Labels

| Label | Meaning |
| --- | --- |
| Hand-made | Set by hand for the Solo |
| Researched | The dataset lists at least one real web address as a source |
| Estimated | No sources. Leftovers such as "source: turn0search1" do not count |
| Checked by ear | Supported by the format. No tone has it yet |
| Imported | Shared by someone else. Any claim it makes about itself is ignored |

"Researched" says something about the gear, not about the conversion. When the dataset's own notes call the gear likely, unknown or estimated, the app adds "The exact gear is not confirmed".

## Amp and cabinet

The gear text is read first. For "X into Y", X chooses the amp and Y the cabinet. When several amps are named, a clean part prefers the clean one and a part with a gain of 5.5 or more prefers the one with more gain.

| Gear text | Amp | Cabinet |
| --- | --- | --- |
| Roland JC, Polytone | Jazz Sound (UK Crunch or British Lead with a lot of gain) | JC120 2x12 |
| Fender and similar, Dumble | American Clean, with Precision Drive for driven parts; Vintage Drive from 6.5 | TR65 2x12 |
| Tweed, Bassman, Champ | Yellow Tweed; Vintage Drive from 6.5 | BM59 4x10, Champion 1x8 |
| Supro, Silvertone, small cranked amps | Yellow Tweed; Vintage Drive from 4.5 | BM59 4x10 |
| Vox, Matchless | American Clean, Yellow Tweed from light drive, UK Crunch from 5 | Voks 2x12 |
| Marshall, Hiwatt, Orange, Laney | UK Crunch; British Lead from 6.5 | UK 1960 4x12, UK 2550 2x12, Tanger 4x12 |
| Mesa/Boogie, Soldano, Bogner | American Gain Stack | Mebo 4x12 |
| 5150, Engl, Diezel, Randall, modellers, "high-gain" | American Gain Stack; US Metal from 7 | 6505 4x12 |
| Acoustic guitar | Acoustic Amp | off |
| Bass part | Bass Amp | A Bass 8x10, M Bass 2x10 |
| Nothing useful | by tone type, gain and genre | |

Clean parts use American Clean or Jazz Sound, whatever amp is named. 19 entries without a reverb value are bass parts that the dataset files as clean or distorted; they are treated as bass.

## Drive and volume

The dataset's gain is not copied, because the drive block and the amp model both add gain. Each model has its own range, for example UK Crunch from 26 and US Metal from 40. An overdrive or boost pedal becomes a light Precision Drive in front of a driven amp, and the amp's own Drive goes down a little. "Distortion" alone counts as the amp's own.

The balance comes from the first listening test on a Solo. Clean tones at Volume 72 were too quiet next to American Gain Stack at 40, and American Clean at Drive 38 with Precision Drive 37 was too quiet at 56, while the same amp with Precision Drive 72 was loud at 52. So on a clean amp, Volume now falls with the drive block and not with the amp's own Drive, clean tones go up to 84, and high-gain models start lower. Loudness has not been measured, and the new balance still needs listening. Imported tones are held to similar limits.

Bass, Mid and Treble are centred on 50. Presence is added to Treble, because the Solo has no presence control. Treble is limited on high-gain models.

## Effects

Delay, reverb, chorus, flanger, phaser, tremolo, vibe, compression, noise gate and envelope filter use the Solo's own blocks with moderate fixed settings. The dataset gives no times or depths, so delays are **not** matched to the song's tempo, even where the app knows it.

The Solo has no fuzz, octave, pitch shift, talk box, rotary speaker, sustainer, loop pedal, treble booster, separate EQ or pedal wah. These are listed on the tone. For fuzz, drive is used instead, and the tone says so. Only one modulation effect can run at a time; others are listed. An effect that the converter does not understand is listed too.

## Pickup

The pickup text becomes the nearest position on a Strat's 5-way switch. "Both pickups" of a two-pickup guitar becomes 2 for driven and 4 for clean parts. Without information it is 4 for clean and 1 for driven parts, or 5 for a solo on an unnamed single-coil, and the tone says that it is a guess. Humbuckers get a short tip.

## Weakest areas

- The loudness balance was checked by ear on a Solo with a few songs (*Purple Rain*, *Pride and Joy* and *Enter Sandman*) and is much closer than the first one. For other amp models it is still an estimate, and so is the amount of drive.
- 476 estimated tones have almost no detail, so many of them are nearly the same.
- Delay time, modulation speed and gate threshold are general values.
- Songs with several sounds have one tone for each part in the dataset, at most.

## Putting a tone on the amp

A tone is sent as unsaved changes, in one run. After each write the amp's report is compared with the tone, and the next difference is sent ([core/apply.js](../app/assets/www/core/apply.js)). So settings that are already right are skipped, and a block that the amp leaves off or on after a model change is noticed.

The order avoids loud jumps: turn the amp's Volume down if needed, switch off unused blocks, set the amp (a lower Volume first, on last), set the other blocks with the drive block last, and only then turn Volume up. A new amp model starts with its own volume for a moment; the app cannot prevent that.

Single edits read the selected preset before every write. A tone does this once before the first write and once after the last. In between, three things guard it: every write names its preset, every reply must name the same one, and a report from the amp about another preset stops the run. If the amp changed presets without any report, the last check finds it. The worst case is unsaved changes to a live sound. Nothing in this run can store a preset.

No write is repeated. After a problem the run stops, the app says that only part of the tone may be on the amp, and it offers to load the earlier preset.
