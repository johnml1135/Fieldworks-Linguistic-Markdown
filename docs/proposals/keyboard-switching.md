# Keyboard switching for the live Guide editor: proposal (not built), vern #319

Status: proposal only. The standard now parses a writing system's `keyboard:` field (`keyman:<id>` or `system:<layout>`, `parseKeyboard` and `keyboardRef` in `markdown-it-fwmd/ws`, which the editor already imports), so the page can know which keyboard a tag wants. This page says how a host could act on it.

## What the Writer sees
The caret moves into text in a writing system whose Guide entry names a keyboard (a span `{lang=ta}`, a language div, a gloss tier). The keyboard changes to it. When the caret leaves, nothing changes back by itself; the next tagged text sets its own keyboard, and text with no keyboard named leaves the current one alone. A small status bar item says "Keyboard: Tamil 99 (Keyman)" so a switch is never silent, and "Keyboard not installed: tamil99" when it cannot switch.

## Opt-in: yes
A keyboard changing under someone's fingers is intrusive, and a wrong switch costs typed text. Off by default behind one setting (`vern.live.switchKeyboard`: off | ask-once | on). The first time a Guide names a keyboard, one non-modal toast offers "Switch keyboards for this Guide" / "Not now"; the choice is stored per workspace. Nothing is switched in a read-only Guide.

## What VS Code lets an extension do
There is no VS Code API to read or set the operating system's input method. An extension may run a child process or call a native module from its extension host; a webview cannot reach the OS. So the page reports the tag at the caret (it already reads it from the tree) and asks the host through the typed RPC; the host does the switch.

## Per platform (what the host would call)
- Windows, Keyman: the Keyman Engine for Windows API is a COM API created with `CreateObject("keymanapi.Keyman")`; its `IKeymanControl.ActiveLanguage` property "returns or sets the currently active keyboard + language" and is the only selection control on that interface (https://help.keyman.com/developer/engine/windows/19.0/api, https://help.keyman.com/developer/engine/windows/19.0/api/IKeymanControl). The host would run a short PowerShell or cscript call. Not verified here: how the language part of that value is spelled for a given keyboard id, and whether the call works for a non-elevated process while VS Code has focus. A spike on a Windows machine is the first task.
- Windows, system layout (`system:<layout>`): the Text Services Framework / `ActivateKeyboardLayout` family. Not checked against Microsoft's documentation in this pass.
- macOS: Keyman for macOS shows its keyboards in the system Input menu (https://help.keyman.com/mac/start/tutorial), so a `system:` or `keyman:` choice is a system input source. Switching one from code is Apple's Text Input Sources API (`TISSelectInputSource`), which needs a small native helper; Keyman's own documentation names no scripting entry point for macOS (the macOS help pages I read give none). Not checked against Apple's documentation here.
- Linux: Keyman for Linux runs as an IBus engine; installing a keyboard adds it to IBus as an input method, and `ibus-engine-keyman` has only help and `--xml` options (https://help.keyman.com/linux/start/installing-keyboard, https://manpages.ubuntu.com/manpages/noble/man1/ibus-engine-keyman.1.html). The `ibus` command can get or set the current engine (`ibus engine <name>`; https://man.archlinux.org/man/ibus.1.en.raw), and `ibus list-engine` gives the name. The engine name Keyman registers for an id is not confirmed. Wayland sessions are supported from Keyman 17.0; whether `ibus engine` reaches the compositor's input source there is untested. Without IBus (Fcitx, plain XKB) no switch is attempted.

## Remote-WSL, SSH and containers
The extension host runs where the workspace is (https://code.visualstudio.com/api/advanced-topics/remote-extensions), so a switch from it would act on the WSL machine, not on the Writer's desktop. The webview runs on the desktop but cannot reach the OS. Options: (1) not supported in a remote window: say so once in the status item ("Keyboard switching works only when Vern runs on this computer"); (2) a tiny UI-side companion extension (`extensionKind: ["ui"]`) that exposes one command, which the workspace extension calls through `vscode.commands.executeCommand`. This is the standard split, but it means a second extension to ship and install. Recommendation: first version does (1); (2) only if Writers on WSL ask.

## Keyboard not installed
Detect before switching (Windows: the installed-keyboards list of the same COM API; Linux: `ibus list-engine`; macOS: the input-source list). If it is missing: no switch, the status item says which keyboard is missing, and the Guide gets one Information finding on the `keyboard:` line (`fwmd.ws.keyboard-not-installed`, a vern check, so only on a machine where the check can run). No download offer in the first version (installing a Keyman keyboard is Keyman's job).

## Risks
- Per-keystroke work: switch on caret movement into a different writing system only, debounced (about 150 ms), never per key.
- Two windows: the switch follows the focused editor; an unfocused live editor never switches.
- A keyboard the standard cannot parse (`tamil99` without a prefix) is already a Problems warning (`fwmd.ws.bad-keyboard`, new in this PR).
- A native helper (macOS) or script (Windows) is a new thing to ship and sign: it must be justified by a named user, per ADR 0002/0003 (this is plumbing: a host call, not engine logic).

## Next
A one-day spike per platform that only switches a named keyboard from a script, run by someone with that OS and Keyman installed; then the opt-in setting and the status item.
