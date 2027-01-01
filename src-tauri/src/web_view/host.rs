//! The native views, one per web tab. A `wry::WebView` cannot leave the main thread, so the map is
//! a thread local and every entry point here must be called on that thread.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::time::Instant;

use wry::dpi::{LogicalPosition, LogicalSize};
use wry::{PageLoadEvent, PermissionResponse, Rect, WebView, WebViewBuilder};

use super::history::{Seen, Visit};
use super::{allowed_navigation, PopupGate, WebData};
#[cfg(not(feature = "native-contract"))]
use crate::system_open;

pub const ERR_FAILED: &str = "WebViewFailed";

/// Called once, on the main thread, with whether the data is gone.
pub type Cleared = Box<dyn FnOnce(bool) + Send>;

struct Page {
    /// Dropped BEFORE `host`: on Windows `wry::WebView`'s `Drop` calls `dettach_parent_subclass`
    /// on its parent HWND, which must still be our dedicated container window (never Tauri's main
    /// window); on macOS `host` keeps the custom `WKUIDelegate` alive while the `WKWebView` lives.
    view: WebView,
    host: platform::Host,
    visible: Rc<Cell<bool>>,
    /// The page the last `load` asked for has arrived.
    committed: Rc<Cell<bool>>,
    /// Between the start and the end of a load, as the page load events tell it.
    loading: Rc<Cell<bool>>,
    /// What this view has already told the history.
    seen: RefCell<Seen>,
}

thread_local! {
    static PAGES: RefCell<HashMap<String, Page>> = RefCell::new(HashMap::new());
    static POPUPS: RefCell<PopupGate> = RefCell::new(PopupGate::default());
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Bounds {
    fn rect(self) -> Rect {
        Rect {
            position: LogicalPosition::new(self.x, self.y).into(),
            size: LogicalSize::new(self.width.max(0.0), self.height.max(0.0)).into(),
        }
    }

    /// Same size placed at the origin of a dedicated container window.
    #[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
    fn at_origin(self) -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            width: self.width.max(0.0),
            height: self.height.max(0.0),
        }
    }

    /// Rounded physical pixel coordinates `(x, y, width, height)` for a Win32 child window.
    #[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
    fn physical(self, scale: f64) -> (i32, i32, i32, i32) {
        let scale = if scale.is_finite() && scale > 0.0 {
            scale
        } else {
            1.0
        };
        let to_i32 = |value: f64| {
            if value.is_finite() {
                value.round().clamp(i32::MIN as f64, i32::MAX as f64) as i32
            } else {
                0
            }
        };
        (
            to_i32(self.x * scale),
            to_i32(self.y * scale),
            to_i32(self.width.max(0.0) * scale).max(0),
            to_i32(self.height.max(0.0) * scale).max(0),
        )
    }
}

pub struct Status {
    pub address: Option<String>,
    pub loading: bool,
    pub failed: bool,
    pub can_go_back: bool,
    /// Set when the page shown is news to the history.
    pub visit: Option<Visit>,
}

// Cookies, storage and cache of web tabs are kept between launches, in a store of their own: never
// the application's. It is tied to the app data folder, so another profile (a test one) has another.
// macOS older than 14 has no named stores and keeps nothing.

/// The name of the macOS website data store of one app data folder.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn profile_id(app_root: &std::path::Path) -> [u8; 16] {
    use sha2::{Digest, Sha256};
    let digest = Sha256::new()
        .chain_update(b"amby-web-tab\0")
        .chain_update(app_root.as_os_str().as_encoded_bytes())
        .finalize();
    let mut id = [0; 16];
    id.copy_from_slice(&digest[..16]);
    id
}

fn configure_builder<'a>(
    builder: WebViewBuilder<'a>,
    committed: Rc<Cell<bool>>,
    loading: Rc<Cell<bool>>,
) -> WebViewBuilder<'a> {
    let load_loading = loading.clone();
    // Neither macOS nor Windows uses wry's `with_new_window_req_handler` or initial `with_url`:
    // - on macOS wry's `WryWebViewUIDelegate` unwraps `window.screen()` before calling the handler,
    // - on Windows wry does not expose `IsUserInitiated` from WebView2.
    // Both platforms attach their own security/popup handlers in `platform::create` before calling
    // `view.load_url(address)`.
    builder
        .with_devtools(false)
        .with_focused(false)
        .with_navigation_handler(|address| allowed_navigation(&address))
        .with_download_started_handler(|_address, _path| {
            #[cfg(feature = "native-contract")]
            probe::note("download refused");
            false
        })
        .with_permission_handler(|_kind| {
            #[cfg(feature = "native-contract")]
            probe::note("permission refused");
            PermissionResponse::Deny
        })
        .with_on_page_load_handler(move |event, _address| match event {
            PageLoadEvent::Started => {
                committed.set(true);
                load_loading.set(true);
            }
            PageLoadEvent::Finished => load_loading.set(false),
        })
}

fn handle_popup(address: &str, visible: bool, user_initiated: bool) {
    let external = POPUPS.with_borrow_mut(|gate| {
        gate.external_address(address, visible, user_initiated, Instant::now())
    });
    if let Some(external) = external {
        open_externally(&external);
    }
}

#[cfg(not(feature = "native-contract"))]
fn open_externally(address: &str) {
    if let Err(code) = system_open::open_address(address) {
        tracing::warn!(event = "web_view_popup_open_failed", code = ?code);
    }
}

/// The harness must not open the person's browser: it records the address instead.
#[cfg(feature = "native-contract")]
fn open_externally(address: &str) {
    probe::note(&format!("browser {address}"));
}

pub fn open(
    window: &tauri::WebviewWindow,
    id: String,
    address: &str,
    bounds: Bounds,
    visible: bool,
) -> Result<(), &'static str> {
    close(Some(&id));
    let committed = Rc::new(Cell::new(false));
    let loading = Rc::new(Cell::new(true));
    let page_visible = Rc::new(Cell::new(visible));
    let (view, host) = platform::create(
        window,
        address,
        bounds,
        visible,
        page_visible.clone(),
        committed.clone(),
        loading.clone(),
    )?;
    PAGES.with_borrow_mut(|pages| {
        pages.insert(
            id,
            Page {
                view,
                host,
                visible: page_visible,
                committed,
                loading,
                seen: RefCell::default(),
            },
        )
    });
    Ok(())
}

fn with_page<T>(id: &str, f: impl FnOnce(&Page) -> wry::Result<T>) -> Result<T, &'static str> {
    PAGES.with_borrow(|pages| {
        let page = pages.get(id).ok_or(ERR_FAILED)?;
        f(page).map_err(|error| {
            tracing::warn!(event = "web_view_call_failed", error = %error);
            ERR_FAILED
        })
    })
}

/// Shows the page at `bounds`, or hides it.
pub fn place(id: &str, bounds: Option<Bounds>) -> Result<(), &'static str> {
    with_page(id, |page| {
        if bounds.is_none() {
            page.visible.set(false);
        }
        let result = platform::place(&page.view, &page.host, bounds);
        if result.is_ok() {
            page.visible.set(bounds.is_some());
        }
        result
    })
}

pub fn load(id: &str, address: &str) -> Result<(), &'static str> {
    with_page(id, |page| {
        page.committed.set(false);
        page.loading.set(true);
        page.view.load_url(address)
    })
}

pub fn reload(id: &str) -> Result<(), &'static str> {
    with_page(id, |page| page.view.reload())
}

pub fn back(id: &str) -> Result<(), &'static str> {
    with_page(id, |page| platform::back(&page.view))
}

pub fn status(id: &str) -> Option<Status> {
    PAGES.with_borrow(|pages| {
        let page = pages.get(id)?;
        let facts = platform::facts(&page.view, page.loading.get());
        let arrived = !facts.loading && page.committed.get();
        let visit = facts
            .address
            .as_deref()
            .filter(|_| arrived)
            .and_then(|address| page.seen.borrow_mut().note(address, &facts.title));
        Some(Status {
            address: facts.address,
            loading: facts.loading,
            failed: !facts.loading && !page.committed.get(),
            can_go_back: facts.can_go_back,
            visit,
        })
    })
}

/// What the engine says about a page.
struct Facts {
    address: Option<String>,
    title: String,
    loading: bool,
    can_go_back: bool,
}

/// Clears `what` in the web tabs' own store, with or without an open page. The returned ticket
/// goes to `release` once `done` was called, or was given up on.
pub fn clear_data(
    window: &tauri::WebviewWindow,
    what: WebData,
    done: Cleared,
) -> Result<u64, &'static str> {
    platform::clear_data(window, what, done)
}

pub fn release(ticket: u64) {
    platform::release(ticket);
}

/// Whether there can be anything in the store.
pub fn has_data(window: &tauri::WebviewWindow) -> bool {
    platform::has_data(window)
}

/// Destroys one page, or all of them.
pub fn close(id: Option<&str>) {
    PAGES.with_borrow_mut(|pages| match id {
        Some(id) => {
            if let Some(page) = pages.remove(id) {
                page.visible.set(false);
            }
        }
        None => {
            for page in pages.values() {
                page.visible.set(false);
            }
            pages.clear();
        }
    });
}

#[cfg(target_os = "macos")]
mod platform {
    use std::cell::Cell;
    use std::rc::Rc;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject};
    use objc2::{
        define_class, msg_send, sel, ClassType, DeclaredClass, MainThreadMarker, MainThreadOnly,
    };
    use objc2_foundation::{NSDate, NSSet, NSString, NSURL, NSUUID};
    use objc2_web_kit::{WKWebViewConfiguration, WKWebsiteDataStore};
    use wry::{WebView, WebViewBuilder, WebViewBuilderExtMacos, WebViewExtMacOS};

    use tauri::Manager;

    use super::{
        configure_builder, handle_popup, profile_id, Bounds, Cleared, Facts, WebData, ERR_FAILED,
    };

    /// `WKNavigationTypeLinkActivated` (0) and `WKNavigationTypeFormSubmitted` (1).
    const WK_NAVIGATION_TYPE_LINK_ACTIVATED: isize = 0;
    const WK_NAVIGATION_TYPE_FORM_SUBMITTED: isize = 1;

    type PopupCallback = Box<dyn Fn(&str, bool)>;

    struct UiDelegateIvars {
        /// Retained original wry `WKUIDelegate` so media capture permission requests still reach
        /// our `with_permission_handler(|_| PermissionResponse::Deny)`.
        fallback: Option<Retained<AnyObject>>,
        on_popup: PopupCallback,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = UiDelegateIvars]
        struct AmbyWebViewUIDelegate;

        impl AmbyWebViewUIDelegate {
            /// Replaces wry's popup handler: never touches `window()` or `window.screen()` (so an
            /// off-display window cannot panic), never unwraps the URL, checks whether the action
            /// was user-initiated, and never creates a window.
            #[unsafe(method(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
            fn create_web_view(
                &self,
                _webview: *mut AnyObject,
                _configuration: *mut AnyObject,
                action: *mut AnyObject,
                _window_features: *mut AnyObject,
            ) -> *mut AnyObject {
                // SAFETY: `action` is a `WKNavigationAction` (or nil) delivered by WebKit on the
                // main thread.
                if let Some((address, user_initiated)) = unsafe { navigation_action_popup(action) }
                {
                    (self.ivars().on_popup)(&address, user_initiated);
                }
                std::ptr::null_mut()
            }

            /// Forwards media capture permission prompts to wry's retained delegate (which denies
            /// them and records the probe note). File upload panels (`runOpenPanelWithParameters`)
            /// are deliberately omitted so WebKit cancels `<input type="file">` automatically.
            #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
            fn request_media_capture_permission(
                &self,
                webview: *mut AnyObject,
                origin: *mut AnyObject,
                frame: *mut AnyObject,
                capture_type: isize,
                decision_handler: *mut AnyObject,
            ) {
                if let Some(fallback) = &self.ivars().fallback {
                    // SAFETY: forwards the exact WebKit callback arguments to wry's `WKUIDelegate`
                    // on the main thread.
                    unsafe {
                        let _: () = msg_send![
                            &**fallback,
                            webView: webview,
                            requestMediaCapturePermissionForOrigin: origin,
                            initiatedByFrame: frame,
                            type: capture_type,
                            decisionHandler: decision_handler
                        ];
                    }
                }
            }
        }
    );

    impl AmbyWebViewUIDelegate {
        fn new(
            mtm: MainThreadMarker,
            fallback: Option<Retained<AnyObject>>,
            on_popup: PopupCallback,
        ) -> Retained<Self> {
            let this = mtm
                .alloc::<Self>()
                .set_ivars(UiDelegateIvars { fallback, on_popup });
            // SAFETY: standard `NSObject` `init` on a freshly allocated subclass instance.
            unsafe { msg_send![super(this), init] }
        }
    }

    /// Reads whether a `WKNavigationAction` was triggered by a user gesture.
    ///
    /// # Safety
    /// `action` must be a valid non-null `WKNavigationAction` on the main thread.
    unsafe fn navigation_action_user_initiated(action: *mut AnyObject) -> bool {
        let has_user_initiated: bool =
            msg_send![action, respondsToSelector: sel!(_isUserInitiated)];
        if has_user_initiated {
            return msg_send![action, _isUserInitiated];
        }
        let navigation_type: isize = msg_send![action, navigationType];
        matches!(
            navigation_type,
            WK_NAVIGATION_TYPE_LINK_ACTIVATED | WK_NAVIGATION_TYPE_FORM_SUBMITTED
        )
    }

    /// Reads the URL and user-gesture flag from a `WKNavigationAction` without unwrapping or
    /// touching any window.
    ///
    /// # Safety
    /// `action` must be either null or a valid `WKNavigationAction` on the current thread.
    pub(super) unsafe fn navigation_action_popup(action: *mut AnyObject) -> Option<(String, bool)> {
        if action.is_null() {
            return None;
        }
        let request: Option<Retained<AnyObject>> = msg_send![action, request];
        let url: Option<Retained<NSURL>> = request.and_then(|req| msg_send![&*req, URL]);
        let text: Option<Retained<NSString>> = url.and_then(|u| msg_send![&*u, absoluteString]);
        let address = text?.to_string();
        let user_initiated = navigation_action_user_initiated(action);
        Some((address, user_initiated))
    }

    /// The persistent store named `profile`, where the system has named stores (macOS 14).
    ///
    /// # Safety
    /// Must be called on the main thread, which `mtm` proves.
    unsafe fn named_store(
        profile: [u8; 16],
        mtm: MainThreadMarker,
    ) -> Option<Retained<WKWebsiteDataStore>> {
        let supported: bool = msg_send![
            WKWebsiteDataStore::class(),
            respondsToSelector: sel!(dataStoreForIdentifier:)
        ];
        supported
            .then(|| WKWebsiteDataStore::dataStoreForIdentifier(&NSUUID::from_bytes(profile), mtm))
    }

    fn profile(window: &tauri::WebviewWindow) -> Option<[u8; 16]> {
        crate::app_data::app_root(window.app_handle())
            .ok()
            .map(|root| profile_id(&root))
    }

    /// Without named stores (before macOS 14) nothing is kept, so there is nothing to clear.
    pub fn has_data(_window: &tauri::WebviewWindow) -> bool {
        // SAFETY: asks the class whether it has a selector.
        unsafe {
            msg_send![
                WKWebsiteDataStore::class(),
                respondsToSelector: sel!(dataStoreForIdentifier:)
            ]
        }
    }

    pub fn clear_data(
        window: &tauri::WebviewWindow,
        what: WebData,
        done: Cleared,
    ) -> Result<u64, &'static str> {
        let mtm = MainThreadMarker::new().ok_or(ERR_FAILED)?;
        let profile = profile(window).ok_or(ERR_FAILED)?;
        // SAFETY: public main-thread WebKit APIs. The block keeps the store alive until WebKit
        // has called it.
        unsafe {
            let Some(store) = named_store(profile, mtm) else {
                done(true);
                return Ok(0);
            };
            let kinds: Vec<Retained<NSString>> = WKWebsiteDataStore::allWebsiteDataTypes(mtm)
                .iter()
                .filter(|kind| what.includes_type(&kind.to_string()))
                .collect();
            let done = Cell::new(Some(done));
            let kept = store.clone();
            let finished = RcBlock::new(move || {
                let _store = &kept;
                if let Some(done) = done.take() {
                    done(true);
                }
            });
            store.removeDataOfTypes_modifiedSince_completionHandler(
                &NSSet::from_retained_slice(&kinds),
                &NSDate::distantPast(),
                &finished,
            );
        }
        Ok(0)
    }

    pub fn release(_ticket: u64) {}

    /// Builds the `WKWebViewConfiguration` before `WKWebView` initialization so preferences and
    /// the website data store are locked in before any navigation begins.
    pub(super) fn make_configuration(
        mtm: MainThreadMarker,
        profile: Option<[u8; 16]>,
    ) -> Retained<WKWebViewConfiguration> {
        // SAFETY: `WKWebViewConfiguration`, `WKWebsiteDataStore` and `WKPreferences` are public
        // main-thread WebKit APIs.
        unsafe {
            let configuration = WKWebViewConfiguration::new(mtm);
            // Never the default store, which is the application's own.
            let store = profile
                .and_then(|id| named_store(id, mtm))
                .unwrap_or_else(|| WKWebsiteDataStore::nonPersistentDataStore(mtm));
            configuration.setWebsiteDataStore(&store);
            // Must be set on the configuration before `WKWebView` creation (Apple documents that
            // `initWithFrame:configuration:` copies the configuration).
            configuration
                .preferences()
                .setJavaScriptCanOpenWindowsAutomatically(false);
            configuration
        }
    }

    pub struct Host {
        /// `WKWebView.UIDelegate` is a weak reference; retaining it here keeps it alive until after
        /// `Page.view` has been dropped.
        _ui_delegate: Retained<AmbyWebViewUIDelegate>,
    }

    pub fn create(
        window: &tauri::WebviewWindow,
        address: &str,
        bounds: Bounds,
        visible: bool,
        page_visible: Rc<Cell<bool>>,
        committed: Rc<Cell<bool>>,
        loading: Rc<Cell<bool>>,
    ) -> Result<(WebView, Host), &'static str> {
        let mtm = MainThreadMarker::new().ok_or(ERR_FAILED)?;
        let configuration = make_configuration(mtm, profile(window));
        let view = configure_builder(WebViewBuilder::new(), committed, loading)
            .with_webview_configuration(configuration)
            .with_bounds(bounds.rect())
            .with_visible(visible)
            .build_as_child(window)
            .map_err(|error| {
                tracing::warn!(event = "web_view_create_failed", error = %error);
                ERR_FAILED
            })?;
        let native = view.webview();
        // SAFETY: `WKWebView.UIDelegate` is a public main-thread API. Install our delegate before
        // starting the initial navigation so no early popup can reach wry's default delegate.
        let ui_delegate = unsafe {
            let fallback: Option<Retained<AnyObject>> = msg_send![&*native, UIDelegate];
            let delegate = AmbyWebViewUIDelegate::new(
                mtm,
                fallback,
                Box::new(move |address, user_initiated| {
                    handle_popup(address, page_visible.get(), user_initiated);
                }),
            );
            let _: () = msg_send![&*native, setUIDelegate: &*delegate];
            delegate
        };
        if let Err(error) = view.load_url(address) {
            tracing::warn!(event = "web_view_create_failed", error = %error);
            drop(view);
            drop(ui_delegate);
            return Err(ERR_FAILED);
        }
        Ok((
            view,
            Host {
                _ui_delegate: ui_delegate,
            },
        ))
    }

    pub fn place(view: &WebView, _host: &Host, bounds: Option<Bounds>) -> wry::Result<()> {
        match bounds {
            Some(bounds) => {
                view.set_bounds(bounds.rect())?;
                view.set_visible(true)
            }
            None => view.set_visible(false),
        }
    }

    pub fn back(view: &WebView) -> wry::Result<()> {
        let native = view.webview();
        // SAFETY: `goBack` is a `WKWebView` method without arguments, called on the main thread.
        // It returns the navigation, which is not needed.
        let _: Option<Retained<AnyObject>> = unsafe { msg_send![&*native, goBack] };
        Ok(())
    }

    /// Read from `WKWebView` itself: `wry::WebView::url` panics while there is no address yet.
    pub fn facts(view: &WebView, _loading: bool) -> Facts {
        let native = view.webview();
        // SAFETY: plain `WKWebView` properties, read on the main thread.
        unsafe {
            let url: Option<Retained<NSURL>> = msg_send![&*native, URL];
            let address: Option<Retained<NSString>> =
                url.and_then(|url| msg_send![&*url, absoluteString]);
            let loading: bool = msg_send![&*native, isLoading];
            let can_go_back: bool = msg_send![&*native, canGoBack];
            let title: Option<Retained<NSString>> = msg_send![&*native, title];
            Facts {
                address: address.map(|a| a.to_string()),
                title: title.map(|t| t.to_string()).unwrap_or_default(),
                loading,
                can_go_back,
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use std::cell::{Cell, RefCell};
    use std::collections::HashMap;
    use std::num::NonZeroIsize;
    use std::path::PathBuf;
    use std::rc::Rc;

    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2NavigationCompletedEventArgs2, ICoreWebView2Profile2,
        ICoreWebView2_13, COREWEBVIEW2_BROWSING_DATA_KINDS,
        COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_PROFILE, COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_SITE,
        COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE,
        COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE, COREWEBVIEW2_WEB_ERROR_STATUS,
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED,
        COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED,
    };
    use webview2_com::{
        ClearBrowsingDataCompletedHandler, NavigationCompletedEventHandler,
        NavigationStartingEventHandler, NewWindowRequestedEventHandler,
    };
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::HBRUSH;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, GetWindow, IsWindow, RegisterClassExW,
        SetWindowPos, ShowWindow, CS_HREDRAW, CS_VREDRAW, GW_CHILD, HCURSOR, HICON, HWND_TOP,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SW_HIDE, SW_SHOWNA,
        WINDOW_EX_STYLE, WM_SETFOCUS, WNDCLASSEXW, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
        WS_VISIBLE,
    };
    use windows_core::{w, Interface, BOOL, PCWSTR, PWSTR};
    use wry::raw_window_handle::{
        HandleError, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle,
    };
    use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

    use tauri::Manager;

    use super::{
        allowed_navigation, configure_builder, handle_popup, Bounds, Cleared, Facts, WebData,
        ERR_FAILED,
    };

    /// Keep Edge's mini-menus off (as wry does) while leaving `msSmartScreenProtection` enabled
    /// for untrusted remote pages. Requires our own `WebContext` data directory so WebView2 does
    /// not clash with Tauri's main window environment options.
    const WINDOWS_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI";

    thread_local! {
        static WEB_CONTEXT: RefCell<Option<WebContext>> = const { RefCell::new(None) };
        /// Hidden views whose profile is being cleared, the view before its container.
        static CLEARING: RefCell<HashMap<u64, (WebView, Host)>> = RefCell::new(HashMap::new());
        static NEXT_TICKET: Cell<u64> = const { Cell::new(0) };
    }

    fn hwnd_scale(hwnd: HWND) -> f64 {
        // SAFETY: `GetDpiForWindow` returns 0 if the HWND is invalid.
        let dpi = unsafe { GetDpiForWindow(hwnd) };
        if dpi == 0 {
            1.0
        } else {
            f64::from(dpi) / 96.0
        }
    }

    /// A dedicated Win32 child container window between Tauri's main window and wry's WebView2.
    ///
    /// `wry 0.57` calls `dettach_parent_subclass(self.parent)` in `InnerWebView::drop` even when
    /// `is_child == true`. Passing Tauri's main HWND directly to `build_as_child` would remove
    /// Tauri's own resize/focus subclass from the main window when any web tab closes. Parenting
    /// wry to this container isolates `Drop` to our own HWND so Tauri's main window is untouched.
    struct ContainerWindow {
        hwnd: HWND,
    }

    impl ContainerWindow {
        fn create(parent: HWND, bounds: Bounds, visible: bool) -> Result<Self, &'static str> {
            unsafe extern "system" fn wnd_proc(
                hwnd: HWND,
                msg: u32,
                wparam: WPARAM,
                lparam: LPARAM,
            ) -> LRESULT {
                if msg == WM_SETFOCUS {
                    if let Ok(child) = GetWindow(hwnd, GW_CHILD) {
                        let _ = SetFocus(Some(child));
                    }
                }
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }

            let class_name = w!("AMBY_WEB_TAB_CONTAINER");
            // SAFETY: module handle of the current executable; `RegisterClassExW` is idempotent
            // when the class is already registered.
            let instance = unsafe { GetModuleHandleW(PCWSTR::null()).ok() };
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(wnd_proc),
                cbClsExtra: 0,
                cbWndExtra: 0,
                hInstance: instance.map_or_else(HINSTANCE::default, Into::into),
                hIcon: HICON::default(),
                hCursor: HCURSOR::default(),
                hbrBackground: HBRUSH::default(),
                lpszMenuName: PCWSTR::null(),
                lpszClassName: class_name,
                hIconSm: HICON::default(),
            };
            unsafe {
                let _ = RegisterClassExW(&class);
            }

            let mut style = WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS;
            if visible {
                style |= WS_VISIBLE;
            }
            let (x, y, width, height) = bounds.physical(hwnd_scale(parent));
            // SAFETY: creates a child window of the live main HWND on the main thread.
            let hwnd = unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE::default(),
                    class_name,
                    PCWSTR::null(),
                    style,
                    x,
                    y,
                    width,
                    height,
                    Some(parent),
                    None,
                    instance.map(Into::into),
                    None,
                )
            }
            .map_err(|error| {
                tracing::warn!(event = "web_view_create_failed", error = %error);
                ERR_FAILED
            })?;

            // Place above Tauri's main WebView2 sibling without activating.
            unsafe {
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOP),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOOWNERZORDER | SWP_NOSIZE,
                );
            }

            Ok(Self { hwnd })
        }

        fn set_bounds(&self, bounds: Bounds) {
            let (x, y, width, height) = bounds.physical(hwnd_scale(self.hwnd));
            // SAFETY: moves and resizes our own live container HWND on the main thread.
            unsafe {
                let _ = SetWindowPos(
                    self.hwnd,
                    Some(HWND_TOP),
                    x,
                    y,
                    width,
                    height,
                    SWP_NOACTIVATE | SWP_NOOWNERZORDER,
                );
            }
        }

        fn set_visible(&self, visible: bool) {
            let cmd = if visible { SW_SHOWNA } else { SW_HIDE };
            // SAFETY: shows/hides our own container HWND without stealing activation.
            unsafe {
                let _ = ShowWindow(self.hwnd, cmd);
            }
        }
    }

    impl HasWindowHandle for ContainerWindow {
        fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
            let hwnd = NonZeroIsize::new(self.hwnd.0 as isize).ok_or(HandleError::Unavailable)?;
            let handle = Win32WindowHandle::new(hwnd);
            // SAFETY: `self.hwnd` remains valid for at least the lifetime of `&self`.
            Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::Win32(handle)) })
        }
    }

    impl Drop for ContainerWindow {
        fn drop(&mut self) {
            // SAFETY: `Page.view` has already dropped; destroy our container if still alive.
            unsafe {
                if IsWindow(Some(self.hwnd)).as_bool() {
                    let _ = DestroyWindow(self.hwnd);
                }
            }
        }
    }

    pub struct Host {
        container: ContainerWindow,
    }

    fn main_hwnd(window: &tauri::WebviewWindow) -> Result<HWND, &'static str> {
        let handle = window.window_handle().map_err(|_| ERR_FAILED)?;
        match handle.as_raw() {
            RawWindowHandle::Win32(win) => Ok(HWND(win.hwnd.get() as _)),
            _ => Err(ERR_FAILED),
        }
    }

    fn core(view: &WebView) -> windows_core::Result<ICoreWebView2> {
        // SAFETY: the controller of a live view, used on the main thread.
        unsafe { view.controller().CoreWebView2() }
    }

    /// Whether a finished navigation brought nothing from a server: WebView2 then shows its own
    /// error page, where macOS commits nothing. A refused or superseded navigation is cancelled,
    /// a refused download ends as an aborted connection and leaves the page where it was, and an
    /// error page a server sent has an HTTP status; none of these counts.
    pub(super) fn never_arrived(
        success: bool,
        status: COREWEBVIEW2_WEB_ERROR_STATUS,
        http_status: i32,
    ) -> bool {
        !success
            && http_status == 0
            && status != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED
            && status != COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED
    }

    /// Installs subframe navigation checks (wry only checks main-frame `NavigationStarting`) and
    /// user-gesture-gated popup handling (`IsUserInitiated` + visibility).
    fn attach_security_handlers(
        view: &WebView,
        page_visible: Rc<Cell<bool>>,
        committed: Rc<Cell<bool>>,
    ) -> windows_core::Result<()> {
        let core = core(view)?;
        let mut completed_token = 0i64;
        // SAFETY: as below. Registered after wry's own handler, which has already ended the load.
        unsafe {
            core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    let mut success = BOOL::default();
                    args.IsSuccess(&mut success)?;
                    let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                    args.WebErrorStatus(&mut status)?;
                    let mut http_status = 0;
                    args.cast::<ICoreWebView2NavigationCompletedEventArgs2>()?
                        .HttpStatusCode(&mut http_status)?;
                    // The application's notice takes the place of the engine's page, and the
                    // address stays out of the history.
                    if never_arrived(success.as_bool(), status, http_status) {
                        committed.set(false);
                    }
                    Ok(())
                })),
                &mut completed_token,
            )?;
        }
        let mut frame_token = 0i64;
        // SAFETY: registers a WebView2 COM callback on the main thread; the view owns it until
        // controller close.
        unsafe {
            core.add_FrameNavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(|_, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    let address = webview2_com::take_pwstr(uri);
                    if !allowed_navigation(&address) {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut frame_token,
            )?;
        }

        let mut popup_token = 0i64;
        // SAFETY: registers a WebView2 COM callback on the main thread. wry's default handler
        // already marks `Handled = true` because we omit `with_new_window_req_handler`; we also
        // mark it handled here and only forward visible, user-initiated requests to the browser.
        unsafe {
            core.add_NewWindowRequested(
                &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    args.SetHandled(true)?;
                    let mut user_initiated = BOOL::default();
                    args.IsUserInitiated(&mut user_initiated)?;
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    let address = webview2_com::take_pwstr(uri);
                    handle_popup(&address, page_visible.get(), user_initiated.as_bool());
                    Ok(())
                })),
                &mut popup_token,
            )?;
        }
        Ok(())
    }

    /// WebView2 keeps the profile of web tabs here; its own folder, apart from the application's.
    fn data_dir(window: &tauri::WebviewWindow) -> Result<PathBuf, &'static str> {
        Ok(crate::app_data::app_root(window.app_handle())
            .map_err(|_| ERR_FAILED)?
            .join("web-view"))
    }

    /// A view on the web tabs' profile, in a container of its own.
    fn build(
        window: &tauri::WebviewWindow,
        bounds: Bounds,
        visible: bool,
        committed: Rc<Cell<bool>>,
        loading: Rc<Cell<bool>>,
    ) -> Result<(WebView, ContainerWindow), &'static str> {
        let parent = main_hwnd(window)?;
        let data_dir = data_dir(window)?;
        let container = ContainerWindow::create(parent, bounds, visible)?;
        let view = WEB_CONTEXT
            .with_borrow_mut(|slot| {
                let context = slot.get_or_insert_with(|| WebContext::new(Some(data_dir)));
                configure_builder(
                    WebViewBuilder::new_with_web_context(context),
                    committed,
                    loading,
                )
                .with_additional_browser_args(WINDOWS_BROWSER_ARGS)
                // WebView2's own shortcuts (print, find, reload) would otherwise act inside the page.
                .with_browser_accelerator_keys(false)
                .with_bounds(bounds.at_origin().rect())
                .with_visible(visible)
                .build_as_child(&container)
            })
            .map_err(|error| {
                tracing::warn!(event = "web_view_create_failed", error = %error);
                ERR_FAILED
            })?;
        Ok((view, container))
    }

    pub fn has_data(window: &tauri::WebviewWindow) -> bool {
        data_dir(window).is_ok_and(|dir| dir.exists())
    }

    /// WebView2 clears a profile through a view of it, so a hidden one is made for the time of
    /// the call; it works with no tab open. `release` destroys it, never from its own callback.
    pub fn clear_data(
        window: &tauri::WebviewWindow,
        what: WebData,
        done: Cleared,
    ) -> Result<u64, &'static str> {
        if !has_data(window) {
            done(true);
            return Ok(0);
        }
        let nowhere = Bounds {
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
        };
        let (view, container) = build(window, nowhere, false, Rc::default(), Rc::default())?;
        let kinds = match what {
            WebData::SiteData => COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_SITE,
            WebData::Cache => COREWEBVIEW2_BROWSING_DATA_KINDS(
                COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE.0
                    | COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE.0,
            ),
            WebData::All => COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_PROFILE,
        };
        start_clearing(&view, kinds, done).map_err(|error| {
            tracing::warn!(event = "web_view_clear_failed", error = %error);
            ERR_FAILED
        })?;
        let ticket = NEXT_TICKET.with(|next| {
            next.set(next.get() + 1);
            next.get()
        });
        CLEARING.with_borrow_mut(|clearing| clearing.insert(ticket, (view, Host { container })));
        Ok(ticket)
    }

    fn start_clearing(
        view: &WebView,
        kinds: COREWEBVIEW2_BROWSING_DATA_KINDS,
        done: Cleared,
    ) -> windows_core::Result<()> {
        // SAFETY: COM calls on the profile of a live view, on the main thread.
        unsafe {
            let profile: ICoreWebView2Profile2 =
                core(view)?.cast::<ICoreWebView2_13>()?.Profile()?.cast()?;
            profile.ClearBrowsingData(
                kinds,
                &ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                    done(result.is_ok());
                    Ok(())
                })),
            )
        }
    }

    pub fn release(ticket: u64) {
        let finished = CLEARING.with_borrow_mut(|clearing| clearing.remove(&ticket));
        drop(finished);
    }

    pub fn create(
        window: &tauri::WebviewWindow,
        address: &str,
        bounds: Bounds,
        visible: bool,
        page_visible: Rc<Cell<bool>>,
        committed: Rc<Cell<bool>>,
        loading: Rc<Cell<bool>>,
    ) -> Result<(WebView, Host), &'static str> {
        let (view, container) = build(window, bounds, visible, committed.clone(), loading)?;
        if let Err(error) = attach_security_handlers(&view, page_visible, committed) {
            tracing::warn!(event = "web_view_create_failed", error = %error);
            drop(view);
            drop(container);
            return Err(ERR_FAILED);
        }
        if let Err(error) = view.load_url(address) {
            tracing::warn!(event = "web_view_create_failed", error = %error);
            drop(view);
            drop(container);
            return Err(ERR_FAILED);
        }
        Ok((view, Host { container }))
    }

    pub fn place(view: &WebView, host: &Host, bounds: Option<Bounds>) -> wry::Result<()> {
        match bounds {
            Some(bounds) => {
                host.container.set_bounds(bounds);
                view.set_bounds(bounds.at_origin().rect())?;
                host.container.set_visible(true);
                view.set_visible(true)?;
                // SAFETY: notifies WebView2 that its host child window moved inside the main window.
                let _ = unsafe { view.controller().NotifyParentWindowPositionChanged() };
                Ok(())
            }
            None => {
                view.set_visible(false)?;
                host.container.set_visible(false);
                Ok(())
            }
        }
    }

    pub fn back(view: &WebView) -> wry::Result<()> {
        // A failure only means there is nothing to go back to.
        if let Ok(core) = core(view) {
            // SAFETY: as above.
            let _ = unsafe { core.GoBack() };
        }
        Ok(())
    }

    pub fn facts(view: &WebView, loading: bool) -> Facts {
        let mut can_go_back = BOOL::default();
        let mut title = String::new();
        if let Ok(core) = core(view) {
            // SAFETY: as above; the pointers are to locals, and the string is freed by
            // `take_pwstr`.
            unsafe {
                let _ = core.CanGoBack(&mut can_go_back);
                let mut text = PWSTR::null();
                if core.DocumentTitle(&mut text).is_ok() {
                    title = webview2_com::take_pwstr(text);
                }
            }
        }
        Facts {
            address: view.url().ok(),
            title,
            loading,
            can_go_back: can_go_back.as_bool(),
        }
    }
}

/// What the native harness reads from inside the host.
#[cfg(feature = "native-contract")]
pub mod probe {
    use std::cell::RefCell;

    use super::{with_page, PAGES};

    thread_local! {
        static NOTES: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    }

    pub fn note(text: &str) {
        NOTES.with_borrow_mut(|notes| notes.push(text.to_owned()));
    }

    pub fn notes() -> Vec<String> {
        NOTES.with_borrow(Clone::clone)
    }

    /// Runs a script in a page and hands back the JSON of its value.
    pub fn evaluate(
        id: &str,
        script: &str,
        reply: impl Fn(String) + Send + 'static,
    ) -> Result<(), &'static str> {
        with_page(id, |page| {
            page.view.evaluate_script_with_callback(script, reply)
        })
    }

    pub fn ids() -> Vec<String> {
        PAGES.with_borrow(|pages| pages.keys().cloned().collect())
    }

    #[cfg(target_os = "macos")]
    pub fn native(id: &str) -> Option<serde_json::Value> {
        use objc2::msg_send;
        use objc2::rc::Retained;
        use objc2::runtime::AnyObject;
        use wry::WebViewExtMacOS;

        PAGES.with_borrow(|pages| {
            let view = &pages.get(id)?.view;
            let native = view.webview();
            let bounds = view.bounds().ok()?;
            let scale = 1.0;
            let position = bounds.position.to_logical::<f64>(scale);
            let size = bounds.size.to_logical::<f64>(scale);
            // SAFETY: read-only `NSView`/`WKWebView` accessors on the main thread; the private
            // process id accessor is checked for before it is sent, in the harness build only.
            unsafe {
                let hidden: bool = msg_send![&*native, isHidden];
                let window: Option<Retained<AnyObject>> = msg_send![&*native, window];
                let responder: Option<Retained<AnyObject>> =
                    window.and_then(|w| msg_send![&*w, firstResponder]);
                let focused: bool = match &responder {
                    Some(r) => std::ptr::eq(
                        Retained::as_ptr(r).cast::<u8>(),
                        Retained::as_ptr(&native).cast::<u8>(),
                    ),
                    None => false,
                };
                let configuration: Retained<AnyObject> = msg_send![&*native, configuration];
                let store: Retained<AnyObject> = msg_send![&*configuration, websiteDataStore];
                let persistent: bool = msg_send![&*store, isPersistent];
                let has: bool =
                    msg_send![&*native, respondsToSelector: objc2::sel!(_webProcessIdentifier)];
                let pid: i32 = if has {
                    msg_send![&*native, _webProcessIdentifier]
                } else {
                    0
                };
                Some(serde_json::json!({
                    "x": position.x, "y": position.y,
                    "width": size.width, "height": size.height,
                    "hidden": hidden, "focused": focused,
                    "persistentStore": persistent, "pid": pid,
                }))
            }
        })
    }

    #[cfg(not(target_os = "macos"))]
    pub fn native(_id: &str) -> Option<serde_json::Value> {
        None
    }

    #[cfg(target_os = "macos")]
    pub fn focus_page(id: &str) {
        let _ = with_page(id, |page| page.view.focus());
    }

    #[cfg(not(target_os = "macos"))]
    pub fn focus_page(_id: &str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn container_bounds_reset_origin_and_scale_safely() {
        let bounds = Bounds {
            x: 120.4,
            y: 48.6,
            width: 800.0,
            height: 600.0,
        };
        assert_eq!(
            bounds.at_origin(),
            Bounds {
                x: 0.0,
                y: 0.0,
                width: 800.0,
                height: 600.0
            }
        );
        assert_eq!(bounds.physical(1.5), (181, 73, 1200, 900));
        // Invalid scales fall back to 1.0 and negative dimensions clamp to 0.
        let negative = Bounds {
            x: -10.0,
            y: f64::NAN,
            width: -50.0,
            height: 100.0,
        };
        assert_eq!(negative.physical(0.0), (-10, 0, 0, 100));
        assert_eq!(negative.physical(f64::NAN), (-10, 0, 0, 100));
    }

    #[test]
    fn each_app_data_folder_has_its_own_lasting_web_profile() {
        let real = profile_id(std::path::Path::new("/data/amby"));
        assert_eq!(real, profile_id(std::path::Path::new("/data/amby")));
        assert_ne!(real, profile_id(std::path::Path::new("/tmp/test-profile")));
        assert_ne!(real, [0; 16]);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn only_a_load_that_got_nothing_from_a_server_counts_as_never_arrived() {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED as ABORTED,
            COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED as UNRESOLVED,
            COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED as CANCELLED,
            COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN as UNKNOWN,
        };
        assert!(platform::never_arrived(false, UNRESOLVED, 0));
        assert!(!platform::never_arrived(true, UNKNOWN, 200));
        assert!(!platform::never_arrived(false, CANCELLED, 0));
        assert!(!platform::never_arrived(false, ABORTED, 0));
        assert!(!platform::never_arrived(false, UNKNOWN, 404));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_popup_action_handles_null_without_window() {
        // SAFETY: null pointer is explicitly handled and returns `None` without touching AppKit.
        let extracted = unsafe { platform::navigation_action_popup(std::ptr::null_mut()) };
        assert_eq!(extracted, None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_configuration_disables_automatic_popups_and_has_no_store_without_a_profile() {
        // Cargo runs tests on worker threads; `make_configuration` only needs a marker when on
        // main, so skip gracefully if the test runner placed this test off the main thread.
        let Some(mtm) = objc2::MainThreadMarker::new() else {
            return;
        };
        let config = platform::make_configuration(mtm, None);
        // SAFETY: read-only getters on the freshly created `WKWebViewConfiguration`.
        unsafe {
            assert!(!config.preferences().javaScriptCanOpenWindowsAutomatically());
            assert!(!config.websiteDataStore().isPersistent());
        }
    }
}
