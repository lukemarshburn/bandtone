# Sources and third-party components

This app is an unofficial, independent project. It is not affiliated with or endorsed by JBL or Harman. JBL, BandBox, and product or model names belong to their owners and only identify the compatible amp.

## BandBox Studio for macOS

This app is an Android port of [BandBox Studio](https://github.com/opethlike/bandbox-studio) by opethlike and contributors, used under the MIT licence in [LICENSE](LICENSE). The protocol code, effect catalogue, safety rules and layout ideas come from that project. The code was rewritten in JavaScript and Java.

## Guitar Tone Dataset

The song tones are adapted from the [Guitar Tone Dataset](https://github.com/Pera-Labs/guitar-tone-dataset), copyright 2026 [GuitarToneAdapt](https://guitartoneadapt.com), used under the [Creative Commons Attribution 4.0 International licence](https://creativecommons.org/licenses/by/4.0/). Retrieved on 2026-12-31; the [checksum and an unchanged copy](tools/data/README.md) are in this repository.

Changes: amp settings, gear notes, effects and pickups were converted automatically into settings for the BandBox Solo; gear texts were shortened; confidence values and long notes were left out; entries were grouped into songs. [How it works](docs/tone-conversion.md). GuitarToneAdapt does not endorse this app. The adapted entries in `app/assets/www/tones/library.json` are available under the same licence.

Song and artist names only say which tone is which. The app contains no recordings, lyrics, tablature or artwork.

## AcousticBrainz and MusicBrainz

Song tempos and keys are estimated from measurements of [AcousticBrainz](https://acousticbrainz.org), a project of the Music Technology Group of Universitat Pompeu Fabra and the MetaBrainz Foundation, for recordings that were found with [MusicBrainz](https://musicbrainz.org). AcousticBrainz data and the core data of MusicBrainz are in the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Retrieved on 2026-12-31 and 2027-01-01. [How it was done](docs/song-tempos.md). Neither project endorses this app.

Some tempos and keys were checked one by one against published sheet music and encyclopedia articles. Only the plain facts are used; the links are in [song-references.json](tools/data/song-references.json).

## Instrument Sans

The typeface is [Instrument Sans](https://github.com/Instrument/instrument-sans), copyright 2022 The Instrument Sans Project Authors, under the SIL Open Font License 1.1. Two subsets are bundled in `app/assets/www/fonts`. The full licence is in [licences.txt](app/assets/www/licences.txt), which the app shows under About.

## Lucide

The line icons in `app/assets/www/icons.js` come from [Lucide](https://lucide.dev) 1.98.0, under the ISC licence, with parts from Feather under the MIT licence. Both texts are in [licences.txt](app/assets/www/licences.txt).

## unslop

The screens were designed with the process of [unslop](https://heydamir.design/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its colour and type values were adapted.

## Drawings

The S-style guitar and the logo, a five-way pickup switch, are original drawings made for this app.

## Everything else

The app has no other bundled libraries. It uses the Android platform and its WebView.

## Protocol references

- [OpenJBL protocol notes](https://github.com/NiceDayZc/openjbl/blob/e6111667eaab8ee5816345605ac212f8d7d14725/docs/PROTOCOL.md), by the OpenJBL contributors, provided a reference for JBL's BLE service and Protocol 4 framing. Its portable-speaker commands are not treated as proof of BandBox compatibility.
- [JBL One](https://storage.harman.com/release/jblone/appqrcode/jbloneglobal.html) versions 2.7.9 and 2.1.16 were examined to understand BandBox command formats and UI parameter mappings. Protocol knowledge was implemented in the upstream project's own code and ported here. No proprietary app code is included.
- [JBL BandBox Trio product information](https://www.jbl.com/BANDBOX-TRIO.html) identifies the target device.

## OpenJBL license notice

The following notice is retained for the OpenJBL reference material that informed transport framing. Its [upstream license](https://github.com/NiceDayZc/openjbl/blob/main/LICENSE) is MIT:

```text
MIT License

Copyright (c) 2026 OpenJBL contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
