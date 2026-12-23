import QtQuick 2.15
import ".."
Item {
    id: p
    property var args
    property string view: "playlists"
    property var albums: []
    property var artists: []
    property bool loading: false
    property bool end: false
    property string error
    property int size: 60

    onViewChanged: load()
    function load() {
        error = ""
        if (view === "albums" && !albums.length) more()
        if (view === "artists" && !artists.length) {
            loading = true
            client.rest("getArtists", {}, function (r) { loading = false; artists = (r.artists.index || []).reduce(function (all, i) { return all.concat(i.artist) }, []) }, fail)
        }
    }
    function fail(message) { loading = false; error = message }
    /** Alben kommen in Stücken, sobald man unten ankommt */
    function more() {
        if (loading || end) return
        loading = true
        client.rest("getAlbumList2", { type: "alphabeticalByName", size: size, offset: albums.length }, function (r) {
            loading = false
            var next = r.albumList2.album || []
            end = next.length < size
            var y = grid.contentY
            albums = albums.concat(next)
            grid.contentY = y
        }, fail)
    }

    Head { id: head; title: tr("Bibliothek") }
    IconButton { anchors { right: parent.right; rightMargin: 8; verticalCenter: head.verticalCenter } name: "plus"; label: tr("Neue Playlist"); onClicked: app.newPlaylist() }
    Row {
        id: chips
        x: app.pad; anchors.top: head.bottom; spacing: 8
        Repeater {
            model: [{ to: "playlists", text: tr("Playlists") }, { to: "albums", text: tr("Alben") }, { to: "artists", text: tr("Künstler|mehrere") }]
            Rectangle {
                width: word.implicitWidth + 28; height: 36; radius: 18; color: p.view === modelData.to ? "#fff" : "#2a2a2a"
                T { id: word; anchors.centerIn: parent; text: modelData.text; font.pixelSize: 14; color: p.view === modelData.to ? "#000" : "#fff" }
                Tap { anchors.fill: parent; press: parent; onClicked: p.view = modelData.to }
            }
        }
    }
    Item {
        anchors { top: chips.bottom; topMargin: 12; left: parent.left; right: parent.right; bottom: parent.bottom }
        Note { z: 1; x: 24; y: 40; width: parent.width - 48; visible: p.view !== "playlists" && (p.error !== "" || p.loading && !(p.view === "albums" ? p.albums : p.artists).length); loading: p.loading; error: p.error; onRetry: p.load() }
        ListView {
            anchors { fill: parent; leftMargin: app.pad - 8; rightMargin: app.pad - 8 }
            visible: p.view === "playlists"; clip: true
            model: [{ liked: true, name: tr("Lieblingssongs") }].concat(app.playlists)
            delegate: MediaRow {
                width: ListView.view.width; liked: !!modelData.liked; art: modelData.coverArt || ""; glyph: "list-music"; title: modelData.name
                note: modelData.liked ? tr("Playlist") : modelData.songCount === 1 ? tr("1 Song") : tr("{0} Songs", modelData.songCount)
                onClicked: app.open("List", modelData.liked ? { kind: "liked" } : { kind: "playlist", id: modelData.id })
            }
        }
        GridView {
            id: grid
            readonly property int columns: Math.max(2, Math.floor(width / 184))
            anchors { fill: parent; leftMargin: app.pad - 8; rightMargin: app.pad - 8 }
            visible: p.view === "albums"; clip: true
            cellWidth: width / columns; cellHeight: cellWidth + 56
            model: p.albums
            onAtYEndChanged: if (atYEnd && visible && p.albums.length) p.more()
            delegate: Item {
                width: grid.cellWidth; height: grid.cellHeight
                Tile { x: 8; width: parent.width - 16; art: modelData.coverArt || ""; title: modelData.name; note: modelData.artist || ""; onClicked: app.open("List", { kind: "album", id: modelData.id }); onPlay: app.albumSongs(modelData.id, function (songs) { app.player.play(songs, 0, false) }) }
            }
        }
        ListView {
            anchors { fill: parent; leftMargin: app.pad - 8; rightMargin: app.pad - 8 }
            visible: p.view === "artists"; clip: true
            model: p.artists
            delegate: MediaRow { width: ListView.view.width; round: true; glyph: "user"; art: modelData.coverArt || ""; title: modelData.name; note: modelData.albumCount === 1 ? tr("1 Album") : tr("{0} Alben", modelData.albumCount || 0); onClicked: app.open("Artist", { id: modelData.id }) }
        }
    }
}
