package app.ampremote;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

import javax.net.ssl.HttpsURLConnection;

/**
 * Finds, downloads, checks and installs updates. The rules are in UpdateRules
 * and the networking is in UpdateClient; this class is the Android side.
 *
 * Fields belong to the main thread. Slow work runs on one thread per job, and
 * a job that was cancelled or replaced can no longer change anything.
 */
final class Updater {
    private static final String TAG = "AmpUpdate";
    /** After this, a permission granted in Android's settings no longer continues an install. */
    private static final long CONTINUE_WITHIN = 10 * 60 * 1000;
    private static final long CONFIRM_GRACE = 5000;

    /** The screen shows one state per phase. See update.js. */
    private enum Phase { IDLE, CHECKING, CURRENT, AVAILABLE, METERED, DOWNLOADING, VERIFYING, READY, PERMISSION, INSTALLING, ERROR }

    private interface Job {
        void run(BooleanSupplier cancelled) throws UpdateException, IOException;
    }

    @SuppressLint("StaticFieldLeak") // Cleared in close().
    private static Updater active;
    private static int nextFile;

    private final Activity activity;
    private final Consumer<JSONObject> page;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final SharedPreferences settings;
    private final PackageInstaller installer;
    private final String repo;
    /** Why this copy cannot update itself, or null if it can. */
    private final String unsupported;
    private final UpdateRules.Identity installed;
    private final UpdateClient client;
    private final String installedVersion;

    private Phase phase = Phase.IDLE;
    private String message = "";
    private boolean manual;
    private int percent;
    private UpdateRules.Release release;
    /** The downloaded and checked update. */
    private File file;
    /** The user has just allowed installing, so the page may go on by itself. */
    private boolean goOn;
    private boolean askedForPermission;
    private int session = -1;
    private Intent confirmation;
    private boolean confirmationShown;
    private boolean visible;
    private boolean closed;
    private AtomicBoolean stop = new AtomicBoolean();
    /** The same state for the page's thread. */
    private volatile String snapshot = "{}";

    Updater(Activity activity, Consumer<JSONObject> page) {
        this.activity = activity;
        this.page = page;
        settings = activity.getSharedPreferences("update", Context.MODE_PRIVATE);
        installer = activity.getPackageManager().getPackageInstaller();
        repo = activity.getString(R.string.update_repo);
        PackageInfo own = ownPackage();
        installed = own == null ? null : identity(own);
        installedVersion = own == null || own.versionName == null ? "" : own.versionName;
        if (!UpdateRules.validRepo(repo)) unsupported = "off";
        else if (installed == null || !UpdateRules.canUpdate(installed, activity.getString(R.string.update_cert))) unsupported = "key";
        else unsupported = null;
        client = unsupported != null ? null : new UpdateClient(repo, activity.getString(R.string.update_asset),
                installedVersion, (URL url) -> (HttpsURLConnection) url.openConnection());
        active = this;
        abandonSessions(installer);
        restore();
        publish();
    }

    // ---- Lifecycle, called by the activity ----

    void resume() {
        visible = true;
        if (confirmation != null) {
            showConfirmation();
        } else if (phase == Phase.INSTALLING && confirmationShown) {
            // Android normally reports a dismissed question. If not, do not wait for ever.
            int waiting = session;
            main.postDelayed(() -> {
                if (visible && phase == Phase.INSTALLING && session == waiting) {
                    show(Phase.READY, "Android has not installed the update. You can try again.");
                }
            }, CONFIRM_GRACE);
        } else if (phase == Phase.PERMISSION && askedForPermission) {
            askedForPermission = false;
            settings.edit().remove("continue").apply();
            if (activity.getPackageManager().canRequestPackageInstalls()) {
                goOn = true;
                show(Phase.READY, "");
            }
        }
        checkDaily();
    }

    void pause() {
        visible = false;
    }

    void close() {
        closed = true;
        stop.set(true);
        main.removeCallbacksAndMessages(null);
        abandon();
        if (active == this) active = null;
    }

    // ---- What the page may ask for. No method takes an address, a path or a name. ----

    /** The object the page sees. Its methods arrive on another thread. */
    final class Bridge {
        private final Consumer<Runnable> run;

        private Bridge(Consumer<Runnable> run) {
            this.run = run;
        }

        @JavascriptInterface
        public String state() {
            return snapshot;
        }

        @JavascriptInterface
        public void check() {
            run.accept(() -> Updater.this.check(true));
        }

        @JavascriptInterface
        public void download() {
            run.accept(Updater.this::download);
        }

        @JavascriptInterface
        public void cancel() {
            run.accept(Updater.this::cancel);
        }

        @JavascriptInterface
        public void skip() {
            run.accept(Updater.this::skip);
        }

        @JavascriptInterface
        public void install() {
            run.accept(Updater.this::install);
        }

        /** Opens Android's "install unknown apps" page for this app. */
        @JavascriptInterface
        public void allow() {
            run.accept(Updater.this::askForPermission);
        }

        @JavascriptInterface
        public void setAutomatic(boolean on) {
            run.accept(() -> {
                settings.edit().putBoolean("automatic", on).apply();
                publish();
            });
        }
    }

    /** @param run runs an action on the main thread if the page is still the current one */
    Bridge bridge(Consumer<Runnable> run) {
        return new Bridge(run);
    }

    // ---- Checking ----

    private boolean automatic() {
        return settings.getBoolean("automatic", true);
    }

    private void checkDaily() {
        if (unsupported != null || !automatic()) return;
        if (phase != Phase.IDLE && phase != Phase.CURRENT) return;
        if (!UpdateRules.due(System.currentTimeMillis(), settings.getLong("checked", 0))) return;
        NetworkCapabilities network = network();
        if (network != null && network.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) check(false);
    }

    private void check(boolean byUser) {
        if (unsupported != null) return;
        switch (phase) {
            case CHECKING:
                manual |= byUser;
                publish();
                return;
            case IDLE: case CURRENT: case AVAILABLE: case METERED: case ERROR: break;
            default: return; // An update is already on its way.
        }
        manual = byUser;
        release = null;
        if (network() == null) {
            fail("This phone is offline. Connect to the internet and try again.");
            return;
        }
        // Noted before the request, so a failure does not lead to more requests today.
        settings.edit().putLong("checked", System.currentTimeMillis()).apply();
        show(Phase.CHECKING, "");
        start((cancelled) -> {
            UpdateRules.Release found = client.latest(cancelled);
            report(cancelled, () -> checked(found));
        });
    }

    private void checked(UpdateRules.Release found) {
        try {
            if (found == null) {
                show(manual ? Phase.CURRENT : Phase.IDLE, "No version has been published on GitHub yet.");
            } else if (UpdateRules.offer(installedVersion, found.version, settings.getString("skipped", null), manual)) {
                release = found;
                show(Phase.AVAILABLE, "");
            } else {
                show(manual ? Phase.CURRENT : Phase.IDLE, "You have the newest version.");
            }
        } catch (UpdateException error) {
            fail(error.getMessage());
        }
    }

    private NetworkCapabilities network() {
        ConnectivityManager manager = activity.getSystemService(ConnectivityManager.class);
        NetworkCapabilities found = manager.getNetworkCapabilities(manager.getActiveNetwork());
        return found != null && found.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ? found : null;
    }

    private void skip() {
        if (release == null || phase != Phase.AVAILABLE) return;
        settings.edit().putString("skipped", release.version).apply();
        cancel();
    }

    /** "Later" and "Cancel". A download goes back to the offer, anything else is put away. */
    private void cancel() {
        if (phase == Phase.INSTALLING) return; // Android asks the user now.
        boolean loading = phase == Phase.METERED || phase == Phase.DOWNLOADING || phase == Phase.VERIFYING;
        stop.set(true);
        abandon();
        deleteFile();
        if (!loading) release = null;
        show(loading ? Phase.AVAILABLE : Phase.IDLE, "");
    }

    // ---- Downloading ----

    private void download() {
        if (release == null || phase != Phase.AVAILABLE && phase != Phase.METERED && phase != Phase.ERROR) return;
        manual = true;
        NetworkCapabilities network = network();
        if (network == null) {
            fail("This phone is offline. Connect to the internet and try again.");
            return;
        }
        if (phase != Phase.METERED && !network.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) {
            show(Phase.METERED, "");
            return;
        }
        deleteFile();
        UpdateRules.Release wanted = release;
        File folder = folder(activity);
        File part = new File(folder, "download-" + nextFile++ + ".apk");
        percent = 0;
        show(Phase.DOWNLOADING, "");
        start((cancelled) -> {
            boolean kept = false;
            try {
                if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("No folder");
                if (!UpdateRules.enoughSpace(folder.getUsableSpace(), wanted.size)) {
                    throw new UpdateException(UpdateRules.installMessage(PackageInstaller.STATUS_FAILURE_STORAGE));
                }
                int[] shown = {0};
                try (FileOutputStream out = new FileOutputStream(part)) {
                    client.download(wanted, out, (bytes) -> {
                        int now = (int) (100 * bytes / wanted.size);
                        if (now == shown[0]) return;
                        shown[0] = now;
                        report(cancelled, () -> {
                            percent = now;
                            publish();
                        });
                    }, cancelled);
                }
                report(cancelled, () -> show(Phase.VERIFYING, ""));
                UpdateRules.checkApk(installed, identity(part));
                UpdateClient.stopIf(cancelled);
                kept = true;
                main.post(() -> {
                    // Cancelled or closed in the last moment: nobody else deletes this file.
                    if (cancelled.getAsBoolean()) {
                        delete(part);
                        return;
                    }
                    file = part;
                    show(Phase.READY, "");
                });
            } finally {
                if (!kept) delete(part);
            }
        });
    }

    // ---- Installing ----

    private void askForPermission() {
        if (phase != Phase.PERMISSION || file == null) return;
        // Android may stop the app when the permission changes, so note what to go on with.
        try {
            settings.edit().putString("continue", new JSONObject().put("file", file.getName())
                    .put("tag", release.tag).put("asset", release.asset).put("notes", release.notes).put("size", release.size).put("sha256", release.sha256)
                    .put("until", System.currentTimeMillis() + CONTINUE_WITHIN).toString()).commit();
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        askedForPermission = true;
        try {
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.fromParts("package", activity.getPackageName(), null)));
        } catch (ActivityNotFoundException | SecurityException missing) {
            askedForPermission = false;
            show(Phase.PERMISSION, "This phone has no page for it. Look in Android's settings for \"Install unknown apps\".");
        }
    }

    /** After Android stopped the app while the user was in its settings. Everything else is cleaned up. */
    private void restore() {
        String note = settings.getString("continue", null);
        settings.edit().remove("continue").apply();
        File kept = null;
        UpdateRules.Release wanted = null;
        if (note != null && unsupported == null && activity.getPackageManager().canRequestPackageInstalls()) {
            try {
                JSONObject saved = new JSONObject(note);
                long left = saved.getLong("until") - System.currentTimeMillis();
                File candidate = new File(folder(activity), new File(saved.getString("file")).getName());
                String version = UpdateRules.version(saved.getString("tag"));
                if (left > 0 && left <= CONTINUE_WITHIN && version != null && candidate.isFile()) {
                    wanted = new UpdateRules.Release(saved.getString("tag"), version, saved.getString("asset"),
                            saved.getLong("size"), saved.getString("sha256"), saved.getString("notes"));
                    kept = candidate;
                }
            } catch (JSONException broken) {
                Log.w(TAG, "Nothing to go on with: " + broken);
            }
        }
        cleanUp(activity, kept);
        if (kept == null) return;
        File found = kept;
        UpdateRules.Release expected = wanted;
        phase = Phase.VERIFYING;
        release = expected;
        manual = true;
        start((cancelled) -> {
            boolean good = false;
            try {
                copyChecked(found, null, expected, cancelled);
                UpdateRules.checkApk(installed, identity(found));
                good = true;
            } finally {
                if (!good) delete(found);
            }
            report(cancelled, () -> {
                file = found;
                goOn = true;
                show(Phase.READY, "");
            });
        });
    }

    private void install() {
        if (phase != Phase.READY && phase != Phase.PERMISSION || file == null) return;
        goOn = false;
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            show(Phase.PERMISSION, "");
            return;
        }
        abandon();
        confirmationShown = false;
        File source = file;
        UpdateRules.Release wanted = release;
        show(Phase.INSTALLING, "");
        start((cancelled) -> {
            UpdateRules.checkApk(installed, identity(source));
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                    PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(activity.getPackageName());
            params.setSize(wanted.size);
            params.setInstallReason(PackageManager.INSTALL_REASON_USER);
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
            int id = installer.createSession(params);
            boolean handedOver = false;
            try (PackageInstaller.Session open = installer.openSession(id)) {
                // The checksum is taken from the bytes as they go to Android, so the
                // file cannot be exchanged between the check and the install.
                try (OutputStream out = open.openWrite("update", 0, wanted.size)) {
                    copyChecked(source, out, wanted, cancelled);
                    open.fsync(out);
                }
                // The receiver must know the session before Android can answer.
                main.post(() -> {
                    if (cancelled.getAsBoolean()) abandon(installer, id);
                    else commit(id);
                });
                handedOver = true;
            } finally {
                if (!handedOver) abandon(installer, id);
            }
        });
    }

    private void commit(int id) {
        session = id;
        // Explicit and not exported. It must be mutable, because Android adds the
        // result and its question for the user to the intent.
        Intent result = new Intent(activity, UpdateReceiver.class);
        PendingIntent answer = PendingIntent.getBroadcast(activity, id, result,
                PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        try (PackageInstaller.Session open = installer.openSession(id)) {
            open.commit(answer.getIntentSender());
        } catch (IOException | RuntimeException error) {
            Log.w(TAG, "Install not started", error);
            finishInstall(PackageInstaller.STATUS_FAILURE);
        }
    }

    /** From UpdateReceiver, on the main thread, perhaps in a new process. */
    static void installerSays(Context context, int id, int status, Intent intent) {
        Updater updater = active;
        if (updater != null && updater.session == id) {
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                updater.confirmation = question(intent);
                if (updater.confirmation == null) updater.finishInstall(PackageInstaller.STATUS_FAILURE);
                else if (updater.visible) updater.showConfirmation();
            } else {
                updater.finishInstall(status);
            }
        } else if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // The app was closed meanwhile. Never ask out of nowhere.
            abandon(context.getPackageManager().getPackageInstaller(), id);
        } else if (updater == null) {
            cleanUp(context, null);
        }
    }

    @SuppressWarnings("deprecation") // The replacement needs Android 13.
    private static Intent question(Intent intent) {
        return Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                : intent.getParcelableExtra(Intent.EXTRA_INTENT);
    }

    private void showConfirmation() {
        Intent question = confirmation;
        confirmation = null;
        confirmationShown = true;
        try {
            activity.startActivity(question);
        } catch (ActivityNotFoundException | SecurityException error) {
            Log.w(TAG, "No install question", error);
            finishInstall(PackageInstaller.STATUS_FAILURE);
        }
    }

    private void finishInstall(int status) {
        abandon();
        deleteFile();
        // After success Android normally closes the app before this runs.
        if (status == PackageInstaller.STATUS_SUCCESS) {
            release = null;
            show(Phase.IDLE, "");
        } else {
            fail(UpdateRules.installMessage(status));
        }
    }

    // ---- Files and identities ----

    private static File folder(Context context) {
        return new File(context.getNoBackupFilesDir(), "update");
    }

    private static void delete(File file) {
        if (!file.delete() && file.exists()) Log.w(TAG, "Could not delete " + file.getName());
    }

    private void deleteFile() {
        if (file != null) delete(file);
        file = null;
    }

    private static void cleanUp(Context context, File keep) {
        File[] files = folder(context).listFiles();
        if (files == null) return;
        for (File old : files) if (!old.equals(keep)) delete(old);
    }

    private void abandon() {
        if (session >= 0) abandon(installer, session);
        session = -1;
        confirmation = null;
    }

    private static void abandon(PackageInstaller installer, int id) {
        try {
            installer.abandonSession(id);
        } catch (RuntimeException gone) {
            Log.i(TAG, "Session already finished");
        }
    }

    private static void abandonSessions(PackageInstaller installer) {
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) abandon(installer, old.getSessionId());
    }

    /** Reads the file once, checks size and checksum, and writes the same bytes to out if given. */
    private static void copyChecked(File source, OutputStream out, UpdateRules.Release wanted, BooleanSupplier cancelled)
            throws IOException, UpdateException {
        MessageDigest digest = UpdateRules.sha256();
        byte[] buffer = new byte[32 * 1024];
        long total = 0;
        try (InputStream in = new FileInputStream(source)) {
            for (int count = in.read(buffer); count >= 0; count = in.read(buffer)) {
                UpdateClient.stopIf(cancelled);
                total += count;
                if (total > wanted.size) break;
                digest.update(buffer, 0, count);
                if (out != null) out.write(buffer, 0, count);
            }
        }
        UpdateRules.checkBytes(wanted, total, digest.digest());
    }

    private PackageInfo ownPackage() {
        try {
            return activity.getPackageManager().getPackageInfo(activity.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
        } catch (PackageManager.NameNotFoundException impossible) {
            return null;
        }
    }

    /** Null if Android cannot read the file as an app. */
    @SuppressWarnings("deprecation") // Some versions read a file's certificates only with the old flag as well.
    private UpdateRules.Identity identity(File apk) {
        PackageInfo info = activity.getPackageManager().getPackageArchiveInfo(apk.getPath(),
                PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES);
        return info == null ? null : identity(info);
    }

    private static UpdateRules.Identity identity(PackageInfo info) {
        Set<String> signers = new HashSet<>();
        Set<String> history = new HashSet<>();
        SigningInfo signing = info.signingInfo;
        if (signing != null) {
            addCertificates(signers, signing.getApkContentsSigners());
            if (!signing.hasMultipleSigners()) addCertificates(history, signing.getSigningCertificateHistory());
        }
        return new UpdateRules.Identity(info.packageName, info.getLongVersionCode(), signers, history);
    }

    private static void addCertificates(Set<String> into, Signature[] certificates) {
        if (certificates == null) return;
        for (Signature one : certificates) into.add(UpdateRules.hex(UpdateRules.sha256().digest(one.toByteArray())));
    }

    // ---- Jobs and state ----

    private void start(Job job) {
        stop.set(true);
        AtomicBoolean mine = new AtomicBoolean();
        stop = mine;
        new Thread(() -> {
            try {
                job.run(mine::get);
            } catch (CancellationException expected) {
                Log.i(TAG, "Cancelled");
            } catch (UpdateException error) {
                Log.w(TAG, error.getMessage(), error.getCause());
                report(mine::get, () -> failed(error.getMessage()));
            } catch (IOException | RuntimeException error) {
                Log.w(TAG, "Update job failed", error);
                report(mine::get, () -> failed("The update did not work. Check the free storage and try again."));
            }
        }, "update").start();
    }

    private void report(BooleanSupplier cancelled, Runnable action) {
        main.post(() -> {
            if (!closed && !cancelled.getAsBoolean()) action.run();
        });
    }

    private void failed(String text) {
        deleteFile();
        fail(text);
    }

    /** Automatic checks fail silently. Anything the user started gets an explanation. */
    private void fail(String text) {
        show(manual ? Phase.ERROR : Phase.IDLE, text);
    }

    private void show(Phase next, String text) {
        phase = next;
        if (next != Phase.READY) goOn = false;
        message = next == Phase.IDLE ? "" : text;
        publish();
    }

    private void publish() {
        if (closed) return;
        try {
            JSONObject state = new JSONObject().put("phase", phase.name().toLowerCase(Locale.ROOT))
                    .put("message", message).put("manual", manual).put("percent", percent).put("goOn", goOn)
                    .put("automatic", automatic()).put("unsupported", unsupported == null ? "" : unsupported);
            if (release != null) state.put("version", release.version).put("size", release.size).put("notes", release.notes);
            snapshot = state.toString();
            page.accept(state);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
