# Releasing

Phones with the app find a release by themselves, so a release must be right the first time.

1. Raise `VERSION_NAME` and `VERSION_CODE` in [app.conf](../app.conf). The code must go up with every release, and the name must be numbers and dots, such as `0.3.0`. Commit and push.
2. Write the release notes in a text file outside the repository. The app shows them as plain text, without links or formatting, and cuts them after 600 characters or 12 lines. Put the important part first.
3. Install the APK over the previous version on a phone, and check that it works and that pickups and settings are still there.
4. Check everything, without publishing:

   ```sh
   CHROME=/path/to/chrome ANDROID_HOME=/path/to/sdk JAVA_HOME=/path/to/jdk tools/release.sh --notes notes.txt
   ```

5. Run the same command with `--publish`. This needs the [GitHub command line tool](https://cli.github.com), signed in to an account that may write to the repository. The script makes a draft, compares GitHub's checksum with the local file, and only then publishes it.
6. On a phone with the previous version, open About and tap **Check for updates**.

The script stops if the tree has uncommitted changes, the version is not higher than the latest release, a test fails or is skipped, or the APK is not signed with the certificate in [update.conf](../update.conf).

## What the app expects

- A release that is neither a draft nor a prerelease, and is marked as the latest. Prereleases are never offered.
- The tag `v` plus the version, and a file named exactly `BandTone-<version>.apk`. Other files are ignored.
- GitHub's own SHA-256 `digest` of that file. GitHub works it out on upload and sends it with the release. The app uses it instead of the `.sha256` file, because that file comes from the same place and would only add a request. The `.sha256` file is for people who download by hand.

The checksum shows that the download is intact. What proves who made it is the signing certificate, which both the app and Android check. Someone who took over the GitHub account could not get a changed app installed as an update without the signing key.

## Withdrawing a release

Mark it as a prerelease, or delete it. Phones that have not updated yet stop being offered it. Android does not install older versions over newer ones, so phones that have it need a new release with a higher version code.

## The signing key

Keep it, with its password, outside the repository and in a backup. If it is lost, no installed copy can be updated again.

To replace the key, sign with a proof of rotation (`apksigner rotate`, then `apksigner sign --lineage`), and set `UPDATE_CERT` to the new certificate in the same release. The app and Android accept a new key only with that proof. `build.sh` does not do this yet.

## Forks

Set `UPDATE_REPO` and `UPDATE_CERT` in [update.conf](../update.conf) to your own, or leave `UPDATE_REPO` empty to switch the updater off. Also change `APP_ID` in `app.conf`. A build that is signed with any other key than `UPDATE_CERT` never contacts GitHub, and says in About that it cannot update itself. To show the fingerprint of a build: `apksigner verify --print-certs app.apk`.
