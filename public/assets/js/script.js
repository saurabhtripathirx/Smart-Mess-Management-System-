// Login pages: Show / Hide password button
const password = document.getElementById("password");
const togglePassword = document.getElementById("togglePassword");

// (only runs on pages that actually have these two elements)
if (password && togglePassword) {
    togglePassword.addEventListener("click", function () {
        const show = password.type === "password";
        password.type = show ? "text" : "password";
        togglePassword.innerText = show ? "Hide" : "Show";
    });
}
