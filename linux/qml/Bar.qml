import QtQuick 2.15
/** Laufender Song: auf dem Handy eine kleine Leiste, auf großen Bildschirmen mit allen Knöpfen */
Item {
    id: bar
    height: !app.player.song ? 0 : app.wide ? 84 : 64
    visible: !!app.player.song
    Rectangle { anchors { fill: parent; margins: app.wide ? 0 : 4 } radius: app.wide ? 0 : 8; color: app.wide ? "#000" : "#2a2a2a" }
    Item {
        anchors { fill: parent; leftMargin: 12; rightMargin: app.wide ? 16 : 8 }
        Cover { id: cover; width: app.wide ? 56 : 44; height: width; anchors.verticalCenter: parent.verticalCenter; art: app.player.song ? app.player.song.coverArt || "" : "" }
        Column {
            anchors { left: cover.right; leftMargin: 12; verticalCenter: parent.verticalCenter; right: app.wide ? middle.left : buttons.left; rightMargin: app.wide ? 16 : 0 }
            spacing: 3
            T { width: parent.width; text: app.player.song ? app.player.song.title : ""; font.bold: true; font.pixelSize: 14 }
            T { width: parent.width; text: app.player.song ? app.player.song.artist : ""; font.pixelSize: 13; color: app.muted }
        }
        Tap { anchors.fill: parent; press: cover; onClicked: app.showPlaying() }
        Row {
            id: buttons
            visible: !app.wide
            anchors { right: parent.right; verticalCenter: parent.verticalCenter }
            IconButton { name: "heart"; full: !!app.player.song && !!app.liked[app.player.song.id]; color: full ? app.accent : "#fff"; label: tr("Lieblingssongs"); onClicked: app.like(app.player.song.id) }
            IconButton { name: app.player.playing ? "pause" : "play"; full: true; size: 26; label: app.player.playing ? tr("Pause") : tr("Abspielen"); onClicked: app.player.toggle() }
        }
        Column {
            id: middle
            visible: app.wide
            width: Math.min(620, parent.width * 0.46); anchors.centerIn: parent
            Controls { anchors.horizontalCenter: parent.horizontalCenter; small: true }
            Row {
                width: parent.width; spacing: 10
                T { width: 44; height: 24; horizontalAlignment: Text.AlignRight; font.pixelSize: 12; color: app.muted; text: app.clock(line.shown) }
                Slider { id: line; width: parent.width - 108; height: 24; value: app.player.time; to: app.player.duration; onMoved: function (value) { app.player.seek(value) } }
                T { width: 44; height: 24; font.pixelSize: 12; color: app.muted; text: app.clock(app.player.duration) }
            }
        }
        Row {
            visible: app.wide
            anchors { right: parent.right; verticalCenter: parent.verticalCenter }
            IconButton { name: "heart"; full: !!app.player.song && !!app.liked[app.player.song.id]; color: full ? app.accent : app.muted; size: 20; label: tr("Lieblingssongs"); onClicked: app.like(app.player.song.id) }
            IconButton { name: "chevron-up"; color: app.muted; label: tr("Warteschlange"); onClicked: app.showPlaying() }
        }
    }
    Rectangle { visible: !app.wide; anchors { left: parent.left; leftMargin: 12; bottom: parent.bottom; bottomMargin: 4 } height: 2; radius: 1; color: "#fff"
        width: app.player.duration > 0 ? (bar.width - 24) * Math.min(1, app.player.time / app.player.duration) : 0 }
}
