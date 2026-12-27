//! Hands the JVM and the application context to `rustls-platform-verifier`.

use jni::objects::{JObject, JValue};
use jni::{JNIEnv, JavaVM};

/// The Kotlin half of the verifier: our copy under gen/android, which ProGuard has to keep.
const COMPONENT: &str = "org.rustls.platformverifier.CertificateVerifier";

/// The error is the step that failed.
pub(super) fn setup() -> Result<(), &'static str> {
    // `ndk-context` panics when nothing initialised it.
    std::panic::catch_unwind(connect).unwrap_or(Err("context"))
}

fn connect() -> Result<(), &'static str> {
    let android = ndk_context::android_context();
    // SAFETY: tao stores the process VM and a global reference to the application context before it
    // starts the thread that runs the app, and both live as long as the process.
    let vm = unsafe { JavaVM::from_raw(android.vm().cast()) }.map_err(|_| "vm")?;
    let mut env = vm.attach_current_thread().map_err(|_| "attach")?;
    let done = env.with_local_frame(16, |env| {
        // SAFETY: the same global reference; `JObject` does not delete it.
        let context = unsafe { JObject::from_raw(android.context().cast()) };
        hand_over(env, &context)
    });
    if done.is_err() {
        // A pending Java exception would break the next JNI call of this thread.
        let _ = env.exception_clear();
    }
    done.map_err(|_| "component")
}

fn hand_over(env: &mut JNIEnv, context: &JObject) -> jni::errors::Result<()> {
    let application = env
        .call_method(
            context,
            "getApplicationContext",
            "()Landroid/content/Context;",
            &[],
        )?
        .l()?;
    // Loading the class now puts a build without the component into the log at start, not at the
    // first request.
    let loader = env
        .call_method(
            &application,
            "getClassLoader",
            "()Ljava/lang/ClassLoader;",
            &[],
        )?
        .l()?;
    let name = env.new_string(COMPONENT)?;
    env.call_method(
        &loader,
        "loadClass",
        "(Ljava/lang/String;)Ljava/lang/Class;",
        &[JValue::from(&name)],
    )?;
    rustls_platform_verifier::android::init_with_env(env, application)
}
