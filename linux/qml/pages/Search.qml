import QtQuick 2.15
import ".."
Item {
    id: p
    property var args
    property var songs: []
    property var albums: []
    property var artists: []
    property bool loading: false
    property string error
    property string asked
    function ask() {
        var q = field.text.trim()
        error = ""
        asked = q
        if (!q) { songs = []; albums = []; artists = []; loading = false; return }
        loading = true
        client.rest("search3", { query: q, artistCount: 12, albumCount: 12, songCount: 30 }, function (r) {
            if (asked !== q) return
            loading = false
            songs = r.searchResult3.song || []; albums = r.searchResult3.album || []; artists = r.searchResult3.artist || []
        }, function (message) { if (asked === q) { loading = false; error = message } })
    }
    Timer { id: wait; interval: 300; onTriggered: p.ask() }
    Head { id: head; title: tr("Suche") }
    Field { id: field; anchors { top: head.bottom; left: parent.left; right: parent.right; leftMargin: app.pad; rightMargin: app.pad } onTextChanged: wait.restart(); onAccepted: { wait.stop(); p.ask(); input.focus = false }
        Component.onCompleted: if (app.wide) input.forceActiveFocus() }
    Flickable {
        anchors { top: field.bottom; topMargin: 16; left: parent.left; right: parent.right; bottom: parent.bottom }
        contentHeight: all.height + 24; clip: true
        Column {
            id: all
            width: parent.width; spacing: 24
            Note { width: parent.width - 48; x: 24; loading: p.loading && !p.songs.length && !p.albums.length && !p.artists.length; error: p.error; onRetry: p.ask()
                title: p.asked && !p.loading && !p.songs.length && !p.albums.length && !p.artists.length ? tr("Nichts gefunden") : "" }
            Shelf { width: parent.width; title: tr("Künstler|mehrere"); items: p.artists; artists: true }
            Shelf { width: parent.width; title: tr("Alben"); items: p.albums }
            Column {
                visible: p.songs.length > 0
                x: app.pad; width: parent.width - 2 * app.pad
                T { text: tr("Songs"); font.pixelSize: 21; font.bold: true; bottomPadding: 10 }
                Repeater { model: p.songs; SongRow { width: parent.width; song: modelData; onClicked: app.player.play(p.songs, index, false) } }
            }
        }
    }
}
