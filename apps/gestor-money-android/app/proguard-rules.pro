# Sem reflexão nem serialização por reflexão; nada a manter além do padrão.
-keepclassmembers class * extends androidx.work.ListenableWorker { public <init>(android.content.Context, androidx.work.WorkerParameters); }
