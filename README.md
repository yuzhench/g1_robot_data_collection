# g1_robot_data_collection

Data collection with the Unitree G1 humanoid and the Realhand L6 hand. This parent repository holds three sub-repositories as git submodules. Each one keeps its own history; this repository records which commit of each one goes together.

**Progress board:** <https://yuzhench.github.io/g1_robot_data_collection/>. It lists the steps in order, what each one involves and when it counts as done, with status, owner, due date and progress notes. Anyone can read it; collaborators edit it in the page and publish with a GitHub token (instructions at the bottom of the page). The board is a static page in `docs/`, and its content is `docs/tasks.json`.

| Path | Repository | Visibility | Part |
|---|---|---|---|
| `realhand-L6/` | [yuzhench/realhand-L6](https://github.com/yuzhench/realhand-L6) | public | L6 hand: CAN driver, read/command loop, web panel, MANO mapping |
| `pico-goggle/` | [yuzhench/pico-goggle](https://github.com/yuzhench/pico-goggle) | private | PICO goggle |
| `G1-policy/` | [yuzhench/G1-policy](https://github.com/yuzhench/G1-policy) | private | G1 body motion / policy |

## Clone

```bash
git clone --recurse-submodules git@github.com:yuzhench/g1_robot_data_collection.git
```

If you already cloned without `--recurse-submodules`:

```bash
git submodule update --init --recursive
```

The submodule URLs are relative (`../<name>.git`), so they follow however you cloned this repository (SSH or HTTPS). You need read access to the private sub-repositories.

## Working in a sub-repository

Commit and push inside the sub-repository as usual. Then, to record the new commit here:

```bash
git add <sub-repo-path>
git commit -m "Bump <sub-repo> to <what changed>"
git push
```

To bring every submodule to the commit this repository records: `git submodule update --recursive`. To move every submodule to the latest commit of its branch: `git submodule update --remote`.

## Progress board

`docs/` is served by GitHub Pages from the `main` branch. To preview locally:

```bash
cd docs && python3 -m http.server 8000 --bind 127.0.0.1
```

The page reads `docs/tasks.json` through the GitHub API, so it always shows the latest published version, and falls back to the copy served with the page. Edits stay in the browser until "Publish" writes them back with the visitor's token. If someone else published in between, the page merges field by field (`docs/merge.js`): the visitor's changes are applied to the latest version, and for a field both people changed, the later publisher's value is kept and the page names it.
