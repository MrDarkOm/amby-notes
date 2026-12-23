//! The native views, one per web tab. A `wry::WebView` cannot leave the main thread, so the map is
//! a thread local and every entry point here must be called on that thread.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::time::Instant;

use wry::dpi::{LogicalPosition, LogicalSize};
use wry::{NewWindowResponse, PageLoadEvent, PermissionResponse, Rect, WebView, WebViewBuilder};

use super::{allowed_navigation, PopupGate};
#[cfg(not(feature = "native-contract"))]
use crate::system_open;

pub const ERR_FAILED: &str = "WebViewFailed";

struct Page {
    view: WebView,
    /// The page the last `load` asked for has arrived.
    committed: Rc<Cell<bool>>,
    /// Between the start and the end of a load, as the page load events tell it.
    loading: Rc<Cell<bool>>,
}

thread_local! {
    static PAGES: RefCell<HashMap<String, Page>> = RefCell::new(HashMap::new());
    static POPUPS: RefCell<PopupGate> = RefCell::new(PopupGate::default());
}

#[derive(Debug, Clone, Copy)]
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
}

pub struct Status {
    pub address: Option<String>,
    pub loading: bool,
    pub failed: bool,
    pub can_go_back: bool,
}

/// Where a page keeps cookies and storage. Today nothing is kept: a non-persistent store, separate
/// from the application's. Keeping sign-ins later is a change here only, and must stay separate
/// from the application: a data store identifier on macOS 14 or newer (older systems would fall
/// back to the application's default store, so they stay non-persistent) and an own `WebContext`
/// data directory on Windows.
const FORGET_ON_CLOSE: bool = true;

fn builder(
    address: &str,
    committed: Rc<Cell<bool>>,
    loading: Rc<Cell<bool>>,
) -> WebViewBuilder<'static> {
    let load_loading = loading.clone();
    let builder = WebViewBuilder::new()
        .with_url(address)
        .with_incognito(FORGET_ON_CLOSE)
        .with_devtools(false)
        .with_focused(false)
        .with_navigation_handler(|address| allowed_navigation(&address))
        .with_new_window_req_handler(|address, _features| {
            let external =
                POPUPS.with_borrow_mut(|gate| gate.external_address(&address, Instant::now()));
            if let Some(external) = external {
                open_externally(&external);
            }
            NewWindowResponse::Deny
        })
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
        });
    // WebView2's own shortcuts (print, find, reload) would otherwise act inside the page.
    #[cfg(target_os = "windows")]
    let builder = {
        use wry::WebViewBuilderExtWindows;
        builder.with_browser_accelerator_keys(false)
    };
    builder
}

#[cfg(not(feature = "native-contract"))]
fn open_externally(address: &str) {
    if let Err(code) = system_open::open_address(address) {
        tracing::warn!(event = "web_view_popup_open_failed", code);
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
    let view = builder(address, committed.clone(), loading.clone())
        .with_bounds(bounds.rect())
        .with_visible(visible)
        .build_as_child(window)
        .map_err(|error| {
            tracing::warn!(event = "web_view_create_failed", error = %error);
            ERR_FAILED
        })?;
    PAGES.with_borrow_mut(|pages| {
        pages.insert(
            id,
            Page {
                view,
                committed,
                loading,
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
    with_page(id, |page| match bounds {
        Some(bounds) => {
            page.view.set_bounds(bounds.rect())?;
            page.view.set_visible(true)
        }
        None => page.view.set_visible(false),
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
        let (address, loading, can_go_back) = platform::facts(&page.view, page.loading.get());
        Some(Status {
            address,
            loading,
            failed: !loading && !page.committed.get(),
            can_go_back,
        })
    })
}

/// Destroys one page, or all of them.
pub fn close(id: Option<&str>) {
    PAGES.with_borrow_mut(|pages| match id {
        Some(id) => {
            pages.remove(id);
        }
        None => pages.clear(),
    });
}

#[cfg(target_os = "macos")]
mod platform {
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2_foundation::{NSString, NSURL};
    use wry::{WebView, WebViewExtMacOS};

    pub fn back(view: &WebView) -> wry::Result<()> {
        let native = view.webview();
        // SAFETY: `goBack` is a `WKWebView` method without arguments, called on the main thread.
        // It returns the navigation, which is not needed.
        let _: Option<Retained<objc2::runtime::AnyObject>> = unsafe { msg_send![&*native, goBack] };
        Ok(())
    }

    /// Read from `WKWebView` itself: `wry::WebView::url` panics while there is no address yet.
    pub fn facts(view: &WebView, _loading: bool) -> (Option<String>, bool, bool) {
        let native = view.webview();
        // SAFETY: plain `WKWebView` properties, read on the main thread.
        unsafe {
            let url: Option<Retained<NSURL>> = msg_send![&*native, URL];
            let address: Option<Retained<NSString>> =
                url.and_then(|url| msg_send![&*url, absoluteString]);
            let loading: bool = msg_send![&*native, isLoading];
            let can_go_back: bool = msg_send![&*native, canGoBack];
            (address.map(|a| a.to_string()), loading, can_go_back)
        }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
    use windows_core::BOOL;
    use wry::{WebView, WebViewExtWindows};

    fn core(view: &WebView) -> windows_core::Result<ICoreWebView2> {
        // SAFETY: the controller of a live view, used on the main thread.
        unsafe { view.controller().CoreWebView2() }
    }

    pub fn back(view: &WebView) -> wry::Result<()> {
        // A failure only means there is nothing to go back to.
        if let Ok(core) = core(view) {
            // SAFETY: as above.
            let _ = unsafe { core.GoBack() };
        }
        Ok(())
    }

    pub fn facts(view: &WebView, loading: bool) -> (Option<String>, bool, bool) {
        let mut can_go_back = BOOL::default();
        if let Ok(core) = core(view) {
            // SAFETY: as above; the pointer is to a local.
            let _ = unsafe { core.CanGoBack(&mut can_go_back) };
        }
        (view.url().ok(), loading, can_go_back.as_bool())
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
