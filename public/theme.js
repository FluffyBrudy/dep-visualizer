// Apply before the app loads so saved dark mode never flashes a light page.
(() => {
  let saved;
  try {
    saved = localStorage.getItem("dep-visualizer-theme");
  } catch {}
  const theme =
    saved === "light" || saved === "dark"
      ? saved
      : window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#171d27" : "#f6f7f9");
})();
