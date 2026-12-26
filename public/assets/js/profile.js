// Profile page: the fields are locked by default, "Edit" unlocks them.
// The actual saving is done by the server (POST /student/profile).

// ids of the inputs that can be edited
const editable = ["full-name", "email", "phone", "course", "year", "hostel", "room"];
const buttons = document.getElementById("form-buttons");
const editBtn = document.getElementById("edit-button");

// disabled = true -> view mode, false -> edit mode
function setFormDisabled(disabled) {
    editable.forEach(function (id) {
        const el = document.getElementById(id);
        if (el) el.disabled = disabled;
    });
    // Save/Cancel buttons only show in edit mode, Edit button only in view mode
    buttons.style.display = disabled ? "none" : "flex";
    editBtn.style.display = disabled ? "inline-block" : "none";
}

editBtn.addEventListener("click", function () { setFormDisabled(false); });

// Cancel reloads the page so the saved values come back
document.getElementById("cancel-button").addEventListener("click", function () {
    window.location.href = "profile.php";   // reload saved values
});

// start in view mode
setFormDisabled(true);
