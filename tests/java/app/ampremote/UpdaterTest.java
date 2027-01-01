package app.ampremote;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;

import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;

/**
 * Runs the updater's rules and its real networking code against a local HTTPS
 * server. Started by tests/updater.test.js, which reports each line.
 * Arguments: a keystore for "localhost" and its password.
 */
public final class UpdaterTest {
    private interface Body { void run() throws Exception; }
    private interface Handler { void handle(HttpExchange exchange) throws IOException; }

    private static final String REPO = "someone/bandtone";
    private static final String OLD = "a".repeat(64);
    private static final String NEW = "b".repeat(64);
    private static final byte[] APK = new byte[200_000];
    private static final List<String> log = Collections.synchronizedList(new ArrayList<>());
    private static final List<String> headers = Collections.synchronizedList(new ArrayList<>());
    private static HttpsServer server;
    private static SSLContext tls;
    private static volatile Handler handler;

    private UpdaterTest() { }

    // ---- Helpers ----

    private static void test(String name, Body body) {
        log.clear();
        headers.clear();
        try {
            body.run();
            System.out.println("ok " + name);
        } catch (Throwable error) {
            StackTraceElement at = Arrays.stream(error.getStackTrace()).filter((s) -> s.getClassName().contains("UpdaterTest")
                    && !s.getMethodName().matches("equal|check|refused")).findFirst().orElse(null);
            System.out.println("not ok " + name + " | " + error + " at " + at);
        }
    }

    private static void equal(Object wanted, Object found) {
        if (!java.util.Objects.equals(wanted, found)) throw new AssertionError("wanted <" + wanted + "> but got <" + found + ">");
    }

    private static void check(boolean good) {
        if (!good) throw new AssertionError("not true");
    }

    /** The body must fail with a message for the user that contains the text. */
    private static void refused(String text, Body body) throws Exception {
        try {
            body.run();
        } catch (UpdateException expected) {
            if (!expected.getMessage().contains(text)) throw new AssertionError("wrong message: " + expected.getMessage());
            return;
        }
        throw new AssertionError("was not refused: " + text);
    }

    private static String sha(byte[] data) {
        return UpdateRules.hex(UpdateRules.sha256().digest(data));
    }

    private static String asset(String name, long size, String digest) {
        return "{\"name\":\"" + name + "\",\"state\":\"uploaded\",\"size\":" + size + ",\"digest\":" + digest
                + ",\"browser_download_url\":\"https://evil.example/" + name + "\"}";
    }

    private static String good() {
        return asset("BandTone-0.2.0.apk", APK.length, "\"sha256:" + sha(APK) + "\"");
    }

    private static String reply(String tag, String flags, String body, String... assets) {
        return "{\"tag_name\":\"" + tag + "\"," + flags + ",\"body\":" + body + ",\"assets\":[" + String.join(",", assets) + "]}";
    }

    private static final String FINAL = "\"draft\":false,\"prerelease\":false";

    private static UpdateRules.Release parse(String reply) throws UpdateException {
        return UpdateRules.release(reply, "BandTone");
    }

    private static UpdateRules.Release release() throws UpdateException {
        return parse(reply("v0.2.0", FINAL, "null", good()));
    }

    private static UpdateRules.Identity app(String name, long code, String signer, String... history) {
        return new UpdateRules.Identity(name, code, Set.of(signer), history.length == 0 ? Set.of(signer) : Set.of(history));
    }

    private static void send(HttpExchange exchange, int code, byte[] body) throws IOException {
        exchange.sendResponseHeaders(code, body.length == 0 ? -1 : body.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(body);
        }
    }

    private static void redirect(HttpExchange exchange, int code, String to) throws IOException {
        if (to != null) exchange.getResponseHeaders().set("Location", to);
        send(exchange, code, new byte[0]);
    }

    private static UpdateClient client() {
        UpdateClient client = new UpdateClient(REPO, "BandTone", "0.1.0", (url) -> {
            // Same connection class as on the phone, sent to the local server.
            log.add(url.toString());
            URL local = new URL("https", "localhost", server.getAddress().getPort(), url.getFile());
            HttpsURLConnection connection = (HttpsURLConnection) local.openConnection();
            connection.setSSLSocketFactory(tls.getSocketFactory());
            return connection;
        });
        client.connectTimeout = 2000;
        client.readTimeout = 700;
        return client;
    }

    private static byte[] download(UpdateRules.Release release) throws UpdateException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        client().download(release, out, (bytes) -> { }, () -> false);
        return out.toByteArray();
    }

    // ---- Tests ----

    public static void main(String[] args) throws Exception {
        for (int i = 0; i < APK.length; i++) APK[i] = (byte) (i * 31 >> 3);
        KeyStore keys = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(args[0])) {
            keys.load(in, args[1].toCharArray());
        }
        KeyManagerFactory own = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        own.init(keys, args[1].toCharArray());
        KeyStore trusted = KeyStore.getInstance("PKCS12");
        trusted.load(null, null);
        trusted.setCertificateEntry("local", keys.getCertificate("local"));
        TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trust.init(trusted);
        tls = SSLContext.getInstance("TLS");
        tls.init(own.getKeyManagers(), trust.getTrustManagers(), null);
        server = HttpsServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.setHttpsConfigurator(new HttpsConfigurator(tls));
        ExecutorService threads = Executors.newCachedThreadPool();
        server.setExecutor(threads);
        server.createContext("/", (exchange) -> {
            headers.add(new TreeMap<>(exchange.getRequestHeaders()).toString());
            try {
                handler.handle(exchange);
            } finally {
                exchange.close();
            }
        });
        server.start();
        try {
            rules();
            network();
        } finally {
            server.stop(0);
            threads.shutdownNow();
        }
    }

    private static void rules() {
        test("versions are compared number by number", () -> {
            check(UpdateRules.compare("0.10.0", "0.9.9") > 0);
            check(UpdateRules.compare("1.0", "1.0.0") == 0);
            check(UpdateRules.compare("0.1.9", "0.2") < 0);
            equal("1.2.3", UpdateRules.version("v1.2.3"));
            for (String bad : new String[] {null, "", "1", "v1.2-beta", "1.2/../..", "1..2", " 1.2", "1.2\n", "9999999.1"}) equal(null, UpdateRules.version(bad));
        });
        test("lower, equal and skipped versions are not offered", () -> {
            check(!UpdateRules.offer("0.2.0", "0.1.0", null, true));
            check(!UpdateRules.offer("0.2.0", "0.2.0", null, true));
            check(UpdateRules.offer("0.1.0", "0.2.0", null, false));
            check(!UpdateRules.offer("0.1.0", "0.2.0", "0.2.0", false));
            check(UpdateRules.offer("0.1.0", "0.2.0", "0.2.0", true));
            check(UpdateRules.offer("0.1.0", "0.3.0", "0.2.0", false));
            refused("unusual version", () -> UpdateRules.offer("dev", "0.2.0", null, true));
        });
        test("automatic checks run at most once a day", () -> {
            long now = 1_800_000_000_000L;
            check(UpdateRules.due(now, 0));
            check(!UpdateRules.due(now, now));
            check(!UpdateRules.due(now, now - UpdateRules.DAY + 1));
            check(UpdateRules.due(now, now - UpdateRules.DAY));
            check(UpdateRules.due(now, now + 1)); // the clock was set back
        });
        test("a normal release is read", () -> {
            UpdateRules.Release release = parse(reply("v0.2.0", FINAL, "\"New tab\"", good()));
            equal("0.2.0", release.version);
            equal((long) APK.length, release.size);
            equal(sha(APK), release.sha256);
            equal("New tab", release.notes);
            equal("https://github.com/someone/bandtone/releases/download/v0.2.0/BandTone-0.2.0.apk", UpdateRules.fileUrl(REPO, release).toString());
        });
        test("drafts and prereleases are refused", () -> {
            refused("not a finished", () -> parse(reply("v0.2.0", "\"draft\":true,\"prerelease\":false", "null", good())));
            refused("not a finished", () -> parse(reply("v0.2.0", "\"draft\":false,\"prerelease\":true", "null", good())));
            refused("not a finished", () -> parse(reply("v0.2.0", "\"draft\":false", "null", good())));
        });
        test("with several APK files, only the exact name counts", () -> {
            String other = "\"sha256:" + OLD + "\"";
            equal(sha(APK), parse(reply("v0.2.0", FINAL, "null", asset("BandTone-0.2.0-debug.apk", 5, other),
                    asset("Other.apk", 5, other), good(), asset("BandTone-0.2.0.apk.sha256", 90, other))).sha256);
            refused("no file", () -> parse(reply("v0.2.0", FINAL, "null", asset("BandTone-0.2.0-debug.apk", 5, other), asset("BandTone-0.1.0.apk", 5, other))));
            refused("does not understand", () -> parse(reply("v0.2.0", FINAL, "null", good(), good())));
        });
        test("a missing file, digest or sensible size is refused", () -> {
            refused("no file", () -> parse(reply("v0.2.0", FINAL, "null")));
            refused("no file", () -> parse(reply("v0.2.0", FINAL, "null", good().replace("uploaded", "starter"))));
            for (String digest : new String[] {"null", "\"\"", "\"md5:abcd\"", "\"sha256:abcd\""}) {
                refused("no checksum", () -> parse(reply("v0.2.0", FINAL, "null", asset("BandTone-0.2.0.apk", 5, digest))));
            }
            String digest = "\"sha256:" + OLD + "\"";
            for (long size : new long[] {0, -1, UpdateRules.MAX_APK + 1}) {
                refused("unexpected size", () -> parse(reply("v0.2.0", FINAL, "null", asset("BandTone-0.2.0.apk", size, digest))));
            }
        });
        test("malformed replies are refused", () -> {
            for (String bad : new String[] {"", "<html>", "[]", "null", "{}", "{\"a\":1}x", "{\"draft\":false,\"draft\":true}", "[".repeat(5000),
                "\"\\u12", reply("v0.2.0", FINAL, "5", good()), reply("v0.2.0", FINAL, "null", "7"),
                reply("v0.2.0", FINAL, "null", good()).replace("" + APK.length, "1.5"), good().substring(9)}) {
                try {
                    parse(bad);
                } catch (UpdateException expected) {
                    continue;
                }
                throw new AssertionError("accepted " + bad);
            }
            refused("unusual version", () -> parse(reply("nightly", FINAL, "null", good())));
            refused("unusual version", () -> parse(reply("v1.0/../../x", FINAL, "null", good())));
        });
        test("JSON text and numbers are read correctly", () -> {
            equal("a\"\\/\b\f\n\r\té😀", Json.parse(" \"a\\\"\\\\\\/\\b\\f\\n\\r\\t\\u00e9\\ud83d\\ude00\" "));
            equal(List.of(0L, -12L, 1.5, 200.0, true), Json.parse("[0,-12,1.5,2e2,true]"));
        });
        test("release notes are short plain text", () -> {
            equal("", UpdateRules.notes(null));
            equal("What is new\n- One\n\n- Two", UpdateRules.notes("## What is new\r\n- One  \r\n\r\n\r\n\r\n- Two\n"));
            equal("<script>alert(1)</script>", UpdateRules.notes("<script>alert(1)</script>")); // the page shows it as text
            equal("abcd", UpdateRules.notes("a\u202eb\u0000c\u200bd\u2028"));
            String longText = UpdateRules.notes("😀".repeat(1_000_000));
            equal(UpdateRules.MAX_NOTES + 1, longText.codePointCount(0, longText.length()));
            check(longText.endsWith("😀…"));
            equal(UpdateRules.MAX_NOTE_LINES, UpdateRules.notes("line\n".repeat(500)).split("\n").length);
            equal(UpdateRules.MAX_NOTE_LINES, UpdateRules.notes("line\n".repeat(12)).split("\n").length);
            check(!UpdateRules.notes("line\n".repeat(12)).endsWith("…"));
        });
        test("only exact HTTPS hosts are allowed", () -> {
            for (String good : new String[] {"https://github.com/a", "https://GITHUB.com:443/a", "https://release-assets.githubusercontent.com/x?y=z"}) {
                check(UpdateRules.allowed(URI.create(good), UpdateRules.FILE_HOSTS));
            }
            for (String bad : new String[] {"http://github.com/a", "https://github.com:8443/a", "https://github.com.evil.example/", "https://evil.example/github.com",
                "https://x@github.com/", "https://raw.githubusercontent.com/", "https://api.github.com/", "https://www.github.com/", "https://github.com./", "file:///etc/hosts", "/a", "https:/a"}) {
                if (UpdateRules.allowed(URI.create(bad), UpdateRules.FILE_HOSTS)) throw new AssertionError("allowed " + bad);
            }
            check(!UpdateRules.allowed(URI.create("https://github.com/"), UpdateRules.API_HOSTS));
        });
        test("repository names are checked", () -> {
            check(UpdateRules.validRepo("lukemarshburn/bandtone"));
            for (String bad : new String[] {null, "", "a", "a/b/c", "a/..", "a/b?c", "https://x/y", "a/b\n"}) check(!UpdateRules.validRepo(bad));
        });
        test("a wrong size or a changed file is refused", () -> {
            UpdateRules.Release release = release();
            UpdateRules.checkBytes(release, APK.length, UpdateRules.sha256().digest(APK));
            refused("not complete", () -> UpdateRules.checkBytes(release, APK.length - 1, UpdateRules.sha256().digest(APK)));
            byte[] changed = APK.clone();
            changed[5]++;
            refused("checksum", () -> UpdateRules.checkBytes(release, APK.length, UpdateRules.sha256().digest(changed)));
        });
        test("only a newer version of this app with the same owner is accepted", () -> {
            UpdateRules.Identity installed = app("com.x", 5, OLD);
            UpdateRules.checkApk(installed, app("com.x", 6, OLD));
            refused("not a valid app", () -> UpdateRules.checkApk(installed, null));
            refused("different app", () -> UpdateRules.checkApk(installed, app("com.y", 6, OLD)));
            refused("not newer", () -> UpdateRules.checkApk(installed, app("com.x", 5, OLD)));
            refused("not newer", () -> UpdateRules.checkApk(installed, app("com.x", 4, OLD)));
            refused("someone else", () -> UpdateRules.checkApk(installed, app("com.x", 6, NEW)));
        });
        test("a replaced signing key needs proof", () -> {
            UpdateRules.checkApk(app("com.x", 5, OLD), app("com.x", 6, NEW, OLD, NEW));
            refused("someone else", () -> UpdateRules.checkApk(app("com.x", 5, NEW, OLD, NEW), app("com.x", 6, OLD)));
            UpdateRules.Identity two = new UpdateRules.Identity("com.x", 5, Set.of(OLD, NEW), Set.of());
            UpdateRules.checkApk(two, new UpdateRules.Identity("com.x", 6, Set.of(NEW, OLD), Set.of()));
            refused("someone else", () -> UpdateRules.checkApk(two, app("com.x", 6, OLD, OLD, NEW)));
            refused("someone else", () -> UpdateRules.checkApk(app("com.x", 5, OLD), new UpdateRules.Identity("com.x", 6, Set.of(), Set.of())));
            refused("someone else", () -> UpdateRules.checkApk(new UpdateRules.Identity("com.x", 5, Set.of(), Set.of()), app("com.x", 6, OLD)));
        });
        test("a build signed with another key offers no updates", () -> {
            check(UpdateRules.canUpdate(app("com.x", 1, OLD), OLD.toUpperCase(java.util.Locale.ROOT)));
            check(!UpdateRules.canUpdate(app("com.x", 1, NEW), OLD));
            check(!UpdateRules.canUpdate(app("com.x", 1, OLD), ""));
        });
        test("low storage and every installer result have a message", () -> {
            check(UpdateRules.enoughSpace(100L << 20, 1L << 20));
            check(!UpdateRules.enoughSpace(22L << 20, 1L << 20));
            Set<String> all = new java.util.HashSet<>();
            for (int status = 1; status <= 8; status++) all.add(UpdateRules.installMessage(status));
            equal(8, all.size());
            equal(UpdateRules.installMessage(1), UpdateRules.installMessage(99));
        });
    }

    private static void network() {
        test("a check asks GitHub once and sends only the app name and version", () -> {
            handler = (x) -> send(x, 200, reply("v0.2.0", FINAL, "null", good()).getBytes(StandardCharsets.UTF_8));
            equal("0.2.0", client().latest(() -> false).version);
            equal(List.of("https://api.github.com/repos/someone/bandtone/releases/latest"), List.copyOf(log));
            String sent = headers.get(0);
            check(sent.contains("User-agent=[BandTone/0.1.0]"));
            equal(Set.of("Accept", "Accept-encoding", "Cache-control", "Connection", "Host", "Pragma", "User-agent"),
                    Set.copyOf(Arrays.stream(sent.substring(1).split("\\](, |\\})")).map((h) -> h.split("=")[0]).toList()));
        });
        test("no release yet (404) is not an error", () -> {
            handler = (x) -> send(x, 404, "{\"message\":\"Not Found\"}".getBytes(StandardCharsets.UTF_8));
            equal(null, client().latest(() -> false));
        });
        test("rate limits, refusals and server errors are explained", () -> {
            handler = (x) -> {
                x.getResponseHeaders().set("X-RateLimit-Remaining", "0");
                send(x, 403, new byte[0]);
            };
            refused("limited number", () -> client().latest(() -> false));
            handler = (x) -> send(x, 429, new byte[0]);
            refused("limited number", () -> client().latest(() -> false));
            handler = (x) -> send(x, 403, new byte[0]);
            refused("code 403", () -> client().latest(() -> false));
            handler = (x) -> send(x, 503, new byte[0]);
            refused("has a problem", () -> client().latest(() -> false));
        });
        test("a renamed repository is followed on the same host only", () -> {
            handler = (x) -> {
                if (x.getRequestURI().getPath().startsWith("/repos/")) redirect(x, 301, "https://api.github.com/repositories/7/releases/latest");
                else send(x, 200, reply("v0.2.0", FINAL, "null", good()).getBytes(StandardCharsets.UTF_8));
            };
            equal("0.2.0", client().latest(() -> false).version);
            handler = (x) -> redirect(x, 302, "https://github.com/");
            refused("not allowed", () -> client().latest(() -> false));
        });
        test("slow, endless and broken answers end", () -> {
            handler = (x) -> pause(1500);
            refused("in time", () -> client().latest(() -> false));
            handler = (x) -> send(x, 200, new byte[UpdateRules.MAX_REPLY + 1]);
            refused("larger than expected", () -> client().latest(() -> false));
            handler = (x) -> {
                x.sendResponseHeaders(200, 0);
                for (int i = 0; i < 20; i++) {
                    x.getResponseBody().write(' ');
                    x.getResponseBody().flush();
                    pause(100);
                }
            };
            UpdateClient slow = client();
            slow.replyLimit = 500_000_000L;
            refused("in time", () -> slow.latest(() -> false));
            handler = (x) -> send(x, 200, "<html>".getBytes(StandardCharsets.UTF_8));
            refused("does not understand", () -> client().latest(() -> false));
        });
        test("a server with an untrusted certificate is refused", () -> {
            handler = (x) -> send(x, 200, reply("v0.2.0", FINAL, "null", good()).getBytes(StandardCharsets.UTF_8));
            UpdateClient strict = new UpdateClient(REPO, "BandTone", "0.1.0", (url) ->
                    (HttpsURLConnection) new URL("https", "localhost", server.getAddress().getPort(), url.getFile()).openConnection());
            refused("connection to GitHub failed", () -> strict.latest(() -> false));
            equal(0, headers.size());
        });
        test("a download follows GitHub's redirect and matches", () -> {
            handler = (x) -> {
                if (x.getRequestURI().getPath().startsWith("/someone/")) redirect(x, 302, "https://release-assets.githubusercontent.com/file?sig=1");
                else send(x, 200, APK);
            };
            check(Arrays.equals(APK, download(release())));
            equal(List.of("https://github.com/someone/bandtone/releases/download/v0.2.0/BandTone-0.2.0.apk",
                    "https://release-assets.githubusercontent.com/file?sig=1"), List.copyOf(log));
            check(headers.stream().allMatch((h) -> h.contains("User-agent=[BandTone/0.1.0]")));
        });
        test("redirects to other hosts or to http are refused before connecting", () -> {
            for (String bad : new String[] {"https://evil.example/x.apk", "http://release-assets.githubusercontent.com/x", "//evil.example/x", "https://github.com@evil.example/", "::", null}) {
                log.clear();
                handler = (x) -> {
                    if (log.size() > 1) send(x, 200, APK);
                    else redirect(x, 302, bad);
                };
                refused("not allowed", () -> download(release()));
                equal(1, log.size());
            }
        });
        test("a redirect loop ends", () -> {
            handler = (x) -> redirect(x, 302, x.getRequestURI().getPath());
            refused("kept redirecting", () -> download(release()));
            equal(UpdateRules.MAX_REDIRECTS + 1, log.size());
        });
        test("a tampered download is refused", () -> {
            byte[] changed = APK.clone();
            changed[APK.length - 1]++;
            handler = (x) -> send(x, 200, changed);
            refused("checksum", () -> download(release()));
        });
        test("a download with the wrong size is refused", () -> {
            handler = (x) -> send(x, 200, Arrays.copyOf(APK, APK.length + 1));
            refused("published size", () -> download(release()));
            handler = (x) -> { // no size announced
                x.sendResponseHeaders(200, 0);
                x.getResponseBody().write(Arrays.copyOf(APK, APK.length + 50_000));
            };
            refused("larger than expected", () -> download(release()));
        });
        test("a cut-off download is refused", () -> {
            handler = (x) -> { // announced in full, then the connection drops
                x.sendResponseHeaders(200, APK.length);
                x.getResponseBody().write(APK, 0, 90_000);
                x.getResponseBody().flush();
            };
            refused("ry again", () -> download(release())); // Java versions notice it in different places
            handler = (x) -> {
                x.sendResponseHeaders(200, 0);
                x.getResponseBody().write(APK, 0, 90_000);
                x.getResponseBody().close();
            };
            refused("not complete", () -> download(release()));
        });
        test("a deleted file is explained", () -> {
            handler = (x) -> send(x, 404, new byte[0]);
            refused("no longer on GitHub", () -> download(release()));
        });
        test("cancel stops a download midway", () -> {
            handler = (x) -> send(x, 200, APK);
            AtomicBoolean stop = new AtomicBoolean();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try {
                client().download(release(), out, (bytes) -> stop.set(true), stop::get);
                throw new AssertionError("not cancelled");
            } catch (CancellationException expected) {
                check(out.size() > 0 && out.size() < APK.length);
            }
        });
        test("a full disk is explained", () -> {
            handler = (x) -> send(x, 200, APK);
            refused("could not store", () -> client().download(release(), new OutputStream() {
                @Override
                public void write(int b) throws IOException {
                    throw new IOException("No space left on device");
                }
            }, (bytes) -> { }, () -> false));
        });
    }

    private static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        }
    }
}
