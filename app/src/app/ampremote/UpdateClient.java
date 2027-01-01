package app.ampremote;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.LongConsumer;

import javax.net.ssl.HttpsURLConnection;

/**
 * All networking of the app: HTTPS only, and only to the hosts in UpdateRules.
 * It sends the app's name and version and nothing else about the user or phone.
 */
final class UpdateClient {
    /** Lets the tests use a local server. */
    interface Opener {
        HttpsURLConnection open(URL url) throws IOException;
    }

    private static final int BUFFER = 32 * 1024;

    private final String repo;
    private final String appName;
    private final String agent;
    private final Opener opener;
    int connectTimeout = 10_000;
    int readTimeout = 15_000;
    /** Limits for a whole request, for a server that keeps sending very slowly. */
    long replyLimit = TimeUnit.SECONDS.toNanos(40);
    long fileLimit = TimeUnit.MINUTES.toNanos(30);

    UpdateClient(String repo, String appName, String appVersion, Opener opener) {
        if (!UpdateRules.validRepo(repo)) throw new IllegalArgumentException("Bad repository name");
        this.repo = repo;
        this.appName = appName;
        this.agent = appName + "/" + appVersion.replaceAll("[^A-Za-z0-9.-]", "");
        this.opener = opener;
    }

    /** The newest finished release, or null if none has been published. */
    UpdateRules.Release latest(BooleanSupplier cancelled) throws UpdateException {
        long end = System.nanoTime() + replyLimit;
        HttpsURLConnection connection = null;
        try {
            connection = request(UpdateRules.latestUrl(repo), UpdateRules.API_HOSTS, "application/vnd.github+json", cancelled);
            int code = connection.getResponseCode();
            if (code == HttpURLConnection.HTTP_NOT_FOUND) return null;
            checkCode(connection, code);
            ByteArrayOutputStream reply = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                copy(in, reply, UpdateRules.MAX_REPLY, end, cancelled, null, null);
            }
            return UpdateRules.release(new String(reply.toByteArray(), StandardCharsets.UTF_8), appName);
        } catch (IOException error) {
            throw network(error);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** Writes the update to out. Returns normally only if size and checksum are right. */
    void download(UpdateRules.Release release, OutputStream out, LongConsumer progress, BooleanSupplier cancelled)
            throws UpdateException {
        long end = System.nanoTime() + fileLimit;
        HttpsURLConnection connection = null;
        try {
            connection = request(UpdateRules.fileUrl(repo, release), UpdateRules.FILE_HOSTS, "application/octet-stream", cancelled);
            checkCode(connection, connection.getResponseCode());
            long announced = connection.getContentLengthLong();
            if (announced >= 0 && announced != release.size) {
                throw new UpdateException("The update file does not have the published size, so it was not downloaded.");
            }
            MessageDigest digest = UpdateRules.sha256();
            long size;
            try (InputStream in = connection.getInputStream()) {
                size = copy(in, out, release.size, end, cancelled, digest, progress);
            }
            UpdateRules.checkBytes(release, size, digest.digest());
        } catch (IOException error) {
            throw network(error);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** Opens the address and follows redirects by hand, checking each one first. */
    private HttpsURLConnection request(URI address, Set<String> hosts, String accept, BooleanSupplier cancelled)
            throws IOException, UpdateException {
        URI next = address;
        for (int hop = 0; hop <= UpdateRules.MAX_REDIRECTS; hop++) {
            stopIf(cancelled);
            if (!UpdateRules.allowed(next, hosts)) throw new IllegalStateException("Address not allowed");
            HttpsURLConnection connection = opener.open(next.toURL());
            boolean done = false;
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(connectTimeout);
                connection.setReadTimeout(readTimeout);
                connection.setUseCaches(false);
                // Android's own default would name the phone model.
                connection.setRequestProperty("User-Agent", agent);
                connection.setRequestProperty("Accept", accept);
                // Keeps the size in the reply equal to the size of the file.
                connection.setRequestProperty("Accept-Encoding", "identity");
                int code = connection.getResponseCode();
                if (code != 301 && code != 302 && code != 303 && code != 307 && code != 308) {
                    done = true;
                    return connection;
                }
                next = UpdateRules.redirect(next, connection.getHeaderField("Location"), hosts);
            } finally {
                if (!done) connection.disconnect();
            }
        }
        throw new UpdateException("The update server kept redirecting. Try again later.");
    }

    private static void checkCode(HttpURLConnection connection, int code) throws UpdateException {
        if (code == HttpURLConnection.HTTP_OK) return;
        if (code == 429 || code == HttpURLConnection.HTTP_FORBIDDEN && (connection.getHeaderField("Retry-After") != null
                || "0".equals(connection.getHeaderField("X-RateLimit-Remaining")))) {
            throw new UpdateException("GitHub allows only a limited number of checks from one network. Try again in an hour.");
        }
        if (code == HttpURLConnection.HTTP_NOT_FOUND) throw new UpdateException("The update file is no longer on GitHub. Check again.");
        throw new UpdateException(code >= 500 ? "GitHub has a problem at the moment. Try again later."
                : "GitHub refused the request (code " + code + ").");
    }

    private static long copy(InputStream in, OutputStream out, long limit, long end, BooleanSupplier cancelled,
            MessageDigest digest, LongConsumer progress) throws IOException, UpdateException {
        byte[] buffer = new byte[BUFFER];
        long total = 0;
        while (true) {
            stopIf(cancelled);
            int count = in.read(buffer);
            if (count < 0) return total;
            total += count;
            if (total > limit) throw new UpdateException("The answer is larger than expected, so it was thrown away.");
            if (System.nanoTime() - end > 0) throw new SocketTimeoutException();
            try {
                out.write(buffer, 0, count);
            } catch (IOException full) {
                throw new UpdateException("The phone could not store the update. Free some space and try again.", full);
            }
            if (digest != null) digest.update(buffer, 0, count);
            if (progress != null) progress.accept(total);
        }
    }

    static void stopIf(BooleanSupplier cancelled) {
        if (cancelled.getAsBoolean()) throw new CancellationException();
    }

    private static UpdateException network(IOException error) {
        return new UpdateException(error instanceof SocketTimeoutException ? "GitHub did not answer in time. Try again later."
                : "The connection to GitHub failed. Check your internet connection and try again.", error);
    }
}
