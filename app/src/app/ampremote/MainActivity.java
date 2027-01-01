package app.ampremote;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.HapticFeedbackConstants;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Shows the bundled web page and connects it to the amp. */
public final class MainActivity extends Activity implements AmpConnection.Listener {
    /** Reserved by Android for bundled pages. Requests never leave the app. */
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final String HOME = ORIGIN + "index.html";
    private static final String[] PERMISSIONS = {
        Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT,
    };
    private static final int ASK_PERMISSIONS = 1;
    private static final int ASK_BLUETOOTH = 2;
    private static final int OPEN_FILE = 3;
    private static final int MAX_PACKET = 512;
    /** Far more than one shared tone needs. */
    private static final int MAX_FILE = 64 * 1024;
    private static final Set<String> NOTES = Set.of("songs", "kept", "setlists", "facts");
    private static final Map<String, String> TYPES = Map.of("html", "text/html", "js", "text/javascript",
            "css", "text/css", "json", "application/json", "txt", "text/plain", "woff2", "font/woff2");

    private final Handler main = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private WebView web;
    private BluetoothManager bluetooth;
    private AmpConnection amp;
    private Updater updater;
    private boolean visible;
    /** Connect was pressed and Android is asking for permission or Bluetooth. */
    private boolean connectWanted;

    private final BroadcastReceiver adapterChanges = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            int state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR);
            if (state == BluetoothAdapter.STATE_TURNING_OFF || state == BluetoothAdapter.STATE_OFF) {
                if (amp != null) amp.fail("Bluetooth was turned off.");
            }
        }
    };

    // ---- Lifecycle ----

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        bluetooth = getSystemService(BluetoothManager.class);
        if (bluetooth != null) amp = new AmpConnection(this, bluetooth, this);

        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.background));
        setContentView(root);
        keepClearOfSystemBars();
        updater = new Updater(this, this::tellUpdate);
        openPage();

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        registerReceiver(adapterChanges, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED));
    }

    @Override
    protected void onStart() {
        super.onStart();
        visible = true;
        // Covers a connection that finished while the app was in the background.
        if (amp != null && amp.isReady()) keepRunning(true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        updater.resume();
    }

    @Override
    protected void onPause() {
        updater.pause();
        super.onPause();
    }

    @Override
    protected void onStop() {
        visible = false;
        // The page closes the amp's tuner, which mutes the amp.
        tell(event("background"));
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        unregisterReceiver(adapterChanges);
        updater.close();
        if (amp != null) amp.stop();
        keepRunning(false);
        main.removeCallbacksAndMessages(null);
        closePage();
        super.onDestroy();
    }

    /** With this service Android keeps the connection while the screen is off. */
    private void keepRunning(boolean on) {
        Intent service = new Intent(this, ConnectionService.class);
        try {
            if (!on) stopService(service);
            else if (visible) startService(service);
        } catch (IllegalStateException | SecurityException error) {
            Log.w("AmpRemote", "Background connection not available: " + error);
        }
    }

    /** Android 15 draws apps behind the bars, the camera cutout and the keyboard. */
    @SuppressWarnings("deprecation") // Has no effect from Android 15 on; needed before it.
    private void keepClearOfSystemBars() {
        getWindow().setDecorFitsSystemWindows(false);
        WindowInsetsController bars = getWindow().getInsetsController();
        if (bars != null) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            bars.setSystemBarsAppearance(0, light);
        }
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets edge = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(edge.left, edge.top, edge.right, edge.bottom);
            return WindowInsets.CONSUMED;
        });
    }

    // ---- Back: close a dialog in the page first, then leave without disconnecting ----

    private void goBack() {
        if (web == null) {
            moveTaskToBack(true);
            return;
        }
        web.evaluateJavascript("!!(window.ampApp && window.ampApp.back())", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override
    @SuppressWarnings("deprecation") // Android 12 only; later versions use the callback above.
    public void onBackPressed() {
        goBack();
    }

    // ---- Page ----

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"}) // Only bundled files can load.
    private void openPage() {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.background));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setSupportZoom(false);
        keepOffline(settings);
        web.setWebViewClient(new LocalPages());
        AppBridge bridge = new AppBridge(web);
        web.addJavascriptInterface(bridge, "AmpNative");
        web.addJavascriptInterface(updater.bridge(bridge::run), "AmpUpdate");
        // The page handles packets while the screen is off, so keep it alive.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(HOME);
    }

    /** Only while the page shows play mode. This needs no permission. */
    private void keepAwake(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    /** Only Updater uses the internet. The page has the same limits as without the permission. */
    private static void keepOffline(WebSettings settings) {
        settings.setBlockNetworkLoads(true);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setBlockNetworkLoads(true);
    }

    private void closePage() {
        if (web == null) return;
        WebView old = web;
        web = null;
        keepAwake(false);
        root.removeView(old);
        old.removeJavascriptInterface("AmpNative");
        old.removeJavascriptInterface("AmpUpdate");
        old.destroy();
    }

    /** Serves bundled files. Everything else is blocked. */
    private final class LocalPages extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        @Override // Called on a background thread.
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            String path = url.startsWith(ORIGIN) ? url.substring(ORIGIN.length()) : "";
            String type = TYPES.get(path.substring(path.lastIndexOf('.') + 1));
            if (type != null && path.matches("[a-z_]+(/[a-z_]+)?\\.[a-z0-9]+")) {
                try {
                    return new WebResourceResponse(type, "utf-8", 200, "OK",
                            Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"),
                            getAssets().open("www/" + path));
                } catch (IOException missing) {
                    Log.w("AmpRemote", "Missing file " + path);
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found",
                    Map.of(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view != web) return true;
            // The page and its editing state are gone. Start again, not connected.
            if (amp != null) amp.stop();
            keepRunning(false);
            closePage();
            openPage();
            return true;
        }
    }

    private void tell(JSONObject event) {
        // JSON is valid JavaScript, so names from the amp stay plain data.
        if (web != null) web.evaluateJavascript("window.ampApp && window.ampApp.event(" + event + ")", null);
    }

    private void tellUpdate(JSONObject state) {
        if (web != null) web.evaluateJavascript("window.ampUpdate && window.ampUpdate.event(" + state + ")", null);
    }

    private static JSONObject event(String type, Object... pairs) {
        try {
            JSONObject result = new JSONObject().put("type", type);
            for (int i = 0; i < pairs.length; i += 2) result.put((String) pairs[i], pairs[i + 1]);
            return result;
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Methods the page can call. They arrive on another thread. */
    private final class AppBridge {
        private final WebView owner;

        AppBridge(WebView owner) {
            this.owner = owner;
        }

        /** Run on the main thread, unless this page has been closed meanwhile. */
        private void run(Runnable action) {
            main.post(() -> {
                if (web == owner && HOME.equals(owner.getUrl())) action.run();
            });
        }

        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (PackageManager.NameNotFoundException impossible) {
                return "";
            }
        }

        @JavascriptInterface
        public void connect() {
            run(MainActivity.this::startConnecting);
        }

        @JavascriptInterface
        public void choose(String id) {
            run(() -> {
                if (amp != null) amp.choose(id);
            });
        }

        @JavascriptInterface
        public void disconnect() {
            run(() -> {
                connectWanted = false;
                if (amp != null) amp.stop();
                keepRunning(false);
                tell(event("closed", "quiet", true, "message", "Disconnected."));
            });
        }

        @JavascriptInterface
        public void write(int id, String hex) {
            byte[] value = bytes(hex);
            run(() -> {
                if (value == null || amp == null) onWritten(id, "invalid packet");
                else amp.write(id, value);
            });
        }

        @JavascriptInterface
        public void fix(String what) {
            run(() -> {
                if ("bluetooth".equals(what)) startConnecting();
                else openAppSettings();
            });
        }

        @JavascriptInterface
        public String loadNotes() {
            return notes().getString("pickups", null);
        }

        @JavascriptInterface
        public boolean saveNotes(String text) {
            return notes().edit().putString("pickups", text).commit();
        }

        /** Favourites, kept songs and setlists. The pickup choices of version 0.1.0 keep their own key. */
        @JavascriptInterface
        public String loadNote(String name) {
            return NOTES.contains(name) ? notes().getString(name, null) : null;
        }

        @JavascriptInterface
        public boolean saveNote(String name, String text) {
            return NOTES.contains(name) && notes().edit().putString(name, text).commit();
        }

        @JavascriptInterface
        public void share(String text) {
            run(() -> startActivity(Intent.createChooser(
                    new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null)));
        }

        @JavascriptInterface
        public void keepAwake(boolean on) {
            run(() -> MainActivity.this.keepAwake(on));
        }

        /** Needs no permission, and Android skips it if the user has turned touch feedback off. */
        @JavascriptInterface
        public void haptic(String kind) {
            int signal = "confirm".equals(kind) ? HapticFeedbackConstants.CONFIRM
                    : "reject".equals(kind) ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.KEYBOARD_TAP;
            run(() -> owner.performHapticFeedback(signal));
        }

        @JavascriptInterface
        public void copy(String text) {
            run(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("", text)));
        }

        @JavascriptInterface
        public void openFile() {
            run(MainActivity.this::askForFile);
        }

        /** A scale page, in the phone's browser. No other address is accepted. */
        @JavascriptInterface
        public void openExternal(String url) {
            Uri page = Uri.parse(String.valueOf(url));
            if (!"https".equals(page.getScheme()) || !"guitarscale.org".equals(page.getAuthority())) return;
            run(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, page));
                } catch (ActivityNotFoundException missing) {
                    Toast.makeText(MainActivity.this, "This phone has no browser to open the page.", Toast.LENGTH_LONG).show();
                }
            });
        }

        private SharedPreferences notes() {
            return getSharedPreferences("notes", MODE_PRIVATE);
        }
    }

    static byte[] bytes(String hex) {
        if (hex == null || hex.isEmpty() || hex.length() % 2 != 0 || hex.length() > 2 * MAX_PACKET) return null;
        byte[] value = new byte[hex.length() / 2];
        for (int i = 0; i < value.length; i++) {
            int high = Character.digit(hex.charAt(2 * i), 16);
            int low = Character.digit(hex.charAt(2 * i + 1), 16);
            if (high < 0 || low < 0) return null;
            value[i] = (byte) (high << 4 | low);
        }
        return value;
    }

    static String hex(byte[] value) {
        StringBuilder text = new StringBuilder(value.length * 2);
        for (byte b : value) {
            text.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        }
        return text.toString();
    }

    // ---- Permission and Bluetooth, then connect ----

    private boolean allowed() {
        for (String permission : PERMISSIONS) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    private void startConnecting() {
        BluetoothAdapter adapter = bluetooth == null ? null : bluetooth.getAdapter();
        if (amp == null || adapter == null) {
            tell(event("closed", "message", "This phone has no Bluetooth."));
        } else if (!allowed()) {
            connectWanted = true;
            requestPermissions(PERMISSIONS, ASK_PERMISSIONS);
        } else if (!adapter.isEnabled()) {
            askForBluetooth();
        } else {
            connectWanted = false;
            amp.start();
        }
    }

    @SuppressLint("MissingPermission") // Only reached after allowed().
    @SuppressWarnings("deprecation") // The replacement needs AndroidX.
    private void askForBluetooth() {
        connectWanted = true;
        startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), ASK_BLUETOOTH);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] names, int[] results) {
        if (request != ASK_PERMISSIONS || !connectWanted) return;
        connectWanted = false;
        if (allowed()) {
            startConnecting();
            return;
        }
        boolean canAskAgain = false;
        for (String permission : PERMISSIONS) canAskAgain |= shouldShowRequestPermissionRationale(permission);
        String text = "The app needs the Nearby devices permission to reach your amp.";
        if (canAskAgain) tell(event("closed", "message", text + " Tap Connect to be asked again."));
        else tell(event("closed", "message", text + " If Android does not ask again, allow it in the app settings.", "fix", "settings"));
    }

    // ---- Import a shared tone. Android's picker gives access to the chosen file only. ----

    @SuppressWarnings("deprecation") // The replacement needs AndroidX.
    private void askForFile() {
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"text/*", "application/json", "application/octet-stream"});
        try {
            startActivityForResult(pick, OPEN_FILE);
        } catch (ActivityNotFoundException missing) {
            tell(event("file", "error", "This phone has no file picker. Paste the text instead."));
        }
    }

    /** The file may come from a slow or online folder, so it is read on its own thread. */
    private void readFile(Uri file) {
        new Thread(() -> {
            JSONObject answer;
            try (InputStream in = getContentResolver().openInputStream(file)) {
                byte[] bytes = in == null ? new byte[0] : readUpTo(in, MAX_FILE + 1);
                answer = bytes.length > MAX_FILE ? event("file", "error", "This file is too large to be a tone.")
                        : event("file", "text", new String(bytes, StandardCharsets.UTF_8));
            } catch (IOException | RuntimeException unreadable) {
                answer = event("file", "error", "The file could not be read.");
            }
            JSONObject result = answer;
            main.post(() -> tell(result));
        }, "read-file").start();
    }

    /** InputStream.readNBytes needs Android 13. */
    private static byte[] readUpTo(InputStream in, int limit) throws IOException {
        byte[] buffer = new byte[limit];
        int length = 0;
        while (length < limit) {
            int count = in.read(buffer, length, limit - length);
            if (count < 0) break;
            length += count;
        }
        return Arrays.copyOf(buffer, length);
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == OPEN_FILE) {
            if (result == RESULT_OK && data != null && data.getData() != null) readFile(data.getData());
            return;
        }
        if (request != ASK_BLUETOOTH || !connectWanted) return;
        connectWanted = false;
        if (result == RESULT_OK) startConnecting();
        else tell(event("closed", "message", "Bluetooth is off. Turn it on to connect.", "fix", "bluetooth"));
    }

    private void openAppSettings() {
        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getPackageName(), null)));
    }

    // ---- Events from the connection ----

    @Override
    public void onProgress(String text) {
        tell(event("progress", "text", text));
    }

    @Override
    public void onChoose(List<AmpFinder.Found> found) {
        List<JSONObject> devices = new ArrayList<>();
        for (AmpFinder.Found item : found) {
            String address = item.device.getAddress();
            String signal = item.rssi == 0 ? "Paired with this phone"
                    : item.rssi > -60 ? "Strong signal" : item.rssi > -80 ? "Medium signal" : "Weak signal";
            devices.add(event("device", "id", address, "name", item.name,
                    "note", signal + ", ends in " + address.substring(Math.max(0, address.length() - 5))));
        }
        tell(event("progress", "text", "More than one amp was found. The strongest signal is usually the closest.",
                "devices", new JSONArray(devices)));
    }

    @Override
    public void onReady(int mtu) {
        keepRunning(true);
        tell(event("ready", "mtu", mtu));
    }

    @Override
    public void onPacket(byte[] value) {
        tell(event("packet", "hex", hex(value)));
    }

    @Override
    public void onWritten(int id, String error) {
        tell(error == null ? event("write", "id", id, "ok", true) : event("write", "id", id, "ok", false, "message", error));
    }

    @Override
    public void onClosed(String message) {
        keepRunning(false);
        tell(event("closed", "message", message));
    }
}
