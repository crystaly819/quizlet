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
}
