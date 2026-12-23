import QtQuick 2.15
Item {
    clip: true
    Column {
        id: links
        width: parent.width; topPadding: 16; bottomPadding: 12
        Row {
            leftPadding: 20; bottomPadding: 14; spacing: 10
            Icon { name: "logo"; color: app.accent; size: 28 }
            T { text: "Sonocrate"; font.bold: true; font.pixelSize: 18; height: 28 }
        }
        Repeater {
            model: [{ to: "Home", icon: "house", text: tr("Start") }, { to: "Search", icon: "search", text: tr("Suche") }, { to: "Library", icon: "library", text: tr("Bibliothek") }]
            Item {
                width: links.width; height: 44
                Row {
                    id: line
                    x: 20; spacing: 16; anchors.verticalCenter: parent.verticalCenter
                    Icon { name: modelData.icon; color: app.tab === modelData.to ? "#fff" : app.muted; size: 22 }
                    T { text: modelData.text; font.bold: true; color: app.tab === modelData.to ? "#fff" : app.muted; height: 22 }
                }
                Tap { anchors.fill: parent; press: line; onClicked: app.go(modelData.to) }
            }
        }
    }
    ListView {
        anchors { top: links.bottom; left: parent.left; right: parent.right; bottom: parent.bottom; leftMargin: 8; rightMargin: 8 }
        clip: true
        model: [{ liked: true, name: tr("Lieblingssongs") }].concat(app.playlists)
        delegate: MediaRow {
            width: ListView.view.width
            liked: !!modelData.liked; art: modelData.coverArt || ""; title: modelData.name; note: tr("Playlist"); glyph: "list-music"; behind: "#000"
            onClicked: app.open("List", modelData.liked ? { kind: "liked" } : { kind: "playlist", id: modelData.id })
        }
    }
}
