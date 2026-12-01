// The one page (Ben, 2026-11-27). This fork opens the site's /slides.pdf by itself (or a PDF
// chosen from this device); then choose what this device shows: the slides, full screen, for the
// audience, or the presenter view. Seminar codes are never shown, asked for, or remembered.
// The same page, opened by two-screen mode with `#ch=<channel>`, is the presenter view in the
// second window. A URL hash is never sent to any server.
import { parsePdfpc, targetDurationMs } from "../core/notes";
import { chooseSplit } from "../core/split";
import type { NotesSplit } from "../core/split";
import { LocalClient, TalkClient } from "../console/client";
import { PresenterConsole, layoutFor } from "../console/console";
import { saveNotesSize, saveSplits } from "../console/saved";
import { DeckError, openDeck } from "../shared/deck";
import { IS_MAC, shortcut, APPLE_TOUCH } from "../shared/device";
import { PACK_ELEMENT_ID } from "../core/pack";
import { fromBase64 } from "../shared/deck-share";
import { NetworkError } from "../shared/fetch-deck";
import { SWAP_MESSAGE, channelNameFromHash } from "../shared/local-channel";
import type { PresenterDeck } from "../shared/local-channel";
import { registerServiceWorker } from "../shared/register-sw";
import { RenderCache } from "../shared/render-cache";
import { SlideSurface } from "../shared/slide-surface";
import { Talk } from "../shared/talk";
import type { TalkSource } from "../shared/talk";
import { LocalHub } from "./local-hub";
import { deriveKeys } from "../core/crypto";
import { showSetupTip } from "../shared/setup-tip";
import { Presentation } from "./presentation";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const entry = $("entry");
const choose = $("choose");
const ready = $("ready");
const status = $("status");
const audience = $("audience");
const consoleEl = $("console");
const fileInput = $<HTMLInputElement>("file");
const startButton = $<HTMLButtonElement>("start");
const presenterButton = $<HTMLButtonElement>("presenter");
const fsProblem = $("fs-problem");

/** The open talk, and what this device is showing of it. */
let talk: Talk | null = null;
let cache: RenderCache | null = null;
let presentation: Presentation | null = null;
let active: PresenterConsole | null = null;
/** The slide shown on the page where a view is chosen. */
let preview: SlideSurface | null = null;
/** The split the deck's own settings and shape suggest; the user can turn it off before the talk starts. */
let suggestedSplit: NotesSplit | null = null;
let screens: ScreenDetails | null = null;
let starting = false;
let loading = false;
/** The view this device last showed, which F5 (a clicker's start button) shows again. */
let lastView: "audience" | "presenter" | "both" = "audience";
/** Leave or End was chosen: the page may go without asking. */
let leavingOnPurpose = false;
/**
 * A packed copy (Ben, 2026-11-27): this page is one file with the slides inside it, opened from
 * a disk with no connection. It runs on this computer only, and has nothing to leave to.
 */
const packedDeck = document.getElementById(PACK_ELEMENT_ID);
const PACKED = packedDeck !== null;
/** Opened straight from a disk: the browser keeps such pages apart, so two windows can't talk to each other. */
const FROM_DISK = window.location.protocol === "file:";

function setStatus(text: string, error = false): void {
  status.textContent = text;
  status.classList.toggle("error", error);
}

// ---------------------------------------------------------------- two screens (SPEC §5.2)

const twoScreensPossible = (): boolean => typeof window.getScreenDetails === "function" && window.screen.isExtended === true;

/** True when the browser can't place windows on screens itself (Safari, Firefox), or was not allowed to. */
let placeByHand = false;
const canPlaceByHand = (): boolean =>
  layoutFor(window.innerWidth, window.innerHeight) === "wide" && window.matchMedia("(pointer: fine)").matches && typeof window.open === "function";

/**
 * "Both views". Where the browser can place windows (Chrome, Edge) it needs two screens it can
 * tell apart; mirrored displays look like one. Elsewhere, on a computer, the two windows are
 * opened and the user drags them to their screens.
 */
function showBoth(): void {
  const managed = typeof window.getScreenDetails === "function";
  const possible = twoScreensPossible();
  const byHand = (!managed || placeByHand) && canPlaceByHand();
  if (FROM_DISK) {
    $<HTMLButtonElement>("both").disabled = true;
    $("both-small").textContent = "(not from a file on disk)";
    return;
  }
  $<HTMLButtonElement>("both").disabled = !possible && !byHand;
  // The button says what it is for or, where it can't be used, why. What to do next is said
  // when it is clicked, on the windows themselves (Ben, 2026-11-30).
  $("both-small").textContent = possible || byHand ? "for two screens" : "(requires two screens)";
}

/** A screen as the dialog describes it: its name and size. */
const screenInfo = (s: ScreenDetailed, i: number): string => `${s.label || `Screen ${i + 1}`}, ${s.width}×${s.height}`;

/**
 * The dialog Both views opens: one button per screen the slides could go on. This screen first,
 * then the others; the likely choice (an external screen that is not this one) has the focus.
 * Each button starts the talk from its own click, which full screen and the new window need.
 */
function pickScreen(): void {
  const found = screens;
  if (!found) return;
  const box = $("screens");
  box.replaceChildren();
  const here = found.currentScreen;
  const others = found.screens.filter((s) => s !== here);
  const preferred = others.find((s) => !s.isInternal) ?? others[0];
  let focus: HTMLButtonElement | null = null;
  for (const s of [here, ...others]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "primary";
    const strong = document.createElement("strong");
    strong.textContent = s === here ? "this screen" : others.length > 1 ? "another screen" : "other screen";
    const info = document.createElement("small");
    info.textContent = screenInfo(s, found.screens.indexOf(s));
    button.append("Slides on ", strong, info);
    button.addEventListener("click", () => {
      screenPick.hidden = true;
      start(canFullscreen(), true, s);
    });
    box.append(button);
    if (s === preferred) focus = button;
  }
  $("screens-note").textContent = `The presenter view goes on the other screen. Displays can be swapped from the presenter view (Swap displays) or with ${shortcut("D")}.`;
  screenPick.hidden = false;
  focus?.focus();
}

async function detectScreens(): Promise<boolean> {
  if (!window.getScreenDetails) return false;
  try {
    screens = await window.getScreenDetails();
  } catch {
    screens = null;
    // Not allowed to place windows: fall back to opening them for the user to drag.
    placeByHand = true;
    showBoth();
    setStatus("The browser did not allow window management. Click Both views again to open the two windows and place them yourself.");
    return false;
  }
  if (screens.screens.length < 2) {
    setStatus("Only one screen was found. If a projector is attached, it is mirroring this screen.", true);
    screens = null;
    return false;
  }
  return true;
}

// ---------------------------------------------------------------- the choice of views

function showSplit(): void {
  const line = $("split-line");
  const deck = talk?.deck;
  // Whoever runs the talk decides the crop, so the choice is only offered before the talk exists.
  line.hidden = suggestedSplit === null || !deck || talk?.peer.heard != null || talk?.peer.hosting === true;
  if (!deck || suggestedSplit === null) return;
  const on = deck.split !== null;
  $("split-text").textContent = on
    ? `Beamer notes found on the ${suggestedSplit} of each page: the audience will see only the slide part.`
    : "Showing whole pages, notes panel included.";
  $("split-toggle").textContent = on ? "Show the whole page instead" : "Hide the notes panel";
}

function applySplit(split: NotesSplit | null): void {
  if (!talk || !cache) return;
  talk.deck.setSplit(split);
  document.documentElement.style.setProperty("--slide-aspect", String(talk.deck.aspect));
  preview?.refresh();
  cache.invalidate();
  cache.want([0, 1, 2].filter((p) => p < (talk?.deck.pageCount ?? 0)));
  showSummary();
  showSplit();
}

function showSummary(): void {
  const deck = talk?.deck;
  if (!deck) return;
  const { frameCount } = deck.frames;
  $("deck-summary").textContent =
    frameCount === deck.pageCount ? `${deck.pageCount} ${deck.pageCount === 1 ? "page" : "pages"}` : `${frameCount} frames, ${deck.pageCount} pages`;
}

/** Whether a talk is already going on other devices, and whether others can join this one. */
function showTalkStatus(): void {
  if (!talk || ready.hidden) return;
  const heard = talk.peer.heard;
  const hosting = talk.peer.hosting;
  const line = $("talk-status");
  if (heard) {
    const others = Math.max(1, (heard.room?.devices.length ?? 2) - 1);
    const where = heard.frameLabel ? `at frame ${heard.frameLabel}` : `at page ${heard.page + 1}`;
    const slides = (heard.room?.audiences ?? 0) > 0 ? "A screen is showing the slides." : "No screen is showing the slides yet.";
    line.textContent = `This talk is open on ${others} other ${others === 1 ? "device" : "devices"}, ${where}. ${slides}`;
  } else if (hosting) {
    line.textContent = "This talk is running on this device.";
  } else {
    line.textContent = "";
  }
  // The slide the talk is on, or the first one.
  const page = heard?.page ?? talk.peer.viewState()?.committedPage ?? 0;
  preview?.show(Math.min(page, talk.deck.pageCount - 1));
  showSplit();
}

function showReady(): void {
  if (!talk) return;
  consoleEl.hidden = true;
  entry.hidden = false;
  choose.hidden = true;
  fsProblem.hidden = true;
  $("deck-title").textContent = talk.source.title;
  showSummary();
  showBoth();
  setStatus("");
  // A packed copy shows the slides and nothing else (Ben, 2026-11-28).
  $("presenter").hidden = PACKED;
  $("both").hidden = PACKED;
  // On a phone the presenter view is the likely choice; on a computer, either.
  const small = layoutFor(window.innerWidth, window.innerHeight) !== "wide";
  ready.hidden = false;
  document.documentElement.style.setProperty("--slide-aspect", String(talk.deck.aspect));
  preview ??= new SlideSurface($("preview"), talk.deck, 2);
  showTalkStatus();
  (small ? presenterButton : startButton).focus();
}

function showChooser(message = "", error = false): void {
  consoleEl.hidden = true;
  entry.hidden = false;
  ready.hidden = true;
  choose.hidden = false;
  setStatus(message, error);
}

// ---------------------------------------------------------------- opening and leaving a talk

function closePreview(): void {
  preview?.destroy();
  preview = null;
}

/** Leaves the talk on this device and drops everything decrypted. The talk goes on for the others. */
async function dropTalk(): Promise<void> {
  active?.destroy();
  active = null;
  closePreview();
  const old = talk;
  talk = null;
  suggestedSplit = null;
  cache?.wipe();
  cache = null;
  if (old) {
    await old.close();
    await old.deck.destroy();
  }
}

/** Leaving reloads the page, which guarantees that nothing of the talk survives in this tab. */
function leave(): void {
  leavingOnPurpose = true;
  if (presentation) void presentation.end();
  else void dropTalk().then(goHome);
}

/** The start page afresh. A packed copy is its own start page. */
function goHome(): void {
  if (PACKED || FROM_DISK) window.location.reload();
  else window.location.replace(import.meta.env.BASE_URL);
}

interface Loaded {
  pdf: ArrayBuffer;
  title: string | null;
  storedSplit?: string;
  notes: TalkSource["notes"];
  targetMs: number | null;
  published: string;
  keys: TalkSource["keys"];
  joinCode: string | null;
  originator: boolean;
}

/** `source` yields the PDF and what came with it; it may set the status line while it works. */
async function load(source: () => Promise<Loaded>): Promise<boolean> {
  if (loading) return false;
  loading = true;
  choose.hidden = true;
  ready.hidden = true;
  await dropTalk();
  try {
    const loaded = await source();
    setStatus("Opening slides…");
    // PDF.js takes the bytes it is given, so the copy for a second window is made first.
    const copy = loaded.pdf.slice(0);
    const deck = await openDeck(loaded.pdf);
    const pdfpcHint = loaded.notes.pdfpcText ? (parsePdfpc(loaded.notes.pdfpcText)?.notePosition ?? null) : null;
    suggestedSplit = chooseSplit(loaded.storedSplit, pdfpcHint, deck.pageSize.width, deck.pageSize.height);
    deck.setSplit(suggestedSplit);
    // Render the opening pages now, at the size full screen will have, so the slides appear at once.
    const dpr = window.devicePixelRatio || 1;
    cache = new RenderCache(deck);
    cache.setSurface(window.screen.width * dpr, window.screen.height * dpr);
    cache.want([0, 1, 2].filter((p) => p < deck.pageCount));

    talk = new Talk({
      deck,
      pdf: copy,
      // A PDF's own title comes first; one opened from this device is otherwise known by its file name.
      title: loaded.originator ? deck.title || loaded.title || "Untitled" : (loaded.title ?? deck.title ?? "Untitled"),
      notes: loaded.notes,
      targetMs: loaded.targetMs,
      published: loaded.published,
      keys: loaded.keys,
      joinCode: loaded.joinCode,
      originator: loaded.originator,
    });
    talk.onNews = showTalkStatus;
    talk.onEnd = leave; // someone ended the talk for every device
    showReady();
    return true;
  } catch (e) {
    await dropTalk();
    if (e instanceof NetworkError) showChooser("Could not reach the server. Check the connection and try again.", true);
    else if (e instanceof DeckError) showChooser(e.message, true);
    else showChooser("Something went wrong opening that talk. Try again.", true);
    return false;
  } finally {
    loading = false;
  }
}

const NO_NOTES: TalkSource["notes"] = { noteOverrides: [], pdfpcText: null, pptxNotes: [] };

/** A packed copy opens the slides it carries, at once. */
function openPacked(holder: HTMLElement): void {
  void load(async () => {
    setStatus("Opening…");
    await new Promise((resolve) => window.setTimeout(resolve, 0)); // let "Opening…" show before the decode
    let bytes: Uint8Array;
    try {
      bytes = fromBase64((holder.textContent ?? "").trim());
    } catch {
      throw new DeckError("This packed copy is damaged: the slides inside it could not be read.");
    }
    const pdf = new ArrayBuffer(bytes.length);
    new Uint8Array(pdf).set(bytes);
    return { pdf, title: holder.dataset["title"] || "Untitled", notes: NO_NOTES, targetMs: null, published: "", keys: null, joinCode: null, originator: true };
  });
}

/**
 * Download a packed copy: the app's one-file form, fetched from the site (or the offline cache),
 * with these slides put inside it. Made in the browser; the PDF goes nowhere.
 */
function openPdf(pdf: () => Promise<ArrayBuffer>, name: string): void {
  void load(async () => {
    setStatus("Opening…");
    const bytes = await pdf();
    // No keys: this fork never talks to a relay, so the talk lives on this device only.
    return { pdf: bytes, title: name, notes: NO_NOTES, targetMs: null, published: "", keys: null, joinCode: null, originator: true };
  });
}

// ---------------------------------------------------------------- the presenter view

function showPresenter(): void {
  const current = talk;
  if (!current || active || presentation) return;
  lastView = "presenter";
  entry.hidden = true;
  consoleEl.hidden = false;
  closePreview();
  active = new PresenterConsole(
    {
      deck: current.deck,
      notes: current.source.notes,
      published: current.source.published,
      remember: false, // possibly a shared computer: nothing about a talk is stored
      ownsDeck: false,
      loadNotesSize: () => null,
      saveNotesSize,
      loadSplits: () => null,
      saveSplits,
      // Exit, or Esc twice: back to the choice of views, still in the talk.
      onChangeView: () => {
        active?.destroy();
        active = null;
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        showReady();
      },
      dropForTest: () => current.dropForTest(),
    },
    new TalkClient(current, {
      onMessage: (envelope) => active?.onMessage(envelope),
      onStatus: (s) => active?.onStatus(s),
    }),
  );
  current.peer.setView("presenter");
  // Called from the click, so the browser lets the presenter view fill the screen. After a
  // reload of the slides there is no click: the view's Full screen button is there instead.
  active.enterFullscreen();
}

// ---------------------------------------------------------------- the slides

// Called straight from the click handlers: full screen and new windows need the user gesture.
function start(fullscreen: boolean, both = false, audienceScreen: ScreenDetailed | null = null): void {
  const current = talk;
  const pages = cache;
  if (!current || !pages || starting || active || presentation) return;
  const byHand = both && (typeof window.getScreenDetails !== "function" || placeByHand) && canPlaceByHand();
  const twoScreens = fullscreen && both && !byHand && twoScreensPossible();
  if (twoScreens && !audienceScreen) {
    // The screens are asked for each time (they change when a projector is plugged in), then the
    // dialog's buttons choose one and start. The first time, the browser asks for permission.
    setStatus(screens ? "" : "If your browser asks to manage windows, click Allow.");
    void detectScreens().then((ok) => {
      if (!ok) return;
      setStatus("");
      if (!ready.hidden) pickScreen();
    });
    return;
  }
  const found = screens;
  const placement =
    twoScreens && audienceScreen && found
      ? {
          audience: audienceScreen,
          presenter: (audienceScreen !== found.currentScreen ? found.currentScreen : found.screens.find((x) => x !== audienceScreen)) ?? null,
        }
      : null;
  const forWindow = (): PresenterDeck => ({ pdf: current.source.pdf.slice(0), title: current.source.title, split: current.deck.split, ...current.source.notes });

  // By hand: the presenter view opens in a second window at once (a new window must come straight
  // from the click), and the slides start in this window, to be dragged to the projector.
  let hub: LocalHub | null = null;
  if (byHand) {
    hub = new LocalHub(current, forWindow());
    hub.setHint("This is the presenter view: keep it on your own screen. The slides are in the other window: drag that one to the projector and click Full screen there.");
    if (!hub.open(null)) hub = null; // blocked: this device simply shows the slides
  }

  lastView = both ? "both" : "audience";
  starting = true;
  const starter = Presentation.start(current, pages, audience, {
    fullscreen: fullscreen && !byHand,
    ...(placement ? { screen: placement.audience } : {}),
    ...(byHand ? { setup: true } : {}),
    packed: PACKED,
    onStopped: () => {
      presentation = null;
      showReady();
    },
    onEnded: () => {
      leavingOnPurpose = true;
      goHome();
    },
  });
  void starter.then((started) => {
    starting = false;
    if (!started) {
      hub?.close();
      fsProblem.hidden = false;
      return;
    }
    presentation = started;
    entry.hidden = true;
    closePreview();
    if (placement) {
      // The presenter view opens on the other screen from the same click, right after full screen
      // is granted. If the browser blocks it, this device simply shows the slides.
      hub = new LocalHub(current, forWindow());
      if (!hub.open(placement.presenter, placement.audience)) hub = null;
    }
    hub?.attach(started);
  });
}

// ---------------------------------------------------------------- the second window of two-screen mode

/** This window was opened by the slides window on the same computer, which hands over the deck. */
function joinLocal(channelName: string): void {
  entry.hidden = true;
  const waiting = document.createElement("p");
  waiting.className = "status";
  waiting.style.padding = "3rem";
  waiting.textContent = "Waiting for the slides… This window is opened by Seminar when slides are shown on two screens.";
  document.body.append(waiting);

  let opening = false;
  const client = new LocalClient(channelName, {
    onMessage: (envelope) => active?.onMessage(envelope),
    onStatus: (s) => active?.onStatus(s),
    onNotice: (text) => active?.showNotice(text),
    onTip: (text) => void showSetupTip(document.body, text),
    onEnd: () => {
      // The slides are gone: drop everything decrypted and go.
      active?.destroy();
      active = null;
      window.close();
      consoleEl.hidden = true;
      waiting.hidden = false;
      waiting.textContent = "The slides have closed. You can close this window.";
    },
    onDeck: (handed) => {
      if (active || opening) return; // a repeated answer
      opening = true;
      void openDeck(handed.pdf).then((deck) => {
        deck.setSplit(handed.split);
        document.title = `${handed.title} — Seminar presenter view`;
        waiting.hidden = true;
        consoleEl.hidden = false;
        active = new PresenterConsole(
          {
            deck,
            notes: handed,
            published: "",
            remember: false, // possibly a shared computer: nothing is stored
            ownsDeck: true,
            loadNotesSize: () => null,
            saveNotesSize: () => {},
            // Esc twice here takes the slides down too: the first window returns to the choice of views.
            onChangeView: () => client.requestStop(),
            // A window the browser placed must stay a window, or Swap displays can't move it.
            fullscreen: !handed.canSwap,
            // The click or key press happened here, but it is the slides window that must change
            // its full screen, so the gesture is handed over with `delegate: "fullscreen"`. Only
            // where the browser placed the windows: otherwise they are dragged by hand.
            ...(handed.canSwap
              ? {
                  onSwap: () => {
                    const opener = window.opener as Window | null;
                    if (!opener) return;
                    try {
                      opener.postMessage(SWAP_MESSAGE, { targetOrigin: window.location.origin, delegate: "fullscreen" } as WindowPostMessageOptions);
                    } catch {
                      opener.postMessage(SWAP_MESSAGE, window.location.origin); // a browser without capability delegation
                    }
                  },
                }
              : {}),
          },
          client,
        );
        active.onStatus("connected");
      });
    },
  });
  // Ask for the deck until it arrives (the slides window may still be settling into full screen).
  const asking = window.setInterval(() => {
    if (active || opening) window.clearInterval(asking);
    else client.requestDeck();
  }, 300);
  client.requestDeck();
  window.addEventListener("pagehide", () => client.close());
}

// ---------------------------------------------------------------- wiring

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (file) openPdf(() => file.arrayBuffer(), file.name);
});
// On an iPad or iPhone the slides fill the page rather than Safari's full screen (see device.ts).
const canFullscreen = (): boolean => document.fullscreenEnabled && !APPLE_TOUCH;
startButton.addEventListener("click", () => start(canFullscreen()));
presenterButton.addEventListener("click", showPresenter);
$("start-windowed").addEventListener("click", () => start(false));
$("both").addEventListener("click", () => start(canFullscreen(), true));
$("split-toggle").addEventListener("click", () => applySplit(talk?.deck.split ? null : suggestedSplit));

// A clicker's start button sends F5 (or Shift+F5): on the page where a view is chosen it shows
// the last view again, where the talk stands, instead of reloading the page and losing the talk.
window.addEventListener("keydown", (ev) => {
  if (ev.key !== "F5" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (!talk || ready.hidden || entry.hidden || active || presentation) return;
  ev.preventDefault();
  if (ev.repeat || !screenPick.hidden) return;
  if (lastView === "presenter" && !PACKED) showPresenter();
  else if (lastView === "both" && !$<HTMLButtonElement>("both").disabled) start(canFullscreen(), true);
  else start(canFullscreen());
});

// A reload mid-talk would lose the clock and any ink, so the browser asks first.
window.addEventListener("beforeunload", (ev) => {
  if (!talk || leavingOnPurpose || PACKED) return; // a packed copy reopens by itself
  ev.preventDefault();
  ev.returnValue = "";
});
// Brought back from the browser's back/forward cache, the page looks alive but has left the talk.
window.addEventListener("pageshow", (ev) => {
  if (ev.persisted) window.location.reload();
});

// Nothing should ever throw on stage, but if something does, a presenter view says so instead
// of silently standing still. The slides never show it.
let lastErrorNotice = -Infinity;
const onUnexpected = (name: string): void => {
  if (name === "AbortError" || name === "RenderingCancelledException") return;
  const now = performance.now();
  if (!active || now - lastErrorNotice < 30_000) return;
  lastErrorNotice = now;
  active.showNotice("Something went wrong on this device. If it stops responding, reload the page.");
};
window.addEventListener("error", (ev) => onUnexpected(ev.error instanceof Error ? ev.error.name : ""));
window.addEventListener("unhandledrejection", (ev) => onUnexpected(ev.reason instanceof Error ? ev.reason.name : ""));

// The browser's own full-screen key, for when the page is refused: F11 on Windows and Linux.
if (IS_MAC) $("fs-key").textContent = "⌃⌘F";

// The screen dialog: Cancel, a click outside it, or Esc puts it away.
const screenPick = $("screen-pick");
$("screen-cancel").addEventListener("click", () => (screenPick.hidden = true));
screenPick.addEventListener("click", (ev) => {
  if (ev.target === ev.currentTarget) screenPick.hidden = true;
});
window.addEventListener("keydown", (ev) => {
  if (!screenPick.hidden && ev.key === "Escape") screenPick.hidden = true;
});

// A PDF dropped anywhere on the start page opens it; the box says so and lights up on the way.
const dropBox = $("drop");
const draggingFile = (ev: DragEvent): boolean => ev.dataTransfer?.types.includes("Files") === true;
let dragDepth = 0;
const setDragging = (on: boolean): void => {
  dropBox.classList.toggle("over", on && !choose.hidden);
};
window.addEventListener("dragenter", (ev) => {
  if (!draggingFile(ev)) return;
  dragDepth += 1;
  setDragging(true);
});
window.addEventListener("dragleave", (ev) => {
  if (!draggingFile(ev)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) setDragging(false);
});
window.addEventListener("dragover", (ev) => {
  if (!draggingFile(ev)) return;
  ev.preventDefault(); // or the browser would navigate to the dropped file
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = choose.hidden ? "none" : "copy";
});
window.addEventListener("drop", (ev) => {
  if (!draggingFile(ev)) return;
  ev.preventDefault();
  dragDepth = 0;
  setDragging(false);
  if (choose.hidden) return; // a talk is open, or the slides are showing
  const file = ev.dataTransfer?.files[0];
  if (!file) return;
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    setStatus("That is not a PDF. Export the slides as a PDF and drop that.", true);
    return;
  }
  openPdf(() => file.arrayBuffer(), file.name);
});
// The box is also a button: a click opens the file picker.
dropBox.addEventListener("click", () => fileInput.click());
// Closing the tab: tell the others, so one of them carries the talk on at once.
window.addEventListener("pagehide", () => {
  if (presentation) void presentation.end(false);
  else void talk?.close();
});

// The footer. On the site its links open the licence and the generated notices page; a packed
// copy carries the same notices inside it (it redistributes PDF.js) and shows them itself.
{
  const noticesText = document.getElementById("notices-text")?.textContent ?? null;
  const pane = $("notices");
  const close = (): void => void (pane.hidden = true);
  $("notices-close").addEventListener("click", close);
  pane.addEventListener("click", (ev) => {
    if (ev.target === pane) close();
  });
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !pane.hidden) close();
  });
  for (const [id, file] of [
    ["foot-license", "LICENSE.txt"],
    ["foot-notices", "notices.html"],
  ] as const) {
    const link = $<HTMLAnchorElement>(id);
    if (FROM_DISK) {
      link.removeAttribute("target");
      link.addEventListener("click", (ev) => {
        ev.preventDefault();
        if (noticesText === null) return;
        $("notices-body").textContent = noticesText;
        pane.hidden = false;
      });
    } else link.href = `${import.meta.env.BASE_URL}${file}`;
  }
}

// The sample deck, for someone who has no PDF at hand (Ben, 2026-11-27). Built from samples/tour.tex.
// A page opened from disk has no site to fetch it from.
$("samples").hidden = FROM_DISK;
$<HTMLAnchorElement>("sample-tour-tex").href = `${import.meta.env.BASE_URL}samples/tour.tex`;
// A packed copy shows no clock, so it names no key for one.
$("key-clock").hidden = PACKED;
$("sample-tour").addEventListener("click", () =>
  openPdf(async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}samples/tour.pdf`);
    if (!response.ok) throw new NetworkError(`HTTP ${response.status}`);
    return response.arrayBuffer();
  }, "Seminar tour.pdf"),
);

// This copy of Seminar always opens the deck at the site root, /slides.pdf, on arrival.
// `cache: "no-store"` so a freshly uploaded deck is never shadowed by the browser's cache.
function openSiteSlides(): void {
  openPdf(async () => {
    const response = await fetch("/slides.pdf", { cache: "no-store" });
    if (!response.ok) throw new NetworkError(`HTTP ${response.status}`);
    return response.arrayBuffer();
  }, "slides.pdf");
}

if (import.meta.env.DEV) {
  // Development and e2e only: lets a test ask whether a code's talk has anybody in it.
  (window as unknown as { __seminarCodeInUse?: unknown }).__seminarCodeInUse = async (code: string): Promise<boolean> => {
    const { codeInUse } = await import("../shared/deck-share");
    return codeInUse(await deriveKeys(code));
  };
  // Development and e2e only: the bundled test decks. Not part of the production build.
  void import("./dev-fixtures").then(({ FIXTURES }) => {
    const box = $("fixtures");
    box.hidden = false;
    for (const fixture of FIXTURES) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = fixture.name;
      button.addEventListener("click", () =>
        openPdf(async () => {
          const response = await fetch(fixture.url);
          if (!response.ok) throw new NetworkError(`HTTP ${response.status}`);
          return response.arrayBuffer();
        }, fixture.name),
      );
      box.append(button);
    }
  });
}

$("boot").remove();
const channelName = channelNameFromHash(window.location.hash);
if (packedDeck && typeof ResizeObserver !== "undefined") {
  openPacked(packedDeck);
} else if (typeof crypto === "undefined" || !crypto.subtle || typeof ResizeObserver === "undefined") {
  setStatus("This browser is too old to open talks. Use a current Chrome, Edge, Firefox or Safari.", true);
} else if (channelName) {
  joinLocal(channelName);
} else {
  registerServiceWorker();
  showChooser();
  if (!FROM_DISK) openSiteSlides();
}
