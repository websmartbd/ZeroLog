/* Visitors who already use ZeroLog (installed app, or signed in before) go straight to the app.
   Search engines and new visitors have none of that, so they see this page. #home keeps it open. */
(function () {
  try {
    if (location.hash === "#home") return;
    var installed = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone;
    if (installed || localStorage.getItem("chatly_me")) location.replace("/app");
  } catch (e) { /* storage blocked: stay on the page */ }
})();

// Reduced motion: freeze the how-it-works animation on a mid-flow frame.
document.addEventListener("DOMContentLoaded", function () {
  try {
    if (!window.matchMedia || !matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var s = document.querySelector(".flow svg");
    if (s && s.pauseAnimations) { s.setCurrentTime(1.4); s.pauseAnimations(); }
  } catch (e) { /* ignore */ }
});
