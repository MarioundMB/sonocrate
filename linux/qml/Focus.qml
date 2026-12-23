import QtQuick 2.15
/** Tasten: Zurück, Leertaste, Medientasten */
Item {
    Shortcut { sequences: ["Escape", "Back", "Alt+Left"]; onActivated: app.back() }
    Shortcut { sequences: ["Media Play", "Media Pause", "Toggle Media Play/Pause", "Ctrl+Space"]; onActivated: app.player.toggle() }
    Shortcut { sequences: ["Media Next", "Ctrl+Right"]; onActivated: app.player.next() }
    Shortcut { sequences: ["Media Previous", "Ctrl+Left"]; onActivated: app.player.previous() }
    Shortcut { sequence: "Ctrl+F"; onActivated: if (app.client.ready) app.go("Search") }
}
