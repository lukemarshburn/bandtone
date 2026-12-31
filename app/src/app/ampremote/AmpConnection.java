package app.ampremote;

import android.bluetooth.BluetoothManager;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

/**
 * Finds the amp and keeps one connection to it. Tries again only while
 * connecting; once the amp is ready a lost connection is just reported.
 * Main thread only.
 */
final class AmpConnection {
    interface Listener {
        void onProgress(String text);

        void onChoose(List<AmpFinder.Found> found);

        void onReady(int mtu);

        void onPacket(byte[] value);

        void onWritten(int id, String error);

        void onClosed(String message);
    }

    private static final long SEARCH_MS = 8_000;
    private static final long LONG_SEARCH_MS = 15_000;
    private static final int TRIES_PER_DEVICE = 2;
    private static final String NOT_FOUND = "Your amp was not found. Turn it on, press its Bluetooth button, "
            + "and keep the phone close. Then try again.";
    private static final String NO_ANSWER = "The amp was found but would not connect. Close JBL One and any other app "
            + "that controls the amp, on this phone and other devices, because it may accept only one. Then try again.";

    private final Context context;
    private final Listener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final AmpFinder finder;
    /** Devices still to try, best first. Each entry is one attempt. */
    private final ArrayDeque<AmpFinder.Found> attempts = new ArrayDeque<>();
    private List<AmpFinder.Found> choices = new ArrayList<>();
    private AmpLink link;
    private boolean active;
    private boolean ready;
    private boolean searchedLonger;
    private boolean triedKnown;
    private String lastFailure = "";

    AmpConnection(Context context, BluetoothManager manager, Listener listener) {
        this.context = context;
        this.listener = listener;
        this.finder = new AmpFinder(manager);
    }

    boolean isReady() {
        return ready;
    }

    void start() {
        stop();
        active = true;
        searchedLonger = false;
        triedKnown = false;
        lastFailure = "";
        listener.onProgress("Looking for your amp");
        search(SEARCH_MS);
    }

    /** End everything quietly. */
    void stop() {
        active = false;
        ready = false;
        handler.removeCallbacksAndMessages(null);
        finder.stop();
        attempts.clear();
        choices = new ArrayList<>();
        if (link != null) link.close();
        link = null;
    }

    void fail(String message) {
        if (!active) return;
        stop();
        listener.onClosed(message);
    }

    void choose(String id) {
        for (AmpFinder.Found found : choices) {
            if (active && found.device.getAddress().equals(id)) {
                choices = new ArrayList<>();
                use(found);
                return;
            }
        }
    }

    void write(int id, byte[] value) {
        if (link == null) listener.onWritten(id, "not connected");
        else link.write(id, value);
    }

    private void search(long milliseconds) {
        finder.search(milliseconds, new AmpFinder.Listener() {
            @Override
            public void onSearchDone(List<AmpFinder.Found> seen) {
                if (!active) return;
                if (!seen.isEmpty()) offer(seen);
                else tryKnown();
            }

            @Override
            public void onSearchFailed(String message) {
                fail(message);
            }
        });
    }

    private void offer(List<AmpFinder.Found> found) {
        if (found.size() == 1) {
            use(found.get(0));
            return;
        }
        // Never guess between amps.
        choices = found;
        listener.onChoose(found);
    }

    private void use(AmpFinder.Found found) {
        attempts.clear();
        for (int i = 0; i < TRIES_PER_DEVICE; i++) attempts.add(found);
        next();
    }

    /**
     * The amp may not announce itself while it is this phone's speaker, so try
     * the paired device. Its address may not work for control; if so, search
     * once more, for longer.
     */
    private void tryKnown() {
        if (!triedKnown) {
            triedKnown = true;
            List<AmpFinder.Found> known = finder.known();
            if (!known.isEmpty()) {
                offer(known);
                return;
            }
        }
        if (!searchedLonger) {
            searchedLonger = true;
            listener.onProgress("Still looking. Press the amp’s Bluetooth button");
            search(LONG_SEARCH_MS);
            return;
        }
        fail(lastFailure.isEmpty() ? NOT_FOUND : NO_ANSWER + " (" + lastFailure + ")");
    }

    private void next() {
        AmpFinder.Found found = attempts.poll();
        if (found == null) {
            tryKnown();
            return;
        }
        listener.onProgress("Connecting to " + found.name);
        link = new AmpLink(new AmpLink.Listener() {
            @Override
            public void onReady(int mtu) {
                ready = true;
                attempts.clear();
                listener.onReady(mtu);
            }

            @Override
            public void onPacket(byte[] value) {
                listener.onPacket(value);
            }

            @Override
            public void onWritten(int id, String error) {
                listener.onWritten(id, error);
            }

            @Override
            public void onEnded(boolean wasReady, String reason) {
                link = null;
                if (wasReady) {
                    fail(reason);
                    return;
                }
                // Nothing has been sent to the amp yet, so another try is safe.
                lastFailure = reason;
                // Quick failures often pass; a device that stays silent does not.
                if (reason.equals(AmpLink.TIMED_OUT)) attempts.clear();
                handler.postDelayed(AmpConnection.this::next, 700);
            }
        });
        link.connect(context, found.device);
    }
}
