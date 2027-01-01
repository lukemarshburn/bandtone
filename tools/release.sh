#!/bin/sh
# Checks and builds a release. Run it by hand; see docs/RELEASING.md.
#
#   tools/release.sh --notes FILE             check everything, publish nothing
#   tools/release.sh --notes FILE --publish   then create the tag and the GitHub release
#
# Uses the variables of build.sh and CHROME (for npm run test:ui).
# --publish also needs the GitHub command line tool "gh", signed in.
set -eu
START=$PWD
cd "$(dirname "$0")/.."
. ./app.conf
. ./update.conf
fail() { echo "release.sh: $*" >&2; exit 1; }

NOTES=
PUBLISH=no
while [ $# -gt 0 ]; do
  case "$1" in
    --notes) [ $# -ge 2 ] || fail "--notes needs a file"; NOTES=$2; shift 2 ;;
    --publish) PUBLISH=yes; shift ;;
    *) fail "unknown option: $1" ;;
  esac
done
case "$NOTES" in ''|/*) ;; *) NOTES=$START/$NOTES ;; esac
[ -n "$NOTES" ] && [ -s "$NOTES" ] || fail "give a text file with release notes: --notes FILE"
[ -n "${CHROME:-}" ] || fail "set CHROME, so that the screen tests can run"
[ -n "$UPDATE_REPO" ] || fail "UPDATE_REPO in update.conf is empty"
unset SHOTS # the screen tests must not write pictures into a folder set for something else
TOOLS=${ANDROID_HOME:-$HOME/Android/Sdk}/build-tools/${BUILD_TOOLS:-35.0.0}
TAG=v$VERSION_NAME
API=https://api.github.com/repos/$UPDATE_REPO
TEMP=$(mktemp -d)
trap 'rm -rf "$TEMP"' EXIT

# The app accepts only versions like 1.2 or 1.2.3.
printf '%s\n' "$VERSION_NAME" | grep -Eq '^[0-9]{1,6}(\.[0-9]{1,6}){1,3}$' || fail "VERSION_NAME must be numbers and dots: $VERSION_NAME"

echo "== Clean tree"
[ -z "$(git status --porcelain)" ] || fail "there are changes that are not committed"
COMMIT=$(git rev-parse HEAD)

echo "== Newer than the latest release"
CODE=$(curl -sS --proto '=https' -o "$TEMP/latest.json" -w '%{http_code}' -L "$API/releases/latest") || fail "GitHub cannot be reached"
case "$CODE" in
  404) echo "No release yet" ;;
  200)
    LAST=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).tag_name' "$TEMP/latest.json")
    git rev-parse -q --verify "refs/tags/$LAST" >/dev/null || fail "tag $LAST is missing here. Run: git fetch --tags"
    git show "$LAST:app.conf" >"$TEMP/app.conf" || fail "cannot read app.conf of $LAST"
    LAST_CODE=$(. "$TEMP/app.conf"; echo "$VERSION_CODE")
    [ "$VERSION_CODE" -gt "$LAST_CODE" ] || fail "VERSION_CODE $VERSION_CODE is not higher than $LAST_CODE in $LAST"
    NEWEST=$(printf '%s\n' "${LAST#v}" "$VERSION_NAME" | sort -V | tail -n 1)
    [ "$NEWEST" = "$VERSION_NAME" ] && [ "${LAST#v}" != "$VERSION_NAME" ] || fail "VERSION_NAME $VERSION_NAME is not higher than $LAST"
    echo "Latest is $LAST ($LAST_CODE)" ;;
  *) fail "GitHub answered with code $CODE" ;;
esac
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then fail "tag $TAG already exists"; fi

echo "== Tests"
npm test >"$TEMP/test.log" 2>&1 || { cat "$TEMP/test.log"; fail "npm test failed"; }
if grep -q ' skipped [1-9]' "$TEMP/test.log"; then fail "some tests were skipped. Set JAVA_HOME."; fi
npm run test:ui >"$TEMP/ui.log" 2>&1 || { cat "$TEMP/ui.log"; fail "npm run test:ui failed"; }

echo "== Build"
./build.sh
FILE=$(printf %s "$APP_NAME" | tr -cd 'A-Za-z0-9')-$VERSION_NAME.apk
APK=dist/$FILE
[ -f "$APK" ] || fail "$APK was not built. Is the release key missing?"
if [ -n "${JAVA_HOME:-}" ]; then PATH=$JAVA_HOME/bin:$PATH; export PATH; fi
"$TOOLS/apksigner" verify --print-certs "$APK" >"$TEMP/certs"
CERTS=$(sed -n 's/.*certificate SHA-256 digest: //p' "$TEMP/certs" | sort -u)
[ "$CERTS" = "$UPDATE_CERT" ] || fail "signed with the wrong certificate: $CERTS"
"$TOOLS/aapt2" dump badging "$APK" >"$TEMP/badging"
grep -q "^package: name='$APP_ID' versionCode='$VERSION_CODE' versionName='$VERSION_NAME'" "$TEMP/badging" || fail "the APK has the wrong ID or version"
SIZE=$(wc -c <"$APK" | tr -d ' ')
[ "$SIZE" -le 52428800 ] || fail "the APK is over the app's 50 MB limit for updates"
(cd dist && sha256sum "$FILE" >"$FILE.sha256")
SHA=$(cut -d ' ' -f 1 "$APK.sha256")
[ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$COMMIT" ] || fail "the tree changed during the build"

echo
echo "Ready: $TAG (version code $VERSION_CODE), commit $COMMIT"
echo "  $APK, $SIZE bytes"
echo "  SHA-256 $SHA"
if [ "$PUBLISH" = no ]; then
  echo "Nothing was published. Add --publish to create the tag and the release on $UPDATE_REPO."
  exit 0
fi

command -v gh >/dev/null || fail "gh is not installed"
gh api "repos/$UPDATE_REPO/commits/$COMMIT" --silent || fail "push commit $COMMIT to GitHub first"
# As a draft first: phones must never see a release whose files are missing or wrong.
gh release create "$TAG" "$APK" "$APK.sha256" --repo "$UPDATE_REPO" --target "$COMMIT" \
  --title "$APP_NAME $VERSION_NAME" --notes-file "$NOTES" --draft
FOUND=$(gh release view "$TAG" --repo "$UPDATE_REPO" --json assets --jq ".assets[] | select(.name == \"$FILE\") | .digest")
[ "$FOUND" = "sha256:$SHA" ] || fail "GitHub reports another checksum ($FOUND). The release is still a draft; delete it."
gh release edit "$TAG" --repo "$UPDATE_REPO" --draft=false --latest
echo "Published $TAG. Run git fetch --tags, then check for updates on a phone with the previous version."
