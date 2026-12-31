package app.ampremote;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothStatusCodes;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import java.util.ArrayDeque;
import java.util.UUID;

/**
 * One Bluetooth LE connection to one device: connect, larger packets, find the
 * control service, turn on notifications, then pass packets both ways. It knows
 * nothing about what the packets mean and never sends one twice.
 *
 * <p>Everything runs on the main thread. Android allows one GATT operation at a
 * time, so setup is a chain of steps and packets wait in a queue. Each step has
 * a time limit. After {@link #close} no listener method is called again.
 */
@SuppressLint("MissingPermission") // MainActivity checks before it connects.
final class AmpLink {
    interface Listener {
        void onReady(int mtu);

        void onPacket(byte[] value);

        void onWritten(int id, String error);

        /** Called once. The connection is already closed. */
        void onEnded(boolean wasReady, String reason);
    }

    private static final UUID SERVICE = UUID.fromString("65786365-6c70-6f69-6e74-2e636f6d0000");
    private static final UUID NOTIFY = UUID.fromString("65786365-6c70-6f69-6e74-2e636f6d0001");
    private static final UUID WRITE = UUID.fromString("65786365-6c70-6f69-6e74-2e636f6d0002");
    private static final UUID CLIENT_CONFIG = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    static final String TIMED_OUT = "The amp did not answer.";

    /** Marks the current time limit among this handler's messages. */
    private static final Object TIMER = new Object();

    private static final int DEFAULT_MTU = 23;
    private static final long CONNECT_MS = 12_000;
    private static final long STEP_MS = 8_000;
    private static final long WRITE_MS = 6_000;

    private enum Step { CONNECT, MTU, DISCOVER, SUBSCRIBE, READY, ENDED }

    private static final class Packet {
        final int id;
        final byte[] value;

        Packet(int id, byte[] value) {
            this.id = id;
            this.value = value;
        }
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private final ArrayDeque<Packet> queue = new ArrayDeque<>();
    private Step step = Step.CONNECT;
    private int mtu = DEFAULT_MTU;
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic target;
    private Packet sending;

    AmpLink(Listener listener) {
        this.listener = listener;
    }

    void connect(Context context, BluetoothDevice device) {
        limit(CONNECT_MS, TIMED_OUT);
        gatt = device.connectGatt(context.getApplicationContext(), false, callback,
                BluetoothDevice.TRANSPORT_LE, BluetoothDevice.PHY_LE_1M_MASK, handler);
        if (gatt == null) handler.post(() -> end("Android could not start the connection."));
    }

    void write(int id, byte[] value) {
        if (step != Step.READY) {
            listener.onWritten(id, "not connected");
            return;
        }
        queue.add(new Packet(id, value));
        sendNext();
    }

    /** Close without telling the listener. Safe to call more than once. */
    void close() {
        step = Step.ENDED;
        handler.removeCallbacksAndMessages(null);
        queue.clear();
        sending = null;
        target = null;
        BluetoothGatt old = gatt;
        gatt = null;
        if (old == null) return;
        try {
            old.disconnect();
            old.close();
        } catch (SecurityException ignored) {
            // The permission was removed while connected; Android ends the connection itself.
        }
    }

    private void end(String reason) {
        if (step == Step.ENDED) return;
        boolean wasReady = step == Step.READY;
        close();
        listener.onEnded(wasReady, reason);
    }

    private void limit(long milliseconds, String reason) {
        handler.removeCallbacksAndMessages(TIMER);
        handler.postDelayed(() -> end(reason), TIMER, milliseconds);
    }

    private void sendNext() {
        if (step != Step.READY || sending != null || queue.isEmpty()) return;
        sending = queue.remove();
        limit(WRITE_MS, "The amp stopped answering.");
        if (!startWrite(sending.value)) end("Android could not send to the amp.");
    }

    @SuppressWarnings("deprecation") // The replacement needs API 33.
    private boolean startWrite(byte[] value) {
        if (Build.VERSION.SDK_INT >= 33) {
            return gatt.writeCharacteristic(target, value, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT)
                    == BluetoothStatusCodes.SUCCESS;
        }
        target.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
        return target.setValue(value) && gatt.writeCharacteristic(target);
    }

    @SuppressWarnings("deprecation")
    private boolean startSubscribe(BluetoothGattCharacteristic source) {
        BluetoothGattDescriptor config = source.getDescriptor(CLIENT_CONFIG);
        if (config == null || !gatt.setCharacteristicNotification(source, true)) return false;
        byte[] value = (source.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0
                ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
        if (Build.VERSION.SDK_INT >= 33) {
            return gatt.writeDescriptor(config, value) == BluetoothStatusCodes.SUCCESS;
        }
        return config.setValue(value) && gatt.writeDescriptor(config);
    }

    private void discover() {
        step = Step.DISCOVER;
        limit(STEP_MS, "The amp's controls could not be read.");
        if (!gatt.discoverServices()) end("The amp's controls could not be read.");
    }

    private final BluetoothGattCallback callback = new BluetoothGattCallback() {
        private boolean stale(BluetoothGatt source) {
            return step == Step.ENDED || source != gatt;
        }

        @Override
        public void onConnectionStateChange(BluetoothGatt source, int status, int state) {
            if (stale(source)) return;
            if (status != BluetoothGatt.GATT_SUCCESS || state != BluetoothGatt.STATE_CONNECTED) {
                end(step == Step.READY ? "The connection to the amp was lost."
                        : "The connection failed (Bluetooth status " + status + ").");
                return;
            }
            if (step != Step.CONNECT) return;
            // The preset list arrives in packets of up to 248 bytes.
            step = Step.MTU;
            limit(STEP_MS, "The amp did not finish connecting.");
            if (!gatt.requestMtu(517)) discover();
        }

        @Override
        public void onMtuChanged(BluetoothGatt source, int value, int status) {
            if (stale(source)) return;
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = value;
            // If a larger size was refused, continue with whatever there is.
            if (step == Step.MTU) discover();
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt source, int status) {
            if (stale(source) || step != Step.DISCOVER) return;
            BluetoothGattService service = status == BluetoothGatt.GATT_SUCCESS ? gatt.getService(SERVICE) : null;
            BluetoothGattCharacteristic notify = service == null ? null : service.getCharacteristic(NOTIFY);
            target = service == null ? null : service.getCharacteristic(WRITE);
            if (notify == null || target == null
                    || (target.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) == 0) {
                end("This device did not offer the amp's controls.");
                return;
            }
            step = Step.SUBSCRIBE;
            limit(STEP_MS, "The amp did not finish connecting.");
            if (!startSubscribe(notify)) end("The amp's replies could not be turned on.");
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt source, BluetoothGattDescriptor descriptor, int status) {
            if (stale(source) || step != Step.SUBSCRIBE) return;
            if (status != BluetoothGatt.GATT_SUCCESS) {
                end("The amp's replies could not be turned on (Bluetooth status " + status + ").");
                return;
            }
            handler.removeCallbacksAndMessages(TIMER);
            step = Step.READY;
            listener.onReady(mtu);
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt source, BluetoothGattCharacteristic characteristic, int status) {
            if (stale(source) || sending == null) return;
            handler.removeCallbacksAndMessages(TIMER);
            int id = sending.id;
            sending = null;
            listener.onWritten(id, status == BluetoothGatt.GATT_SUCCESS ? null : "Bluetooth status " + status);
            sendNext();
        }

        @Override // API 33 and later
        public void onCharacteristicChanged(BluetoothGatt source, BluetoothGattCharacteristic characteristic, byte[] value) {
            if (!stale(source) && NOTIFY.equals(characteristic.getUuid())) listener.onPacket(value);
        }

        @Override // API 31 and 32
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt source, BluetoothGattCharacteristic characteristic) {
            byte[] value = characteristic.getValue();
            if (value != null && !stale(source) && NOTIFY.equals(characteristic.getUuid())) listener.onPacket(value.clone());
        }
    };
}
