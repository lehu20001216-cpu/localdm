package fi.localdm.localdm_tablet

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        AndroidNotesPlugin.register(this, flutterEngine)
        RolePdfExportPlugin.register(this, flutterEngine)
    }
}
