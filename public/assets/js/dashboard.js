// Show today's date on the dashboard, e.g. "Tuesday, 17 November 2026"
const dateElement = document.getElementById("current-date");
if (dateElement) {
    dateElement.textContent = new Date().toLocaleDateString("en-IN", {
        weekday: "long", day: "numeric", month: "long", year: "numeric"
    });
}

// Notice popup: shows only when there is a notice the student has not seen yet
(function () {
    const overlay = document.getElementById("noticeOverlay");
    if (!overlay) return;

    // ids of all notices currently on the page
    const ids = [...document.querySelectorAll("[data-notice-id]")].map(x => x.dataset.noticeId);

    // ids already seen are remembered in the browser (localStorage)
    const key = "smartMessNoticeSeen";
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) {}

    // open the popup if at least one notice is new
    if (ids.some(id => !seen.includes(id))) overlay.style.display = "flex";

    // on close, hide the popup and save these ids as seen
    document.getElementById("closeNotices").addEventListener("click", function () {
        overlay.style.display = "none";
        try { localStorage.setItem(key, JSON.stringify([...new Set([...seen, ...ids])])); } catch (e) {}
    });
})();
