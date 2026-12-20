# Installing rmObsidian

Every step to a working installation: the vault connected to the server, the reMarkable part and the plugin. Each
step names the machine it runs on, says what its commands do and ends with a check. Updating and what to look at
when a check fails are at the end.

The server is [rmfakecloud-rs](https://github.com/MaymiPR/rmfakecloud-rs), the cloud replacement the reMarkable syncs
with. It keeps the vault and the reMarkable in step itself; nothing else runs beside it.

## What you need

| | Needed | Where it is described |
|---|---|---|
| A server | rmfakecloud-rs, running and reachable by the reMarkable over HTTPS | [its install guide](https://github.com/MaymiPR/rmfakecloud-rs/blob/main/docs/INSTALL.md) |
| A reMarkable | A reMarkable in developer mode that syncs with that server and is linked to it, with xovi and its qt-resource-rebuilder extension | [xovi extensions](https://github.com/asivery/rm-xovi-extensions) |
| A vault | An Obsidian vault synced with Self-hosted LiveSync to a CouchDB the server can reach | [Self-hosted LiveSync](https://github.com/vrtmrz/obsidian-livesync) |

The reMarkable part is written for reMarkable software 3.29. The README's compatibility table lists what has run on
a device.

rmObsidian has been tested on the reMarkable Paper Pro Move only. On another model the steps may differ, and parts
may not work.

The machines are named `[computer]` (where you sit, with Obsidian and a browser) and `[reMarkable]` (reached from the
computer over SSH).

## Step 1 `[computer]` Connect the vault

1. In Obsidian, open **Settings**, **Self-hosted LiveSync**, **Setup**, and choose **Copy current settings as a new
   setup URI**. Pick a passphrase for the URI.
2. In the server's web app, open **Connections**, **Add a connection**, and choose **Obsidian**. Paste the URI and
   the passphrase of the URI, then **Connect**.

The server opens the vault's database before it keeps anything, and says what is wrong when it cannot. Its
[Obsidian guide](https://github.com/MaymiPR/rmfakecloud-rs/blob/main/docs/usage/obsidian.md#connect) describes the
case of a database that runs beside the server.

**Check:** the Obsidian page opens and its status reads **Running**.

## Step 2 `[computer]` Choose what syncs

On the Obsidian page, **Choose folders** beside **Send to the reMarkable** and beside **Bring into the vault**.
Nothing syncs until a folder is chosen.

**Check:** a note of a chosen vault folder appears on the reMarkable under `Obsidian/` after its next sync, and a
notebook of a chosen reMarkable folder appears in the vault under `reMarkable/`.

## Step 3 `[computer]` The entries in the reMarkable's menu

The entries **Send to vault as PDF**, **Send to vault as PNG**, **Convert to notebook** and **Convert to PDF**
under **More** are one file, `rmobsidian-3.29.qmd`, with a settings file that holds the server's address and a
token. They work together with the server's own Home cloud patch, which rmfakecloud-rs installs on the reMarkable
when the tablet is linked and which holds **Archive to server**; without it they say **Install the cloud patches**.

They reach a tablet that is linked to the server, in one way: on the Obsidian page, the row **rmObsidian
patches**, above **Pause everything**, gives their version, their state in a word and one button. The tablet's
**Tools** has the same row.

1. Link the tablet to the server, as the server's guide to
   [the tablet link](https://github.com/MaymiPR/rmfakecloud-rs/blob/main/docs/remarkable/tablet-link.md) describes.
2. On the Obsidian page, choose **Install** in the row **rmObsidian patches**. The server puts both files on the
   tablet, with a token made for the menu only, and restarts the tablet's interface once. It asks first.

**Update** brings a newer file, and **Repair** writes the token again when the entries answer that the server
refused it.

**Check:** hold a document inside `Obsidian/` in the reMarkable's file list and open **More**: below a divider it
shows **Convert to notebook**. Tap it; after the next sync the document is a notebook holding the note's text.

## Step 4 `[computer]` The plugin (optional)

The plugin shows the settings of Step 2 inside Obsidian, with the status, conflicts side by side and the trash. The
server works the same without it.

1. In Obsidian, install **BRAT** from Community plugins and enable it.
2. Run the command **BRAT: Add a beta plugin for testing**, enter `MaymiPR/rmObsidian`, and let it enable the
   plugin. [BRAT's guide](https://github.com/TfTHacker/obsidian42-brat#readme) describes the command; BRAT also keeps
   the plugin up to date.
3. Open Settings, rmObsidian.

The plugin also styles notebooks in the vault: page images keep their place while they update, a notebook's note
shows its pages at a readable size, and the folders of page images stay out of the file list.

On a phone the steps are the same. Without BRAT, download `main.js`, `manifest.json` and `styles.css` from the
newest release into `.obsidian/plugins/rmobsidian/` in the vault and enable the plugin.

**Check:** the status box at the top of the plugin's screen names the server's version and the time of its last
pass.

## Updating

| Part | How |
|---|---|
| Server | As rmfakecloud-rs's install guide describes; the Obsidian page's status names the version that runs |
| Plugin | BRAT updates it; or its command **Check for updates to all beta plugins** |
| reMarkable | Replace the `.qmd` file when a release says it changed, and restart the mods. After a software update of the reMarkable, wait for a file named for the new version |

## Moving from the rmObsidian Server

Earlier versions of rmObsidian had a server of their own, a Docker image beside rmfakecloud. It is retired. The
server's Obsidian guide describes
[the move](https://github.com/MaymiPR/rmfakecloud-rs/blob/main/docs/usage/obsidian.md#moving-from-the-rmobsidian-server):
stop the rmObsidian Server, connect the vault, and bring over its `state.json` once, so nothing is brought in or
sent twice. The plugin and the `.qmd` file stay; the reMarkable gets its `config.qml` with Step 3.

## When a check fails

| Sign | Look at |
|---|---|
| The vault does not connect | The message under the form: a database LiveSync has not set up yet, a wrong passphrase, or an address the server cannot reach |
| The plugin says "Waiting for the server" | The Obsidian page of the server's web app: its status and **Recent activity**. LiveSync has to run on this device to bring the server's status file here |
| Nothing arrives in the vault or on the reMarkable | No folder is chosen (Step 2), or **Pause everything** is on |
| **Convert to notebook** is missing | The row **rmObsidian patches** does not read **Installed** (Step 3), or the reMarkable's software is not the version the file is named for |
| An entry answers "The server refused the token" | The token on the reMarkable is no longer the server's: **Repair** in the row **rmObsidian patches** (Step 3) |
| An entry answers "Cannot reach the server" | The address in `config.qml`: from any machine, [`curl`](https://curl.se/docs/manpage.html) `https://cloud.example.com/obsidian/api/health` (with your server's address) answers `{"ok":true}` |
| An entry answers "Let it sync, then try again" | The server has not seen the document yet: wait for the reMarkable's next sync |
| Removals "wait for approval" | More than five things disappeared at once. The Obsidian page and the plugin list them: approve, or find out why they are gone |
