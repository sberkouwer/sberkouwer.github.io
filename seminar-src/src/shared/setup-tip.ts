// A translucent note over a window that still needs something done to it (Ben, 2026-11-30): after
// Both views in a browser that can't place windows, each window says where it goes. The × or a
// click anywhere puts it away; that click does nothing else.

/** Shows `text` over `root`. Returns a function that removes it (safe to call twice). */
export function showSetupTip(root: HTMLElement, text: string): () => void {
  const tip = document.createElement("div");
  tip.className = "setup-tip";
  const panel = document.createElement("div");
  panel.className = "setup-tip-panel";
  panel.setAttribute("role", "note");
  const words = document.createElement("p");
  words.textContent = text;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "x";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close");
  panel.append(words, close);
  tip.append(panel);
  const remove = (): void => tip.remove();
  for (const type of ["click", "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend"]) {
    tip.addEventListener(type, (ev) => {
      ev.stopPropagation(); // the click only closes the note: it does not step the slides
      if (type === "click" && (ev.target === tip || ev.target === close)) remove();
    });
  }
  root.append(tip);
  return remove;
}
