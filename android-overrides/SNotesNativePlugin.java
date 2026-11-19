package notes.sidewinderlabs.dev;

import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * Small native bridge for SNotes:
 *  - saveFile: Android WebView ignores <a download>, so exports are written to Downloads/SNotes.
 *  - consumeShare: returns content shared to SNotes from other apps (set by MainActivity).
 */
@CapacitorPlugin(name = "SNotesNative")
public class SNotesNativePlugin extends Plugin {
    static volatile String pendingShare = null;

    @PluginMethod
    public void consumeShare(PluginCall call) {
        JSObject result = new JSObject();
        String json = pendingShare;
        pendingShare = null;
        result.put("json", json == null ? "" : json);
        call.resolve(result);
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name", "snotes-export");
        String mime = call.getString("mime", "application/octet-stream");
        String base64 = call.getString("base64", "");
        name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
        try {
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            String where;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SidewinderNotes");
                Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new Exception("could not create file in Downloads");
                try (OutputStream os = getContext().getContentResolver().openOutputStream(uri)) {
                    if (os == null) throw new Exception("could not open file for writing");
                    os.write(data);
                }
                where = "Downloads/SidewinderNotes/" + name;
            } else {
                File dir = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "SidewinderNotes");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("could not create folder");
                File f = new File(dir, name);
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(data);
                }
                where = f.getAbsolutePath();
            }
            JSObject result = new JSObject();
            result.put("path", where);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Save failed: " + e.getMessage());
        }
    }
}
