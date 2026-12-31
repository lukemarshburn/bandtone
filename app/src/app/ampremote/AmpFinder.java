package app.ampremote;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.os.Handler;
import android.os.Looper;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Looks for devices that call themselves "BandBox Solo". A device without that
 * name is never considered. Addresses are used only during one attempt: the
 * amp's Bluetooth LE address can change. Main thread only.
 */
@SuppressLint("MissingPermission") // MainActivity checks before it starts a search.
final class AmpFinder {
    static final class Found {
        final BluetoothDevice device;
        final String name;
        /** Signal strength, or 0 when the device is only known from pairing. */
        final int rssi;

        Found(BluetoothDevice device, String name, int rssi) {
            this.device = device;
            this.name = name;
            this.rssi = rssi;
        }
    }

    interface Listener {
        void onSearchDone(List<Found> seen);

        void onSearchFailed(String message);
    }

    /** After the first match, wait this long for a second amp. */
    private static final long EXTRA_MS = 1500;

    private final BluetoothManager manager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, Found> seen = new LinkedHashMap<>();
    private BluetoothLeScanner scanner;
    private ScanCallback callback;

    AmpFinder(BluetoothManager manager) {
        this.manager = manager;
    }

    static boolean isAmp(String name) {
        return name != null && name.toLowerCase(Locale.ROOT).contains("bandbox solo");
    }

    /** Amps that are paired with, or already connected to, this phone. */
    List<Found> known() {
        Map<String, Found> known = new LinkedHashMap<>();
        List<BluetoothDevice> devices = new ArrayList<>(manager.getConnectedDevices(BluetoothProfile.GATT));
        devices.addAll(manager.getAdapter().getBondedDevices());
        for (BluetoothDevice device : devices) {
            String name = device.getName();
            if (isAmp(name)) known.putIfAbsent(device.getAddress(), new Found(device, name, 0));
        }
        return new ArrayList<>(known.values());
    }

    void search(long milliseconds, Listener listener) {
        stop();
        seen.clear();
        BluetoothAdapter adapter = manager.getAdapter();
        scanner = adapter == null ? null : adapter.getBluetoothLeScanner();
        if (scanner == null) {
            listener.onSearchFailed("Bluetooth is off.");
            return;
        }
        Runnable done = () -> {
            stop();
            listener.onSearchDone(new ArrayList<>(seen.values()));
        };
        ScanCallback current = new ScanCallback() {
            @Override
            public void onScanResult(int type, ScanResult result) {
                if (callback != this) return;
                String name = result.getScanRecord() == null ? null : result.getScanRecord().getDeviceName();
                if (!isAmp(name)) name = result.getDevice().getName();
                if (!isAmp(name)) return;
                boolean first = seen.isEmpty();
                seen.put(result.getDevice().getAddress(), new Found(result.getDevice(), name, result.getRssi()));
                if (first) handler.postDelayed(done, EXTRA_MS);
            }

            @Override
            public void onScanFailed(int error) {
                if (callback != this) return;
                stop();
                listener.onSearchFailed(error == SCAN_FAILED_SCANNING_TOO_FREQUENTLY
                        ? "Android is limiting Bluetooth searches. Wait half a minute, then try again."
                        : "The Bluetooth search failed (code " + error + "). Turn Bluetooth off and on, then try again.");
            }
        };
        callback = current;
        // Search by name, without a filter: the service is not reliably advertised.
        scanner.startScan(null, new ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), current);
        handler.postDelayed(done, milliseconds);
    }

    void stop() {
        handler.removeCallbacksAndMessages(null);
        ScanCallback current = callback;
        callback = null;
        if (scanner == null || current == null) return;
        try {
            scanner.stopScan(current);
        } catch (IllegalStateException | SecurityException ignored) {
            // Bluetooth was switched off or the permission was removed; the search ended with it.
        }
    }
}
