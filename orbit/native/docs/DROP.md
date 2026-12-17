# Orbit Drop — files, messages and links between the tablet and everything nearby

Orbit Drop is AirDrop-style sharing for Orbit OS. The tablet speaks the open
[LocalSend protocol v2](https://github.com/localsend/protocol). LocalSend is free and open source,
needs no account and no pairing, and has apps for macOS, Windows, Linux, Android and iOS, so any
nearby phone or computer can send files and messages to the tablet and receive them from it.

For your own Macs and PCs there are two extras through the Orbit hub and `orbit-helper`: open a
link on the computer, and send text to its clipboard or read text from it.

| Piece | Where |
|---|---|
| LocalSend peer + control API | `orbit/os/device/orbit-drop.mjs` (Node, no dependencies, runs as user `orbit`) |
| Tests | `orbit/os/device/test/drop.test.mjs` (`node --test orbit/os/device/test/*.test.mjs`) |
| Drop app | `orbit/native/qml/apps/DropApp.qml`, `qml/apps/drop/*` |
| Prompt anywhere in the shell | `orbit/native/qml/shell/DropPrompt.qml` (one line in `Main.qml`) |
| Image + deploy | OpenRC service `orbit-drop` in `tools/build-rootfs.sh`; `tools/deploy-shell.sh` installs and restarts it |

## Using it

### On the tablet
- **Drop** on Home. Nearby devices that have LocalSend open appear as capsules. A blue dot on a
  capsule means the device proved who it is with its certificate.
- **Send:** choose files (or arrive from Files with `Sys.appArgs.drop = { paths: [...] }`), add a
  message or link if you like, then tap a device or drag the bundle onto it. The other device asks
  its owner first; the transfer shows "Waiting for … to accept", then a line-and-dot progress bar.
- **Receive:** a sheet shows who is sending, what, and how big, with Decline and Accept. It shows
  wherever you are, also on the lock screen. Files go to `~/Downloads/Drop`. Messages appear in the
  sheet and in **Received**, with Copy (and Open for links). "Remember this device" makes it a
  known device.
- **Settings** (gear): the name other devices see (default "Orbit tablet · PurpleHat"), Receive
  files on/off, Only from known devices, the destination folder, known devices, **Add by address**
  and **Search the whole network** for networks that block discovery.

### iPhone and iPad
1. Install **LocalSend** from the App Store.
2. On first launch, allow **Local Network** access. If it was refused: Settings → Privacy &
   Security → Local Network → LocalSend.
3. Same Wi-Fi as the tablet. Open LocalSend: the tablet shows under Nearby devices.
4. To send, pick files, photos or text in LocalSend and tap the tablet. From the share sheet you
   can share to LocalSend from Photos and Files.
5. To receive, keep LocalSend open on the Receive tab. iOS stops it in the background, so it must be
   in front while the tablet sends.

### Android
1. Install **LocalSend** from Google Play or F-Droid.
2. Same Wi-Fi. Open LocalSend and send to the tablet, or use Share → LocalSend from any app.
3. To receive, open LocalSend. Some phones need battery optimisation off for LocalSend to keep
   receiving in the background.

### Mac
1. Install LocalSend from the **Mac App Store**, with `brew install --cask localsend`, or from
   localsend.org.
2. The first time, macOS asks whether LocalSend may accept incoming connections: Allow. If it was
   denied: System Settings → Network → Firewall → Options.
3. Drag files onto the tablet in LocalSend, or use Share → LocalSend in Finder.

### Windows
1. Install LocalSend from the **Microsoft Store**, with `winget install LocalSend.LocalSend`, or
   from localsend.org.
2. When Windows Defender Firewall asks, allow LocalSend on **Private networks**. If the Wi-Fi is
   marked Public, mark it Private (Settings → Network & internet → Wi-Fi → the network) or allow
   LocalSend on public networks too.

### Linux
Flathub (`org.localsend.localsend_app`), the AUR, or the .deb/.AppImage from localsend.org. Allow
TCP and UDP 53317 if a firewall (ufw, firewalld) is on.

## What works

| | To the tablet | From the tablet |
|---|---|---|
| Files, any type and size | Yes, after Accept | Yes, after the other side accepts |
| Folders | Yes, sub-folders kept | Yes, the folder's files with their relative paths |
| Text messages | Yes, shown in the sheet and kept in Received | Yes, LocalSend shows them as a message |
| Links | Arrive as a message, with Open | Sent as a message |
| Several devices at once | One incoming session at a time (others get "busy") | Any number of outgoing transfers |
| Cancel | Either side, at any time; partial files are removed | Yes |
| Checksums | Verified when the sender includes SHA-256 | Included for files up to 64 MB |
| PIN-protected receivers | Orbit does not ask for a PIN | A device with "Require PIN" on refuses; the transfer says so |
| Browser download (LocalSend "share via link") | Not offered | Not used |

### Your computers through the hub (orbit-helper)

| Platform | Open a link (`open_url`) | Text to its clipboard (`clipboard.set`) | Its clipboard to the tablet |
|---|---|---|---|
| macOS helper | Yes, default browser (`open`) | Only with `orbit-helper config set syncClipboard true` | Yes, with syncClipboard on: "Paste from computer" (last 10 minutes) |
| Windows helper | Yes | Same, `Set-Clipboard` | Same |
| Linux helper | Yes (`xdg-open`) | Same, `wl-copy` / `xclip` / `xsel` | Same |
| iPhone, Android | No helper: send the link or text with LocalSend instead | | |

Owners' requests run straight away; other people's requests become approvals in Orbit (hub rule).
Offline helpers show greyed out.

## Network and firewall
- **Same network.** Both devices must be on the same Wi-Fi or LAN (subnet). LocalSend finds devices
  with UDP multicast to `224.0.0.167:53317`, then talks HTTPS on TCP `53317`.
- **Venue, hotel and guest Wi-Fi** often turn on client isolation: devices reach the internet but
  not each other. Nothing on the tablet can get around that. Use a phone's hotspot (connect the
  tablet and the other device to it), a travel router, or the venue's staff network.
- **Multicast filtered but devices can reach each other:** Drop settings → Add by address (the
  other device's IP is in LocalSend → Settings → Network), or Search the whole network (tries every
  address in the tablet's /24 network, under a minute).
- **On the tablet:** the Orbit OS image has no packet filter, so TCP and UDP 53317 are open on
  Wi-Fi and the USB debug link. The control API listens on 127.0.0.1:8791 only.
- **Other side:** see the per-platform notes above (iOS Local Network permission, macOS and Windows
  firewall prompts). VPN apps on phones can hide the local network; pause them.

## Security model
- **Encrypted.** All LocalSend traffic is HTTPS. The tablet makes an RSA-2048 key and a
  self-signed certificate on first run (`~/.config/orbit-drop`, key mode 600). Its fingerprint, the
  SHA-256 of the certificate, is the tablet's identity, as in LocalSend.
- **Pinned.** When the tablet sends, it opens TLS first and checks the receiver's certificate
  against the fingerprint the device announced, before any byte of a file leaves. It presents its
  own certificate as a client certificate (mutual TLS), which current LocalSend versions require.
- **Proven or not.** A sender that presents a client certificate is "verified": its fingerprint
  cannot be faked. Older LocalSend versions present none; the sheet then says "This device did not
  prove who it is". **Only from known devices** accepts verified, remembered devices only.
  Trust is on first use: the first time you remember a device, you are trusting that it is the
  one you think it is.
- **Nothing lands without Accept.** A request waits for a tap on the tablet (2 minutes, then it is
  declined). The tablet holds one incoming session at a time. Each accepted file gets a random token
  bound to the sender's address; sizes are enforced, checksums verified when given, partial files
  removed on failure or cancel, and names are kept inside the destination folder (no `..`, no
  absolute paths, no overwrites: "name (1).ext").
- **Least privilege.** `orbit-drop` runs as user `orbit`, not root, and writes only to the chosen
  folder under home or a USB drive. The control API (127.0.0.1) needs the `X-Orbit-Device: 1`
  header and refuses web origins other than the local Orbit client, the same rule as orbit-device.
  The tablet only sends files from home or `/media`.
- **What others can see.** Anyone on the same network can see the tablet's name and ask to send.
  At a public venue, turn off Receive files or use Only from known devices. Requests show over the
  lock screen (like AirDrop); accepting only saves to the Drop folder.
- Through the hub, `open_url` is http/https only and clipboard actions need the helper's opt-in
  (see `orbit/helper/README.md`).

## The service

| | |
|---|---|
| Ports | TCP 53317 (HTTPS, all interfaces), UDP 53317 (multicast 224.0.0.167), TCP 127.0.0.1:8791 (control) |
| Service | `rc-service orbit-drop restart`, log `/var/log/orbit/drop.log` |
| State | `~orbit/.config/orbit-drop/` (`key.pem`, `cert.pem`, `settings.json`, `received.json`) |
| Received files | `~orbit/Downloads/Drop` (changeable in Drop settings) |
| Environment | `ORBIT_DROP_PORT`, `ORBIT_DROP_MULTICAST_PORT`, `ORBIT_DROP_MULTICAST=0`, `ORBIT_DROP_CONTROL_PORT`, `ORBIT_DROP_DIR`, `ORBIT_DROP_DEST`, `ORBIT_DROP_ALIAS` (first run), `ORBIT_DROP_MODEL`, `ORBIT_DROP_TYPE`, `ORBIT_DROP_ROOTS` |
| Protocol | LocalSend v2 (announces version 2.1): `/api/localsend/v2/register`, `/info`, `/prepare-upload`, `/upload`, `/cancel`; deviceType `mobile`, deviceModel "Orbit OS" |

Control API (all need `X-Orbit-Device: 1`):

| Call | Does |
|---|---|
| `GET /state?since=<version>&wait=<s>` | Everything the app shows; with `wait` it answers when something changes (long-poll, max 30 s) |
| `POST /scan {deep?}` | Announce, re-register known devices; `deep` also sweeps the /24 network |
| `POST /connect {host, port?}` | Add a device by address |
| `POST /send {peer, paths}` · `POST /send-text {peer, text}` | Send to a nearby device (by fingerprint) |
| `POST /incoming/:id/accept {remember?, fileIds?}` · `/decline` | Answer a request |
| `POST /transfers/:id/cancel` · `/transfers/clear` | |
| `POST /settings {alias?, receive?, knownOnly?, dest?}` · `POST /known {fingerprint, known}` | |
| `POST /received/clear` · `/received/remove {id}` | The Received list (files stay) |

Running it on a computer for development: `node orbit/os/device/orbit-drop.mjs` (state in
`~/.config/orbit-drop`). Screens: `ORBIT_DROP_URL`, `ORBIT_DROP_PAGE=settings|pick`,
`ORBIT_DROP_PATHS`, `ORBIT_DROP_TEXT`, `ORBIT_DROP_SCROLL=1` and `ORBIT_DROP_PROMPT=0` are hooks for
`tools/shots.sh`.

## Phase 2: KDE Connect as a companion

KDE Connect (Android, iOS, Windows, macOS, Linux; GSConnect on GNOME) is the other open protocol
worth having. It does what LocalSend does not: an ongoing link between two paired devices.

**What it would add**
- Clipboard sync both ways, automatic. The hub helper does this for Macs and PCs; KDE Connect also
  covers Android, and iOS when copied by hand.
- Phone notifications mirrored on the tablet (Android), with replies to messages. Useful at a
  front desk or on stage: calls and messages without picking up the phone.
- Remote input: the phone as touchpad and keyboard for the tablet, or the tablet as a presentation
  remote and media control for a Mac or PC in the room.
- Find my phone, battery level, and sharing files and links (overlaps with LocalSend).

**What it costs**
- Discovery is a UDP broadcast of identity packets on port 1716, then TCP on 1714–1764. The side
  that opens the TCP connection becomes the TLS *server*, so both roles are needed.
- Devices must be paired: a request, acceptance on both sides with a verification key, and
  per-device certificates stored and pinned. Protocol version 8 also exchanges identity again
  inside TLS.
- Each feature is a plugin with its own packet types (`kdeconnect.clipboard`,
  `kdeconnect.notification`, `kdeconnect.mousepad.request`, `kdeconnect.share.request`, …).
  Files travel on separate payload connections (ports 1739–1764).
- Platform limits: iOS allows no notification mirroring and only manual clipboard sends; the macOS
  and Windows apps are less complete than Android's.
- Rough size: 1,500–2,500 lines of Node for discovery, pairing, TLS, clipboard, notifications,
  share and mousepad, plus a Pair screen and notification UI in the shell. That is several times
  orbit-drop. The protocol is documented by its source code and community notes rather than a
  formal spec.

**Recommendation:** keep LocalSend as the "send to anyone nearby" path: no pairing, every platform,
done. Add KDE Connect in phase 2 for the people who use the tablet every day: pairing (reuse Drop's
known devices), clipboard, Android notifications, and the presentation remote. Leave SMS, remote
commands and file browsing out.
