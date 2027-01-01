package app.ampremote;

import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Every decision of the updater. No Android parts, so tests run it anywhere. */
final class UpdateRules {
    static final long DAY = 24L * 60 * 60 * 1000;
    static final long MAX_APK = 50L * 1024 * 1024;
    static final int MAX_REPLY = 512 * 1024;
    static final int MAX_NOTES = 600;
    static final int MAX_NOTE_LINES = 12;
    static final int MAX_REDIRECTS = 5;

    /** The only hosts the app may contact. Exact names, no wildcards. */
    static final Set<String> API_HOSTS = Set.of("api.github.com");
    /** github.com answers with a redirect to the second host, which has the file. */
    static final Set<String> FILE_HOSTS = Set.of("github.com", "release-assets.githubusercontent.com");

    private static final Pattern VERSION = Pattern.compile("v?([0-9]{1,6}(?:\\.[0-9]{1,6}){1,3})");
    private static final Pattern DIGEST = Pattern.compile("sha256:([0-9a-fA-F]{64})");
    private static final Pattern REPO = Pattern.compile("[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\\.)[A-Za-z0-9._-]{1,100}");

    private UpdateRules() { }

    /** A published version. Only made by {@link #release}. */
    static final class Release {
        final String tag;
        final String version;
        final String asset;
        final long size;
        final String sha256;
        final String notes;

        Release(String tag, String version, String asset, long size, String sha256, String notes) {
            this.tag = tag;
            this.version = version;
            this.asset = asset;
            this.size = size;
            this.sha256 = sha256;
            this.notes = notes;
        }
    }

    /** What Android says about an app: the installed one, or one in a file. */
    static final class Identity {
        final String packageName;
        final long versionCode;
        /** SHA-256 of the current certificate, or of all if there are several signers. */
        final Set<String> signers;
        /** The current certificate and the earlier ones it has proof of replacing. */
        final Set<String> history;

        Identity(String packageName, long versionCode, Set<String> signers, Set<String> history) {
            this.packageName = packageName;
            this.versionCode = versionCode;
            this.signers = Set.copyOf(signers);
            this.history = Set.copyOf(history);
        }
    }

    // ---- When to check, and what to offer ----

    /** At most one automatic check a day. A clock that was set back does not block it. */
    static boolean due(long now, long last) {
        return last <= 0 || now < last || now - last >= DAY;
    }

    static boolean validRepo(String repo) {
        return repo != null && REPO.matcher(repo).matches();
    }

    /** "v1.2.0" gives "1.2.0". Null for anything that is not a plain version. */
    static String version(String tag) {
        Matcher match = VERSION.matcher(tag == null ? "" : tag);
        return match.matches() ? match.group(1) : null;
    }

    /** Compares two plain versions number by number. A missing part counts as 0. */
    static int compare(String left, String right) {
        String[] a = left.split("\\.");
        String[] b = right.split("\\.");
        for (int i = 0; i < Math.max(a.length, b.length); i++) {
            int difference = Integer.compare(i < a.length ? Integer.parseInt(a[i]) : 0,
                    i < b.length ? Integer.parseInt(b[i]) : 0);
            if (difference != 0) return difference;
        }
        return 0;
    }

    /** Whether to show a release. "Skip" hides it from automatic checks only. */
    static boolean offer(String installed, String found, String skipped, boolean manual) throws UpdateException {
        String current = version(installed);
        if (current == null) throw new UpdateException("This copy has an unusual version number, so it cannot be compared with releases.");
        return compare(found, current) > 0 && (manual || !found.equals(skipped));
    }

    // ---- Reading GitHub's answer ----

    /**
     * Reads the reply of GitHub's "latest release" request. The file must be named
     * exactly "Name-version.apk", so other APK files in a release are ignored.
     */
    static Release release(String reply, String appName) throws UpdateException {
        try {
            Map<?, ?> root = (Map<?, ?>) Json.parse(reply);
            if (!Boolean.FALSE.equals(root.get("draft")) || !Boolean.FALSE.equals(root.get("prerelease"))) {
                throw new UpdateException("The newest release is not a finished version.");
            }
            String tag = (String) root.get("tag_name");
            String version = version(tag);
            if (version == null) throw new UpdateException("The newest release has an unusual version number.");
            String wanted = appName + "-" + version + ".apk";
            Map<?, ?> file = null;
            for (Object item : (List<?>) root.get("assets")) {
                Map<?, ?> asset = (Map<?, ?>) item;
                if (!wanted.equals(asset.get("name")) || !"uploaded".equals(asset.get("state"))) continue;
                if (file != null) throw unreadable(null);
                file = asset;
            }
            if (file == null) throw new UpdateException("Version " + version + " has no file for this app yet.");
            long size = (Long) file.get("size");
            if (size <= 0 || size > MAX_APK) throw new UpdateException("The update file has an unexpected size.");
            Object given = file.get("digest");
            Matcher digest = DIGEST.matcher(given == null ? "" : (String) given);
            if (!digest.matches()) throw new UpdateException("The release has no checksum, so the update cannot be checked.");
            return new Release(tag, version, wanted, size, digest.group(1).toLowerCase(Locale.ROOT),
                    notes((String) root.get("body")));
        } catch (IllegalArgumentException | ClassCastException | NullPointerException malformed) {
            throw unreadable(malformed);
        }
    }

    static UpdateException unreadable(Throwable cause) {
        return new UpdateException("GitHub sent an answer that the app does not understand.", cause);
    }

    /** Short plain text. Hidden and direction-changing characters are removed; the page never treats it as HTML. */
    static String notes(String body) {
        if (body == null) return "";
        // Enough for the limit below, so that a huge text costs nothing.
        String text = body.length() > 8 * MAX_NOTES ? body.substring(0, 8 * MAX_NOTES) : body;
        text = visible(text.replace("\r\n", "\n").replace('\r', '\n').replace('\t', ' '))
                .replaceAll("(?m)^ *#{1,6} +", "").replaceAll("(?m) +$", "")
                .replaceAll("\n{3,}", "\n\n").strip();
        boolean cut = body.length() > 8 * MAX_NOTES;
        int end = 0;
        for (int line = 0; line < MAX_NOTE_LINES && end >= 0; line++) end = text.indexOf('\n', end + 1);
        if (end > 0) {
            text = text.substring(0, end);
            cut = true;
        }
        if (text.codePointCount(0, text.length()) > MAX_NOTES) {
            text = text.substring(0, text.offsetByCodePoints(0, MAX_NOTES));
            cut = true;
        }
        return cut ? text.stripTrailing() + "…" : text;
    }

    private static String visible(String text) {
        StringBuilder result = new StringBuilder(text.length());
        text.codePoints().filter((c) -> {
            int type = Character.getType(c);
            return c == '\n' || type != Character.CONTROL && type != Character.FORMAT && type != Character.SURROGATE
                    && type != Character.PRIVATE_USE && type != Character.LINE_SEPARATOR && type != Character.PARAGRAPH_SEPARATOR;
        }).forEach(result::appendCodePoint);
        return result.toString();
    }

    // ---- Addresses ----

    static URI latestUrl(String repo) {
        return URI.create("https://api.github.com/repos/" + repo + "/releases/latest");
    }

    /** Built here from checked parts. An address in the reply is never used. */
    static URI fileUrl(String repo, Release release) {
        return URI.create("https://github.com/" + repo + "/releases/download/" + release.tag + "/" + release.asset);
    }

    static boolean allowed(URI address, Set<String> hosts) {
        return "https".equalsIgnoreCase(address.getScheme()) && address.getHost() != null
                && hosts.contains(address.getHost().toLowerCase(Locale.ROOT))
                && address.getRawUserInfo() == null && (address.getPort() == -1 || address.getPort() == 443);
    }

    static URI redirect(URI from, String location, Set<String> hosts) throws UpdateException {
        try {
            URI to = from.resolve(new URI(location == null ? "" : location));
            if (location != null && allowed(to, hosts)) return to;
        } catch (URISyntaxException | IllegalArgumentException malformed) {
            // Refused below.
        }
        throw new UpdateException("The update server pointed to an address that is not allowed. Nothing was downloaded from it.");
    }

    // ---- Checking the file ----

    static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static String hex(byte[] value) {
        StringBuilder text = new StringBuilder(value.length * 2);
        for (byte b : value) text.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
        return text.toString();
    }

    static void checkBytes(Release release, long size, byte[] sha256) throws UpdateException {
        if (size != release.size) throw new UpdateException("The download is not complete. Try again.");
        if (!MessageDigest.isEqual(hex(sha256).getBytes(StandardCharsets.US_ASCII),
                release.sha256.getBytes(StandardCharsets.US_ASCII))) {
            throw new UpdateException("The downloaded file does not match the published checksum, so it was deleted.");
        }
    }

    /** Android repeats these checks. Doing them here gives a clear message early. */
    static void checkApk(Identity installed, Identity update) throws UpdateException {
        if (update == null) throw new UpdateException("The downloaded file is not a valid app, so it was deleted.");
        if (!installed.packageName.equals(update.packageName)) {
            throw new UpdateException("The downloaded file is a different app, so it was deleted.");
        }
        if (!sameOwner(installed, update)) {
            throw new UpdateException("The downloaded file is signed by someone else, so it was deleted.");
        }
        if (update.versionCode <= installed.versionCode) {
            throw new UpdateException("The downloaded file is not newer than this version, so it was deleted.");
        }
    }

    /**
     * Same rule as Android: with one signer, the update's signer must be the
     * installed one, or carry proof that it replaced it. Several signers must
     * all be the same.
     */
    private static boolean sameOwner(Identity installed, Identity update) {
        if (installed.signers.isEmpty() || update.signers.isEmpty()) return false;
        if (installed.signers.size() > 1 || update.signers.size() > 1) return installed.signers.equals(update.signers);
        Set<String> known = new HashSet<>(update.history);
        known.addAll(update.signers);
        return known.containsAll(installed.signers);
    }

    /** Whether published releases, signed with this certificate, can update the installed app. */
    static boolean canUpdate(Identity installed, String releaseCertificate) {
        return installed.signers.equals(Set.of(releaseCertificate.toLowerCase(Locale.ROOT)));
    }

    /** Room for the download, Android's copy and the installed app. */
    static boolean enoughSpace(long free, long size) {
        return free >= 3 * size + 20L * 1024 * 1024;
    }

    /** Explains a PackageInstaller status (its STATUS_FAILURE values). */
    static String installMessage(int status) {
        switch (status) {
            case 2: return "Android or a security app blocked the update. Nothing was changed.";
            case 3: return "The update was cancelled. Nothing was changed.";
            case 4: return "Android could not read the update file. Nothing was changed.";
            case 5: return "The update conflicts with the installed app, for example because it is signed with another key. Nothing was changed.";
            case 6: return "There is not enough free storage to install the update. Free some space and try again.";
            case 7: return "This update does not work on this phone. Nothing was changed.";
            case 8: return "Android took too long to install the update. Try again.";
            default: return "Android could not install the update. Nothing was changed.";
        }
    }
}
