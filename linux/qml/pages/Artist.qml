import QtQuick 2.15
import ".."
Item {
    id: p
    property var args
    property var artist: null
    property var best: []
    property var similar: []
    property bool loading: true
    property string error
    readonly property var credited: artist && artist.credited ? artist.credited.map(function (c) { return c.song }) : []
    readonly property var songs: best.length ? best : credited
    function load() {
        error = ""
        client.rest("getArtist", { id: args.id }, function (r) {
            loading = false; artist = r.artist
            client.rest("getTopSongs", { artist: artist.name, count: 10 }, function (t) { best = t.topSongs.song || [] }, function () {})
            client.rest("getArtistInfo2", { id: args.id, count: 8 }, function (i) { similar = i.artistInfo2.similarArtist || [] }, function () {})
        }, function (message) { loading = false; error = message })
    }
    Component.onCompleted: load()
    /** Alle Alben hintereinander */
    function playAll(mix) {
        var albums = (artist.album || []).slice(), all = []
        if (!albums.length) return app.player.play(songs, mix ? undefined : 0, mix)
        var next = function () {
            var a = albums.shift()
            if (!a || all.length > 500) return app.player.play(all, mix ? undefined : 0, mix)
            app.albumSongs(a.id, function (s) { all = all.concat(s); next() })
        }
        next()
    }
    Flickable {
        anchors.fill: parent; contentHeight: all.height + 24; clip: true
        Column {
            id: all
            width: parent.width; spacing: 24; topPadding: 60
            Note { width: parent.width - 48; x: 24; loading: p.loading; error: p.error; onRetry: p.load() }
            Cover { visible: !!p.artist; width: 180; height: 180; round: true; glyph: "user"; anchors.horizontalCenter: parent.horizontalCenter; art: p.artist ? p.artist.coverArt || "" : "" }
            T { visible: !!p.artist; x: app.pad; width: parent.width - 2 * app.pad; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap; font.pixelSize: 32; font.bold: true; text: p.artist ? p.artist.name : "" }
            Item {
                visible: !!p.artist; x: app.pad; width: parent.width - 2 * app.pad; height: 56
                IconButton { anchors.verticalCenter: parent.verticalCenter; name: "heart"; size: 26; full: !!app.liked[p.args.id]; color: full ? app.accent : app.muted; label: tr("Folgen"); onClicked: app.like(p.args.id, "artistId") }
                Row {
                    anchors.right: parent.right; spacing: 8
                    IconButton { anchors.verticalCenter: parent.verticalCenter; name: "shuffle"; color: app.muted; label: tr("Zufallswiedergabe"); onClicked: p.playAll(true) }
                    PlayButton { onClicked: p.playAll(false) }
                }
            }
            Column {
                visible: p.songs.length > 0; x: app.pad; width: parent.width - 2 * app.pad
                T { width: parent.width; text: p.best.length ? tr("Beliebt") : tr("Songs"); font.pixelSize: 21; font.bold: true; bottomPadding: 10 }
                Repeater { model: p.songs; SongRow { width: parent.width; song: modelData; onClicked: app.player.play(p.songs, index, false) } }
            }
            Shelf { width: parent.width; title: tr("Alben"); items: p.artist && p.artist.album || [] }
            Shelf { width: parent.width; title: tr("Mit dabei"); items: p.artist && p.artist.appearsOn || [] }
            Shelf { width: parent.width; title: tr("Ähnliche Künstler"); items: p.similar; artists: true }
        }
    }
    Head { }
}
