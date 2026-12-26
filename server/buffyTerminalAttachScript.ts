/**
 * Browser-side helper injected into the ttyd page for the Buffy terminal.
 *
 * It captures pasted/dropped/attached files, uploads them to the server, and
 * inserts the saved paths into the Freebuff prompt so Buffy can read images
 * and other files alongside the user's text.
 */
export const BUFFY_TERMINAL_ATTACH_SCRIPT = `(function () {
  "use strict";
  var BASE_PATH = "/public/buffy-terminal";
  var BASE_URL = window.location.protocol + "//" + window.location.host + BASE_PATH;
  var NativeWebSocket = window.WebSocket;
  var terminalSocket = null;

  // Capture ttyd's WebSocket before the bundled app opens it, so we can send
  // ttyd INPUT frames (type byte 0x30 + UTF-8 bytes) for uploaded file paths.
  function WrappedWebSocket(url, protocols, options) {
    var socket;
    if (arguments.length > 2) socket = new NativeWebSocket(url, protocols, options);
    else if (arguments.length === 2) socket = new NativeWebSocket(url, protocols);
    else socket = new NativeWebSocket(url);
    try {
      if (String(url).indexOf(BASE_PATH + "/ws") !== -1) {
        terminalSocket = socket;
        socket.addEventListener("close", function () {
          if (terminalSocket === socket) terminalSocket = null;
        });
      }
    } catch (error) {}
    return socket;
  }
  WrappedWebSocket.prototype = NativeWebSocket.prototype;
  ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(function (name) {
    try {
      Object.defineProperty(WrappedWebSocket, name, { value: NativeWebSocket[name], enumerable: true });
    } catch (error) {}
  });
  try {
    Object.defineProperty(WrappedWebSocket, "name", { value: "WebSocket" });
  } catch (error) {}
  window.WebSocket = WrappedWebSocket;

  function focusTerminal() {
    var textarea = document.querySelector(".xterm-helper-textarea");
    if (textarea) {
      try { textarea.focus(); } catch (error) {}
    }
  }

  function sendToTerminal(text) {
    if (!text) return false;
    var bytes = new TextEncoder().encode(text);
    var frame = new Uint8Array(bytes.length + 1);
    frame[0] = 0x30; // ttyd message type "0" (INPUT)
    frame.set(bytes, 1);
    var attempts = 0;
    function trySend() {
      if (!terminalSocket || terminalSocket.readyState === 1) {
        if (terminalSocket) {
          terminalSocket.send(frame);
          focusTerminal();
          return;
        }
      }
      attempts += 1;
      if (attempts < 200) window.setTimeout(trySend, 50);
    }
    trySend();
    return true;
  }

  function setStatus(message, isError) {
    var node = document.getElementById("buffy-attach-status");
    if (!node) return;
    node.textContent = message;
    node.style.color = isError ? "#ff9c9c" : "#dbe6ff";
  }

  function bootUi() {
    if (document.getElementById("buffy-attach-bar")) return;
    var style = document.createElement("style");
    style.textContent =
      "#buffy-attach-bar{position:fixed;top:10px;right:12px;z-index:9999;display:flex;align-items:center;gap:8px;font-family:Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;font-size:12px;pointer-events:none}" +
      "#buffy-attach-button{pointer-events:auto;appearance:none;border:1px solid rgba(255,255,255,.25);background:rgba(24,28,38,.92);color:#e8eefc;border-radius:8px;padding:7px 10px;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35)}" +
      "#buffy-attach-button:hover{background:rgba(79,140,255,.9);border-color:transparent}" +
      "#buffy-attach-status{pointer-events:none;color:#dbe6ff;background:rgba(12,16,24,.82);padding:6px 9px;border-radius:8px;max-width:320px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      "@media (max-width:700px){#buffy-attach-status{display:none}}";
    document.head.appendChild(style);

    var bar = document.createElement("div");
    bar.id = "buffy-attach-bar";
    bar.innerHTML =
      '<button type="button" id="buffy-attach-button">Attach image / file</button>' +
      '<span id="buffy-attach-status">Paste, drop, or attach an image/file</span>' +
      '<input type="file" id="buffy-attach-input" multiple hidden>';
    document.body.appendChild(bar);

    var button = document.getElementById("buffy-attach-button");
    var input = document.getElementById("buffy-attach-input");
    var uploadInFlight = false;

    async function handleFiles(files, trailingText) {
      if (!files || !files.length) return;
      if (uploadInFlight) {
        setStatus("Please wait for the current upload…");
        return;
      }
      uploadInFlight = true;
      var paths = [];
      try {
        for (var i = 0; i < files.length; i++) {
          var file = files[i];
          setStatus("Uploading " + (file.name || "file") + " (" + (i + 1) + "/" + files.length + ")…");
          var url = BASE_URL + "/upload?filename=" + encodeURIComponent(file.name || "pasted-file");
          var response = await fetch(url, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file
          });
          var text = await response.text();
          var data = null;
          try { data = JSON.parse(text); } catch (error) {}
          if (!response.ok) {
            throw new Error((data && data.error) || text || ("Upload failed (" + response.status + ")"));
          }
          if (!data || !data.path) throw new Error("Upload response did not include a file path");
          paths.push(data.path);
        }
        var insertion = paths.join(" ");
        if (trailingText && trailingText.trim()) insertion += " " + trailingText.trim();
        insertion += " ";
        sendToTerminal(insertion);
        setStatus("Added " + paths.length + " file" + (paths.length === 1 ? "" : "s") + " to the prompt — type your message and press Enter.");
        window.setTimeout(function () { setStatus("Paste, drop, or attach an image/file"); }, 7000);
      } catch (error) {
        setStatus("Attach failed: " + (error && error.message ? error.message : String(error)), true);
        window.setTimeout(function () { setStatus("Paste, drop, or attach an image/file"); }, 9000);
      } finally {
        uploadInFlight = false;
      }
    }

    button.addEventListener("click", function () { input.click(); });
    input.addEventListener("change", function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = "";
      handleFiles(files, "");
    });

    window.addEventListener("paste", function (event) {
      var clipboard = event.clipboardData;
      if (!clipboard) return;
      var files = [];
      if (clipboard.items) {
        for (var i = 0; i < clipboard.items.length; i++) {
          var item = clipboard.items[i];
          if (item.kind === "file") {
            var file = item.getAsFile();
            if (file) files.push(file);
          }
        }
      } else if (clipboard.files) {
        files = Array.prototype.slice.call(clipboard.files);
      }
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      var text = "";
      try { text = clipboard.getData("text/plain") || ""; } catch (error) {}
      handleFiles(files, text);
    }, true);

    window.addEventListener("dragover", function (event) {
      var types = event.dataTransfer && event.dataTransfer.types;
      if (types && Array.prototype.indexOf.call(types, "Files") !== -1) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
    window.addEventListener("drop", function (event) {
      var files = event.dataTransfer ? Array.prototype.slice.call(event.dataTransfer.files || []) : [];
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      handleFiles(files, "");
    }, true);
  }

  window.__buffyAttach = { sendToTerminal: sendToTerminal };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootUi);
  else bootUi();
})();`;
