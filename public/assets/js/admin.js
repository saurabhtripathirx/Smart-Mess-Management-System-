// Small admin page helper.
// Any form that has a data-confirm attribute asks "are you sure?" before submitting
// (used for delete buttons etc.)
document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("form[data-confirm]").forEach(function (form) {
        form.addEventListener("submit", function (event) {
            // if the admin clicks Cancel, stop the form from being sent
            if (!window.confirm(form.getAttribute("data-confirm") || "Are you sure?")) {
                event.preventDefault();
            }
        });
    });
});
