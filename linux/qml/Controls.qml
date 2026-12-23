import QtQuick 2.15
Row {
    id: c
    property bool small: false
    spacing: small ? 8 : (parent.width - 5 * 60) / 4
    IconButton { width: c.small ? 40 : 60; anchors.verticalCenter: parent.verticalCenter; name: "shuffle"; size: c.small ? 18 : 24; color: app.player.shuffle ? app.accent : app.muted; label: tr("Zufallswiedergabe"); onClicked: app.player.setShuffle(!app.player.shuffle) }
    IconButton { width: c.small ? 40 : 60; anchors.verticalCenter: parent.verticalCenter; name: "skip-back"; full: true; size: c.small ? 20 : 32; label: tr("Zurück"); onClicked: app.player.previous() }
    PlayButton { size: c.small ? 40 : 64; on: app.player.playing; color: "#fff"; opacity: app.player.busy ? 0.7 : 1; onClicked: app.player.toggle() }
    IconButton { width: c.small ? 40 : 60; anchors.verticalCenter: parent.verticalCenter; name: "skip-forward"; full: true; size: c.small ? 20 : 32; label: tr("Weiter"); onClicked: app.player.next() }
    IconButton { width: c.small ? 40 : 60; anchors.verticalCenter: parent.verticalCenter; name: app.player.repeat === "one" ? "repeat-1" : "repeat"; size: c.small ? 18 : 24; color: app.player.repeat === "off" ? app.muted : app.accent; label: tr("Wiederholen"); onClicked: app.player.cycleRepeat() }
}
