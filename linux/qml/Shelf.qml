import QtQuick 2.15
/** Alben oder Künstler nebeneinander */
Column {
    id: s
    property string title
    property var items: []
    property bool artists: false
    visible: items.length > 0
    spacing: 12
    T { x: app.pad; width: parent.width - 2 * app.pad; text: s.title; font.pixelSize: 21; font.bold: true }
    ListView {
        width: parent.width; height: 194; orientation: ListView.Horizontal; spacing: 16; clip: true
        leftMargin: app.pad; rightMargin: app.pad
        model: s.items
        delegate: Tile {
            width: 144; round: s.artists; art: modelData.coverArt || ""; title: modelData.name; note: s.artists ? "" : modelData.artist || ""; playable: !s.artists
            onClicked: app.open(s.artists ? "Artist" : "List", { kind: "album", id: modelData.id })
            onPlay: app.albumSongs(modelData.id, function (songs) { app.player.play(songs, 0, false) })
        }
    }
}
