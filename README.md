<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/branding/rmobsidian-banner-dark.svg">
    <img src="docs/branding/rmobsidian-banner-light.svg" alt="rmObsidian: your Obsidian notes on reMarkable, and back" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/MaymiPR/rmObsidian/releases"><img alt="Release" src="https://img.shields.io/github/v/release/MaymiPR/rmObsidian?include_prereleases&color=5B45C9&label=release"></a>
  <a href="https://github.com/MaymiPR/rmObsidian/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/MaymiPR/rmObsidian/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Tested on: Paper Pro Move, software 3.29.1" src="https://img.shields.io/badge/tested%20on-Paper%20Pro%20Move%2C%203.29.1-241d4d">
  <a href="LICENSE"><img alt="License: AGPL v3" src="https://img.shields.io/badge/license-AGPL--3.0-5B45C9"></a>
  <a href="https://claude.com/claude-code"><img alt="Built with Claude Code" src="https://img.shields.io/badge/built%20with-Claude%20Code-D97757?logo=claude&logoColor=white"></a>
</p>

# rmObsidian

The reMarkable menu entries and the Obsidian plugin for a vault that syncs with a reMarkable through
[rmfakecloud-rs](https://github.com/MaymiPR/rmfakecloud-rs), on a server you run yourself. Send a document to the
vault with one tap, switch a note between PDF and notebook, and choose what syncs from inside Obsidian.

<p align="center">
  <img src="docs/screenshots/hero.png" alt="A note in Obsidian and the same note as a document on the reMarkable" width="100%">
</p>

The syncing itself is the server's work, not this repository's. Earlier versions of rmObsidian had a server of their
own; it is retired, and rmfakecloud-rs does all of it.

| Part | Where it lives | What it is |
|---|---|---|
| **reMarkable menu** | [`remarkable/`](remarkable) | One file for the reMarkable: entries under **More** that send a document to the vault or switch its form |
| **Obsidian plugin** | [`plugin/`](plugin) | A settings screen in Obsidian: what syncs, status, conflicts, removals. Optional |
| **Server** | [rmfakecloud-rs](https://github.com/MaymiPR/rmfakecloud-rs) | Keeps the vault and the reMarkable in step. Its [Obsidian guide](https://github.com/MaymiPR/rmfakecloud-rs/blob/main/docs/usage/obsidian.md) describes the sync |

> **Tested on a reMarkable Paper Pro Move, software 3.29.1.0, only.** The menu file is written for that software
> version and named after it; on another version it may do nothing.

rmObsidian is an independent project. It is not affiliated with, endorsed by or sponsored by reMarkable AS or by
Dynalist Inc., the makers of Obsidian. Their names are theirs and only say what the project connects. Changing a
reMarkable this way is at your own risk.

## How it was built

rmObsidian is made with Claude (Anthropic's AI): the code, the checks and this documentation. Every release runs on
the maintainer's own devices before it is published; the [compatibility table](#compatibility) lists them.

## Features

**On the reMarkable**, under **More** in the file list:

- **Send to vault as PDF** or **as PNG.** One tap puts a document into the vault's `Inbox/reMarkable/`, drawn by the
  reMarkable itself, exactly as it shows it.
- **Convert to notebook** and **Convert to PDF.** Switch any PDF or notebook to the other form. A note from the
  vault becomes a notebook you can type in, and one more tap turns it back.
- **Several at once.** Select documents and open **More**: every entry takes all of them and closes with one
  notice that counts them.
- **Plain answers.** When something does not go, the entry or a notice gives the reason.

<img src="docs/screenshots/remarkable-more.png" alt="The More menu on the reMarkable, with this project's entry below a divider" width="420">

> **Picture to be replaced.** It was taken with an earlier version. The entry now reads **Convert to notebook**, the
> server's own entry reads **Archive to server**, and the two **Send to vault** entries are not in it.

**In Obsidian**, under Settings, rmObsidian:

- **Choose what syncs.** Two folder pickers: vault folders sent to the reMarkable, reMarkable folders brought into
  the vault.
- **See how the sync is doing.** The server's version, the time of its last pass, and **Pause everything**.
- **Settle a conflict side by side.** Keep the reMarkable's version, the vault's, or both.
- **Decide how things are removed.** Removal rules, approval of a mass removal, and a trash in the vault.
- **No network connection.** The plugin reads and writes two files in the vault, and nothing else.

> **Picture to come.** The plugin's settings screen could not be captured for this page.

What the sync itself does (notebooks as notes, notes as documents, typed text edited from either side) is described
in [rmfakecloud-rs's Obsidian guide](https://github.com/MaymiPR/rmfakecloud-rs/blob/main/docs/usage/obsidian.md).

## Quick start

You need a reMarkable in developer mode that syncs with
[rmfakecloud-rs](https://github.com/MaymiPR/rmfakecloud-rs), with xovi and its qt-resource-rebuilder extension, and
a vault synced with [Self-hosted LiveSync](https://github.com/vrtmrz/obsidian-livesync).
[docs/INSTALL.md](docs/INSTALL.md) has every step with its check. In short:

1. **Connect the vault.** In rmfakecloud-rs's web app: **Connections**, **Add a connection**, **Obsidian**.
   Paste LiveSync's setup URI, then choose the folders to sync on the Obsidian page that opens.
2. **Put the entries on the reMarkable.** Link the tablet to the server. Then, on the Obsidian page, the row
   **rmObsidian patches** has one button: **Install**. The tablet's **Tools** has the same row.

A document locked with a passcode goes through the reMarkable's own **Send by email**. What each entry does step by
step, and what it needs, is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Configuration

The reMarkable part reads `/home/root/.config/rmobsidian/config.qml`. The server makes the file when it
installs the entries; [`remarkable/config.example.qml`](remarkable/config.example.qml) shows its form.

| Setting | Holds |
|---|---|
| `url` | The server's address followed by `/obsidian`, for example `https://cloud.example.com/obsidian` |
| `token` | The token the server made for the menu. Only the newest one works |
| `vaultAddress` | Optional. The address the server takes mail for the vault at. Without it there is no **Send to vault** |

The plugin's settings are on its screen in Obsidian and are kept in the vault, in
`reMarkable/rmObsidian settings.json`, which the server follows.

## Documentation

- [docs/INSTALL.md](docs/INSTALL.md): every step with its check, updating, and what to look at when a check fails.
- [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md): what the entries and the plugin do, and what they need.
- [docs/BUILDING.md](docs/BUILDING.md): building and checking each part.
- [CHANGELOG.md](CHANGELOG.md): changes per version.

## Compatibility

A combination is listed once it has run on a device.

| reMarkable | reMarkable software | Server | Obsidian |
|---|---|---|---|
| reMarkable Paper Pro Move | 3.29.1.0 | rmfakecloud-rs on a Raspberry Pi 5 (arm64), Docker | 1.6.6 or later, desktop |

The plugin does not depend on the reMarkable's model.

## Building from source

Node 22 for the plugin; the reMarkable part is one text file and is not built.

```sh
cd plugin
npm ci
npm run build
```

`bash scripts/check.sh` runs every check and prints one `CHECK` line. [docs/BUILDING.md](docs/BUILDING.md) has the
rest.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/check-dark.svg">
    <img src="docs/screenshots/check.svg" width="100%"
      alt="The check of the reMarkable file answers qmd: ok, and the local check ends with a CHECK line where every part is ok">
  </picture>
</p>

## Contributing

Found a bug? Open an [issue](https://github.com/MaymiPR/rmObsidian/issues/new/choose) with the part, its version
and the reMarkable's software version. To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

The plugin makes no network request and holds no secret. On the reMarkable, the menu's token is kept in a file only
the tablet's own user can read; a mod on the reMarkable runs as root and can read it. The vault's login stays on
the server, and what the server protects is in
[its README](https://github.com/MaymiPR/rmfakecloud-rs#security). Install the menu file with the server's **rmObsidian patches**
row only.

Please report a security bug privately, as [SECURITY.md](SECURITY.md) describes, not in a public issue.

## License

rmObsidian is open source under the [GNU Affero General Public License v3](LICENSE).
`remarkable/rmobsidian-3.29.qmd` is GPL-3.0-only, written after patches by Mitchell Scott
([xovi-qmd-extensions](https://github.com/rmitchellscott/xovi-qmd-extensions)). [`.provenance`](.provenance) names
every file that has an origin outside this repository.
