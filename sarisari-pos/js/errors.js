// Loaded first, on its own: if the app fails to start, say why on screen so it can be reported.
(function () {
  function show(what) {
    var box = document.getElementById("app-error");
    if (!box) {
      box = document.createElement("div");
      box.id = "app-error";
      box.style.cssText = "position:fixed;left:8px;right:8px;top:8px;z-index:99;background:#b3261e;color:#fff;padding:12px;border-radius:12px;font:14px sans-serif;word-break:break-word";
      box.onclick = function () { box.remove(); };
      (document.querySelector("dialog[open]") || document.documentElement).appendChild(box);
    }
    box.textContent = "App error. Take a screenshot (tap to close): " + what;
  }
  window.addEventListener("error", function (e) {
    var where = e.filename ? " (" + e.filename.split("/").pop() + ":" + e.lineno + ")" : "";
    if (e.message) show(e.message + where);
  });
  window.addEventListener("unhandledrejection", function (e) {
    show(String((e.reason && e.reason.message) || e.reason));
  });
})();
