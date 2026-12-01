# Seminar: notes for testers

Thank you for trying Seminar. It is a PDF presenter that runs in the browser, at
<https://benlockwood.com/seminar>. The quickest way in is the sample deck on the opening page,
"A tour of Seminar", opened in **Presenter view**.

If something goes wrong, the most useful report says which browser and device you used, what you
did, and what the line under the Seminar code said at the time.

## Privacy

**In short:** there are no accounts, no cookies, no analytics and no advertising. Your slides are
not uploaded to a server. They go only to devices that join your talk with its Seminar code, and
they travel encrypted end to end.

**What stays on your device**

- A PDF you open is read by your browser and held in that tab's memory. Closing the tab, **Leave
  this talk** or **End talk** forgets it.
- By default nothing about a talk is written to the browser's storage. Three tick-boxes change
  that, each only on the device where you tick it:
  - **Remember this talk on this device** stores that talk's code and title, and your notes text
    size, so the talk can be reopened from the opening page.
  - **Keep these slides if this page is reloaded** stores an encrypted copy of the slides and
    their code for as long as the tab is open, and remembers that the box is ticked.
  - Using the site at all lets the browser keep an offline copy of the app itself (not of your
    slides), so the page still loads without a connection.

**What leaves your device**

- When another device enters your Seminar code, your browser sends it the PDF, and after that
  small messages (which slide, the laser pointer, drawings, the clock, speaker notes). All of it
  is encrypted with a key made from the code before it leaves the browser.
- These messages pass through a relay, a small service on Cloudflare that only forwards them. It
  cannot read them, because it never has the code or the key, and it stores none of them. Like
  any server it can see the IP addresses of the devices connected to it and the size and timing
  of what they send, and it logs counts and errors.
- The site's pages are static files served by GitHub Pages. GitHub, like any web host, sees the
  IP address and browser of whoever loads them. The pages make no requests to anyone else.

**What to keep in mind**

- **The code is the key.** A Seminar code is two ordinary words. Anyone who learns or guesses it
  while your talk is open can join, receive the slides and control the talk. Treat slides shown
  this way as you would slides on a projector: fine for a seminar, not for something secret.
- **A packed copy is not encrypted.** "Download a packed copy" makes one HTML file with your
  slides inside it. Anyone who has the file can read them.
- On a shared computer, use a private (or InPrivate) window, and leave the tick-boxes unticked.

**Open source.** The code is at <https://github.com/bblockwood/seminar>, under the MIT License, so
all of the above can be checked.
