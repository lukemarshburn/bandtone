#!/bin/sh
# Build, sign and check the APK. No Gradle and no downloads.
#
#   ANDROID_HOME       Android SDK (default: ~/Android/Sdk) with platform 35 and build-tools 35.0.0
#   JAVA_HOME          JDK 17 or newer (default: javac on the PATH)
#   KEYSTORE           release keystore (default: ~/.config/bandtone/release.keystore)
#   KEYSTORE_PASSWORD_FILE   file holding its password (default: "password" next to the keystore)
#   KEY_ALIAS          key name (default: release)
#
# Without a release key, a debug key is made in .debug/ and the file name ends
# in "-debug". An app signed with one key cannot update one signed with another.
set -eu
cd "$(dirname "$0")"
. ./app.conf
. ./update.conf

SDK=${ANDROID_HOME:-$HOME/Android/Sdk}
TOOLS=$SDK/build-tools/${BUILD_TOOLS:-35.0.0}
PLATFORM=$SDK/platforms/android-35/android.jar
if [ -n "${JAVA_HOME:-}" ]; then PATH=$JAVA_HOME/bin:$PATH; export PATH; fi
fail() { echo "build.sh: $*" >&2; exit 1; }
command -v javac >/dev/null || fail "no JDK found. Set JAVA_HOME."
[ -f "$PLATFORM" ] || fail "Android platform 35 not found. Set ANDROID_HOME."
[ -x "$TOOLS/aapt2" ] || fail "build-tools not found in $TOOLS"

SUFFIX=
if [ -n "${KEYSTORE:-}" ]; then
  [ -f "$KEYSTORE" ] || fail "KEYSTORE does not exist: $KEYSTORE"
else
  KEYSTORE=${XDG_CONFIG_HOME:-$HOME/.config}/bandtone/release.keystore
  if [ ! -f "$KEYSTORE" ]; then
    KEYSTORE=.debug/debug.keystore
    KEYSTORE_PASSWORD_FILE=.debug/password
    KEY_ALIAS=release
    SUFFIX=-debug
    if [ ! -f "$KEYSTORE" ]; then
      mkdir -p .debug
      echo android >"$KEYSTORE_PASSWORD_FILE"
      keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -storepass:file "$KEYSTORE_PASSWORD_FILE" \
        -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Debug" 2>/dev/null
    fi
    echo "No release key: signing with a local debug key."
  fi
fi
PASSWORD_FILE=${KEYSTORE_PASSWORD_FILE:-$(dirname "$KEYSTORE")/password}
[ -f "$PASSWORD_FILE" ] || fail "password file not found: $PASSWORD_FILE"

OUT=build
rm -rf "$OUT"
mkdir -p "$OUT/res/values" "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/assets" dist

# The name is data: escape it for XML/HTML, and for sed.
NAME_XML=$(printf %s "$APP_NAME" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g')
NAME_SED=$(printf %s "$NAME_XML" | sed -e 's/[\\&|]/\\&/g')
printf '<?xml version="1.0" encoding="utf-8"?>\n<resources><string name="app_name">"%s"</string></resources>\n' \
  "$(printf %s "$NAME_XML" | sed "s/'/\\\\'/g")" >"$OUT/res/values/app_name.xml"
FILE_NAME=$(printf %s "$APP_NAME" | tr -cd 'A-Za-z0-9')
case "$UPDATE_REPO$UPDATE_CERT" in *[!A-Za-z0-9._/-]*) fail "unexpected characters in update.conf" ;; esac
printf '<?xml version="1.0" encoding="utf-8"?>\n<resources>%s%s%s</resources>\n' \
  "<string name=\"update_repo\" translatable=\"false\">$UPDATE_REPO</string>" \
  "<string name=\"update_cert\" translatable=\"false\">\"$UPDATE_CERT\"</string>" \
  "<string name=\"update_asset\" translatable=\"false\">\"$FILE_NAME\"</string>" >"$OUT/res/values/update.xml"
cp -R app/assets/www "$OUT/assets/www"
sed "s|@APP_NAME@|$NAME_SED|g" app/assets/www/index.html >"$OUT/assets/www/index.html"

"$TOOLS/aapt2" compile --dir app/res -o "$OUT/res.zip"
"$TOOLS/aapt2" compile --dir "$OUT/res" -o "$OUT/name.zip"
"$TOOLS/aapt2" link -o "$OUT/base.apk" -I "$PLATFORM" --manifest app/AndroidManifest.xml \
  --rename-manifest-package "$APP_ID" --version-name "$VERSION_NAME" --version-code "$VERSION_CODE" \
  --min-sdk-version 31 --target-sdk-version 35 -A "$OUT/assets" --java "$OUT/gen" \
  --proguard "$OUT/unused.txt" "$OUT/res.zip" "$OUT/name.zip"

find app/src "$OUT/gen" -name '*.java' >"$OUT/sources.txt"
javac -Xlint:all -Xlint:-options -Werror -source 17 -target 17 -encoding UTF-8 -classpath "$PLATFORM" \
  -d "$OUT/classes" @"$OUT/sources.txt"
find "$OUT/classes" -name '*.class' >"$OUT/classes.txt"
"$TOOLS/d8" --release --min-api 31 --lib "$PLATFORM" --output "$OUT/dex" @"$OUT/classes.txt"

(cd "$OUT/dex" && jar --update --file ../base.apk --no-manifest classes.dex)
"$TOOLS/zipalign" -f -p 4 "$OUT/base.apk" "$OUT/aligned.apk"
APK=dist/$FILE_NAME-$VERSION_NAME$SUFFIX.apk
"$TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-key-alias "${KEY_ALIAS:-release}" \
  --ks-pass "file:$PASSWORD_FILE" --v1-signing-enabled false --v2-signing-enabled true --out "$APK" "$OUT/aligned.apk"
rm -f "$APK.idsig"

"$TOOLS/zipalign" -c -p 4 "$APK"
"$TOOLS/apksigner" verify "$APK"
# The page must stay offline, and no permission may slip in unnoticed.
FOUND=$("$TOOLS/aapt2" dump permissions "$APK" | sed -n "s/^uses-permission: name='\([^']*\)'.*/\1/p" | sed 's/^android.permission.//' | sort | tr '\n' ' ')
WANTED="ACCESS_NETWORK_STATE BLUETOOTH_CONNECT BLUETOOTH_SCAN FOREGROUND_SERVICE FOREGROUND_SERVICE_CONNECTED_DEVICE INTERNET REQUEST_INSTALL_PACKAGES "
[ "$FOUND" = "$WANTED" ] || fail "unexpected permissions: $FOUND"
echo "Built $APK"
