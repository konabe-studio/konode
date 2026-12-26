# Changelog

All notable changes to Konode. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Added

- **S3-compatible storage (#52).** A new **S3-compatible** card, in setup and under Settings →
  Storage, syncs to a bucket on Amazon S3 or any service that speaks its API: MinIO, RustFS,
  Cloudflare R2, Backblaze B2, Wasabi and others. Enter the server's endpoint (leave it empty
  for Amazon S3), the bucket, and an access key that may list, read, write and delete objects
  in it. Konode keeps its files in a `konode/` folder in the bucket (**Path prefix** changes
  that) and does not create the bucket for you. **Path-style addressing**, which self-hosted
  servers need, is on by default for a custom endpoint and off for Amazon S3. The region
  follows the endpoint where its address names one (R2, B2, Wasabi, Amazon). Konode asks your
  browser for permission to reach the server when you save, and connects only over `https://`
  (or `http://` to a server on the same computer). **Test connection** lists the bucket, then
  writes, reads back and deletes a small file, and says in plain words what failed: a wrong
  secret, a bucket that is not there, the wrong region, or a bot check or login page standing
  in front of the server. A device whose clock is more than 15 minutes off signs with the
  server's time instead of being refused. A file whose ETag has not changed is not downloaded
  again, as on the other backends.
- **Choose the Google Drive folder, before the first sync (#139).** Every device on one Google
  account used to sync into the same **Konode** folder, so two browser profiles (say, home and
  work) could not keep their data apart, and setup never asked. Setup now asks for the folder's
  name right after you sign in to Google, shows the Konode folders already in your Drive so you
  can join one with a click, and only then syncs. Devices that use the same folder sync with
  each other; a different name, like **Konode Work**, starts a separate group. Under Settings →
  Storage the **Folder in Drive** field takes a name instead of the old folder ID. Before you
  save a new name, Settings says what happens: this device moves to the new folder and uploads
  its data there, while the old folder stays in your Drive as it was, restore points included,
  and your other devices keep using it until you change the folder on them too. Devices that
  already sync into **Konode** keep doing so and upload nothing again after the update, and a
  folder ID set in an earlier version still works.

### Fixed

- **Firefox syncs with a WebDAV server whose address has a port (#141).** On Firefox, a
  server at an address such as `https://dav.example.com:8443/Konode` failed every sync with
  "NetworkError when attempting to fetch resource." Firefox accepted the permission Konode
  asked for to reach the server, but it does not read a port in such a permission, so the
  permission never applied. A WebDAV server on the same computer at an address with a port
  could not even be saved: Settings said the permission was not granted. Konode's
  permission for a Gitea or Forgejo instance on a port had the same flaw. Konode now asks
  Firefox for the server without the port, which covers it. If you set Konode up this way on
  Firefox before, open Settings → Storage, press **Save** once and allow what Firefox asks
  for. Chrome, Edge and the other Chromium browsers read the port, so there Konode still asks
  for that one port only.
- **A bookmark you deleted could come back.** If another device was copying it from this one
  at about the moment you deleted it, the copy counted as newer than your deletion: the
  bookmark returned here and stayed on the other device. A copy now counts from when the
  bookmark was first added, so your deletion wins on both. The same goes for a folder copied
  that way: it no longer stays behind on the other device.
- **Prefer Remote keeps a folder you deleted on another device deleted.** With a second
  browser on Prefer Remote, a folder you deleted on your main browser could come back on the
  second one, and from there on the main browser too. Clearing the second browser first did
  not help. It happened when the sync folder still held the file of a device that no longer
  syncs (an old install, a browser you tried once, a computer that is switched off) and that
  file still listed the folder. Prefer Remote now applies every other device's deletions the
  way Last Write Wins does, as Settings says, so an old file can no longer hand them back.
  What you delete on the Prefer Remote browser itself still comes back while another device
  has it, as before.
- **A brand-new, empty GitHub repository works as it is.** **Test connection** failed on a
  private repository created on GitHub without a README, with "Branch 'main' doesn't exist
  in owner/repo. Its default branch is 'main'." Until now the way around it was to add a
  README on github.com. Konode now recognizes an empty repository: the test says it will be
  set up at the first sync, and the first sync makes its first commit on the branch you set.
  A branch name that is really missing from a repository with commits is still reported as
  before.
- **The popup's green buttons are easier to read.** **Sync now** and the setup card's button
  put white text on a light green that was too faint for it in the light theme. They now
  use the deeper green the Settings page already uses for its buttons. The dark theme is
  unchanged.
- **A pinned tab opens once when you restore Helium's tabs (#132).** Since Helium 0.22.2 every
  window has its own copy of each pinned tab, so a Helium device with two windows shared each
  pin twice. With **Restore pinned tabs** on, a restore opened all of the copies, side by
  side. It now opens each pinned page once, and the popup's tab count says so. Tabs that are
  not pinned are restored as before, repeats included.
- **History on Orion keeps the right dates.** Orion counts history time in seconds where
  Chrome and Firefox count milliseconds. So Orion's own visits reached your other devices
  dated January 1970, and a visit from another device was filed in Orion's history in the
  year 58903, where Orion hides it from Konode, which then added it again on later syncs.
  Konode now reads and writes Orion's history in seconds, and a visit an older Orion sent
  is read correctly too. A page already filed in the future gets its right date the next
  time it arrives from another device.
- **Bookmarks stop moving around when an old device is still in your sync folder.** A
  device you stopped using leaves its file behind, and that file keeps move and rename
  records older than 90 days, which your active devices had already dropped. Compared with
  nothing, those old records won on every sync, so each old device pulled your bookmarks
  back into its own order, one after another, and the Activity log showed "moved" counts
  on every sync with nothing changed. Records older than 90 days are now ignored from other
  devices too, the same as on this one.
- **Restoring tabs on Orion for iPhone and iPad no longer stops with an error.** The tabs
  opened, but Konode then stopped with "null is not an object (evaluating 'R.id')" in the
  Activity log, so tabs from a tab group on your other device came back without their group.
  Konode now finds the tabs it opened by their address, and puts them back into their group.
  Whether Orion shows that group in its own tab group list has not been checked yet.
- **Orion's built-in tools no longer show as missing extensions.** Orion lists VisBug and
  Responsive Viewer as extensions of its own, so your other devices offered them as missing,
  with a store link that led nowhere. They are now left out, also when they come from an
  Orion device on an older version.
- **Google's sign-in pages stay out of your synced history.** Signing in to Google leaves a
  string of short-lived redirect pages in your browser history, and some of them carry
  sign-in codes, such as the one that passes your session from Google to YouTube or to a
  country site like google.hu. Konode synced them with the rest of your history. It now
  leaves every page on accounts.google.com, its country versions and accounts.youtube.com
  out of synced history and open tabs, as it already did for addresses that carry a password
  or a login token. They stay in this browser's own history.

## [1.7.0] - 2026-11-27

### Added

- **Dropbox storage.** A new **Dropbox** card, in setup and under Settings → Storage, next to
  Google Drive. Sign in once and Konode syncs to a folder of its own, `Apps/Konode`, in your
  Dropbox: it can't see or open anything else there. Konode asks your browser for permission
  to reach Dropbox when you sign in. Each device signs in on its own, and **Disconnect** also
  withdraws that device's access at Dropbox. Not available on Firefox for Android, which has
  no sign-in window for extensions.
- **Gitea and Forgejo storage (#32).** A new **Gitea / Forgejo** card, in setup and under
  Settings → Storage, syncs to a private repository on your own Gitea or Forgejo server, the
  way the GitHub card does on GitHub. Enter the server's address, the repository and an
  access token with the repository permission set to Read and Write. Konode asks your
  browser for permission to reach that server when you save, and connects only over
  `https://` (or `http://` to a server on the same computer), because the token goes with
  every request. Public repositories are refused, as on GitHub. Asked for in #32 and #76.
- **Send to device can leave the right-click menu.** Turn off **Send to device in the
  right-click menu** under Settings → Device → Sync behavior, and Konode adds nothing to the
  menu you get by right-clicking a page, a link or a Firefox tab. The paper-plane icon in the
  popup still sends the page you are on. It is on unless you turn it off, so nothing changes
  until you do. Asked for on Reddit.

### Changed

- **The Chrome zip on the GitHub release loads with a fixed extension id.** It used to get an
  id made from the folder you unpacked it into, different on every computer, so no sign-in
  that sends you back to the extension could ever work in it. It now carries the same id as a
  build from source, which Dropbox sign-in is set up for. If you run an unpacked copy from an
  older release zip, the new one loads as a separate extension: set it up again (your synced
  data is in your storage, not in the extension), then remove the old copy. The store
  versions are not affected.
- **The Send to device entry waits for a device that can receive.** Until now every
  right-click menu carried it, holding only a greyed-out "No device can receive tabs yet" on
  a browser with no other device to send to. It now appears once one of your other devices
  can receive, as the popup's paper-plane icon already did.
- **Restoring another device's tabs leaves its pinned tabs out.** Pinned tabs are usually
  a device's own, such as mail or a calendar, and their addresses change as you use them,
  so they rarely matched the ones pinned here and a restore opened them again beside yours.
  To have them back, turn on **Restore pinned tabs** under Settings → Data Types, in the
  Sessions card; they then open pinned, as before. The popup's tab count follows the same
  setting, and a device whose only tabs are pinned is not listed. Your devices still share
  their pinned tabs, so the setting can be changed at any time.
- **The toolbar icon stays still while Konode syncs.** Every sync used to flash an amber
  arrow on the icon, every minute or so with Auto sync on, in the colours Konode uses for
  an error or a conflict, so routine work looked like a warning. The icon now changes only
  when something needs you: a red **!** for an error, an orange **?** for a conflict. The
  popup still shows when a sync is running.
- **Konode no longer downloads what has not changed (#96).** Every sync used to fetch each
  of your other devices' files in full, whether or not anything was new in them. With
  several devices and long histories that added up to megabytes a minute: one user's
  Activity page showed 50 GB moved over about 3,200 syncs. Konode now checks the folder
  listing it reads anyway, which says whether a file has changed, and leaves an unchanged
  file where it is. A device that has been idle costs a sync nothing to download, and the
  transferred total on the Activity page counts only what was actually moved. What arrives
  is the same as before. On WebDAV, a newly changed file is read twice before Konode relies
  on that answer, because many servers can't tell two writes within the same second apart.
- **History syncs without slowing your browser when all your devices are in use (#96).**
  While you browse, a device's history changes with almost every page, and its whole history
  file was sent again at every sync. Each of your other devices then downloaded all of it
  and checked it against weeks of local history, once a minute, which is the slowdown and
  the freezes one user saw in Edge. Konode now sends a device's history at most every 15
  minutes, and checks only what is new since the last time it heard from each device. A
  page you visit reaches your other devices within about 15 minutes; **Sync now** still
  sends it at once. Bookmarks, open tabs and extensions sync as often as before.

### Fixed

- **The unsaved-changes note in Settings is translated.** The line beside **Save changes**
  that says an edit is still waiting showed in English in every language since 1.2.0.
- **The encryption messages send you to the right place.** When your other devices are
  encrypted and this one is not, or the passphrases differ, the message now points to
  Settings → Storage, where the Encryption card is. It still said Settings → Advanced.
- **A browser's own add-ons stay off your extension list.** Iceraven, and browsers built like
  it, count parts of themselves (the "Mozilla Android Components") as installed add-ons, so
  your other devices listed them as extensions you were missing. Konode leaves them out.
- **A sign-in the browser refuses outright says so.** Yandex for Android closes the Google
  sign-in window before any page opens. Konode said the window had closed and to try again,
  which never works there. When the window closes too fast for anyone to have closed it, the
  message now says the browser may not let extensions sign in, and names the storage that
  needs no sign-in. The same goes for Dropbox.
- **Konode no longer crashes in Yandex Browser on Android.** With Open tabs on, Yandex
  Browser 26.11 for Android crashed Konode at every sync, about once a minute, and setup and
  Settings kept showing the browser's "That was unexpected" page. Yandex grants the
  permission Konode asks for to read tab group names and colours, but has nothing behind
  it, and the first look at it closes Konode's process. On Android, in every browser, Konode
  now never asks for that permission and never looks at it. Open tabs keep their groups
  where the browser has them, without the names and colours. An install that already
  granted the permission is fixed by the update alone, with nothing to change.
- **A bookmark deleted on Opera or Vivaldi is now deleted on your other devices (#117).**
  Neither browser deletes a bookmark straight away: each moves it into its Trash, and Konode
  took that for an ordinary move, so the bookmark stayed on every other device. A bookmark
  or folder that goes into the Trash now counts as deleted, and one you take back out comes
  back on your other devices. Deletions made on your other devices already reached both
  browsers. Bookmarks you deleted there before this version are still on your other devices,
  so they come back once; delete them again and the deletion reaches every device.
- **The Trash of Opera and Vivaldi, and Opera's Speed Dials and Pinboards, stay on that
  browser (#117).** Konode synced them like bookmarks, so your other devices got what you
  had deleted, your Speed Dials and your Pinboard entries, and deleting one of those copies
  on another device sent the Speed Dial on Opera to its Trash. They are now left out of the
  sync, the way a folder you exclude in Settings is. If you used Konode on Opera before,
  your other devices keep the copies they were given, and Opera gets them back as ordinary
  bookmarks on its first sync. Delete them on any device and they go everywhere, while your
  Speed Dials stay as they are.
- **A storage server that stops answering no longer holds up syncing (#96).** Konode waited
  for an answer as long as it took. A sync that sent a request the server never answered
  did not finish: Chromium browsers stopped Konode's background part after 30 seconds,
  halfway through, and Firefox waited until it was restarted, skipping every sync in the
  meantime. Konode now gives up on a request after 25 seconds, syncs the other data types,
  and asks again at the next sync.
- **A bookmark another device keeps in two folders stays in one place here (#96).** When
  another device held the same address in two folders and had moved it, Konode moved your
  copy for the first folder and then tried again for the second. That move failed with
  "Index out of bounds" in the Activity log, or carried the bookmark to the other folder,
  so it changed folders on every sync. It now goes to the first folder the other device
  lists it in, and stays there.

## [1.6.0] - 2026-11-19

### Added

- **Send a tab to another device (#92).** Right-click a page or a link and choose Send to
  device, then the device; in Firefox the same entry is on a tab's own menu. The popup has
  a paper-plane icon beside the pause and settings icons that opens the same list for the
  page you are on. Firefox for Android receives tabs but cannot send them: it has no
  right-click menu for extensions, and its popup cannot see the page it was opened over.
  Konode has no server, so the tab travels through
  your own storage and opens on the other device at its next sync, not at once: within a
  minute or so with Auto sync on, and once that browser starts if it is closed. It opens
  quietly in a background tab, without a notification. A device is
  offered once it runs this version, since an older one would never open what it was sent.
  With end-to-end encryption on, a sent tab is encrypted like everything else, and a device
  that cannot read your encrypted data is not offered. A tab its device never picks up is
  dropped after 14 days. This adds two permissions that ask nothing at install: the context
  menu, and access to the tab you are on at the moment you click Konode or that menu entry.

- **Pause automatic sync from the popup (#89).** The pause icon beside the settings gear
  holds both automatic syncs: Sync on change and Auto sync. Sync now keeps working while
  paused, the popup's status says Paused, and the same icon turns into a play button that
  resumes. Edits you make meanwhile are kept and go out with the next sync, and resuming
  syncs straight away. Your
  Sync on change and Auto sync settings are left as they were, so they come back exactly as
  you had them. While sync is paused, Settings says so under Sync behavior, greys out those
  two toggles, and has a Resume button there too.

- **Konode is on Microsoft Edge Add-ons.** The listing went live on 2026-11-06 with 1.5.1,
  the same package as the Chrome Web Store, and Google Drive sign-in works from it. If you
  already installed Konode in Edge from the Chrome Web Store, keep that install: it updates
  the same way, and a second install would join your sync group as a new device. From this
  version, an install from the Edge listing gets the "Rate it in the store" row in Settings
  and the one-time rating card, both pointing at the Edge listing. Until now it had neither,
  because Konode did not know that store's id yet.

- **A conflict shows what differs before you choose (#35).** With conflict resolution set
  to Manual, the popup asked you to Keep local or Use remote and said nothing about either
  version, so the choice was a guess. The card now has a Resolve button that opens
  Settings → Activity, where each conflict lists what is different: the bookmarks or
  visited pages the other device has and this one does not, and the ones only this device
  has, by title and address, with "and 43 more" under a long list. Bookmarks that both
  devices have, but under another title or in another folder, are counted too. Keep local
  and Use remote are right there and do exactly what they do in the popup, which keeps its
  own two buttons as well. The lists compare against this device as it is when you look,
  and looking changes nothing on either device.

- **The device list says how long ago each device last uploaded, and which browser it is.**
  Settings showed the exact date and time of a device's last upload, which is precise and
  hard to read at a glance. It now says "last upload 39 days ago" in your language, and the
  exact time is still there when you hover over it. A device that has uploaded nothing for
  more than 30 days gets a quiet INACTIVE mark and a line saying what that can mean: a
  browser uploads only when something it syncs has changed, so a long silence is either a
  quiet browser or one that is gone. Nothing happens to it on its own. Forgetting a device
  is still something only you do.

  Each row also names the browser and its engine, for example "Brave (Chromium)" or
  "Firefox (Gecko)", which tells the Chrome build and the Firefox build on one computer
  apart. Chrome itself reads "Chromium": Helium and other Chromium-based browsers announce
  themselves to sites exactly as Chrome does, and an extension cannot tell them apart, so
  naming any of them Chrome would be a guess shown as fact. Brave, Edge and Opera keep their
  names. That is all a device records about itself: no version, no operating system, no
  hardware details. A device shows it once it has synced on this version, and every device
  uploads its files once more after updating to carry it. Two identical computers still
  look identical here, and the upload time is what tells those apart (#10).

### Changed

- **Storage providers are a grid, and a provider's settings open right under it.** Settings →
  Storage listed eight providers one below the other, and the one you picked expanded in
  place, which pushed most of the others below the fold. They are now tiles, two to a row
  (one on a phone), each with its name and a few words on what it needs ("Google account",
  "Your own server"). Picking one opens its settings in a panel under that tile's row, so
  the rest stay in view. The full description moved into the panel.

- **The popup says each data type's state in words.** The four circles under the Sync
  button showed the state by colour alone. Each data type is now a line with its icon, its
  name and its state ("Synced", "Not synced yet", "Last sync failed", "Off"), and the icon
  keeps the colour, so a glance still works. The heading reads "Data types", and the
  sessions list "Other devices".

- **A plainer look.** Section headings and badges are no longer spaced capitals, the
  monospace type is kept for addresses and ids, the status dot pulses only while a sync
  runs, the popup's second link to Settings is gone (the gear is the one), the setup
  wizard's welcome has no logo tile or emoji and its button says "Choose storage", and the
  groups in Settings carry their title in the type rather than in a grey band.

- **A blocked deletion shows which bookmarks it would remove (#23).** When another device
  asks to delete more of your bookmarks than the bulk-delete limit allows, the card in
  Settings → Activity used to say how many, and who asked, and nothing about which ones.
  It now lists the first five by title and address, with "and 43 more" under them. They are
  the bookmarks Apply would remove, so you can tell at a glance whether this is a cleanup
  you meant or something you never touched. Ones that other devices already removed earlier
  in the day are not in the list, since they are gone from this device already.

- **The conflict resolution options say what they do with deletions.** Settings → Device
  described them only as which side wins, and deletions are where they differ most. Prefer
  Local never deletes a bookmark here because another device deleted it. Manual applies no
  bookmark change from another device, deletions included, until you choose that device's
  version in the popup. Last Write Wins and Prefer Remote handle deletions the same way: a
  bookmark deleted elsewhere goes here too, unless you added it again after that.

- **Settings calls a restore point a restore point everywhere.** Under the Restore points
  heading, three of its own lines said "Snapshot saved", "Save a snapshot now" and "Create
  snapshot", and Spanish, Italian, Russian and both Chinese followed the English. Simplified
  Chinese also had two words for the same thing, 还原点 in the heading and 恢复点 in the rest.
  It is one word now, in every language Konode ships.

### Fixed

- **Nextcloud no longer refuses a correct password because you are signed in to it (#90).**
  Konode's WebDAV requests could carry the browser's cookies for your server. If you were
  also signed in to Nextcloud's web interface in that browser, Nextcloud took the request
  for a browser session, asked for a security token only its own pages have, and refused
  it. Konode then said "Authentication failed. Check username/password" about a password
  that was right, and the same account kept working in a browser where you weren't signed
  in. Konode signs in with your username and password alone, so its requests no longer
  send cookies at all.

- **Syncing history no longer reads your whole browsing history on every sync (#96).**
  To decide which of another device's visits are new, Konode read every page this browser
  had ever stored, up to 100,000 of them, once a sync, which is once a minute by default.
  On a long history that is a large request to the browser every minute, and Edge stopped
  responding for a user with History turned on. Konode now reads only as far back as the
  other device's history reaches (30 days by default), and skips a device's history
  entirely when it has not changed since the last time it was taken, which is most syncs.
  What arrives is the same as before.

- **The device list names what each device syncs in your language.** Every row's second
  line listed the data types by their internal names, always in English, so a Hungarian or
  Chinese page read "bookmarks, sessions" in the middle of its own sentence. It now uses
  the same words as the toggles that turn those types on, and the list is punctuated the
  way the language punctuates a list. The confirmation that appears when you press Forget
  names them the same way.

- **A new device on a Chromium-based browser is named after the engine, not after Chrome.**
  Every Chromium-based browser carries Chrome's name in what it tells websites, so a fresh
  install on Helium, Vivaldi or ungoogled-chromium was called "Linux · Chrome". It is now
  "Linux · Chromium". Brave and Edge are still recognized by name, and a name you already
  have, or typed yourself, stays as it is.

- **Simplified Chinese reads properly in five more places.** "Never" in Settings was a
  word that means nothing (用不, now 从未), the device ID label had a typo (设备iD), the
  idle status said "finished" (完成) where it means "ready" (就绪), the warning about
  encryption without a passphrase was a broken sentence about a "plaintext password", and
  the passphrase fields in Settings said "password" (密码) where setup says "passphrase"
  (密码短语).

- **A WebDAV address on plain http:// says why it is refused (#83).** Konode connects to a
  WebDAV server only over https://, or over http:// to a server on the same computer,
  because WebDAV sends your username and password with every request and http:// sends
  them readable to anyone on the way. That has not changed. What changed is the message:
  Save, Test connection and the setup wizard used to say the permission to reach the
  server was not granted, which looked like a problem with your server account. They now
  say that http:// is not allowed and what to use instead, and the note under the address
  no longer reads as if http:// would work with a risk. The setup wizard says it right under
  the address as you type it and holds Continue, instead of at Finish, two steps later.

- **The Test connection button is translated.** On the Storage card in Settings its label
  was English on every page, in the middle of fields and messages that were in your
  language. It now reads in the language the rest of the page reads in.

- **Hungarian: the heading over the other device's bookmarks said "only here".** In the list
  of what a conflict is about, the heading over the bookmarks that only the OTHER device has
  read "Csak itt", only here, while the heading right below it said "only on this device".
  It now names the other device the way every other language does.

## [1.5.1] - 2026-11-02

### Fixed

- **A folder renamed while a sync was running never reached your other devices.** Konode
  syncs about once a minute and a sync takes a few seconds, so a rename made in that window
  was dropped. The folder kept its new name here, but nothing told your other devices it had
  one: they went on matching it by the old name, so what you had in it arrived into a second
  folder under the new name, beside the one they already had — and the pair then came back to
  this device on the next sync. Renaming the folder again at a quieter moment was the only
  way through, and a folder already doubled up this way still has to be tidied up by hand.

  The window was there to keep Konode from mistaking its own work for yours, which is what
  the sync loop fixed in 1.5.0 came down to. It now tells the two apart by what the change
  was rather than by when it arrived, so a rename Konode applies during a sync is still
  ignored while yours is recorded, whichever moment you make it. Renaming a bookmark was
  dropped the same way, and is not any more.

- **A bookmark renamed inside an excluded folder stayed renamed only here.** Konode records
  nothing that happens inside a folder you keep out of the sync, which is the point of it —
  but taking the folder back out of the exclusion never caught up on what you had changed
  meanwhile. The new name sat there on this device, nothing told your other devices it had
  one, and renaming it a second time was the only way through. Unticking the box now
  publishes what comes back as it stands here — the bookmarks in the folder, and the
  folder's own name. A device that renamed the same bookmark more recently loses to that,
  which is the way round it should be: unticking the box is you asking for this device's
  copy to be the shared one again.

  Renaming the folder itself works because the exclusion remembers what it was called when
  you ticked it, which is still the name your other devices are using. Two things do not
  come back, and nothing remembers them: a folder renamed *inside* the excluded one keeps
  its old name elsewhere, and a bookmark moved to a different folder while excluded does
  not take its new place with it.

## [1.5.0] - 2026-11-01

### Added

- **Copy the Activity log for a bug report.** Settings → Activity has a **Copy log** button
  that puts the whole log on the clipboard as plain text, oldest first, with the Konode
  version and your browser at the top, ready to paste into an issue. Until now that meant
  selecting up to 200 rows by hand. The copy is word for word, so it includes the address of
  your storage server and of any pages Konode couldn't sync, and the button says so: read it
  before you post it anywhere public.
- **Rate Konode from Settings.** Settings → Advanced → Feedback has a row that opens Konode's
  page in the store you installed it from, the Chrome Web Store or Firefox Add-ons.
- **Konode asks for a rating once, and only once it has earned it.** After two weeks and
  200 syncs that went through cleanly with another device in your storage, the popup shows
  a small card at the bottom. Never during setup and never next to an error, a conflict or a
  held-back deletion. Rate it or say no thanks, and either way it is gone for good; rating
  from the Settings row counts too. Nothing about it leaves your device.
- **Keep bookmarks out of sync (#54).** An extension that keeps a big bookmark folder of its
  own had Konode syncing every entry in it, and the browser froze until it was done. Under
  Bookmarks, in setup and in Settings → Data Types, **Exclude bookmarks from sync** opens
  your bookmark tree with a box in front of every folder and bookmark. Whatever you tick
  stays on this device untouched: it is never uploaded, nothing your other devices do
  changes it, and changes inside it no longer start a sync. A ticked folder stays excluded
  when you rename it, and so does whatever the extension adds to it later. Excluding deletes
  nothing, so copies your other devices already have stay there. Moving a bookmark into an
  excluded folder takes it off your other devices, as deleting it would, and moving it back
  out brings it back to them, even one you saved a moment ago.
- **Open tabs keep their tab groups (#11).** A session now carries which of its tabs share a
  group, and Restore puts them back together. Allow group names and colours when Konode
  asks for open tabs, or later in Settings → Data Types, and those come back too; without
  that, the groups come back unnamed and your browser picks the colours. Chrome, Edge,
  Brave and the other Chromium browsers have groups, and so does Firefox from version 138
  (names and colours from 139). Where a browser has none, a session restores as before.
  Pinned tabs stay pinned and are never grouped, and a group's collapsed state is not
  synced: a restore shows you everything it brought back. Restoring a session you have
  restored before opens only the tabs you do not already have, and a new one joins the
  group already on your screen rather than starting a second one beside it; a tab you have
  since dragged out of a group is left where you put it.

### Changed

- **Settings fits a phone better.** A row whose button cannot fit beside its text now puts
  the button underneath, instead of squeezing the text into a narrow column: in Hungarian,
  Copy log's explanation ran to fourteen lines at phone width. Switches stay beside their
  labels.
- **Nutstore comes first when Konode is in Simplified Chinese.** The storage picker in setup
  and in Settings led with Google Drive for everyone, and from mainland China Drive answers
  only through a VPN that every sync would need open. In Simplified Chinese the first card
  is now Nutstore / 坚果云, which works there without one. Every other language, Traditional
  Chinese included, keeps the order it had.

### Fixed

- **Renaming a bookmark folder and then renaming it back could leave Konode syncing in a
  loop.** The folder's name flipped between the two every few seconds, on every device at
  once, and the Activity log filled with the same line — one report had sixty-nine of them
  in nine minutes. A rename travels to your other devices as an instruction filed under the
  name the folder had before it, so renaming `Nextend` to `Nextendweb` and back left two of
  them, neither cancelling the other. Replaying the pair renamed the folder twice and landed
  exactly where it started, and because each rewrite counted as a change, the next sync began
  at once.

  What kept it going was that the rename a sync itself applies was recorded as one you had
  just made, freshly timestamped. Published, that outranked every other device's copy of the
  same rename, so none of them could ever settle whose was newer: each re-stamped what the
  other had just applied. A rename is now read from the folder as it stands rather than from
  the notification that it changed, so a change Konode makes is no longer mistaken for one of
  yours. Renaming the folder to a third name was the way out before, and still works; a
  folder already in that state otherwise settles by itself once every device syncing it has
  updated, since one left on an older version goes on re-stamping for the rest.

  With **Prefer Remote** chosen under Conflict resolution, an instruction that had already
  been carried out could be carried out again on every sync for the same reason. It is not
  any more.

- **On Edge, everything arriving from your other devices landed in "Other favorites".**
  Konode worked out which root an arriving bookmark belonged in — the bar, other, mobile —
  from the number the browser gives that folder, which on Chromium has been 1, 2 and 3 for
  as long as there has been a bookmarks API. Edge 142 renumbered every bookmark on the
  profile, once and permanently, so the Favorites bar stopped being 1. With nothing left to
  recognise, Konode fell back to the one root it knows is always writable, and your bar,
  your folders and your mobile bookmarks all came down into "Other favorites" together.
  Syncing between other browsers was unaffected, which is why it looked like Edge was
  simply unsupported.
  Konode now asks the browser what each folder *is* rather than inferring it from a number,
  which is renumbering-proof and the same answer on Chrome, Edge, Brave and Opera. Each
  device also publishes that answer alongside its roots, so your other devices never have
  to guess from ids that only ever meant anything on the machine that wrote them, and an
  Edge whose titles are in your own language maps correctly too. Bookmarks already sitting
  in "Other favorites" are not moved back for you — Konode has no record of where they came
  from — but nothing new will be put there.
  Two things found alongside it are fixed as well. A "Managed bookmarks" root, the one your
  employer's policy fills, is never written to any more: it rejects every write, so anything
  routed there was quietly lost, and a peer's managed bookmarks now arrive in the ordinary
  "Other bookmarks" instead. And on a Chrome signed in to a Google account, which keeps a
  second set of roots for the account alongside the local ones, arriving bookmarks now
  consistently go to the account's bar instead of whichever of the two the browser happened
  to list first — the same tearing-in-half that Orion used to cause.

- **Setup can finish on Firefox for Android.** Firefox for Android has no history, but
  Konode offered History as a switch there, in setup and in Settings. Switched on, it made
  setup ask for a permission that Firefox for Android does not have, so **Finish & Sync**
  sent you to Firefox's extension settings again and again, where there was nothing to
  switch on. History now reads as not available there, as Bookmarks already did, and open
  tabs and the extension list set up as they should.
- **Prefer Remote keeps your bookmarks in order when a folder moves in front of them.** On a
  device set to Prefer Remote, dragging a folder in front of loose bookmarks on another
  device sent those bookmarks to the end of the bar here, behind the folder. The folder now
  takes its new place first, and the bookmarks around it stay where they were. The Activity
  line no longer counts them as moved either.
- **The Google Drive card says up front when this browser cannot sign in to Google.** On
  Firefox for Android, which has no way to, the card looked like any other until you picked
  it, and in Settings the explanation was in English only. In setup and in Settings the card
  is now dimmed and gives the reason in your language.
- **Setup tidies up after itself.** An error from the last step stayed on screen after you
  went Back from it. The final screen named WebDAV for Koofr, Nutstore and the other cards
  built on it, instead of the card you picked, and a line in its checklist that ran onto a
  second line was centred while the others were not. On Firefox for Android the Bookmarks
  row's icon was squeezed to a dot beside its explanation.
- **The storage cards speak your language all the way through.** In Settings the badge on
  your storage card read "active" and the Google Drive card's button "Disconnect" in every
  language, and the catch-all card was "WebDAV (other)" in setup too. They now follow the
  language Konode is in, and so does the name a screen reader gives each card in Settings.
- **Folders that share a name stay separate (#51).** Konode tells folders apart by their
  name, so several folders of one name side by side, unnamed ones most often, were merged
  into the first of them on your other devices, with all their bookmarks in it. The same
  happened when you brought bookmarks back from a restore point. Such folders now stay
  separate and in their order: each one is matched by the bookmarks it holds, and a new
  bookmark goes into the folder that holds the bookmarks around it. A folder that was
  already merged stays that way until you split it up again on that device; the bookmarks
  you move out of it go to the right folder on your other devices too.
- **Renaming or reordering one of several folders that share a name reaches the right folder
  (#51).** A folder rename travels as "the folder called X here is now called Y", and your
  other devices gave the new name to the first folder called X, which with several of them
  was not always the one you renamed. Moving such a folder among its neighbours went wrong
  the same way, and renaming an unnamed folder never reached your other devices at all. Now
  a folder that shares its name with a neighbour sends one of its bookmarks along, and your
  other devices rename or move the folder that holds it. Both devices need this version; with
  an older one on either side, it works as it did before.
- **A Nextcloud server set up on the WebDAV card stays on the WebDAV card (#51).** Settings
  marked the Nextcloud / ownCloud card as active for any address with `/remote.php/dav/` in
  it. That card rebuilds the address from the username, so changing the username or the
  server there could quietly break a setup that only the WebDAV card can hold: a Nextcloud
  app password created while signed in with an email address needs the email as the
  username, while the address keeps the plain account name. Now the Nextcloud card counts as
  active only when the address is exactly the one it would build itself.
- **Restoring a session no longer opens tabs you already have open.** Every restore opened
  the whole session again, so restoring another device's 10 tabs, letting it open an 11th
  and restoring once more left you with 21. A restore now opens only the tabs that aren't
  open in this browser yet, and the popup says how many of a session's tabs are already open
  here. When all of them are, the button reads **All open** instead of opening them again,
  in Firefox too while the tabs a restore just opened are still loading.
- **A deletion that arrives in pieces no longer slips past the bulk-delete limit.** The
  limit on how much of your bookmarks another device may delete judged each sync on its own,
  so a large deletion that reached this device a piece at a time went through piece by
  piece, every one of them under the limit, and could empty the tree just the same. Konode
  now adds up what other devices removed here over the last 24 hours and holds back the
  piece that takes the total over, with a restore point saved first and the usual choice in
  Settings → Activity, where the card now says how many went before it. Approve it and the
  rest of a cleanup you meant goes through without asking again.
  The limit also counts bookmarks now, not copies of them. A pile of duplicates, such as the
  New Tab copies Norton Neo made before 1.4.0, made your tree look many times its size, so a
  deletion of most of your real bookmarks could stay under the limit. And a bookmark you hold in
  several copies counts once when another device deletes it, instead of asking you to approve
  "50 bookmarks" that were one. Only the device receiving the deletion needs this version.
- **A warning that lasts no longer fills the Activity log.** Most warnings describe
  something Konode checks again on every sync, such as a permission you took away, a device
  on a different passphrase, or a file that will not download, and each one wrote a new line
  every sync for as long as it lasted. A passphrase mismatch wrote one per device per data
  type, so three devices filled the whole log in about a quarter of an hour and pushed out
  the entries that explained what had gone wrong. A warning that keeps coming back is now one
  entry that says how many times it happened (×120) and when it last did, under the time it
  began. Anything else happening in between, such as a merge or a restore, starts a new entry,
  so the log still reads in the order things happened. A device whose setup is not finished
  yet also no longer starts its log with a warning that it has no storage, written every
  minute until setup was done.
- **Deleting many bookmarks at once is one line in the Activity log.** The browser reports
  every deleted bookmark separately, and Konode wrote a line for each, so selecting 25
  bookmarks and pressing Delete left 25 identical lines, and a large cleanup pushed everything
  else out of the log. It now waits until the deletions stop and writes one line with the
  total. The deletions themselves are recorded straight away, as before.
- **A Google Drive sign-in that fails no longer tells you something untrue.** When the
  sign-in window closed before the sign-in came back, Konode said "Sign-in cancelled", even
  to people who had approved it: a Google error page, or a browser that never hands the
  result back, ends the same way as closing the window yourself. It now says the window
  closed before the sign-in came back, and says you cancelled only when Google itself reports
  that you did. Other failures no longer suggest a redirect address that "may not be
  registered", which stopped being a likely cause in September. Every message now names
  GitHub and WebDAV, which need no Google sign-in, and Settings → Activity records which way
  the sign-in ended, with the address the browser was asked to return to.
- **Setup no longer forgets your answers when the page reloads.** Reload the setup page, or
  let a phone put it to sleep while you sign in to Google, and it used to come back at the
  start with everything you had entered gone, a GitHub token GitHub will not show you twice
  included. It now comes back to the step you were on, with your storage choice, its
  address and sign-in, the data types and the device name as you left them, for up to a
  day. A Google Drive sign-in that finished before the reload is recognised instead of asked
  for again. The encryption step is the exception: your passphrase is never written down,
  so that step asks again. What setup kept is removed as soon as setup completes, and after
  a day if you never finish.
- **Clicking the conflict notification opens Konode.** The notification says "Open Konode to
  resolve it", and clicking it did nothing. It now brings your browser window to the front
  and opens Konode's popup there, where conflicts are answered. Where the browser does not
  let an extension open its popup, the same screen opens in a small window of its own, or in
  a tab on a phone.
- **Manual conflict resolution asks only when your bookmarks really differ.** With
  **Settings → Device → Conflict resolution** on **Manual**, Konode asked which bookmarks
  to keep on the first sync between any two devices, and asked again whenever the other
  device changed anything at all, because it compared the files rather than the bookmarks
  in them. Each browser gives a bookmark its own ID and the date it arrived, so two devices
  never had identical files even with identical bookmarks. It now compares the bookmarks
  themselves: the folder each is in, its address and its title. Two devices that hold the
  same bookmarks are not asked about, and once you answer, the question stays answered
  until the other device's bookmarks change. Cards already waiting for devices that turn
  out to agree go away on the next sync. The order of bookmarks within a folder is not
  counted, since Konode does not carry it reliably between browsers.
- **Settings gives one piece of advice, not two, when it cannot list your devices.** With
  Konode's permission to reach your storage taken away, the device list and the restore
  points said to open Storage and press Save, and then added "Check the connection in
  Storage and reopen this tab" as well. That second line now appears only when the error
  gives no advice of its own. In Simplified Chinese the restore-point message also said you
  had no devices, and the device list left "Storage" untranslated. Both are corrected.
- **An encryption warning appears once, not once per device.** A device without end-to-end
  encryption, joining a folder where several devices use it, finished setup with "Some of
  your devices are end-to-end encrypted..." printed once for each of them, the same sentence
  two or three times in a row. The popup and the setup screen now show each message once.
- **"Too many requests" now says what to do about it.** Some storage providers limit how
  many requests an account may make, Nutstore's free plan the best known, and when Konode
  went over, all it said was "HTTP 429". It now names the server, says it is turning Konode
  away for a while, and points you to **Sync interval** in **Settings → Device**, the one
  setting that keeps you under the limit. The same goes for **Test connection**, and when
  every data type hits the limit at once, it is said once rather than once per type.
- **A large session asks before it opens.** Restoring another device's session with more
  than 20 tabs used to open them all on the first click. The button now changes to "Open
  142 tabs", and only a second click opens them; Cancel leaves it. Smaller sessions still
  restore in one click.
- **Setup no longer looks frozen when the browser shows no permission prompt.** Vivaldi on
  Android neither showed the prompt for the permissions Konode asks for at the last step nor
  answered the request, so **Finish & Sync** did nothing at all. The button now says it is
  waiting for permission as soon as you press it, and if no answer comes within a few seconds,
  a note explains that some browsers show no prompt: allow Konode's permissions in the
  browser's extension settings and press the button again, or go back and turn off the data
  types that need them. A prompt that is on screen can still be answered as before.
- **Names in Hebrew, Arabic or Persian keep their punctuation where it belongs.** A device
  called "מחשב!" was laid out together with the left-to-right text around it, so the "!"
  that ends the name was drawn at its start. Device names, extension names and your GitHub
  name are now kept apart from the text around them, in the popup, Settings and setup, and
  the device name field lines up with what you type in it.

## [1.4.0] - 2026-09-29

### Added

- **Konode now speaks Italian, Russian and Traditional Chinese.** Every screen is translated,
  and Konode picks the language your browser is set to, as it already did for English,
  Hungarian, German, Spanish and Simplified Chinese. Traditional Chinese is its own
  translation, with the words used in Taiwan, rather than Simplified Chinese converted
  character by character, and a native speaker reviewed it.
- **Nutstore (坚果云) has a storage card.** The dominant hosted-WebDAV provider in mainland
  China, and the one that matters most there for a reason that has nothing to do with
  Nutstore: Google Drive cannot be reached from the mainland, so the backend Konode's setup
  leads with is unusable for that whole audience, and WebDAV against a domestic provider is
  the only route that works. Pick the card, sign in with your Nutstore email and a
  third-party app password, and there is nothing else to configure.
  One thing the card tells you that the others do not need to. Nutstore allows 600 WebDAV
  requests every 30 minutes on a free account, and a sync costs roughly one request per data
  type plus one per other device, so four devices at the default one-minute interval sit
  right on that ceiling. Raise **Sync interval** to 120 seconds or more once you have three
  devices and it stays well clear. A paid Nutstore account allows 1500 and does not need it.

### Fixed

- **A bookmark to a browser's own page no longer multiplies on Norton Neo.** Neo stores a
  `chrome://` address under its own `neo://` name, so a New Tab bookmark synced from Chrome
  arrived as `neo://newtab/`, Konode did not recognise it on the next sync, and added it
  again, about twice a minute, until the list held thousands. Konode now checks what the
  browser actually stored and treats the two addresses as one bookmark, and Settings →
  Activity says so when it happens. Your other devices go on seeing the `chrome://` address,
  so deleting New Tab on either side removes it from both. The copies already made stay
  until you delete them: keep one and delete the rest, because deleting every copy deletes
  New Tab on your other devices too, as it is the same bookmark. A bookmark a browser does
  not keep at all is no longer added again on every sync either. Only the browser that
  changes the address needs this version.
- **Firefox no longer takes the same history again on every sync.** Firefox stores the time
  of a visit in whole milliseconds, while Chrome, Brave, Helium and the other Chromium-based
  browsers report fractions of one. Konode rounded the time when it saved a visit but not when
  it checked whether a visit was new, so about half of the pages from a Chromium-based
  device always looked newer than Firefox's copy, and Firefox added the same visits again,
  every minute, since 1.0.2. Each visit now arrives once. Only Firefox needs this version.
- **A folder deleted on another device no longer stays behind, empty.** Deleting a folder
  together with its bookmarks removed the bookmarks everywhere and left the folder standing
  on every other device, for good. Approving a blocked deletion did the same, so saying yes
  to deleting 80 bookmarks left their ten folders behind with nothing in them. Konode now
  records the folder deletion too, and a device removes a folder the deletion emptied when
  the other device deleted that folder, or when you approved the deletion. A folder the other
  device only emptied and kept stays, and so does one you created here afterwards. Empty a
  folder first and delete it later, and it goes from your other devices too; an empty folder
  you made on one device is never removed because of another. For a
  deleted folder to follow, the device you delete it on needs this version; approving a
  blocked deletion clears the folders whatever version the other device runs.
- **Deleting a folder in Firefox sticks.** Firefox reports a deleted folder without what was
  inside it, so Konode recorded no deletion for the folder's bookmarks, and the next sync
  brought the folder straight back, contents and all, from any other device that still had
  it. Konode now takes the folder's contents from the last state it synced. Deleting
  bookmarks one at a time was never affected, and neither was deleting a folder in a
  Chromium-based browser such as Chrome, Brave or Helium.
- **Settings keeps up while it is open.** The Activity tab read everything once, so with
  Settings open a blocked deletion showed up in the popup and nowhere on the page, the restore
  point it saved was missing, and the device list went on quoting the old upload times until
  you reloaded. The log, the numbers and the blocked-deletion card now follow each sync as it
  happens, and the devices and restore points are read again when a sync finishes while you
  are looking at them, or as soon as you come back to the tab if one finished while it was
  hidden behind another window. Reloading Settings also keeps the tab you were on instead of
  going back to Storage.
- **A momentary Google Drive error no longer fails a whole sync.** Konode looks up its
  folder on Drive at the start of every sync, and that one request gave up on the first
  error, so a brief hiccup on Google's side cost a sync and put an error in Settings →
  Activity. It now tries again, as every other Drive request already did.
- **Restoring bookmarks from your browser's own backup is no longer undone.** Import an
  exported bookmarks file after deleting some of them, and the next sync deleted them again,
  without asking, for up to 90 days. The import keeps each bookmark's original date, so
  Konode took the restored bookmarks for older than the deletion. It now notes when a
  bookmark actually arrived on the device, and the restore reaches your other devices too
  instead of stopping on this one.
- **Restoring a restore point puts bookmarks back where they were.** The bookmarks it brought
  back were added at the end of their folder, so wherever something had survived they came
  back out of order: a folder that used to be last on the bookmarks bar ended up ahead of
  bookmarks that used to come before it. Each one now goes back right after the bookmark it
  used to follow.
- **The device list shows when each device really uploaded last.** Settings → Activity could
  say a device last uploaded days ago while it synced every minute, because the date came
  from its extension list, which is only uploaded when it changes. On Google Drive and WebDAV
  the date is now the newest upload across all of that device's files, and the list is
  ordered by it. A GitHub folder has no cheap way to tell, so it shows what it did before.
- **Several Spanish labels said something other than what they do.** A restore point whose
  bookmark count could not be read was labelled with the verb "mark", a snapshot was called
  an "imagen", and the bulk-delete limit read as a number of items when it is a share of
  your bookmarks. The Spanish text is corrected throughout.
- **Konode's own pages could fail to draw if your browser is not set to English.** They
  declared themselves English while showing your language, so Chrome treated them as pages
  worth translating, and anyone who has told it to always translate English got that done
  silently, with no prompt. Machine translation rewrites a page while Konode is still
  drawing it, and the setup wizard is where the two collided most often: clicking "Sign in
  with Google" left you looking at "Konode couldn't show this screen" instead. Your synced
  data and your storage were never part of this. Every Konode page now declares the
  language it is actually in, and asks the browser not to translate it.
- **Cancelling Google Drive sign-in signed you out of Drive.** Pressing the Google
  button in Settings and then closing the consent window left the device with no Drive
  session at all, while Settings went on showing the account as connected. Sign-in used
  to clear the stored session before it opened the window, so a cancel took the refresh
  token with it and every sync from then on asked you to sign in again. Your session now
  survives anything short of a sign-in that actually completes. And if Google hands back
  no refresh token on a repeat consent, the one already stored is kept, unless you signed
  in as a different account.
- **Settings could list extensions you already have as missing.** When Konode loses the
  permission it needs to read your extension list, taken away from your browser's own
  extensions screen for example, it has no way to tell what is installed on this device.
  Settings answered that by treating everything your other devices have as missing here,
  with Install buttons for extensions sitting right there in the toolbar. It now shows
  nothing at all while it cannot tell, the way the popup already did, and fills the list
  back in as soon as the permission returns, with no reload.
- **Every sync read your open tabs and your extension list twice.** Konode reads what it is
  about to publish once before merging your other devices in and once after. That is right
  for bookmarks and history, which merging changes, but open tabs and the extension list are
  not changed by merging, so the second read produced exactly the same thing at twice the
  cost. If it had anything to warn about, that warning also landed twice per sync in the
  Activity log, which filled the log with duplicates.
- **One missing permission made every sync stream look broken.** When a data type lost the
  permission it needs, the popup turned all four Active Streams red and their tooltips said
  the data was stale, including the streams that had just synced successfully in that same
  cycle. The colors now follow the data type the problem actually belongs to. A failure that
  is nobody's type in particular, such as a storage backend Konode cannot reach, still marks
  every stream, because then every one of them really has stopped.

## [1.3.2] - 2026-09-10

One fix, for the worst thing Konode has done to anyone's bookmarks. If you have been
seeing "an unusual deletion was blocked" come back every minute for bookmarks that are
still sitting there on every one of your devices, this is that. Nothing was ever lost:
the guard that refused the deletion did its job every single time. What it could not do
was stop being asked.

### Fixed

- **Your devices could end up demanding that each other delete bookmarks none of them had
  deleted.** When one device refused an unusual deletion, it filed the request away and
  then published it again under its own name on the next sync. The device that read it did
  the same. Within a few cycles every device was asking every other device to delete
  bookmarks that all of them still had, and each one refused, saved a restore point, and
  passed the request on. That is why the warning never cleared no matter what you set, why
  it named a different device each time, and why the counts kept changing: they were not
  one deletion but everyone's, added together and going round. Nothing you could do on one
  device ended it, including restoring from a restore point, because the request was no
  longer coming from anywhere in particular.

  A device now only ever asks for the deletions it made itself. It never asks you to delete
  a bookmark it is advertising to you in the same breath, which is what the old files were
  doing. And it ignores that request when another device makes it, so the warning should
  stop on the first sync after you update, even while your other devices are still on the
  old version. Update them too and they will stop making the request at all.

  If you had a device set to Prefer Local to keep this at bay, you can put it back to Last
  Write Wins.

## [1.3.1] - 2026-09-10

A release with nothing in it but fixes. If you use Firefox, the one to know about is that
Konode can be set up there again: since 1.2.1 it never asked Firefox for the permissions
it needed, and then told you that you had refused them. The other two were costing people
something quietly. A device asking to delete nearly all of your bookmarks was blocked with
no way to say yes, so the warning could not be cleared at any setting; and a device's open
tabs or extension list could get stuck on an old version while every sync went on
reporting success. Around those, a WebDAV server that refuses passwords now says so
instead of blaming yours, history sync stops getting slower with every device you add, and
several things that filled the Activity log with the same line a minute do not any more.

### Fixed

- **On Firefox, Konode never asked for the permissions it needed, and then blamed you for
  not granting them.** Pointing Konode at a WebDAV server, or turning on history, open tabs
  or the extension list, is something Firefox has to ask you to allow. From 1.2.1 onwards
  it never asked: no window appeared, and setup stopped on "Konode needs permission to
  reach your WebDAV server. Please allow them to continue" with nothing on screen to allow.
  The data type switches in Settings did the same thing, springing back with a message
  saying the permission had not been given. Firefox shows that window only if it is asked
  while your click is still being handled, and Konode had taken to checking something else
  first, which is enough to be too late. It asks first now. Chromium browsers allow a few
  seconds rather than the one moment, so nothing there ever showed this.
- **Conflict cards outlived the setting that made them.** With conflict resolution set to
  Manual, Konode asks which version to keep. Switch back to Last Write Wins without
  answering, and the questions stayed on screen: the next sync merged those devices
  itself, exactly as Last Write Wins is supposed to, while the popup went on offering a
  choice whose outcome had already been decided. Nothing ever cleared them, so the only
  way to be rid of the banner was to answer questions that no longer meant anything.
  Leaving Manual now clears them on the next sync, once the merge that replaces them has
  actually run, and the Activity log says why they went.
- **Conflicts are now one card per device, and the card says which device.** With
  resolution set to Manual, Konode asks about each device that disagrees with this one,
  separately for your bookmarks and for your history. Every one of those questions looked
  the same: the same sentence, the same two buttons, and nothing saying who was asking. Two
  other devices made four of them, three would have made six, and they were stacked above
  the part of the popup that scrolls, so answering them left almost no room to see anything
  else. Each device now gets one card that names it, with a row for bookmarks and a row for
  history inside it. The two keep their own buttons, because keeping your bookmarks while
  taking the other device's history is a real answer, and the list has a ceiling of its own
  now, so no number of devices can push the rest of the popup off the bottom.
- **The Restore button on a restore point was a size nothing else on the page used.**
  Konode gives every standalone button one height, taken from a single value, so that
  controls next to each other line up. The ordinary secondary button never got it and came
  out at whatever its text happened to measure, which was fine until it stood next to the
  delete button on a restore point, which does take it: sharing a row stretched the pair to
  a height nothing else in Settings had. Both now state their height, so the row matches
  every other button on the page.
- **Updates could sit downloaded for weeks without being installed.** Your browser holds an
  update back while an extension is running and installs it the next time it finds a quiet
  moment, which for anyone who rarely restarts their browser can be a long wait. Konode now
  takes the update as soon as it is offered, or the moment a sync in progress has finished,
  so a fix reaches you in about a minute rather than whenever you next close your browser.
  This one only helps from this version onwards, since it has to be the installed version
  that does the asking.
- **Giving a permission back left Settings still complaining about it.** Konode reads what
  it is allowed to do when the page opens, and never looked again. So after granting a
  permission from the browser's own extensions page, the rows went on saying it was missing:
  syncing had recovered, the storage was connected, and three rows still told you it had
  not. Switching between the tabs in Settings did not help, because they are one page.
  Reloading was the only way. It now notices a permission being granted or taken away while
  it is open, wherever that happens, and the rows follow.
- **Taking a permission back said so for some data types and not others.** Every optional
  permission can be withdrawn from the browser's own extensions page, and Konode tells you
  when one it needs has gone. History and the extension list did. Open tabs did not, and
  the difference was invisible from the outside: those two lose their whole API when the
  permission goes, while the tabs API stays and simply stops telling Konode any addresses.
  So the row looked healthy while nothing it produced was usable. Your other devices were
  never at risk, since a session with no tabs in it is never published over a good one, but
  nothing said why the tabs had stopped travelling. Now it says the same thing the other
  two say.
- **A withdrawn storage permission read as a network error.** The permission to reach your
  storage can be taken back the same way, and it is the one on that screen that stops
  everything at once. Konode reported it as "NetworkError when attempting to fetch
  resource", which names neither your server nor the reason, and reads like the storage is
  down. Your device list and your restore points said the same thing, and then told you to
  check a connection that was fine. All of them now say the permission is missing, name the
  server, and say where to grant it again, while still carrying the original message for
  anyone reporting a bug.
- **"Sync now" reported a sync it never ran.** Every data type can be switched off,
  including the last one. With nothing left to sync, Konode still went out to your storage,
  came back with nothing to report, and said "Synced", once a minute and again on every
  press of Sync now. It says Ready now, which is what a device with nothing turned on
  actually is, and Sync now tells you nothing is turned on rather than claiming to have
  synced it, and that message is now the way to the screen it names rather than a mention
  of it: clicking it opens Data Types. It also stops making that round trip, so a paused
  device no longer talks to your storage to do nothing.
- **A missing extension said it came "from Chrome" on devices that have no Chrome.** The
  line under a missing extension names the store you can install it from, and it named it
  by the browser's brand. Sitting a few rows under a list of devices called "Windows ·
  Firefox" and "Windows · Helium", that reads as a device rather than a store, and it named
  one you may well not own. It says Chrome Web Store and Firefox Add-ons now.
- **Switching to Google Drive in Settings left Konode with nowhere to sync.** The Storage
  tab records two things about your provider: which one is active, and the settings for
  reaching it. Picking one of the WebDAV cards wrote both, because the second comes along
  with the server address you type in. Google Drive has nothing to type, so only the first
  was written. The card said ACTIVE and showed you signed in, the sign-in really had
  worked, and every sync from then on did nothing and reported that no storage was set up.
  Both are written now, and a device already left in that state repairs itself the next
  time it starts, without going near the Storage tab again.
- **A conflict button gave no sign it had been pressed.** Answering a conflict is seconds
  of real work: keeping yours reads your whole bookmark tree, unlocks your passphrase if
  encryption is on, and uploads it; taking theirs unlocks and merges what they sent. For
  those two or three seconds nothing on screen changed, so the press looked like a miss and
  the natural thing to do was press again. The button you pressed now shows it is working,
  and the others hold still until it finishes.
- **Answering several conflicts at once could fail on "WebDAV PUT failed: 423".** With
  resolution set to Manual, two devices disagreeing about your bookmarks raises two
  questions, and answering both with Keep local uploaded the same file twice in a row.
  Some servers, Koofr among them, lock a file while a write to it is in flight and refuse
  the second one, so the answer came back as a WebDAV error and the question stayed on
  screen. The repeat was never doing anything, since the first upload had already put that
  exact version on your storage, so it no longer happens. And a locked file is now treated
  as what it is, something to come back to in a moment, rather than as a failure.
- **Buttons in Settings could spin forever, and one screen could lie.** Every action on
  the Activity tab talks to Konode's background worker, and if that conversation failed
  outright rather than answering with an error, nothing was said: the spinner kept
  turning and the click looked ignored. Worst of them was Clear log, which emptied the
  list on screen whether or not anything had been cleared, on the one screen where being
  told your history is gone is alarming. Settings itself could do the same thing on load,
  showing a spinner that never resolved. All of them now say what went wrong, and the
  load offers to try again.
- **A sync file with an unreadable date beat everything else.** A file from another device
  carries the moment it was written, and Konode compares those to decide which version of
  something is newer. A file whose date could not be read did not lose that comparison, it
  won it, every time; and it left the order Konode folds your other devices in unspecified,
  which is what makes every device agree on the same answer. A file nobody can date is now
  treated as the oldest thing there is.
- **History sync got slower the more devices you had.** Before storing a page from another
  device, Konode checks whether it already holds a newer visit for it, and answering that
  means reading your whole local history. It was reading it again for every other device,
  so three of them meant three full passes over your history every sync, once a minute.
  It reads it once per sync now and shares the answer. Nothing about what gets synced
  changes; on a large history with several devices, the work behind it drops by roughly
  the number of devices you have.
- **A damaged encrypted file said something nobody could act on.** A restore point or
  sync file that had been truncated or corrupted failed with a message about an internal
  decoding function rather than about your data. It now says the same thing a wrong
  passphrase does, because from where you are standing those are the same problem: this
  did not decrypt.
- **Restoring another device's tabs is bounded.** A session is a file on your storage,
  and Konode was willing to open however many tabs one claimed to hold. The count has
  always been shown before you click, and now it is also the most that can open: 200,
  which is well past any real window.
- **A blocked deletion you had no way to allow.** Konode refuses a sync that would remove
  more than 60% of your bookmarks at once, saves a restore point, and tells you about it.
  What it never did was give you a way to say yes. The advice was to raise **Max bulk
  delete from a peer**, but that setting stops at 95%, so a device asking to clear nearly
  all of its bookmarks stayed blocked at every position of the slider, and the warning
  never went away. **Settings → Activity** now shows what is being held back, which device
  asked for it, and how much of your tree it is, with a button that applies it. Saying yes
  covers the sync that follows it and nothing beyond that, so a deletion that turns up
  later is stopped and shown to you like any other, and the restore point is already saved
  before you are asked. Reported by @klausbreyer.
- **The activity log said bookmarks had been deleted when they had not.** A blocked
  deletion was logged as "Merged +0 / -48" directly above the warning explaining that
  those 48 had been refused. It was counting what the other device asked for rather than
  what was removed, which was nothing. It now reports what it actually applied.
- **A blocked deletion filled the activity log.** The guard re-checks the same deletion on
  every sync, so it wrote the same two lines every minute for as long as the situation
  lasted, pushing everything else out of a 200-entry log. The warning is now written once
  per incident, the same way restore points have been saved once per incident since 1.3.0.
- **A device's open tabs or extension list could get stuck on an old version.** The popup
  lists the tabs each of your other devices has open, and counts the extensions they have
  that this one doesn't. For one device, either of those could stop moving and stay
  stopped: every sync after it reported success, and nothing on that screen ever caught up.
  There were three separate ways to get there, and all three are fixed. Two devices whose
  data arrived in the same instant could overwrite each other's entry instead of both being
  kept. On Google Drive, a folder that had ended up holding two files for one device could
  read the older of them and keep it. And if you had set conflicts to be resolved by hand,
  no device's tabs or extensions were stored at all, because they were going through the
  same gate as bookmarks, where Konode stops and waits for you to choose. There is nothing
  to choose between two devices' open tabs. They are both yours, and both are listed. If an
  earlier version left you holding one of those questions, the first sync after this one
  clears it.
- **Turning the extension permission off emptied your extension list everywhere.** Reading
  the list needs a permission you can withdraw at any time, from your browser's own
  extensions page. Konode treated withdrawing it as a failure, and reported a failed sync
  for as long as it stayed off. It now stops publishing the list and leaves what your other
  devices already have exactly where it is.
- **The popup's numbers stood still while you watched a sync finish.** Leaving the popup
  open across a sync left the list of other devices' tabs, and the count of extensions
  missing here, showing what they held before it ran. They keep up with the sync now.
- **"Sync on change" promised more than it does.** The setting said bookmarks and tabs go
  out the moment they change. Bookmarks do. Open tabs travel on the regular interval, the
  same as your history and extension list, and Auto sync now says which things those are.
- **A storage folder Konode couldn't read said nothing about it.** Once per sync Konode
  checks that its own files are still in the folder, which is how a device notices it was
  forgotten from somewhere else. If the folder couldn't be listed, the check gave up in
  silence and the Activity log showed an ordinary, healthy sync. It now reports that it
  couldn't tell.
- **"Check your username and password", when the password was never the problem.** Some
  servers don't accept a username and password over WebDAV at all. ownCloud Infinite Scale
  is the one that came up: it arrives with HTTP Basic switched off and authenticates through
  OpenID Connect instead, so it refuses every login Konode is able to make, however correct
  that login is. Konode read the refusal as a bad password and said exactly that, and the
  person who reported it spent their time on the one thing that was fine. A server refusing
  this way also states what it would accept, and Konode now reads that: it says the server
  won't take a password here, names what it asked for instead, and mentions that an app
  token goes in the same field. On a first sync it was worse, because setup saves and syncs
  rather than testing the connection, so the same refusal surfaced as a complaint about the
  sync folder and whether your account may write to it. That path now reports the
  authentication problem it actually hit, and stops asking the server twice to find out.

## [1.3.0] - 2026-08-17

Konode speaks your language on every screen it has. Settings was the last one still in
English whatever the rest of Konode was reading in, and it now comes from the same
translation files as everything else. Alongside that, three fixes for browsers built on
WebKit, where a first install could leave you with no way into setup at all, and a device
you thought you had forgotten no longer haunts your other machines.

### Added

- **Settings speaks your language too.** The popup and the setup wizard already followed
  the language your browser is set to, but Settings stayed in English whatever the rest of
  Konode was reading in, which made it the one screen you had to switch languages for.
  Every tab, label and explanation on it now comes from the same translation files as
  everything else.
- **A way back into setup, from the popup.** Konode opens the setup wizard once, in a tab,
  the moment it installs. If you closed that tab, or were looking elsewhere when it
  appeared, or are on a browser where it never opened at all, there was nothing telling you
  what to do next, and setup had to be found by opening Settings and knowing what to look
  for. The popup now offers to finish setting up until a storage provider has been chosen.
- **Konode speaks Spanish and Chinese.** Both are complete, all 308 strings, translated by
  native speakers who volunteered for it. That brings the languages Konode ships finished
  to five: English, Hungarian, German, Spanish and Chinese (Simplified). There is nothing
  to choose in Settings, because Konode follows the language your browser is already set
  to.
- **Anyone can translate Konode, without touching the code.** Translations are edited on
  [Hosted Weblate](https://hosted.weblate.org/projects/konode/): no git, no pull request,
  and nothing to install. A language reaches a release once it is complete, because a
  screen that is half translated reads worse than an English one, and working out which
  half you were given is not something anyone should have to do.

### Fixed

- **A device you forgot went on haunting your other machines.** Forgetting a device deletes
  its files from your storage, and the machine you did it on stopped listing it straight
  away. Every other device carried on exactly as before: the forgotten machine's tabs were
  still offered for you to restore, and its extensions still counted toward what is
  "missing on this device", with nothing left in your storage to justify either. Each device
  now checks what it remembers about the others against what your storage actually holds,
  and drops whatever is no longer there. Not at the same moment, though: your other devices
  notice on their next sync, not the instant you click Forget. A device whose file simply
  couldn't be read that time is left alone, because "I couldn't reach it" and "it's gone"
  are not the same thing, and only one of them is a reason to forget a machine you still
  use.
- **On Orion, your bookmarks were being split between two places.** Orion keeps both a
  "Bookmarks Bar" and a "Favorites", and Konode recognised both of them as the bookmarks
  bar. Which one an arriving bookmark went into came down to the order Orion happened to
  list them in, so the same folder could end up existing in both, with its contents
  divided. On a real 80-bookmark tree it arrived as 32 in one and 48 in the other. Nothing
  was ever lost, but the tree was torn in half. Arriving bookmarks now go to the real
  bookmarks bar, consistently. A related case is fixed with it: Konode no longer treats
  Chrome's "Mobile bookmarks" and Orion's "Favorites" as the same place, which it did
  because the two browsers happen to number them alike.
- **Restoring a session on Orion brought back a single tab.** Orion allows one tab or
  window to open per click, and Konode spent that one allowance checking whether it was
  allowed to open more, leaving nothing to open the rest with. A 10-tab session arrived as
  1 tab, silently, with nothing in the log to explain it. Konode now settles the question
  before it opens anything, so the whole session arrives in one window. On a browser it
  hasn't met before, the first restore may still fall short, and it now says so and gets
  it right from then on. Chrome, Brave and Firefox are unaffected and keep restoring into
  the window you are already in, pinned tabs still pinned.

- **An unfinished translation no longer fails the build.** The check that stops a
  translation from losing a `$COUNT$`, and taking the number out of the sentence with it,
  treated a string nobody had translated yet as a loss. Every language still in progress
  therefore broke the build, and the real problems were buried: of 22 reported on the
  first contribution from Weblate, 21 were simply work not done yet. The same check also
  objected to one placeholder used twice in a sentence, which Chinese needs and which the
  browser substitutes correctly both times. It now reports only what it was written to
  catch, a placeholder that went missing or one that was never in English.

### Where you can get it

1.3.0 went to both stores at once, and each reviews on its own schedule.
**[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/konode/) is serving it
already**, so Firefox and Waterfox update themselves with nothing for you to do. The Chrome
Web Store listing serves 1.2.1 until its own review is done, and Chrome updates itself
after that. If you would rather not wait, both zips are on the
[v1.3.0 release](https://github.com/konabe-studio/konode/releases/tag/v1.3.0) page. Note
that the release zips are built without Konode's own Google OAuth client, so Google Drive
sign-in in those needs an OAuth client of your own. GitHub and WebDAV work with no extra
setup.

## [1.2.1] - 2026-08-07

### Changed

- **The store listing is easier to find.** The Web Store takes its title from the
  extension's name, and ours was the bare word "Konode", which matches nothing anyone
  types. It is now "Konode | Private Bookmark & Tab Sync": the name first, then what it
  actually does. The title goes through the translation files, so it appears in your own
  language wherever Konode has been translated.

### Fixed

- **A crash no longer leaves you with a blank page.** If any screen fails to draw, you now
  get a short explanation, the error text to quote in a report, and a reload button,
  instead of an empty window with nothing to go on. Your synced data was never involved in
  those failures, and the new screen says so, because that is the first thing anyone wants
  to know.
- **The "missing on this device" list could quietly hide extensions you really don't have.**
  Matching a neighbour's extension against your own used the developer's homepage address
  as one of its signals, and a large share of extensions point that at their source
  repository. So a single extension of yours homepaged on github.com marked every
  extension sharing that host as already installed. On a real list of ten genuinely absent
  extensions, six vanished this way.
- **The same list dropped anything the browser doesn't call an extension.** Chrome reports
  apps under their own type names, and the list only ever showed the exact word
  "extension", so those entries were synced all the way across and then discarded at the
  last step, with nothing to distinguish them from something never published.
- **The provider logos in the setup wizard were squashed narrower than they should be.**
- **The Settings page could open blank.** On a fresh 1.2.0 install, opening Settings showed
  nothing at all, with `management.getAll is not a function` in the console. 1.2.0 made the
  extension-list permission optional so the install prompt stays small, and Konode then
  asked the browser for your extension list before that permission existed. Chrome answers
  that with an error thrown on the spot rather than a failed promise, which took the whole
  page down with it. Konode now checks that the call is really available before making it.
  Settings opens normally whether or not extension sync is switched on.
- **A data type could stay switched on after losing its permission, and sync nothing.**
  History and the extension list need a permission you grant separately, and browsers let
  you take it back from their own extension settings without telling the extension. When
  that happened, the type still looked enabled, synced nothing, and left an unreadable
  error in the log once a cycle. Konode now says which permission is missing and how to
  restore it, both in Settings and in the sync status, and the rest of your data keeps
  syncing meanwhile.
- **One unsupported browser feature no longer takes the rest of Konode with it.** Konode
  attaches its background listeners the moment it starts, one after another, so a browser
  that didn't implement one of them stopped the whole sequence there. Everything after it
  was never set up, on a Konode that had started and looked fine. Each one is now attached
  on its own, and a browser missing a feature loses only what depends on it. Conflict
  notifications work the same way: a browser that can't show one still records the conflict
  and still lets you resolve it in Konode.

### Fixed: Firefox for Android

All four of these come from one detailed field report, and they share one cause: Konode
assumed that a permission its manifest asks for is a feature the browser actually has.
On Firefox for Android that isn't true, and every symptom below is what happens when the
two disagree. Konode now checks what the browser can really do, and says so plainly where
it can't.

- **Setup blamed your WebDAV server for a permission it was never asked about.** Firefox
  for Android doesn't implement runtime permission prompts, so the request came back
  refused with no prompt ever shown, and the wizard reported that as "Konode needs
  permission to reach your WebDAV server". Konode now checks the permissions you already
  hold *before* asking, so a permission granted by hand in Firefox's add-on settings is
  simply accepted. If it still can't ask, it says so, and tells you where to grant it,
  instead of telling you that you refused.
- **The History toggle silently refused to move.** Turning a data type on asks for its
  optional permission first, and if that came back refused the switch just sprang back
  with no explanation anywhere. It now says why, on the row you clicked.
- **Bookmarks failed with a "getTree" error.** Firefox for Android provides no bookmarks
  API at all. Bookmarks and History are now shown as unavailable there, with the reason,
  and are skipped by the sync rather than failing it every cycle. Open tabs still sync,
  and nothing changes for your desktop devices.
- **The extension could load half-built.** Konode registers its bookmark-change listeners
  when the background script starts. On a browser with no bookmarks API that line threw
  and took the rest of the script down with it, leaving an extension that had started but
  wasn't finished, which looks like it's working.

### Where you can get it

1.2.1 is live on **[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/konode/)**,
so Firefox and Waterfox update to it on their own. On the Chrome Web Store it is in review,
and the listing serves 1.2.0 until that clears; Chrome updates itself once it does. If you
would rather not wait, the Chrome zip is on the
[v1.2.1 release](https://github.com/konabe-studio/konode/releases/tag/v1.2.1) page. Note
that the release zips are built without Konode's own Google OAuth client, so Google Drive
sign-in in those needs an OAuth client of your own. GitHub and WebDAV work with no extra
setup.

## [1.2.0] - 2026-08-04

A full code-review pass over the sync engine, the storage backends and the interface,
plus a Firefox build you can install. Almost all of the rest is correctness: several ways
your data could quietly fail to reach your other devices, and several places Konode
reported success it had never actually checked. The sync file format is unchanged, so
existing setups keep working, but every device re-uploads each of its files once on the
first sync after updating. See Upgrade notes.

### Added

- **A Firefox build, in the release.** Konode has been built for Firefox since 1.0.0, but
  this is the first release you can actually download it from. It syncs against the same
  folder as your Chromium browsers, with the same providers and the same files, so a
  Firefox install joins a group that is already running. Tested here across Firefox,
  Brave and Helium on one sync folder: each device names itself to the others, bookmarks
  and renames travel in both directions, and history arrives with its original dates,
  which is something only Firefox lets an extension do. It is on **[Firefox
  Add-ons](https://addons.mozilla.org/en-US/firefox/addon/konode/)**, so it installs and
  updates like any other add-on.

### Fixed: data not reaching your other devices

- **Changing where you sync synced nothing.** Konode skips an upload when the data hasn't
  changed, but it only compared the data, not where it was going. So after switching
  provider, or changing the GitHub repository, branch or folder, or pointing at a
  different WebDAV server, the new location stayed empty while the popup reported a clean
  sync. Only a later bookmark edit fixed it, which on a settled bookmark tree can be days.
- **The extension list could stop being uploaded altogether.** Your device identity was
  regenerated instead of being saved, and because the "already uploaded" record survived
  that, the new identity's files were never written for anything that doesn't change on
  its own. The installed-extension list is exactly that, which is why it was the one that
  went missing. The identity is now created once and written down.
- **"Manual" conflict resolution never published this device's data.** Manual is meant to
  ask you before pulling a change IN. It also stopped this device sending anything OUT, so
  as soon as another device existed, your changes reached nobody.
- **Renaming a bookmark or a folder never reached your other devices.** The rename was
  sent every time, and every device threw it away on arrival. There was no way to tell
  whose title was newer, so the safe thing was to change nothing. Renames now carry a
  timestamp and the newest one wins. Folders are renamed in place instead of a
  second folder appearing under the new name.
- **Deleted bookmarks came back.** Deleting several bookmarks at once fired several
  events, and they overwrote each other's record of the deletion, so only one was
  remembered and the rest returned from your other devices on the next sync.
- **Some bookmarks were silently never added.** When a device had fewer bookmarks in a
  folder than the device it was syncing from, the browser rejected the position Konode
  asked for and the bookmark was dropped without a word, on every sync, indefinitely.
- **Deleting all of your bookmarks never reached your other devices.** An empty tree was
  treated as "nothing to say", so the deletions never left the device.
- **A device that had been offline for a while could undo your deletions.** Its older copy
  was merged in before the newer deletion was known, and the freshly re-created bookmark
  then looked newer than the deletion, so it survived and spread to every device.
- **One data type failing stopped the rest.** Turning off Konode's optional history or
  extension permission in your browser made that part of the sync fail, which silently
  stopped your BOOKMARKS syncing too.
- **GitHub: setting up an empty repository could silently half-finish.** The first commit
  Konode writes to a new repository wasn't checked, so a token without write access failed
  there but was reported later as an unexplained upload error, once per data type, with
  nothing saying why. That commit also always went to `main`, so if you'd chosen any other
  branch, every upload afterwards failed against a branch that was never created.
- **WebDAV: "Connected" no longer appears when the sync folder couldn't be created.** The
  failure was only logged, so setup looked fine and every upload afterwards failed against
  a folder that wasn't there. Konode now checks whether the folder exists before deciding,
  which also stops it from giving up on servers that refuse the create call for a folder
  that's already present. If your server redirects the address you entered, it says so.
  That still works, but some servers drop the login across a redirect and then reject a
  correct password.
- **Google Drive: two devices set up at the same moment could end up in separate folders.**
  Both created a "Konode" folder and each kept its own, so they never saw each other.
  They now agree on one, and a device whose folder changes re-uploads into the new one.

### Fixed: privacy

- **Open tabs no longer sync local file paths or sign-in links.** Only `chrome://` pages
  were being excluded, so `file://` paths from your disk, Firefox `about:` pages, and
  sign-in pages still holding a token in their address were uploaded, and Konode refuses
  to reopen all of those anyway, so it was the most sensitive thing it handled, sent for
  no benefit. The same rule the history sync already used now applies here.
- **Restore points could have their index written back unencrypted.** A device that had
  turned end-to-end encryption off, but still had the passphrase saved, could read the
  shared restore-point index and write it back in the clear. It now leaves alone anything
  it shouldn't be reading, and never overwrites an index it couldn't read.
- **The activity log no longer records your WebDAV account name.** Every upload wrote the
  full server address, which on Nextcloud and ownCloud contains your username.

### Fixed: the interface telling you the truth

- **"No restore points yet" was shown when the list had simply failed to load.** On a
  recovery screen that is the worst possible thing to get wrong. It now tells you it
  couldn't read them, and says plainly that this does not mean you have none.
- **Save could do nothing, with no explanation.** Problems from saving were only ever
  displayed on the Storage Backend tab, including the passphrase problems, whose field
  lives on Advanced. All four tabs now show them.
- **"Test connection" now actually tests the connection.** Google Drive reported success
  from saved sign-in details without contacting Drive at all, so revoked access still
  said "Connected". GitHub never checked the branch, so a typo passed the test and then
  failed every upload, permanently and silently.
- **Sync now, Use remote and Restore no longer look like dead buttons.** When the
  background couldn't do what you asked, the reason was thrown away. It is now shown.
- **A waiting conflict is visible on the toolbar**, and the popup no longer reports
  "Synced" while one is still waiting for your decision.
- **The popup could stay stuck on "Syncing…"** with the button disabled, if a sync had
  been interrupted. It's told about the repair now.
- **The data-type icons no longer show green "synced"** before anything has ever synced,
  or right after a sync that failed. Those two states look different now.
- **Setting up GitHub: a rejected token now says so.** Continue simply stayed greyed out
  with nothing on screen. The token is also checked once you stop typing, rather than on
  every keystroke.
- **The activity log no longer shows deliberate skips as errors.** A warning and a failure
  were stored identically, so anything Konode chose not to sync appeared as a red error.
  One reported log had 176 of 188 entries flagged that way, nearly all of them harmless. It
  now distinguishes them, and the messages say what was skipped and why instead of leaving
  you to guess.
- **Restoring a session opens the tabs in the window you're in again**, and pinned tabs
  come back pinned. Since 1.0.2 a restore always opened a new window and lost the pinned
  state, as a workaround for one browser that refuses to open more than one tab at a time.
  Konode now checks whether the tabs actually opened rather than assuming, so that browser
  still gets all its tabs while everyone else gets the old behaviour back.
- **Settings now says that arriving history is stamped with the time it arrived.** On
  Chromium browsers a page from another device can only be recorded at the moment it
  reached you: the browser gives extensions no way to set the original date (Firefox
  does, and Konode uses it there). Nothing said so, which made a working sync look broken:
  you check yesterday on the other machine, find nothing, and reasonably conclude the
  history never came through.
- **A device that couldn't be read just disappeared from the sync.** If one device's file
  couldn't be downloaded (a permission problem on the server, a transient error), it was
  skipped without a word, and the sync still reported success with fewer devices than were
  really there. Konode now names the file, the error, and what it means for you.

### Fixed: other browsers

- **WebDAV passwords with accented or non-Latin characters.** A password containing `ő`,
  `ű`, Cyrillic, an emoji or `€` made every sync fail outright; one with `á`, `ö` or `ü`
  was sent in the wrong encoding, so a correct password was rejected as wrong, forever.
- **A Firefox "Bookmarks Menu" landed in Chrome's bookmarks bar** instead of Other
  bookmarks, because the fallback depended on the order a browser happens to list its
  bookmark roots.
- **Your device is no longer labelled with the wrong operating system.** A Windows 10
  machine was called Windows 11 (both send the same identifier, and they can't be told
  apart this way), an Android phone on a Chromium browser was called Linux, and an iPhone
  was called a Mac. The label names your device in Settings and names the other device
  whose tabs or extensions you're looking at, so it was wrong in the place it's most read.
- **Google sign-in failures no longer blame your browser.** Anything other than a cancel
  was reported as "Google Drive sign-in isn't available in this browser", including
  problems that had nothing to do with the browser.

### Fixed: history and extensions

- **Synced history was re-added on every single sync.** Browsers normalize a web address
  when they store it, and Konode compared the un-normalized one, so the same page was
  recorded as a new visit every cycle, inflating visit counts and your most-visited
  list. It also meant pages you only received from another device were published back out
  as your own visits.
- **History sync only carried pages your other device had never seen, so browsing the
  same sites on two machines synced nothing.** A page already in the receiving device's
  history was skipped outright, which meant a *new visit* was never transferred and the
  log read "Added 0 new history entries". If you and your other device visit a similar set
  of sites (the normal case), history sync did almost nothing. A visit newer than
  anything that device already holds now comes through.
- **History from your other devices was almost never saved on Chrome, Brave or any other
  Chromium browser.** Konode sent the original visit date along with each page, and those
  browsers reject the whole request when it is present rather than ignoring it. Since
  nearly every page carries a visit date, nearly every page from another device was turned
  away, and the reason was being discarded before anyone could see it. The date is now
  only sent to browsers that accept it, which is why pages arriving on Chromium are dated
  when they arrive.
- **The first sync is much faster, especially on Firefox.** Konode wrote incoming pages
  one at a time, waiting for each before starting the next, so a first sync of a few
  thousand pages meant a few thousand round trips end to end. They overlap now.
- **History could stop being published from a device entirely.** Konode remembers which
  pages arrived from another device so it doesn't send them back out as your own visits,
  but nothing ever left that list. Once a page had arrived from any device, this one
  stopped publishing it forever, even after you genuinely browsed there yourself. With
  three devices that had each already received most of the shared history, a full day of
  browsing familiar sites could export nothing at all. It looked exactly like history
  being filtered out. Konode now records *when* a page arrived, so your own later visit to
  it is published while the arrival itself still isn't.
- **Konode kept re-trying pages your browser had already refused, forever.** Nothing
  remembered a rejection, so every sync attempted them again and wrote a log line for each
  one. On one reported setup an idle sync still did a hundred pointless attempts a minute,
  and the activity log filled up so fast that anything useful was gone within two cycles.
  Rejections are now remembered for a week, long enough to stop the churn, short enough
  that a temporary problem still fixes itself.
- **Local files and browser-internal pages are no longer published from your history.**
  Only addresses containing a sign-in token were filtered, so `file://` paths from your
  disk and `chrome://` pages went to your storage. The tab sync already refused those for
  the same reason. They were also the pages other browsers reject, which is what kept the
  retrying going.
- **"Missing extensions" was effectively always empty.** Chrome uses the Web Store page as
  an extension's homepage when the extension doesn't provide one, so almost every
  extension looked like a match for almost every other. A store page is no longer treated
  as evidence.

### Changed

- **A device now notices when its own file has gone missing from your storage, and puts it
  back.** Konode skips an upload when nothing has changed since the last one, but it decided
  that from a record kept on the device itself, which knew nothing about the file being
  deleted at the other end. So if you tidied your sync folder by hand, or your provider lost
  a file, anything that does not change on its own was never uploaded again. The installed
  extension list is exactly that: it can sit unchanged for months. The device carried on
  syncing and silently stopped publishing. It only says so when it is actually putting the
  file back: there is one case where it cannot (a browser whose only open tab is Konode's
  own page has no session worth sending), and saying it anyway meant the same line once a
  minute in the log this release is trying to make readable.
- **You can see your devices, and forget the ones you no longer use.** Activity now lists
  every device with files in your sync folder, by name, with what it last uploaded and
  when. A device you have retired can be removed from there, which deletes its files from
  your storage. It removes no bookmarks from any browser: your other devices merged in
  whatever it contributed long ago, and all this stops is a machine that is gone from going
  on offering its old state forever. A device that is still running will upload itself again
  on its next sync, and the screen says so.
- **Devices carry their name to your other devices now**, and existing setups pick it up on
  the first sync after updating rather than showing every machine as unnamed. It used to travel only with your
  open tabs, so a device with Sessions turned off had no name anywhere but its own screen.
  Onboarding also lets you set the name during setup, which matters once you have two
  laptops the browser describes identically.
- **Statistics and Activity are one tab.** They answered the same question at different
  resolutions: how much has synced, and what happened. Encryption also moves to Storage,
  next to the provider it protects you from, instead of sitting in Advanced among the
  backups and developer options.
- **Settings has been reworked.** The panels now sit on one sheet rather than floating as
  separate cards, spacing and type follow a single scale, and the interface scales with
  your browser's font-size setting instead of ignoring it. Icons that only repeated the
  label next to them are gone. Long lists fade at the edge when there is more to scroll,
  and only then. Narrow windows and phones get a layout that fits, which matters because
  Konode does run on a phone today.
- **The activity log keeps what matters.** It used to fill with routine per-sync lines and
  turned over completely in about 17 minutes, so the "unusual deletion blocked" warning
  it points you to was usually gone before you looked. Warnings, errors and notable events
  (restore points, sign-ins, deletions recorded, recoveries) are kept; routine detail goes
  to the console only, where Debug mode already shows it.
- **A blocked mass deletion saves one restore point per incident, not one per sync.** It
  used to save one every cycle, which pushed all ten of your existing restore points out
  within about ten minutes, exactly when you'd want them.
- **The Git provider is listed as "GitHub".** It was labelled "GitHub / Gitea / GitLab",
  but only GitHub is supported; anyone following the label sent a self-hosted instance's
  token to GitHub and got a confusing "invalid token" back.
- **Firefox add-on id is now `konabe@proton.me`** (it was `konode@konode.org`, a domain
  that isn't ours). Nothing is published on Firefox Add-ons yet, so this is free to change
  now, but a Firefox test install has to be removed and re-added, and its Drive redirect
  URL changes with it.

- **Debug mode now fills the activity log, not just the console.** Verbose logging only
  ever reached the browser's developer console, so "turn on Debug mode and send us your
  activity log" couldn't produce anything. While the mode is on those lines are kept in
  Settings → Activity, where you can read and share them; turning it off stops that
  immediately.

### Upgrade notes

- **Nothing to do on Chrome.** Every device re-uploads each of its files once on the first
  sync after updating; after that it settles down. If a sync had previously got stuck,
  updating clears that too.
- **Your other devices may show "an unusual deletion was blocked"** if bookmarks you
  deleted a while ago never managed to propagate. That is the safety net doing its job.
  A restore point is saved, and nothing is lost.
- **"Test connection" may now report a problem it used to hide**. That's the fix, not a
  new fault.
- **Sensitive tab addresses that were already synced stay in the file's history** if you
  sync to GitHub, because every sync is a commit. Konode stops sending them, and
  overwrites the current file, but it can't rewrite your repository's past.
- **A Firefox test install must be removed and re-added** because of the add-on id change;
  it starts fresh, and its old files on your storage become unused.
- **Optional:** clearing the activity log (Settings → Activity) drops the old noisy
  entries, and with them the WebDAV addresses recorded before this release.

### Tooling

- The test suite went from 180 to 407 tests. Every fix was checked by putting the old
  behaviour back and confirming the new tests fail, including four places where the test
  doubles were hiding the bug and had to be made to behave like a real browser
  (bookmark position validation, alarm scheduling, history normalization and visit counts).
- `npm run build:firefox` now prints the Drive redirect URL derived from the add-on id, so
  the link between the two can't drift silently again.

## [1.1.0] - 2026-07-27

Bookmark restore points, a storage picker built around real providers, and two new
Settings tabs. Nothing about the sync format changed, so existing setups keep syncing
and map onto their new provider card without a re-sync.

### Added
- **Bookmark restore points**: timestamped copies of your bookmark tree, stored on
  your own backend. Create one by hand in Settings, Activity, or let Konode save one
  automatically when it refuses an unusual mass deletion from another device.
  Restoring adds back bookmarks missing here and never deletes anything; the newest
  10 are kept and you can delete any of them yourself. Encrypted like everything else
  when end-to-end encryption is on. The bookmark count for each restore point is held
  in a small index on your backend, encrypted with your passphrase, so every device
  shows it while the storage provider cannot read it.
- **A card per storage provider** in both Settings and first-run setup: Google Drive,
  Nextcloud/ownCloud, pCloud (EU or US), Koofr, Fastmail, GitHub/Gitea/GitLab, and
  WebDAV for anything else. Each has its real logo, inlined so nothing is fetched
  from another server. Nextcloud takes just your server host and keeps a
  subdirectory install intact; pCloud has a region switch. Picking a card no longer
  means digging through a dropdown inside a WebDAV row.
- **Activity tab**: the audit log moved out of the popup into a full-width tab,
  newest first, with an errors-only filter and Clear log. The popup keeps a link to
  it.
- **Statistics tab**: counts for this device, sync activity including how much data
  has moved, and how many other devices you are reaching. All computed locally.
- **Setup card** in Settings until a backend and a data type are configured, with
  buttons that jump to the right tab. Useful where the first-run tab never opens.
- **Feedback links** in Settings, Advanced: a GitHub issues link and a mailto.
  Both only do something when you click them. Konode still has no server, sends no
  telemetry, and pings nothing when you uninstall it.
- **Popup** shows your provider's actual name (for example "Koofr") instead of the
  underlying backend type, plus a banner when a mass deletion was blocked.

### Fixed
- **Data transferred always read 0** in the new Statistics tab: the counter was
  declared but never written. It now tallies every payload pulled and pushed.
- **Restore points were never cleaned up across devices**: retention walked a
  device-local list rather than the files actually on the backend, so two devices
  each holding fewer than ten between them pruned nothing and the folder grew
  without limit. "Newest 10 kept" is now true on every device.
- **Two restore points taken in the same millisecond** collided on their filename
  and the second silently replaced the first.
- **Button heights** across Settings were set by text metrics, so neighboring
  buttons rendered 2-3px apart (Save changes sat shorter than Test Connection).
  They now share one height.
- **Unknown Statistics values** showed a dash that read like a missing number; they
  now say "n/a", which is what an ungranted permission actually means.

### Changed
- **American English throughout**, and em and en dashes removed from everything a
  user or visitor reads, including the extension description shown in your browser's
  extensions page.
- The README now states plainly that Konode is built with AI assistance and
  human-reviewed.

## [1.0.2] - 2026-07-21

Cross-engine hardening from testing sync across Brave, Firefox, and Orion (WebKit).

### Fixed
- **Bare-origin bookmark duplication across engines**: Chromium/Firefox store a
  bare origin as `https://site/` (trailing slash) while WebKit stores `https://site`;
  the merge keyed on the raw string and re-added the peer's form every sync
  (unbounded; seen live as one bookmark multiplying). URL identity is now matched on
  a canonical key; distinct paths still stay distinct.
- **Session restore only opened the first tab on WebKit/Orion**: the per-tab
  `tabs.create` loop was cut short by the popup blocker. Restores now open all tabs
  in a single `windows.create`.
- **Orion "Favorites" bookmarks landed in the wrong root**: WebKit reuses Chrome's
  numeric root ids with different meaning (id 3 = Favorites, not mobile). A root
  titled "Favorites" now maps to the bookmarks bar.
- **History visit times & Firefox import**: the original visit time is preserved on
  Firefox (via `visitTime`, rounded to an integer since Chrome emits fractional ms);
  Chrome is unchanged (its API can't set visit times).
- **Auth tokens no longer synced in history**: history URLs carrying an OAuth/reset
  token (`…#access_token=…`, `?id_token=…`, etc.) are excluded from sync (they stay
  in the local browser history); a per-URL import failure is now a quiet host-only
  warning instead of an error logging the full URL.
- **Popup "No backend configured" flash**: the popup read settings via a message to
  a possibly-cold worker and painted its empty initial state first; it now reads
  storage directly and gates the banner on settings having loaded.

### Added
- **Cross-browser extension matching**: synced extensions are tagged with their
  source store; "installed here?" matches same-store by id and cross-store by name /
  homepage, and install links are host-pinned to the current browser's store (a Chrome
  Web Store id can't resolve on Firefox, so cross-store links go to a name search).

## [1.0.1] - 2026-07-20

First post-launch patch, from testing the published build on more browsers.

### Fixed
- **Google Drive sign-in on engines without `launchWebAuthFlow`**: on iOS WebKit
  browsers (e.g. Orion) the interactive sign-in either isn't implemented or throws an
  opaque native error (`undefined is not an object (evaluating 'parameters.length')`).
  The Drive option is now feature-gated (hidden behind a "not available in this
  browser; use GitHub or WebDAV" note when the API is absent), and any non-cancel
  sign-in failure surfaces that friendly message instead of the raw engine error.
  iOS / WebKit remains unsupported overall (onboarding also doesn't open there); this
  just keeps the Drive path from dead-ending. GitHub and WebDAV are unaffected.

## [1.0.0] - 2026-07-19

The build submitted to the Chrome Web Store for review (2026-07-19) and **published
2026-07-20** (item `mmlfiiimnpnjcjhhbldenpcmnibedkfa`): E2EE hardened end-to-end,
Firefox supported, the brand applied everywhere, store packaging + releases wired up,
and a round of pre-submission security hardening.

### Security / E2EE hardening
- **Stopped uploading the passphrase verifier**: `encrypt("konode-verify-v1")`
  on third-party storage was an offline brute-force oracle on the passphrase.
  A mismatch now surfaces via the payload's GCM decrypt failure (same loud
  `PassphraseError`); legacy peers' verifiers are still checked on download.
- **Passphrase strength floor**: a new manually-typed E2EE passphrase must be
  ≥12 characters (options + onboarding, with an honest "guessable offline"
  explanation); generated keys and already-saved passphrases are unaffected.
  PRIVACY.md and the README now document the offline-guessing threat model.
- **E2EE mixed-state self-healing**: encryption disagreements between devices
  no longer hard-abort or deadlock the group: the device uploads its own
  (correctly-encrypted) file first, mismatches are per-device warnings, an
  orphaned plaintext file is skipped silently instead of warning forever, and
  enabling/rotating E2EE forces a re-upload in the new form so a mixed group
  converges in one cycle.
- **No plaintext downgrade paths**: a device with E2EE off no longer decrypts
  encrypted peers (it gets an "enable E2EE here" nudge instead of silently
  re-publishing the group's data in plaintext), and a manual conflict-resolve
  can't import a plaintext packet into an encrypted device.
- **Passphrase UX**: double-entry confirm for new passphrases (options +
  onboarding), content-free saved-secret masking, reveal-on-demand eye,
  explicit confirmation before turning E2EE off.
- **Leaked OAuth client retired**: the Google OAuth client secret briefly
  committed to source now lives in a gitignored `.env` and is injected at build
  time (`VITE_GOOGLE_CLIENT_SECRET`); the exposed client was deleted in the
  Google Cloud Console and replaced with a fresh one.
- **Peer extension `storeUrl` rebuilt locally**: the popup/options opened a peer's
  synced `storeUrl` verbatim; with E2EE off, anyone with backend write access could
  forge it and point "Install" at a phishing page. It is now reconstructed from the
  extension id, pinning the host to the Web Store.
- **`management` is strictly read-only**: dropped the dead `SET_EXTENSION_ENABLED`
  handler (no UI ever sent it), so the code matches the read-only permission
  justification and PRIVACY.md.

### Added
- **Firefox support**: runtime APIs routed through `webextension-polyfill`,
  browser-agnostic bookmark-root resolution (Chrome `1/2/3` ⇄ Firefox
  `toolbar_____`/`menu________`/`unfiled_____` by kind), a Firefox manifest
  variant (`npm run build:firefox` → `dist-firefox/`, event-page background,
  gecko id `konode@konode.org`, `data_collection_permissions: none`), web-ext
  packaging + lint, and a per-browser OAuth redirect. Runtime-verified on
  Waterfox 140 (onboarding, Drive OAuth, sync, session restore, history).
- **Folder reorder sync**: a folder repositioned among its siblings propagates
  via a path-keyed move-log with **anchor-based** placement (lands next to the
  same neighbor on every device, not at a raw index that doesn't translate);
  cross-parent folder moves relocate their bookmarks and the emptied shell is
  pruned on the receiver.
- **Configurable mass-delete guard**: the bookmark bulk-delete safety cap is a
  setting (default 60%, 50-95% in Settings → Advanced) instead of a hard 50%,
  so a legitimate bulk cleanup propagates while a corrupt tombstone log still
  can't wipe a tree.
- **Per-device sessions & extensions everywhere**: the popup lists every peer
  device's session with per-device restore, and unions every peer's extension
  list.
- **Brand**: peer-mesh logo mark, reproducible icon generation, full UI
  re-skin (popup, options, onboarding) with system light/dark, self-hosted
  fonts, and the Proton-Pass-style top-tab settings layout.
- **Docs for launch**: marketing README with screenshot, GETTING_STARTED,
  TROUBLESHOOTING, PRIVACY.md (near-final), STORE_LISTING.md (CWS listing +
  OAuth consent copy), MPL-2.0 LICENSE, build-fingerprint verification script
  (`npm run checksum`).

### Fixed
- **Move-to-last-position convergence**: Chromium's same-parent move quirk
  (an index measured against the pre-removal array) made "move to the end"
  land one slot short forever; the corrective nudge now clamps to the child
  count so it actually reaches the last slot.
- **Cross-root move safety**: a peer root that can't be confidently mapped
  (e.g. an older build's foreign id) can no longer yank an existing bookmark
  into the default root.
- **Duplicate-URL deletion safety**: deleting one of several identical-URL
  bookmarks no longer tombstones (deletes) the URL on every peer.
- **Audit backlog cleared** (4-agent review, 2026-07-07): sticky manual
  conflict resolutions (no more re-notify loop), the sync-lock race, backend
  list errors no longer masquerade as "no peers", export works without the
  history permission, SecretField renders the generated key.
- **Onboarding permission request**: the WebDAV server origin and the optional
  data-type permissions are now requested in a single `permissions.request` call; a
  second call after an `await` could be rejected for lacking a user gesture,
  stranding WebDAV users who also enabled a data type.

### Tooling
- CI now **enforces** lint (`continue-on-error` removed), runs `npm ci` from
  the committed lockfile, and `eslint-plugin-react-hooks` is wired in
  (rules-of-hooks as an error, exhaustive-deps advisory).
- Single-source version (`scripts/sync-version.mjs` stamps the manifests from
  `package.json`).
- **Chrome Web Store packaging**: `npm run package:chrome` builds, then zips a
  staging copy of `dist/` with the manifest `key` removed (the CWS rejects `key` on
  a first upload) while `dist/` keeps it for unpacked-dev ID stability.
- **Release workflow**: pushing a `v*` tag builds and publishes a GitHub release
  with the packaged Chrome zip (source build, no client secret); v1.0.0 released.

## [0.1.0]

The first working build, hardened over a review + fix pass. Highlights:

### Added
- **End-to-end encryption (opt-in)**: AES-256-GCM + PBKDF2 (600k), wired into the
  sync engine. Toggle + passphrase in Settings → Advanced. Data is encrypted
  before it leaves the device; the storage provider can't read it.
- **WebDAV backend made functional**: requests an `optional_host_permissions`
  grant for the user's server origin at runtime (it couldn't reach arbitrary
  hosts before).
- **Bookmark deletion sync (tombstones)**: deletes now propagate across devices
  instead of resurrecting; folder hierarchy preserved; 90-day tombstone GC; a
  >50% mass-delete is refused as a safety net.
- **Conflict resolution UI**: popup banner (Keep local / Use remote) + a working
  "Manual" strategy; per-item (per-URL) resolution.
- **Session restore** and **extension re-enable** message handlers; audit log
  mounted in the popup with a Clear action.
- Onboarding requests optional permissions for the chosen data types.
- **Session-manager UI**: the popup now lists the open-tab session of **each** peer
  device (name, tab count, last-synced time) with a per-device Restore button,
  instead of a single "Restore tabs from another device" button. Remote sessions are
  stored device-keyed (`konode_remote_sessions` is now a map), so every peer's
  session survives instead of only the newest. Sessions carry the device label so
  the list is human-readable.
- **Cross-peer extension aggregation**: `konode_remote_extensions` is now device-keyed
  too; the popup unions every peer's installed-extension list (deduped by id), so
  "missing on this device" reflects extensions installed on **any** other device, not
  just the most recently synced one.

### Changed
- **Saved secrets are masked in Settings**: once a token / WebDAV password / E2EE
  passphrase is saved, the field shows a `••••••` summary (last 4 chars) instead of
  binding the raw value into the DOM; a "Replace" action re-enters edit mode. The
  reveal (eye) toggle is now per-field, so unmasking one secret no longer unmasks the
  others. (A `type="password"` field always exposes its value in the DOM; this keeps
  the saved secret out of casual inspection / screenshots / screen-sharing. Note:
  credentials are still stored in `chrome.storage.local`, the standard extension
  model, since there's no OS secret store.)
- **GitHub upload 409 fixed at the root**: GitHub sends `Cache-Control: max-age=60`
  on contents reads, so the browser HTTP cache returned a *stale* SHA for up to a
  minute after a write; every PUT (and every retry) then 409'd with "…does not
  match". All backend reads (GitHub, WebDAV, Drive) now use `cache: "no-store"` so a
  peer file / SHA is always fresh; the GitHub SHA is re-read on each attempt and a 409
  is retried with exponential backoff (up to 5 attempts).
- **No redundant uploads**: each data type now records the checksum it last uploaded
  and skips the upload when nothing changed, so a sync that finds nothing new no
  longer writes a fresh commit every interval (which also removed the main 409
  trigger). Made the bookmark payload deterministic (a missing `dateAdded`, e.g. on
  the root node, now falls back to `0` instead of `Date.now()`) so an unchanged tree
  hashes identically across syncs and devices.
- **Resilient downloads**: a single corrupt or partially-written remote file (e.g.
  trailing bytes after the JSON: "Unexpected non-whitespace character after JSON")
  no longer aborts the whole sync. Each backend skips a file it can't parse, and the
  engine skips any peer whose file fails to apply (parse / checksum / import), folding
  in the rest. The owning device rewrites its file cleanly on the next sync.
- **Forgiving GitHub repository field**: the backend now normalizes the Repository
  value to an `owner/repo` slug (`normalizeRepoSlug`), accepting a pasted
  `https://github.com/owner/repo` URL, a `.git` suffix, a trailing slash, or the
  `git@github.com:` SSH form. Previously these produced a confusing "repository not
  found" because the GitHub API 404s on a full URL or a trailing slash.
- **Sync model**: pull peer file first (excluding our own), then for additive
  data types always merge the peer in and push the merged result. Fixes "remote
  changes never arrived" under Last Write Wins.
- **Multi-device merge**: `IBackend.download` → `downloadAll`, returning every
  peer file; the engine folds them all in per sync (oldest→newest) so 3+ devices
  converge in one cycle instead of relying on slow transitive propagation.
  Per-strategy deletion handling stays inside the bookmark merge; prefer-local now
  consistently adds peers' new bookmarks while ignoring their deletions.
- **Newest-peer ordering**: the engine now sorts downloaded peer packets newest-first
  by their `timestamp` (`orderPeersByTime`) before resolving conflicts and folding
  them in. GitHub and WebDAV list files in arbitrary order, so `peers[0]` (the LWW /
  manual-conflict baseline) was previously an arbitrary peer rather than the most
  recent one. Uses the same clock LWW relies on, with no per-backend commit/mtime lookups.
- **Near-instant sync-on-change** (~1s debounced fast path) with a 30s backstop
  alarm; periodic pull floor lowered from 60s to Chrome's real 30s minimum.
- Integrity: checksums are now **SHA-256** (was a mislabeled djb2) and **verified
  on download**; payload shape validated before import.
- Retry policy: only transient failures (network, 408/429/5xx via `HttpError`)
  are retried; deterministic 4xx no longer waste attempts.
- Google Drive backend: `res.ok` checks everywhere (no more silent "success" on a
  failed upload); create path uses `multipart/related`; downloads via the
  authenticated GitHub Contents API instead of the unauthenticated `download_url`.
- Permissions: `history`/`tabs`/`management` moved to `optional_permissions`
  (requested on enable); unused `sessions` permission and dead Mega host removed;
  `api.github.com` added.
- Security/UX: fine-grained GitHub token link (single repo) instead of classic
  `repo` scope; WebDAV `http://` warning; honest Drive credential copy; external
  Google Fonts fetch removed (privacy).
- Bookmark merge preserves the remote folder structure (no longer flattened into
  "Other Bookmarks"); replace guards against an empty/malformed remote tree and
  snapshots local first; root matching uses Chrome's stable IDs.

### Fixed
- **Bookmark moves now propagate.** The URL-keyed merge ignored a bookmark's
  folder, so moving one between folders didn't sync. Added a per-URL move log
  (`konode_bm_moves`, recorded on `onMoved`) carried in the payload; the merge
  relocates a locally-present bookmark to the peer's folder with last-write-wins
  (prefer-local keeps local placement; prefer-remote always adopts the peer's).
  The merge also passes the **position/index** from the peer's tree to
  create/move, so a moved or added bookmark lands at the peer's spot instead of
  always at the end of the folder.
- **Empty folders no longer resurrect.** Folders carry no tombstone (those are
  URL-keyed), so a deleted folder's bookmarks were removed but the empty folder
  synced back from a peer. Now the merge creates folders lazily (only when a
  descendant bookmark is actually added) and empty folders are pruned from the
  synced payload, so deleting a folder propagates fully.
- `type-check` now passes (non-existent `SyncTab` type; `includes("tabs")` against
  a value no longer in `DataType`; `Uint8Array<ArrayBuffer>` for Web Crypto).
- Live popup status (the MV3 `chrome.extension.getViews` broadcast gate was dead).
- **MV3 race**: every entry point awaits `ensureInit()`, so sync works with the
  worker cold, not only while the SW DevTools console is held open.
- Multi-device: `download()` excludes the caller's own file across all backends,
  so a device stops masking its peers.
- `bufferToBase64` RangeError on large encrypted payloads (chunked encoding).

### Removed
- Unused deps (`zustand`, `webextension-polyfill`) and dead components
  (StatusBadge, SyncButton, DataTypeRow).

### Tooling
- **Vitest** suite (encryption, retry policy, conflict resolver, tombstone
  helpers, remote-session/extension normalizers, peer ordering, **bookmark merge +
  `SyncEngine.syncType`**) with an in-memory `chrome.storage` + `chrome.bookmarks`
  stub; **ESLint** flat config; **GitHub Actions CI** (type-check + test on every
  push). Scripts: `test`, `test:watch`, `lint`, `check`.

### Drive OAuth (refresh token)
- Replaced the implicit grant (token died after ~1h, silent re-auth unreliable on
  Brave) with **PKCE authorization-code + refresh token** (new shared module
  `lib/backends/gdrive-oauth.ts`). One interactive consent stores a refresh token;
  access tokens then refresh via a plain POST (no UI, no browser session), so
  background sync survives indefinitely on every Chromium browser. backend +
  options + onboarding share the one implementation.
- _Needs runtime verification (re-sign-in required to mint the first refresh
  token)._

### UI / brand re-skin
- **Popup re-skinned** to a system-following light/dark theme (new `sk-*` design
  tokens; opts in via a `.sk-body` class). Content-fit height with a pinned
  header + a single scrolling body, so the audit log grows the popup instead of
  pushing the header off the top at Chrome's ~600px ceiling; the leftover black
  strip after toggling the audit log is gone. Active streams became a 4-circle
  icon grid (green = OK, amber spinner = syncing) and the wordmark header was
  dropped (settings moved into the status row).
- **Options + onboarding re-skinned** to the same palette: accent moved from
  Google blue to the signal green, with light/dark surfaces, borders and focus
  rings retuned. Fixed green-on-green contrast where the selected-card tint and
  the icon chips were the same pale green (account avatar, Disconnect button,
  selected backend icon, sidebar/onboarding logo).
- **Self-hosted fonts**: Inter + JetBrains Mono (latin-subset woff2, OFL) bundled
  under `public/fonts`, wired via `@font-face`; the external Google Fonts fetch is
  gone for good and DM Sans is no longer referenced. Nothing leaves the device.
