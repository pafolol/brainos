//! The Browser module's page: a web view of its own, placed over the part
//! of the window the module gives it.
//!
//! A page inside a frame can be refused by the site it comes from, and most
//! large sites do refuse. A web view is the system's own browser engine
//! (WebKit on macOS, WebView2 on Windows) loading the page directly, so any
//! site opens. It is a separate view: pages in it cannot call BrainOS's
//! commands, which are granted to the app's own pages only.

use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::webview::{PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl, Window};

const LABEL: &str = "browser-page";
const PAGE_EVENT: &str = "brainos://browser-page";
/// Fraction of the page's height moved per scroll step.
const SCROLL_STEP: f64 = 0.7;

/// Where the page goes, in the window's logical pixels.
#[derive(Deserialize, Clone, Copy)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    /// Height of the app's own page, which is the window less its title bar.
    viewport: f64,
}

#[derive(Serialize, Clone)]
struct PageEvent {
    url: String,
    loading: bool,
}

/// Web pages only: no files, no scripts as addresses, no app-internal pages.
fn web_address(url: &str) -> Result<Url, String> {
    let url = Url::parse(url).map_err(|e| e.to_string())?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        other => Err(format!("\"{other}\" addresses are not opened here")),
    }
}

/// How far down the window its content starts: the height of the title bar,
/// and nothing in fullscreen. The module measures from the top of the
/// content, but a child view is placed from the top of the whole window, so
/// without this the page sits a title bar too high. The window reports one
/// size for both, so the content's own height comes from the page.
fn content_top(window: &Window, bounds: Bounds) -> f64 {
    let (Ok(outer), Ok(scale)) = (window.outer_size(), window.scale_factor()) else {
        return 0.0;
    };
    (f64::from(outer.height) / scale - bounds.viewport).max(0.0)
}

fn position(window: &Window, bounds: Bounds) -> LogicalPosition<f64> {
    LogicalPosition::new(bounds.x, bounds.y + content_top(window, bounds))
}

fn size(bounds: Bounds) -> LogicalSize<f64> {
    LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0))
}

fn place(webview: &Webview, bounds: Bounds) -> Result<(), String> {
    webview.set_position(position(&webview.window(), bounds)).map_err(|e| e.to_string())?;
    webview.set_size(size(bounds)).map_err(|e| e.to_string())
}

/// Shows the page view at `bounds`, creating it the first time, and loads
/// `url` in it when `navigate` is set.
#[tauri::command(async)]
pub fn browser_show(app: AppHandle, url: String, bounds: Bounds, navigate: bool) -> Result<(), String> {
    let url = web_address(&url)?;
    if let Some(webview) = app.get_webview(LABEL) {
        place(&webview, bounds)?;
        webview.show().map_err(|e| e.to_string())?;
        // Without `navigate` it is only being shown again: it followed a link
        // there itself, or was hidden behind something for a moment.
        if navigate {
            webview.navigate(url).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }

    let window = app.get_window("main").ok_or("The main window is gone")?;
    let events = app.clone();
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        // Links may lead anywhere on the web, and nowhere else.
        .on_navigation(|url| matches!(url.scheme(), "http" | "https" | "about" | "blob" | "data"))
        .on_page_load(move |_, payload| {
            let page = PageEvent {
                url: payload.url().to_string(),
                loading: matches!(payload.event(), PageLoadEvent::Started),
            };
            let _ = events.emit_to("main", PAGE_EVENT, page);
        });
    window.add_child(builder, position(&window, bounds), size(bounds)).map_err(|e| e.to_string())?;
    // Keys keep going to BrainOS; the page is read and scrolled, not typed into.
    if let Some(main) = app.get_webview("main") {
        let _ = main.set_focus();
    }
    Ok(())
}

/// Moves the page view when the layout around it changes.
#[tauri::command(async)]
pub fn browser_place(app: AppHandle, bounds: Bounds) -> Result<(), String> {
    app.get_webview(LABEL).map_or(Ok(()), |webview| place(&webview, bounds))
}

/// Takes the page off screen without losing it: Back returns to it as it was.
#[tauri::command(async)]
pub fn browser_hide(app: AppHandle) -> Result<(), String> {
    app.get_webview(LABEL).map_or(Ok(()), |webview| webview.hide().map_err(|e| e.to_string()))
}

/// `back`, `forward`, `reload`, `up` or `down`.
#[tauri::command(async)]
pub fn browser_run(app: AppHandle, action: String) -> Result<(), String> {
    let Some(webview) = app.get_webview(LABEL) else { return Ok(()) };
    let scroll = |direction: f64| {
        format!("window.scrollBy({{ top: window.innerHeight * {}, behavior: 'smooth' }})", SCROLL_STEP * direction)
    };
    match action.as_str() {
        "reload" => webview.reload(),
        "back" => webview.eval("history.back()"),
        "forward" => webview.eval("history.forward()"),
        "up" => webview.eval(scroll(-1.0)),
        "down" => webview.eval(scroll(1.0)),
        other => return Err(format!("\"{other}\" is not something the page can do")),
    }
    .map_err(|e| e.to_string())
}

/// Finds what can be pressed on the visible part of the page: links, buttons
/// and the like, with where they are, and the page's address, which a page
/// can change without loading anything. The elements are kept on the page, in
/// the same order, so one can be pressed or outlined by its place in the list.
const LINKS_SCRIPT: &str = r#"(() => {
  const found = [];
  const kept = [];
  const candidates = document.querySelectorAll(
    'a[href], button, summary, input[type="submit"], input[type="button"], [role="button"], [role="link"], [role="tab"], [role="menuitem"]'
  );
  for (const element of candidates) {
    if (found.length >= 80) break;
    const box = element.getBoundingClientRect();
    if (box.width < 12 || box.height < 8) continue;
    if (box.bottom <= 0 || box.right <= 0 || box.top >= innerHeight || box.left >= innerWidth) continue;
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
    if (element.disabled) continue;
    // Something else drawn over it (a menu, a banner): it cannot be pressed.
    const x = Math.min(Math.max(box.left + box.width / 2, 0), innerWidth - 1);
    const y = Math.min(Math.max(box.top + box.height / 2, 0), innerHeight - 1);
    const top = document.elementFromPoint(x, y);
    if (!top || !(element === top || element.contains(top) || top.contains(element))) continue;
    const image = element.querySelector('img[alt]');
    const text = (element.innerText || element.value || element.getAttribute('aria-label') || element.title || (image && image.alt) || '')
      .replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!text) continue;
    kept.push(element);
    found.push({ text, href: typeof element.href === 'string' ? element.href : '', x: box.left, y: box.top, width: box.width, height: box.height });
  }
  window.__brainosLinks = kept;
  return { url: location.href, links: found };
})()"#;

/// How long the page is given to answer before it counts as having nothing.
const LINKS_TIMEOUT: Duration = Duration::from_millis(1500);

/// The page's address and what can be pressed on it right now, as JSON:
/// `{url, links}`, the links a list of `{text, href, x, y, width, height}` in
/// the page's own pixels; `[]` when the page does not answer. Page content is
/// data to the caller, never anything to run.
#[tauri::command]
pub async fn browser_links(app: AppHandle) -> Result<String, String> {
    let Some(webview) = app.get_webview(LABEL) else { return Ok("[]".into()) };
    let (send, receive) = tokio::sync::oneshot::channel();
    // The engine may call back more than once; only the first answer is wanted.
    let send = Mutex::new(Some(send));
    webview
        .eval_with_callback(LINKS_SCRIPT, move |json| {
            if let Some(send) = send.lock().ok().and_then(|mut slot| slot.take()) {
                let _ = send.send(json);
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(tokio::time::timeout(LINKS_TIMEOUT, receive).await.ok().and_then(Result::ok).unwrap_or_else(|| "[]".into()))
}

/// Draws BrainOS's own layer over the page: a box around each of the given
/// links, in the look of `mark.state`. The page's elements are never styled,
/// so nothing of the page's own can clip it, override it or be left changed.
/// Everything is set through the style object and `animate`, which a strict
/// content policy lets through where a style sheet would be refused.
const MARK_SCRIPT: &str = r#"(indexes, mark) => {
  const all = window.__brainosLinks || [];
  const links = indexes.map((i) => all[i]).filter(Boolean);
  const DARK = '#0b1220';
  const TEAL = '#5ce6d0';
  const PAD = 3;
  let layer = window.__brainosOverlay;
  if (!layer || !layer.isConnected) {
    layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.style.all = 'initial';
    Object.assign(layer.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147483647' });
    document.documentElement.appendChild(layer);
    window.__brainosOverlay = layer;
  }
  // The page scrolls and reflows under the layer: the boxes follow their links.
  window.__brainosPlace = () => {
    for (const box of window.__brainosOverlay.children) {
      const at = box.__brainosLink.getBoundingClientRect();
      box.style.display = at.width && at.height ? 'block' : 'none';
      box.style.left = at.left - PAD + 'px';
      box.style.top = at.top - PAD + 'px';
      box.style.width = at.width + PAD * 2 + 'px';
      box.style.height = at.height + PAD * 2 + 'px';
    }
  };
  if (!window.__brainosFollowing) {
    window.__brainosFollowing = true;
    const follow = () => requestAnimationFrame(() => window.__brainosPlace());
    addEventListener('scroll', follow, { capture: true, passive: true });
    addEventListener('resize', follow, { passive: true });
  }
  layer.replaceChildren();
  const state = mark && mark.state;
  const tags = (mark && mark.tags) || [];
  links.forEach((link, at) => {
    const tag = state === 'selected' ? tags[at] : undefined;
    const color = (tag && tag.color) || TEAL;
    const thin = state === 'look';
    const box = document.createElement('div');
    box.__brainosLink = link;
    box.style.all = 'initial';
    // A dark ring inside a bright one: one of them shows on any page.
    Object.assign(box.style, {
      position: 'absolute',
      boxSizing: 'border-box',
      pointerEvents: 'none',
      borderRadius: '6px',
      border: (thin ? 1 : 2) + 'px solid ' + DARK,
      boxShadow: '0 0 0 ' + (thin ? 2 : 4) + 'px ' + color,
    });
    if (tag && tag.arrow) {
      const chip = document.createElement('div');
      chip.style.all = 'initial';
      Object.assign(chip.style, {
        position: 'absolute',
        left: '-4px',
        // Above its link, or inside it when the link is at the very top.
        top: link.getBoundingClientRect().top < 30 ? '0' : '-26px',
        pointerEvents: 'none',
        padding: '0 7px',
        borderRadius: '6px',
        background: color,
        color: DARK,
        font: '700 16px/22px system-ui, sans-serif',
      });
      chip.textContent = tag.arrow;
      box.appendChild(chip);
    }
    layer.appendChild(box);
    if (state === 'dwell') {
      // The ring closes in for as long as the eyes have to rest.
      Object.assign(box.style, { outline: '3px solid ' + TEAL, outlineOffset: '4px' });
      box.animate([{ outlineOffset: '18px', opacity: 0.6 }, { outlineOffset: '4px', opacity: 1 }], {
        duration: Number(mark.dwellMs) || 900,
        easing: 'linear',
        fill: 'both',
      });
    }
  });
  window.__brainosPlace();
}"#;

/// Presses (`open`) the first of `indexes`, or draws a box (`mark`) around
/// all of them, counted in the last list `browser_links` gave. `href` guards
/// against the page having changed in between: a link that is no longer the
/// one that was chosen is left alone. `mark` says how the boxes look:
/// `{state: "look" | "dwell" | "selected", dwellMs, tags: [{color, arrow}]}`;
/// with no indexes the boxes are removed.
#[tauri::command(async)]
pub fn browser_link(
    app: AppHandle,
    indexes: Vec<i64>,
    action: String,
    href: String,
    mark: Option<serde_json::Value>,
) -> Result<(), String> {
    let Some(webview) = app.get_webview(LABEL) else { return Ok(()) };
    let href = serde_json::to_string(&href).map_err(|e| e.to_string())?;
    let list = serde_json::to_string(&indexes).map_err(|e| e.to_string())?;
    let script = match action.as_str() {
        "open" => format!(
            "(() => {{ const e = (window.__brainosLinks || [])[{list}[0]]; \
             if (e && (!{href} || e.href === {href})) e.click(); }})()"
        ),
        "mark" => format!("({MARK_SCRIPT})({list}, {})", mark.unwrap_or(serde_json::Value::Null)),
        other => return Err(format!("\"{other}\" is not something a link can do")),
    };
    webview.eval(script).map_err(|e| e.to_string())
}

/// The text of a JSON string that starts right after `marker` in `page`.
fn string_after(page: &str, marker: &str) -> Option<String> {
    let rest = &page[page.find(marker)? + marker.len()..];
    let mut escaped = false;
    let end = rest.char_indices().find_map(|(at, c)| match c {
        _ if escaped => {
            escaped = false;
            None
        }
        '\\' => {
            escaped = true;
            None
        }
        '"' => Some(at),
        _ => None,
    })?;
    serde_json::from_str(&format!("\"{}\"", &rest[..end])).ok()
}

/// The first video on a YouTube results page, as `{id, title, channel}`.
/// YouTube offers no search service without an account, so the page it
/// serves a browser is read instead. That page's layout is YouTube's to
/// change; when it does, this finds nothing and the search goes without.
fn top_video(page: &str) -> Option<serde_json::Value> {
    let marker = "\"videoRenderer\":{\"videoId\":\"";
    let video = &page[page.find(marker)? + marker.len()..];
    let id = video.get(..11).filter(|id| id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))?;
    // Only as far as this video's own entry reaches.
    let mut end = video.len().min(6000);
    while !video.is_char_boundary(end) {
        end -= 1;
    }
    let entry = &video[..end];
    let title = string_after(entry, "\"title\":{\"runs\":[{\"text\":\"")?;
    let channel = string_after(entry, "\"ownerText\":{\"runs\":[{\"text\":\"").unwrap_or_default();
    Some(serde_json::json!({ "id": id, "title": title, "channel": channel }))
}

/// The top YouTube video for a search, as JSON text, or `null`.
#[tauri::command]
pub async fn browser_youtube(query: String) -> Result<String, String> {
    let page = reqwest::Client::new()
        .get("https://www.youtube.com/results")
        .query(&[("search_query", query.trim())])
        .timeout(Duration::from_secs(8))
        // Without these YouTube answers with a consent page, or in another language.
        .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17 Safari/605.1.15")
        .header("Accept-Language", "en")
        .header("Cookie", "CONSENT=YES+1")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    Ok(top_video(&page).map_or_else(|| "null".into(), |video| video.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_video_is_read_from_a_results_page() {
        let page = r#"junk "videoRenderer":{"videoId":"3-WptTq0_3k","thumbnail":{},"title":{"runs":[{"text":"Dogs \u0026 \"cats\" at home"}]},"ownerText":{"runs":[{"text":"Relax My Dog"}]}},{"videoRenderer":{"videoId":"second00000","title":{"runs":[{"text":"Other"}]}}}"#;
        let video = top_video(page).unwrap();
        assert_eq!(video["id"], "3-WptTq0_3k");
        assert_eq!(video["title"], "Dogs & \"cats\" at home");
        assert_eq!(video["channel"], "Relax My Dog");
        assert!(top_video("<html>a consent page</html>").is_none());
        assert!(top_video(r#""videoRenderer":{"videoId":"<script>al""#).is_none());
    }

    #[test]
    fn a_long_entry_is_not_cut_inside_a_letter() {
        // Two-byte letters across the cut; one of the two paddings puts it mid-letter.
        for padding in ["", "a"] {
            let page = format!(
                r#""videoRenderer":{{"videoId":"3-WptTq0_3k","title":{{"runs":[{{"text":"Dogs"}}]}},"x":"{padding}{}""#,
                "é".repeat(4000)
            );
            assert_eq!(top_video(&page).unwrap()["title"], "Dogs");
        }
    }

    #[test]
    fn only_web_addresses_are_opened() {
        assert!(web_address("https://example.com/a?b=c").is_ok());
        assert!(web_address("http://example.com").is_ok());
        for refused in ["file:///etc/passwd", "javascript:alert(1)", "tauri://localhost", "data:text/html,hi", "not an address"] {
            assert!(web_address(refused).is_err(), "{refused}");
        }
    }
}
