<h1 align="center">Zen Bookmark Tiles</h1>

<p align="center"><b>Real bookmarks as tiles at the top of the Zen Browser sidebar.<br>A separate set for every space. A click opens a new tab and the tile stays put.</b></p>

<p align="center">
  <img src="https://img.shields.io/badge/Zen_Browser-1.26b-F76F53" alt="Zen Browser 1.26b">
  <img src="https://img.shields.io/badge/Sine-mod-6E56CF" alt="Sine mod">
  <img src="https://img.shields.io/github/v/release/aidarmagic/zen-bookmark-tiles?label=version" alt="Version">
  <img src="https://img.shields.io/github/license/aidarmagic/zen-bookmark-tiles" alt="License: MIT">
</p>

<p align="center"><a href="README.ru.md">Русская версия</a></p>

<p align="center"><img src="docs/demo.webp" width="900" alt="Demo: each space shows its own tiles, a click opens a new tab, a dragged tab becomes a tile"></p>

<p align="center">
  <a href="https://boosty.to/aidarmagic/donate"><img src="docs/boosty-en.svg" height="44" alt="Support on Boosty"></a>&nbsp;
  <a href="https://ko-fi.com/aidarmagic"><img src="docs/kofi-en.svg" height="44" alt="Support on Ko-fi"></a>
</p>

## Why

In Arc, Zen and similar browsers, what you pin at the top of the sidebar is a tab, not a bookmark. Open your mail from a pinned tab, follow a couple of links, and the mail is gone from that spot. In Zen the top icons are also shared by all spaces by default, so work tools sit next to personal ones.

Zen Bookmark Tiles brings back plain bookmarks:

- **A tile is a bookmark.** A click opens a new regular tab. The tile never navigates away.
- **Every space has its own tiles.** Switch the space and the grid switches too.
- **Nothing to move by hand.** On first start the mod copies what you have pinned into tiles.
- **Your data stays yours.** Tiles are ordinary Zen bookmarks, so they sync and back up like any bookmark. The mod makes no network requests.

## First start

The mod fills the tiles by itself. Each space gets:

- the Essentials visible in that space;
- the tabs pinned in that space, including those in folders;
- the bookmarks you assigned to that space in Zen.

These are copies. Your tabs and bookmarks stay where they were. Built-in Essentials are hidden while the mod is on (see `hide-essentials`); pinned tabs stay in the list, and you can close them once you are happy with the tiles. All other bookmarks can be added by right-clicking the grid, "Add from Bookmarks".

The copy happens once per space. A tile you removed does not come back. A space you create later starts with the Essentials visible in it.

## Installation

### Any system: through Sine

[Sine](https://github.com/CosmoCreeper/Sine) is a mod loader for Zen.

1. Install Sine from its [releases page](https://github.com/CosmoCreeper/Sine/releases) and restart Zen.
2. Open `about:config`, find `sine.allow-unsafe-js` and set it to `true`. Sine does not run scripts of mods from outside its store without it. The setting applies to every mod you install, so only install mods you trust.
3. Open Zen settings, the **Sine** section, paste `aidarmagic/zen-bookmark-tiles` into the field for installing a mod and press **Install**.
4. Restart Zen.

### Windows: with the script

1. Start Zen once and close it.
2. Download the [latest release](https://github.com/aidarmagic/zen-bookmark-tiles/releases/latest) (or Code, Download ZIP), unpack it and run in its folder:

   ```
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```

3. Start Zen.

The script downloads Sine from GitHub if it is missing, copies the mod and turns it on. If it reports no write access to the Zen folder, run PowerShell as administrator. For a custom Zen folder or several profiles use `-ZenDir` and `-ProfileDir`. To update the mod, close Zen and run the script from the new version.

## Usage

- Click: open in a new tab. Middle click or Ctrl+click: open in the background.
- Drag a tab, a link or a bookmark onto the grid to add it. Addresses already in the tiles are skipped.
- Drag tiles to reorder them.
- Right-click: open, rename, change the address, remove, add the current page, add from bookmarks.
- Ctrl+D saves the page to the tiles of the current space.
- A site without an icon gets the first letter of its name on a colored background.

The mod makes no requests of its own and sends no data. The interface is in English, or in Russian if Zen is in Russian.

## Settings

Change them in the mod settings in Sine or in `about:config`.

| Setting | Default | What it does |
| --- | --- | --- |
| `zen.bookmark-tiles.folder` | `Zen Tiles` | Name of the bookmarks folder with the tiles |
| `zen.bookmark-tiles.open-existing` | `false` | Switch to an open tab with the same address instead of opening a new one |
| `zen.bookmark-tiles.hide-essentials` | `true` | Hide the built-in Essentials |
| `zen.bookmark-tiles.per-space` | `true` | Separate tiles for every space. When off, only bookmarks directly in `Zen Tiles` are shown |
| `zen.bookmark-tiles.gap` | `6` | Gap between tiles in pixels, 0 to 24 |
| `zen.bookmark-tiles.lift` | `6` | How far to raise the space name, tiles and tabs, in pixels, 0 to 20 |
| `zen.bookmark-tiles.ctrl-d-to-tiles` | `true` | Ctrl+D suggests the tiles folder. Turning it off restores your previous folder |

## Where tiles are stored

In the bookmarks menu, folder `Zen Tiles`, with a subfolder for every space. Rename a space and its subfolder is renamed too. Tiles are ordinary bookmarks, so they are part of bookmark sync and backups. On another computer, create spaces with the same names and the mod finds their folders.

## Turning it off

1. Turn off `ctrl-d-to-tiles` to restore your previous Ctrl+D folder.
2. Turn the mod off or remove it in Sine and restart Zen. Essentials come back. The `Zen Tiles` folder stays; delete it if you do not need it.

## Limitations

- Zen only: Arc is not built on Firefox, so it cannot run this mod.
- `javascript:` and `data:` addresses cannot be tiles.
- Subfolders inside a space's folder are not shown.
- Private windows show the tiles of the last active space.
- The mod relies on Zen internals, so a Zen update may break it until the mod is updated.

## Compatibility

Tested on Windows 11 with Zen 1.26b and Sine 2.3.4. macOS and Linux should work through Sine but have not been tested yet: reports are welcome in [Issues](https://github.com/aidarmagic/zen-bookmark-tiles/issues).

## Contributing

Bug reports and pull requests are welcome. If something breaks after a Zen update, please open an issue with your Zen version and the lines from the Browser Console (Ctrl+Shift+J) that start with `[zen-bookmark-tiles]`.

## License

[MIT](LICENSE)
