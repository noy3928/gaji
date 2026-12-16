# Gaji

**Gaji** (가지, Korean for *branch*) is a minimal mind map for Obsidian. It opens a Markdown outline as a mind map, lets you edit it from the keyboard or the mouse, and saves it back as the same plain Markdown list.

[한국어 README](README.ko.md)

![A mind map in Gaji, light appearance](docs/screenshot-light.png)

## Why Gaji

- **Your note stays a note.** A mind map is a heading and a nested list. It reads fine in any Markdown editor, on mobile, in search, and in Git.
- **Quiet by design.** Grey lines, one small colour dot per main branch, and colour only on the path to the node you selected.
- **Fast to think in.** Type to replace, Tab to grow a branch, Enter for the next idea. Motion follows springs, so moving things around never feels jumpy.

## Getting started

1. Install the plugin (see [Installation](#installation)) and enable **Gaji Mind Map** in **Settings → Community plugins**.
2. Run **Gaji Mind Map: Create new mind map** from the command palette, or open any note and select **Open as mind map** in the note's header.
3. Start typing.

Notes that have `mindmap: true` in their properties open as a mind map automatically. To see or edit the Markdown, select **Open as Markdown** in the header of the mind map.

## Using the mind map

### Keyboard

| Key | Action |
| --- | --- |
| Type anything | Replace the selected node's text |
| `Space` or `F2` | Edit the selected node, keeping its text |
| `Tab` | Add a child |
| `Enter` | Add a sibling below (`Shift+Enter`: above) |
| `Enter` or `Esc` while editing | Finish editing, keeping the text (`Cmd+Z` takes it back) |
| Arrow keys | Move between nodes (while editing, `↑` `↓` move at once and `←` `→` move once the caret reaches the edge) |
| `Option+↑` / `Option+↓` | Reorder among siblings |
| `Backspace` / `Delete` | Delete the node and its branch |
| `Cmd+/` | Collapse or expand |
| `Cmd+Shift+C` | Copy with its path: the way down from the centre to the selected nodes, and what is under them, as a Markdown list |
| `Cmd+L` | Add a checkbox or tick it (`Cmd+Shift+L`: remove the checkbox) |
| `Cmd+Enter` | Follow the first link in the node |
| `Cmd+J` | Write a comment on the node |
| `Cmd+Shift+H` | Highlight the node, or remove its highlight |
| `Cmd+K` | Connect to another node: move with the arrow keys, `Enter` to connect, `Esc` to stop |
| `Cmd+Z` / `Cmd+Shift+Z` | Undo / redo |

On Windows and Linux, use `Ctrl` for `Cmd` and `Alt` for `Option`.

### Mouse and trackpad

- **Double-click** a node to edit it.
- Select **+** at the edge of a node to add a child.
- **Drag** a node onto another node to move it there, with its whole branch.
- **Select several**: Shift-click nodes to add or remove them, Shift-drag on empty space to select every node the rectangle touches, or press Shift with the arrow keys (`Cmd+A` selects all). Delete, `Cmd+L`, `Cmd+Shift+L`, `Cmd+Shift+H`, `Cmd+/` and the right-click menu then act on all of them, dragging one moves them together onto another node, and `Cmd+C` copies their branches as a Markdown list. `Esc` or a plain click lets go.
- **Drag** a main branch to the empty space left or right of the centre to move it to that side. Gaji keeps the sides you choose.
- Select the number badge on a collapsed node, or **Option-click** a node, to collapse or expand it.
- **Scroll** with two fingers to pan, **pinch** to zoom.

### Comments and highlights

- **Comment**: `Cmd+J` opens the node with the caret in a comment. It shows under the node in smaller, quieter type, and is saved as an Obsidian comment (`%%…%%`), which Obsidian's reading view hides. A comment left empty disappears.
- **Highlight**: `Cmd+Shift+H` marks the whole node as `==…==`. Highlights, here and inside text, are drawn as a marker stroke across the lower part of the line rather than a filled box.
- **Node menu**: right-click a node, or click it with two fingers on a trackpad, for comment, highlight, connect, task and delete. In Obsidian this is Obsidian's own menu.

### Showing a linked note in place

A node that is only a link to a note, such as `[[UX]]`, can show that note's branches under it. Right-click the node and choose **Show this note here** (or press `Cmd+/` on it). The branches are joined by thinner lines. They are for reading: double-click one to open its note and edit it there. **Hide the shown note** takes them away again.

Nothing is written to either note, and reopening the map shows it as it is in the file. Links never unfold by themselves, so a map that uses links as leaves stays as you wrote it.

### Formatting

`**bold**`, `*italic*`, `~~strikethrough~~`, `==highlight==` and `` `code` `` show formatted in the map. The selected node shows what you typed, so you can edit the marks.

### Connecting distant nodes

When two nodes far apart in the map are about the same thing, connect them: drag the **+** of one node onto the other, or select a node, press `Cmd+K`, move to the other node and press `Enter`. A faint dotted line joins them, and it comes forward when either node is selected. Doing it again removes the connection.

Connections are written as Obsidian links within the note, so they work in Obsidian too. The node you connect to gets a block id at the end (`^k3x9q2`) and the other node gets a link to it (`[[#^k3x9q2]]`); a section is linked by its heading (`[[#Health]]`). The map hides both, and dims them while you edit. Selecting the link in Obsidian, or `Cmd+Enter` in the map, jumps to the other node.

### Links

Type `[[` while editing a node to pick a note, as in Obsidian: matching notes appear under the node; use the arrow keys and `Enter` or `Tab`, or click one. `[[#` offers the sections (headings) of the map itself. `Esc` closes the list and keeps editing.


Write `[[Note name]]`, `[[Note name|label]]` or a web address in a node. Links appear underlined; select one to follow it, or `Cmd`-click anywhere on the node (`Ctrl`-click on Windows and Linux) to open its link in a new tab. Wiki links open in Obsidian as usual, web addresses open in your browser.

## Logic tree and vertical stem

The same note can also be laid out two other ways. Run **Lay out as logic tree**, **Lay out as vertical stem** or **Lay out as mind map** from the command palette. The choice is saved in the note's `gaji-layout` property, so it opens the same way next time; going back to the mind map removes the property.

- **Logic tree** (`gaji-layout: tree`): the topic on top, each level a row below it. Nodes on a level are evenly spaced, and each parent stands centred over its children. `↓` goes into the children, `↑` to the parent, `←` `→` along the row.
- **Vertical stem** (`gaji-layout: trunk`): a line runs down from the topic and each level hangs off it, indented, so the note reads top to bottom like an outline. `↑` `↓` go line by line, `←` to the parent, `→` into the children.

Editing, checkboxes and dragging work as in the mind map, and switching layouts can be undone with `Cmd+Z`.

## Mandalart

Gaji also shows a goal as a mandalart: one goal in the centre, eight areas around it, and eight actions around each area, in a 9×9 grid. Run **Create new mandalart** from the command palette, or add `mandalart: true` to a note's properties.

It is the same kind of note, two levels deep:

```markdown
---
mandalart: true
---

# Healthy 2027

- Sleep
	- [x] In bed by 11
	- [ ] No phone in bed
- Exercise
	- [ ] Run three times a week
```

- The areas go around the centre clockwise from the top (↑ ↗ → ↘ ↓ ↙ ← ↖); each area's actions go around it the same way, in the block that sits where the area does.
- Select a cell and type to replace it, `Space` or double-click to continue it, `Tab` to write the next cell clockwise. Arrow keys move across the whole grid; `Backspace` clears a cell.
- `Cmd+L` makes a cell a to-do and ticks it; an area shows how many of its to-dos are done. `Cmd+J` comments, `Cmd+Shift+H` highlights, and right-click opens the cell menu.
- Drag anywhere, or scroll with two fingers, to move around; pinch to zoom; `Cmd+0` fits the whole grid.
- **Expand** (the button at the top right, the cell menu, or `Cmd+Shift+=`) opens one more ring: the 9×9 stays in the middle and each area gets its own 9×9 around it, where every action can have eight steps of its own. Up to four levels (81×81). The note simply gets one level deeper; once something is written there, the grid opens at that size by itself.
- The **Open as mandalart** button at the top right of any note turns it into a mandalart (it adds `mandalart: true`). In a note with no `# Title` and a single top-level item, that item is the goal.
- Empty cells write nothing to the note until you fill them. Items past the eighth stay in the note but are not shown.

## File format

```markdown
---
mindmap: true
mindmap-split: 3
---

# Launch plan

- Research
	- User interviews
	- [[Survey results]]
- Design
	- Wireframes
```

- The first `# Heading` is the centre of the map. A note without one shows its file name there, and nothing is added to the note unless you rename the centre.
- Each list item is a node; indentation makes the branches. Lower headings (`##`, `###`) are branches too, and stay headings when saved.
- `mindmap: true` makes the note open as a mind map. `mindmap-split` is the number of main branches on the right; it is written only after you move a branch from one side to the other.
- Any other properties, such as `tags` or `aliases`, are kept as they are.

### Everything else stays in the note

Any note can be opened as a mind map, including daily notes with tables and paragraphs. Content the map cannot show — tables, paragraphs, numbered lists, code blocks — stays exactly where it is in the note and travels with the heading or item above it. The map marks it with a small **Table**, **Text** or **Code** tag; edit it in the Markdown view.

Saving only rewrites the lines you changed in the map. Untouched lines, including their spacing and bullet style, are written back as they were.

## Limitations

- Desktop only.
- Each node is a single line. Line breaks inside a node are saved as spaces. Long nodes show ten lines until selected.
- In a section, list items are saved before sub-headings, because in Markdown anything after a heading belongs to it.
- Collapsed branches are not saved; they expand again when the note is reopened.
- Obsidian's own zoom shortcuts (`Cmd+0`, `Cmd+=`, `Cmd+-`) may take precedence over the map's. Use pinch to zoom.

## Installation

### From Community plugins

Once Gaji is listed in the Obsidian Community directory, open **Settings → Community plugins → Browse**, search for **Gaji Mind Map**, then select **Install** and **Enable**.

### With BRAT

1. Install and enable [BRAT](https://obsidian.md/plugins?id=obsidian42-brat).
2. Run **BRAT: Add a beta plugin for testing** and enter `noy3928/gaji`.
3. Enable **Gaji Mind Map** in **Settings → Community plugins**.

### Manually

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/noy3928/gaji/releases/latest).
2. Copy them into `<your vault>/.obsidian/plugins/gaji/`.
3. Reload Obsidian and enable **Gaji Mind Map** in **Settings → Community plugins**.

## Privacy

Gaji makes no network requests and collects no data. It reads and writes only the notes you open as a mind map, and only when you edit them.

## The macOS app

This repository also contains a small standalone macOS app built on the same engine. It keeps mind maps as Markdown files in a folder of your choice. Its interface is in Korean.

```bash
npm install
npm run app                # builds build/Gaji.app
npm run app -- --install   # builds and copies it to /Applications
```

It needs Xcode's command line tools.

## Development

```bash
npm install
npm run dev        # the engine in a browser at http://localhost:5191
npm test           # unit tests
npm run lint       # the same lint rules as the Community directory's review
npm run obsidian   # builds the plugin into build/obsidian
npm run obsidian -- "/path/to/vault"   # builds and installs it into a vault
```

| Path | What it holds |
| --- | --- |
| `src/core/` | Tree model, Markdown format, layout, links and springs. No DOM. |
| `src/view/` | `MindMapView`: the canvas, gestures, keyboard and editing. No storage. |
| `src/obsidian/` | The Obsidian plugin: the view, note handling and theme colours. |
| `src/app/`, `macos/` | The macOS app. |

### Releasing

```bash
npm run release -- 1.0.1
```

This updates `manifest.json`, `versions.json` and `package.json`, runs the tests and lint, builds, tags, pushes, and publishes a GitHub release with `main.js`, `manifest.json` and `styles.css`.

## License

[MIT](LICENSE)
