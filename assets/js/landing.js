/* Visitors who already use ZeroLog (installed app, or signed in before) go straight to the app.
   Search engines and new visitors have none of that, so they see this page. #home keeps it open. */
(function () {
  try {
    if (location.hash === "#home") return;
    var installed = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone;
    if (installed || localStorage.getItem("chatly_me")) location.replace("/app");
  } catch (e) { /* storage blocked: stay on the page */ }
})();
