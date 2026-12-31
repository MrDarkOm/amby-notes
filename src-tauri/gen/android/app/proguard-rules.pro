# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile
# Loaded by name from Rust (register_android_plugin); its @Command methods are found by reflection.
-keep class local.amby.spike.DisplayInfoPlugin { *; }
-keep class local.amby.spike.DisplayInfoArgs { *; }
-keep class local.amby.spike.AppUpdatePlugin { *; }
-keep class local.amby.spike.AppUpdateInstallArgs { *; }
# The certificate verifier (org/rustls/platformverifier); only Rust calls it, through JNI.
-keep, includedescriptorclasses class org.rustls.platformverifier.** { *; }
-keep class local.amby.spike.VaultFolderPlugin { *; }
