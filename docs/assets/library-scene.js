const libraryScene = document.querySelector("[data-library-scene]");
const libraryMotionToggle = document.querySelector("[data-library-motion-toggle]");

if (libraryScene && libraryMotionToggle) {
  const storageKey = "quizlet-library-motion-v1";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let motionEnabled = true;
  try {
    motionEnabled = window.localStorage.getItem(storageKey) !== "off";
  } catch (error) {
    // The scene also works without persistent storage.
  }

  function updateMotion() {
    const playing = motionEnabled && !reducedMotion.matches;
    libraryScene.dataset.motion = playing ? "on" : "off";
    libraryMotionToggle.setAttribute("aria-pressed", String(playing));
    libraryMotionToggle.disabled = reducedMotion.matches;
    libraryMotionToggle.textContent = reducedMotion.matches
      ? "동작 줄이기 적용 중"
      : playing ? "움직임 멈추기" : "움직임 켜기";
  }

  libraryMotionToggle.addEventListener("click", () => {
    if (reducedMotion.matches) return;
    motionEnabled = !motionEnabled;
    try {
      window.localStorage.setItem(storageKey, motionEnabled ? "on" : "off");
    } catch (error) {
      // Retain the user's choice for this visit if storage is blocked.
    }
    updateMotion();
  });
  reducedMotion.addEventListener("change", updateMotion);
  updateMotion();

  const expandButton = document.querySelector("[data-library-expand]");
  const closeButton = document.querySelector("[data-library-close]");
  if (expandButton && closeButton) {
    let expanded = false;
    let usingFullscreen = false;
    let previousOverflow = "";
    let previousScrollY = 0;

    function closeScene() {
      if (!expanded) return;
      expanded = false;
      usingFullscreen = false;
      libraryScene.classList.remove("is-expanded");
      libraryScene.removeAttribute("role");
      libraryScene.removeAttribute("aria-modal");
      libraryScene.removeAttribute("aria-label");
      expandButton.setAttribute("aria-expanded", "false");
      document.body.style.overflow = previousOverflow;
      expandButton.focus({ preventScroll: true });
      window.scrollTo(0, previousScrollY);
      if (document.fullscreenElement === libraryScene && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }

    expandButton.addEventListener("click", async () => {
      if (expanded) return;
      previousOverflow = document.body.style.overflow;
      previousScrollY = window.scrollY;
      expanded = true;
      libraryScene.classList.add("is-expanded");
      libraryScene.setAttribute("role", "dialog");
      libraryScene.setAttribute("aria-modal", "true");
      libraryScene.setAttribute("aria-label", "한강뷰 도서관 전체보기");
      expandButton.setAttribute("aria-expanded", "true");
      document.body.style.overflow = "hidden";
      closeButton.focus({ preventScroll: true });
      if (libraryScene.requestFullscreen && !document.fullscreenElement) {
        usingFullscreen = true;
        try {
          await libraryScene.requestFullscreen();
          if (!expanded && document.fullscreenElement === libraryScene) {
            await document.exitFullscreen();
          }
        } catch (error) {
          // Keep the viewport-filling view on browsers that deny native fullscreen.
          usingFullscreen = false;
        }
      }
    });
    closeButton.addEventListener("click", closeScene);
    document.addEventListener("fullscreenchange", () => {
      if (expanded && usingFullscreen && document.fullscreenElement !== libraryScene) closeScene();
    });
    document.addEventListener("keydown", (event) => {
      if (!expanded) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeScene();
      } else if (event.key === "Tab") {
        event.preventDefault();
        closeButton.focus();
      }
    });
  }
}
