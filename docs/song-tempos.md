# Song tempos and keys

`app/assets/www/tones/facts.json` holds a tempo and a key for songs of the library. Most are **estimates** from measurements of recordings, and some are wrong. That is why the app names the source of each value and makes it easy to correct. Where the measurements are not clear enough, the value is left out, and for a tempo the app says that it is not known.

| Label in the app | Meaning | Tempo | Key |
| --- | --- | --- | --- |
| Estimated from recordings | made by the rules below | 562 | 189 |
| Checked | confirmed one by one from published sources | 99 | 138 |
| Not known | | 493 | 827 |

The library has 1154 songs. "Your tempo" and "Your key" are corrections by the player. They stay on the phone.

## Sources

- **[AcousticBrainz](https://acousticbrainz.org)**, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/): what its software measured in audio files that volunteers analysed until 2022. Used here: tempo, times of the beats, pitch profile, key, tuning, length and the files' own tags.
- **[MusicBrainz](https://musicbrainz.org)**, core data, CC0 1.0: which recordings belong to a song.
- Retrieved on 2026-12-31 and 2027-01-01. Neither the app nor a build looks anything up.
- **References**: [song-references.json](../tools/data/song-references.json) has values of 148 well-known songs, one by one, with links to the encyclopedia articles and sheet music pages that state them. Only the plain facts are used.

## Method

1. **Find the recordings.** Title and artist have to match, apart from notes such as "remastered". Recordings that are marked as live, remix, acoustic, demo, cover or karaoke are left out, and so are those that only appear on live albums. Of the rest, those with the most common length are kept. Songs without any measurement get a second search for official studio releases.
2. **Collect measurements.** Up to 4 audio files for each recording and 20 for each song. A file is left out when its length does not fit, its own tags say that it is live, or it was sent twice.
3. **Tempo.** It comes from the times of the beats, in groups of eight. After half and double are put together, at least 70% of the files have to agree within 2.5%, with steady beats (at least 70% of the groups within 3%; 90% when there is only one file), and both ways of measuring have to agree within 1.5%. Half or double is decided by the majority. Above 200 BPM the half is used, below 50 BPM the double.
4. **Key.** The pitch profile is compared with a major and a minor profile on all twelve notes. The best key needs a lead of 0.1 in correlation over the next one, and for at least half of the files one of AcousticBrainz's own two methods has to name the same key. Files more than 35 cents off concert pitch are ignored, and so are those of an analyser version that did not measure the tuning.
5. **References win.** A reference song always has the confirmed value, whatever was measured.

The key is the one that **sounds**. If the guitar is tuned down, the chord shapes have another name. The app adds a note only where the dataset's gear notes or an article clearly say so: [song-tunings.json](../tools/data/song-tunings.json).

## How good is it?

The reference songs were chosen and committed before any measurement was compared with them, except for *Enter Sandman* and *Back in Black*. Measurements of those two were seen first, so neither counts for the tempo. A hash of the names split the songs in two. The rules were set on one half; the other half was measured once, at the end.

| | References | Got an estimate | Right | |
| --- | --- | --- | --- | --- |
| Tempo, held-out half, strict | 49 | 37 | 28 | **76%** |
| Tempo, held-out half, half or double allowed | 49 | 37 | 37 | **100%** |
| Tempo, tuning half, strict | 49 | 42 | 33 | 79% |
| Tempo, tuning half, half or double allowed | 49 | 42 | 38 | 90% |
| Key, held-out half, exact | 69 | 16 | 14 | **88%** |
| Key, tuning half, exact | 69 | 15 | 15 | 100% |

"Strict" means within 2% of the published tempo. "Half or double allowed" also accepts half or twice that tempo, which one tap corrects.

- All nine strict tempo errors on the held-out half are slow songs at **double** tempo: good 4 u, Hey Jude, High Hopes, How You Remind Me, Karma Police, Rosanna, Take Me to Church, The Scientist and Wanted Dead or Alive. So about one estimate in four may be double the tempo that is felt.
- The two key errors: Basket Case (Bb instead of Eb, a fifth) and Kiss (A minor instead of A major). None was the relative key.
- **Only 16 held-out songs got an estimated key.** With so few, the true share of right keys could well be anywhere from about 65 to 95%.
- The references are famous songs with many good measurements. Expect somewhat worse results for rare songs.
- The published values are not perfect either. Sheet music often rounds the tempo, and sources sometimes disagree about a key.
- Estimates for reference songs are only used for this table. In the app those songs are "Checked".

## Weak spots

- **Half and double**, see above. For fast estimates the app says that Half may fit better.
- **Songs that change tempo** get their most common one, or none.
- **The wrong version.** A re-recording or an unmarked live take of about the same length cannot always be told apart.
- **Songs from after 2022** are missing from AcousticBrainz, and so are many rare ones.
- **Keys** of riff-based, modal and very distorted songs are often unclear, so most songs show none.
- No time signature is shown or set, because none of the sources gives it reliably.

## Make it again

```sh
TEMPO_CACHE=/some/folder node tools/fetch_tempo_evidence.mjs   # once, needs the network, can be interrupted
node tools/make_tempos.mjs                                     # no network
node tools/make_tempos.mjs --report                            # accuracy on both halves
```

The first step asks MusicBrainz at most once a second and waits when it is busy, so it takes hours. It writes [tempo-evidence.json](../tools/data/tempo-evidence.json), which is committed. The second step therefore gives the same file every time, and a test checks that.
