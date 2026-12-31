---
title: What it changes
description: Every way capture-player differs from ReplayWeb.page 2.5.8 and wabac.js 2.28.3.
---

Every file changed under `upstream/` is listed, with the date, in
[NOTICE.md](https://github.com/uraitakahito/capture-player/blob/main/NOTICE.md).
This page says what those changes do.

## Signatures

capture-player checks DER (Distinguished Encoding Rules, the ASN.1 binary form)
ECDSA signatures, as made by
[wacz-signer](https://github.com/uraitakahito/wacz-signer) and authsign.
Upstream passed them to WebCrypto as they were, so they never matched, and then
counted the signature as verified anyway. capture-player counts a signature by
whether it matched, and an unsigned archive as "not signed".

A signature covers `datapackage.json` through its hash, and `datapackage.json`
holds the hashes of the other files. capture-player checks that chain for the
files it reads whole: it hashes `datapackage.json`, `pages/pages.jsonl` and the
indexes and compares each with the hash it should have. Upstream does this only
when told to (`useHashCheck=1`), so an archive changed after it was signed
showed the same count as one that was not. A signature counts as valid only
when it verifies and covers the `datapackage.json` in the archive: when
`datapackage.json` is missing or is not the one that was signed, when the hash
in `datapackage-digest.json` is not the one that was signed, or when the
signature cannot be checked (a broken certificate, say), capture-player counts
the signature as invalid. Upstream counted these as valid, as "not signed" or
not at all. An archive without a readable `datapackage-digest.json` counts as
"not signed".

The Validation line in Archive Info ("4 hashes verified, 1 invalid") counts
only what was checked: a signature, and a file whose hash was compared. A file
not checked yet is not counted; upstream counted it as invalid, so even a
correctly signed archive showed "1 invalid", and in a replay bundle every
archive added invalid ones. An index is checked when the first page of the
archive is read, so the count can grow after that. Until then, the line says
how many files are not checked yet: a bundle that shows "11 hashes verified, 1
invalid" once its three indexes are checked shows "8 hashes verified, 1
invalid, 3 not checked yet" before that. Archive Info reads the counts again
each time it opens.

In a replay bundle, Archive Info also says how many of its archives were
checked ("Checked 2 of 5 archives") and names those with an invalid record
("Invalid in: …"). A bundle with a page index (`pagesQueryUrl`, as
capture-ledger writes them) does not read every archive when it opens, and
upstream checked none of them. capture-player checks an archive the first time
its index is read, when a page or a page-list row from it is shown: it reads
`datapackage-digest.json` and `datapackage.json` of that archive only. Until
then, an archive is not counted, and the line says how many are left; "8
hashes verified" with "Checked 2 of 5 archives" does not say that the other
three are correct. An archive that could not be read is checked again when its
index is looked up after 30 seconds, and an archive that could not be loaded at all is
counted among those that "could not be checked". A failed check never
stops replay. The receipt of an embedded viewer (`replay-with-info`) shows the
same lines.

A file that wraps WACZ files (`multi-wacz-package`, the `.multi.wacz`
capture-workbench downloads from a crawl's row) is usually not signed itself:
it holds the WACZ files, and each of them carries its own signature. Upstream
counted the missing signature of the outer file, so such a file showed "not
signed" even when every archive inside was signed, and it counted the outer
file as one of the archives. capture-player does not count the outer file, and
says first whether it has a signature of its own: "This file is not signed
itself. It holds 2 WACZ files; each one's own signature is checked below." An
outer file that does carry a signature is checked and counted like any
archive, and the line says whether that signature is valid; an invalid one is
named "this file". Then it says how many signatures inside matched ("Signatures
inside: 1 of 2 valid") and, for signatures checked against a certificate, the
name in that certificate ("signed by …"; a name a signature only claims is not
shown). An unsigned WACZ inside is not counted as one whose signature did not
match: when some are unsigned, the line counts the signed ones apart ("1 of 2 signed
WACZ files valid; 1 not signed", and "1 not checked" for one whose signature
could not be read), and when none is signed it says so ("none of the 5 WACZ
files is signed"). The invalid ones are named by their names inside the file. The viewer
does not check that the WACZ files inside are the original bytes; the file's
maker says so (capture-ledger), and each inner signature is what shows it.
A bundle described by JSON that lists a wrapped file among other WACZ files
counts the archives inside the wrapped file and the other WACZ files alike.

Archive Info shows who signed an archive (Observed By, with a link to the
certificate), the hash that was signed (Package Hash) and the signer's public
key only when the signature verified. When it did not, it says "Not verified:
the signature did not verify" instead of the name, and shows neither the hash
nor the key. A signature can verify while the name it claims (`signedData.domain`) is not the
name in its certificate (compared as a TLS client does, the way
wacz-validator does: the DNS names in the certificate's subjectAltName when it
has any, otherwise the CN in its subject; without regard to case; a wildcard
only in the leftmost label, at its start or end, so "_.example.com" covers
"a.example.com" but not "example.com", and "b_.example.com" covers
"buzz.example.com"): the name is then shown as "Not verified: no certificate for
this name signed it", and neither name is shown. A signature made with a public
key and no certificate claims no name, and Observed By is left out. The same
rule holds for the signers inside a wrapped file ("signed by …").

A file that `datapackage.json` lists but the archive does not hold is counted
as missing ("2 hashes verified, 1 missing"), not as one not checked yet: there
is nothing to check. It is not called invalid either; in a bundle, the archives
that lack a file are named ("Missing files in: …"). An archive whose loading failed part of the way is counted
among those that could not be checked, even when its signature was checked
before it failed. An archive of a page-indexed bundle that could not be opened
is counted the same way until it is opened and checked later.

The WARC files are not hashed: the viewer reads only the records a page needs,
not the whole file. A record changed after signing is not found here; check the
whole archive with [wacz-validator](https://github.com/uraitakahito/wacz-validator),
which hashes every file. Archive Info says so under the Validation count ("WARC
files not checked"), for one archive and for a replay bundle alike, and links
to this section.

## Files cut short

A file cut short, as when downloading a `.multi.wacz` stopped partway, is
refused with "This file is incomplete: its zip directory does not end where
the end record says. It may have been cut short while it was downloaded or
copied; get it again." Upstream opened such a file as an archive with no
pages ("0 pages"), so it looked like an empty crawl: the end of a cut file
often holds the end record of a WACZ stored inside it, and upstream read that
record, or guessed at the directory when it found none. capture-player checks
that the zip's central directory ends exactly where the end record says (for
ZIP64, where the ZIP64 end record begins), which holds for every complete zip,
also one with bytes after it, and refuses the file when it does not or when
there is no end record. This is the same whether the file is opened from a URL
(read by range) or chosen on the computer.

## Snapshots in the page list

In the page list, a BrowserHive snapshot shows its stage ("Snapshot after
load") and the original document URL instead of its `urn:`. The stage after the
capture scripts is `after-capture-scripts` from BrowserHive WACZ Profile 1.30.0
and `after-behaviors` before it; both show as "Snapshot after capture scripts".

## Frames in a snapshot

A BrowserHive snapshot opens its frames on the snapshots BrowserHive took of
them ([BrowserHive WARC Profile 1.5.0](https://uraitakahito.github.io/browserhive-warc-spec/1.5.0/#frame-snapshots),
[BrowserHive WACZ Profile 1.27.0](https://uraitakahito.github.io/browserhive-specs/wacz-profile/1.27.0/#snapshot-frames)).
In a snapshot, a `<frame>` or `<iframe>` keeps its original `src` and names its
child snapshot (`urn:browserhive:frame-snapshot:`) in `data-browserhive-snapshot`.

Unmodified ReplayWeb.page does not read the attribute and shows the recorded
document in the frame, so the frame shows the page as it loaded, not as it was
when the snapshot was taken. capture-player opens the frame on the child
snapshot, and so on for frames inside a child snapshot. A recorded document
(not a snapshot) opens its frames as upstream does.

In a replay bundle, a snapshot opens from its row in the page list, which names
its WACZ, and its child snapshots are read from the same WACZ.

## Elements a capture script added

When a snapshot, or a child snapshot in one of its frames, holds elements a
capture script added (`data-capture-script`, the attribute the scripts in
[capture-scripts](https://github.com/uraitakahito/capture-scripts) put on what
they add), the replay bar says "Elements added by capture scripts: N", with
the count per capture script on hover and click.

## Screenshots in the page list

The page list shows BrowserHive's stage screenshots. Upstream only looks for
`urn:thumbnail:<url>`, which a BrowserHive WACZ does not have, so it showed no
image.

- A document row shows the after-load screenshot
  (`urn:browserhive:screenshot:after-load:<url>`), and a snapshot row the
  screenshot of the same stage.
- Without one, a row is shown as upstream shows it (`urn:thumbnail:`, then the
  favicon or "No image").
- In a replay bundle, a row shows only a screenshot from its own WACZ, never one
  from another capture of the same URL.
- A document whose page redirected before it loaded gets no screenshot in its
  row (the screenshot is named by the URL it loaded).

## Bodies the archive did not keep

A document whose body the archive did not keep (`WARC-Truncated`) shows a notice
with the reason instead of an empty page.

## Archive Info

Archive Info has a BrowserHive field: whether every body was kept, what was not,
the document, snapshots, viewport, signature policy, the BrowserHive version and
browser, a link to the BrowserHive WACZ Profile, and a notice that WebRTC
traffic is not stopped.

## Recorded random values

When a BrowserHive WACZ holds the random values the captured page's scripts
received (`random/values.jsonl`,
[BrowserHive WACZ Profile 1.26.0](https://uraitakahito.github.io/browserhive-specs/wacz-profile/1.26.0/#random-reading)),
the n-th call a script makes to `Math.random`, `crypto.getRandomValues` or
`crypto.randomUUID` in a replayed document gets the n-th value recorded for that
script and function. A page that picks what to show at random can then pick
what it picked at capture. A call with no recorded value gets the value
unmodified ReplayWeb.page would give it.

The values are used only when their sha256 matches `datapackage.json`;
`random/recorder.js` is never run. The replay bar says "Random: recorded
values" when the page received at least one recorded value, with the counts on
hover.

This does not make the replay the same as the capture: other calls, and
everything else, still come from the replay.

## The window the page was captured in

capture-player shows a BrowserHive page in the window it was captured in. A
page picks images (`srcset`, `<picture>`, CSS `image-set()` and `resolution`)
and runs script (`devicePixelRatio`, `matchMedia`) by the window it is in, and
the archive only holds what the capturing browser asked for in its window
(`browserhive:capture.settings.viewport` and `devicePixelRatios` in
`datapackage.json`; BrowserHive's default is 1280 × 800 at a device pixel ratio
(DPR) of 1).

capture-player sizes the replay frame to that window, sets CSS `zoom` so the
frame's DPR is the captured one, scales the frame to fit the viewer's window,
and has the page's script read the captured `devicePixelRatio` (upstream always
gives it 2 when the archive does not say). A bar above the frame says so, with
two buttons:

- **Actual size** — the same frame, unscaled, scrolled.
- **Use my window** — the frame fills the window, as upstream. The page then
  asks for the viewer's variants, which the archive may not hold; script still
  reads the captured `devicePixelRatio`.

An archive that does not record the window replays as upstream does.

Measured with Chrome for Testing 156; CSS `zoom` changing a frame's DPR is not
checked in other browsers. With `zoom` below 1 (a capture at DPR 1 on a Retina
screen), the mouse wheel scrolls the page further than in the viewer's window.

## The languages the page's script saw

A page's script can read the viewer's browser language (`navigator.language`,
`navigator.languages`) and move to a page for that language. The archive only
holds the pages the capturing browser went to, so in another language the page
moves somewhere the archive does not hold and shows "Archived Page Not Found".

capture-player reads the languages from the archive and gives them to the
page's script instead of the viewer's: the `Accept-Language` of the request
record that follows the main document's response record (BrowserHive writes the
two together, the request naming the response with `WARC-Concurrent-To`). Every
document in the archive, frames included, reads the captured languages. The bar
above the frame shows them ("Page language en-US, en (as captured)"), also with
**Use my window**.

It changes only `navigator.language` and `navigator.languages`: `Intl`'s
default locale and the time zone stay the viewer's, and so do the languages a
worker reads (a worker the page builds from a `blob:` URL runs without the
archive and sees the viewer's languages). An archive whose request
record is not where capture-player reads it, or that records
`browserhive:capture.settings.acceptLanguage` (that setting changed the header
only, so the header is not what the page's script saw), replays as upstream
does. So does an archive opened together with another one that captured the
same main page up to ten minutes earlier: capture-player looks up the main
page's line without telling the archives apart, finds the other archive's line
first, and does not read it.

## Parts a page loads with a sync XHR

Chrome does not hand a synchronous `XMLHttpRequest` to the service worker, so
the archive cannot answer it directly. wombat, the script upstream runs inside
replayed pages, fetches the same URL asynchronously and, when the page reads the
failed response, reloads the page and answers from that copy. From wombat 3.10.8
on, upstream no longer sends the sync request at all. The request then never
completes, a page that waits for it to complete (jQuery's
`$.ajax({ async: false })`, for example) never reads the response, the reload
does not happen, and the parts stay missing. capture-player sends it, as upstream did
up to 3.10.7: its own server answers 404, and the reload follows.

Upstream reloads only when the page reads the response (`response`,
`responseText` or `responseXML`). capture-player also reloads when the page reads
the status (`status`); nothing is thrown, and the page sees the 404 as before. A
page that looks only at the status, and gives up when it is not 200, gets its
parts in upstream only when another sync request on the page has asked for a
reload in time. In capture-player it reads them from the archive, with a 200,
after the reload.

The reload has two guards.

- A response that is not a success is not kept. One that is not in the archive
  (404) is remembered: later loads do not fetch it again, and the sync request
  ends with capture-player's 404. Upstream keeps it too, so a page that reads the
  response gets a 200 and the replay's "not found" text after the reload. Other
  failures are not remembered, as they may not happen again.
- The page reloads only when that load kept something, and at most 4 times in a
  row. When the URL of a sync request changes on every load (a timestamp in a
  query parameter whose name does not start with `_`), the copy is looked up by
  URL and never found, and upstream can keep reloading. capture-player stops after 4. In return, a page that reads only the status of such a URL is reloaded 4
  times in capture-player, and not at all in upstream. The count starts again 30
  seconds after the last reload. jQuery's own `cache: false` parameter (`_`) is
  not affected.

Some parts still stay missing:

- A page that reads neither the status nor the response, and decides from
  `readyState` or `onload` alone.
- A page with 5 or more sync reads in a row, each URL decided by the response
  before it (the reloads stop at 4).
- A page whose reloads are more than 30 seconds apart: the count starts again,
  so the limit does not stop it.

## Frames with an empty `src` that a page's script moves

Some pages write a frame as `<iframe src="">` and move it later from a script
(`frame.contentWindow.location.replace(url)`), to load it only when it comes
into view. An `src` attribute that is the empty string leaves the frame at
`about:blank`, but `iframe.src` resolves it to the URL of the page that holds
the frame. wombat decides from `iframe.src` whether a frame is blank, so it did
not treat such a frame as blank and did not rewrite its `location`. The script
then moved the frame to the original URL, outside the archive, the replay's
Content Security Policy (`frame-src`) blocked it, and the frame stayed empty
(the related videos on a Niconico Pedia article, for example). capture-player
treats a frame whose `src` attribute is the empty string as blank, as one with
no `src`: the move goes to the replay URL, and the frame shows what the archive
holds. What the page's script reads (`getAttribute('src')`, `iframe.src`) does
not change.

## Download Resource in Resources

In upstream, the Download Resource icon in the Resources tab downloads nothing in Chrome: the link carries the `download` attribute, Chrome then sends the request past the service worker, and the server answers 404. capture-player drops the attribute, and the service worker answers the download (CAPTURE-24):

- The archived body downloads as an attachment, and the Resources tab stays on screen. Measured in Chrome only; Safari and Firefox were not tried.
- Redirects are followed inside the archive, at most 10 times in all (counting the redirects the viewer itself makes to name the WACZ file). The browser never gets a `Location`, so an archived redirect to another site does not take the page to that site.
- When there is nothing to give (the URL or the redirect target is not in the archive, too many redirects, or the archive did not keep the body), a text file `<name>.not-in-archive.txt` downloads instead. It says why, and that capture-player made it: it is not part of the archive.
- An archived 404 or 500 body downloads with the status in the file name, before the extension, such as `missing.status-404.html` or `app.status-500.js`.

## No helper proxy

capture-player never sends an archive URL to Webrecorder's helper proxy.

## About

About says it is a modified version, where its source is, and its license.

User Docs in the top bar and the documentation link in About open this site in
a new tab. Upstream points them to `/docs`, which the server does not serve.

The home screen describes capture-player and links to this site, instead of
linking to ReplayWeb.page's own page. When no archive is loaded, it says that an
opened WACZ file shows up there, instead of recommending ArchiveWeb.page and
Browsertrix.

## No Google Drive

capture-player does not open archives from Google Drive, and does not load
Google's sign-in script. Upstream opens a `googledrive://` address by asking
Webrecorder's helper proxy whether the file is public, then loading Google's
script from `apis.google.com` and asking Google to sign in. capture-player builds
the viewer with neither (see [No helper proxy](#no-helper-proxy)), and a
`googledrive://` address shows "Opening an archive from Google Drive is not
supported in this viewer." instead of waiting. About's privacy notes say the
same; upstream says Google Drive may ask for authorization.

## What it does not change: WebRTC

capture-player does **not** stop a replayed page from sending WebRTC (UDP)
traffic. Pages replay with their own JavaScript running in the viewer's browser,
and neither a Content-Security-Policy nor an injected script stops it (measured
with Chrome for Testing 156 on 2026-11-11).
