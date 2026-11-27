# Use T3 Code as your default browser

On macOS, you can set the T3 Code desktop app as your default web browser so links from other apps and local HTML files open directly in T3 Code.

## Enable

Choose **T3 Code** in **System Settings → Desktop & Dock → Default web browser** (switch back there anytime).

## How links open

- If the active thread has its browser panel open, the link opens as a new tab there; otherwise T3 Code opens a new no-project thread with the browser panel maximized so you can ask an agent about the page right away.
- Pull request links for connected projects open in the PR view (when **Open pull requests in T3 Code** is enabled).
- [Prompt links](./prompt-links.md) to `app.t3.codes` open as a draft.

A link that launches T3 Code waits until the app has connected to its environment, then opens.

## Keep pages with a thread

Open a page, then right-click its browser tab and choose **Pin page to thread**, or use the browser's More menu.
The page appears under **Pinned pages** in the thread details panel. Select it to return to an
open tab or reopen it using its saved browser profile. Closing a tab keeps its pin; use
**Unpin** to remove it.

Pins are saved on this client, separately for each thread and environment. They survive app
restarts but do not sync to other devices.
