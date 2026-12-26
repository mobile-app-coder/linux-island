# Island for Linux

**A stand-up reminder that stays visible, looks clean and leaves you alone while you code.**

Island for Linux is a GNOME Shell extension. It replaces the top bar with a small dark "island" at the top centre of the screen. The island holds your tray icons, the clock, a focus timer, notifications, quick settings and a **stand-up reminder** that counts down to your next movement break.

![Stand-up reminder](tests/screenshots/stand.png)

## Why I built it

I sit in front of a screen for hours, and every reminder app I tried had the same problems:

- **It hid behind other windows.** A maximized IDE or a fullscreen browser covered it, so I never saw the countdown.
- **It was ugly or noisy.** Big popups, sounds and modal dialogs broke my focus in the middle of a task.
- **It was one more app.** Another tray icon and window to manage.

I wanted a reminder that is **always on screen**, even over fullscreen apps, that **never steals focus**, and that is **pleasant to look at**. The island shows a quiet green countdown next to the clock. When the time comes it gently opens with an animated figure, and you choose: start a one-minute guided exercise, snooze for 5 minutes or skip. Nothing pops over your editor, and nothing beeps.

## Task plan

Click the purple list to add a task, estimate its duration, assign an agent and choose prerequisites. **Today** lets you plan the day and track remaining time. **Priority** shows a compact overview with expandable groups. **Sequence** shows dependencies and suggests an order for independent work. [Task plan and agent setup](docs/tasks.md)

| Priority | Sequence |
|---|---|
| ![](tests/screenshots/priority.png) | ![](tests/screenshots/sequence.png) |

## Features

- **Stand-up reminder**: every 30, 45, 60 or 90 minutes (45 by default). Snooze 5 min, skip, or start a 1-minute guided break with arm raises and side bends. A live countdown always shows in the island.
- **Always visible**: stays on top of maximized and fullscreen windows. Maximized windows start below it, so browser tabs are never hidden.
- **Doesn't disturb**: no focus stealing and no sounds. Press Esc, click outside or switch windows to collapse it. Your click still reaches the app.
- **Focus timer**: 5, 15, 25 or 45 minute countdown, with pause, resume and reset.
- **Notifications and media**: hover to see notifications and the player that is playing (MPRIS), with playback controls.
- **Control Center**: network, Bluetooth, Do Not Disturb, power mode, brightness, volume, screenshot, lock and power.
- **Tray**: Ubuntu AppIndicators sit on the left side with their original menus.
- **Easy to undo**: one command restores the stock GNOME panel.

| Compact | Timer | Exercise | Control Center |
|---|---|---|---|
| ![](tests/screenshots/compact.png) | ![](tests/screenshots/timer.png) | ![](tests/screenshots/exercise.png) | ![](tests/screenshots/controls.png) |

The original design concept is in [docs/concept.jpg](docs/concept.jpg).

## Requirements

- **GNOME Shell 50** on Wayland. This is the default desktop in Ubuntu 26.04. Check your version with `gnome-shell --version`. Older versions are not supported yet, because the shell's internal APIs change between releases.
- `python3` with PyGObject, plus `glib-compile-schemas`. Both are preinstalled on Ubuntu. On other distributions:

```bash
# Debian / Ubuntu
sudo apt install git python3-gi libglib2.0-bin
```

```bash
# Fedora
sudo dnf install git python3-gobject glib2
```

```bash
# Arch
sudo pacman -S git python-gobject glib2
```

## Install

```bash
git clone https://github.com/mobile-app-coder/linux-island.git
```

```bash
cd linux-island
```

```bash
./install.py
```

The installer copies the `extension` folder to `~/.local/share/gnome-shell/extensions/island@shahriyor.local`, compiles its settings schema and enables it for your user only. It does not need `sudo`.

**Log out and log back in** to start the island. Wayland cannot reload the shell in place.

To check that it's running:

```bash
gnome-extensions info island@shahriyor.local
```

Look for `State: ACTIVE`. You can also turn it on or off in the **Extensions** app.

### Start it without logging out (optional)

If you don't want to log out, press **Alt+F2**, type `lg` and press **Enter**. Paste the line from [activate-in-looking-glass.txt](activate-in-looking-glass.txt) into the Evaluator, press **Enter**, then **Esc**. Your apps stay open.

## Update

```bash
git pull && ./install.py
```

Then turn the extension off and on again in the Extensions app, or log out and back in.

## Uninstall / restore the original panel

```bash
./install.py --restore
```

This disables the island and restores the stock top bar. It also restores the tray icon size and spacing settings the installer changed. To also remove the files:

```bash
rm -rf ~/.local/share/gnome-shell/extensions/island@shahriyor.local
```

## Using it

- **Stand-up**: the green figure and countdown show the time until your next break. Click it to choose 30, 45, 60 or 90 minutes, turn reminders off, or **Preview in 3s** to see the reminder now. When a break is due, choose **Start exercise**, **In 5 min** or **Skip**. If you ignore it, the green **Now** indicator waits quietly until you're ready.
- **Timer**: click the orange stopwatch, pick a duration and start. Click the countdown to pause, resume or reset.
- **Notifications and media**: hover the island. Click a notification to open it, or × to dismiss it. Click the bell to keep the list open.
- **Control Center**: click the clock or the switches icon. Right-click the clock for GNOME's full menu.
- **Collapse**: Esc, click outside, switch windows or change workspace.

## Make it yours

This is a small codebase, and I'd love to see your versions. Good places to start:

| What | Where |
|---|---|
| Reminder intervals (`[30, 45, 60, 90]`) and timer durations (`[5, 15, 25, 45]`) | `extension/clock.js`, first lines |
| Default interval (45) and timer (25) | `extension/clock.js`, `Clock` constructor |
| Exercises: names, instructions, timing | `extension/island.js`. Search for `Arm raises` |
| Colours: mint `#73ebbd`, orange `#ffad54`, purple `#b6a2ff`, background `#0b0b0d` | `extension/stylesheet.css` |
| The animated figure | `extension/artwork.js` |
| Height of the island (46 px) | `extension/island.js` and `extension/stylesheet.css` |

After editing, run `./install.py` again and turn the extension off and on.

## Tests

```bash
node tests/clock.test.mjs
```

```bash
tests/headless.sh
```

The first checks the timing logic. The second starts an isolated, headless GNOME Shell 50 with a virtual display. It exercises real pointer events, notifications, maximized and fullscreen windows, the reminder flow and panel restoration, and saves the screenshots in [tests/screenshots](tests/screenshots). It never touches your real session.

## Feedback and contributing

Try it, change it, break it, and tell me how it went:

- **Bugs and ideas**: open an [issue](https://github.com/mobile-app-coder/linux-island/issues). Include your distribution and `gnome-shell --version`.
- **Customizations**: share a screenshot of your colours or exercises in an issue. I'd love to see them.
- **Pull requests** are welcome, especially support for other GNOME versions and new exercises.

## License

[MIT](LICENSE). Free to use, change and share.
