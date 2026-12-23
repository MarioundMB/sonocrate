import QtQuick 2.15
import ".."
/** Album, Playlist oder Lieblingssongs */
Item {
    id: p
    property var args
    readonly property bool album: args.kind === "album"
    readonly property bool likes: args.kind === "liked"
    property var data_: null
    property var songs: []
    property bool loading: true
    property string error
    readonly property bool mine: !album && !likes && !!data_ && !!client.me && (!data_.owner || data_.owner === client.me.username)
    readonly property string title: likes ? tr("Lieblingssongs") : data_ ? data_.name : ""
    readonly property real total: songs.reduce(function (n, s) { return n + (s.duration || 0) }, 0)

    function load() {
        error = ""
        var fail = function (message) { loading = false; error = message }
        if (album) client.rest("getAlbum", { id: args.id }, function (r) { loading = false; data_ = r.album; songs = r.album.song || [] }, fail)
        else if (likes) client.rest("getStarred2", {}, function (r) { loading = false; songs = (r.starred2.song || []).slice().sort(function (a, b) { return (b.starred || "") < (a.starred || "") ? -1 : 1 }) }, fail)
        else client.rest("getPlaylist", { id: args.id }, function (r) { loading = false; data_ = r.playlist; songs = r.playlist.entry || [] }, fail)
    }
    Component.onCompleted: load()
    Connections { target: app; function onChangedChanged() { if (!p.album) p.load() } }
    function menu() {
        var items = [
            { icon: "list-start", text: tr("Als Nächstes abspielen"), run: function () { app.player.playNext(p.songs) } },
            { icon: "list-plus", text: tr("Zur Warteschlange hinzufügen"), run: function () { app.player.append(p.songs) } }]
        if (album && data_.artistId) items.push({ icon: "user", text: data_.artist, run: function () { app.open("Artist", { id: data_.artistId }) } })
        if (mine) {
            items.push({ icon: "pencil", text: tr("Umbenennen"), stay: true, run: function () { app.ask(tr("Umbenennen"), tr("Name"), data_.name, tr("Speichern"), function (name) { client.change("updatePlaylist", { playlistId: data_.id, name: name }, function () { app.refresh(); app.changed++ }) }) } })
            items.push({ icon: "trash-2", text: tr("Playlist löschen"), stay: true, run: function () { app.showSheet(tr("Playlist „{0}“ wirklich löschen?", data_.name), "", [
                { icon: "trash-2", text: tr("Löschen"), run: function () { client.change("deletePlaylist", { id: data_.id }, function () { app.refresh(); app.back() }) } },
                { icon: "x", text: tr("Abbrechen"), run: function () {} }]) } })
        }
        app.showSheet(title, "", items)
    }

    ListView {
        id: list
        anchors { fill: parent; leftMargin: app.pad; rightMargin: app.pad }
        clip: true; cacheBuffer: 600
        model: p.songs
        // Der Kopf wächst beim Laden, ohne das stünde die Seite danach verschoben
        property bool touched: false
        onMovementStarted: touched = true
        onContentHeightChanged: if (!touched) positionViewAtBeginning()
        header: Column {
            width: list.width; topPadding: 60; spacing: 16; bottomPadding: 12
            Grid {
                width: parent.width; columns: app.wide ? 2 : 1; spacing: app.wide ? 24 : 16
                Item {
                    width: app.wide ? 210 : parent.width; height: app.wide ? 210 : Math.min(260, parent.width * 0.62)
                    Cover { height: parent.height; width: height; anchors.horizontalCenter: parent.horizontalCenter; liked: p.likes; art: p.data_ ? p.data_.coverArt || "" : ""; glyph: p.album ? "music" : "list-music" }
                }
                Column {
                    width: app.wide ? parent.width - 234 : parent.width; spacing: 6; topPadding: app.wide ? 60 : 0
                    T { width: parent.width; text: p.title; font.pixelSize: app.wide ? 40 : 25; font.bold: true; wrapMode: Text.Wrap; maximumLineCount: 3 }
                    T { width: parent.width; visible: p.album && text !== ""; text: p.data_ && p.data_.artist || ""; font.bold: true
                        Tap { anchors.fill: parent; enabled: !!p.data_ && !!p.data_.artistId; onClicked: app.open("Artist", { id: p.data_.artistId }) } }
                    T { width: parent.width; visible: p.songs.length > 0; color: app.muted; font.pixelSize: 14
                        text: [p.data_ && p.data_.year ? String(p.data_.year) : "", p.songs.length === 1 ? tr("1 Song") : tr("{0} Songs", p.songs.length), app.clock(p.total)].filter(function (x) { return x }).join(" · ") }
                }
            }
            Item {
                width: parent.width; height: 56; visible: p.songs.length > 0
                Row {
                    anchors.verticalCenter: parent.verticalCenter
                    IconButton { visible: p.album; name: "heart"; size: 26; full: !!app.liked[p.args.id]; color: full ? app.accent : app.muted; label: tr("Merken"); onClicked: app.like(p.args.id, "albumId") }
                    IconButton { name: "ellipsis-vertical"; color: app.muted; label: tr("Mehr Optionen"); onClicked: p.menu() }
                }
                Row {
                    anchors { right: parent.right; verticalCenter: parent.verticalCenter } spacing: 8
                    IconButton { anchors.verticalCenter: parent.verticalCenter; name: "shuffle"; color: app.player.shuffle ? app.accent : app.muted; label: tr("Zufallswiedergabe"); onClicked: app.player.play(p.songs, undefined, true) }
                    PlayButton { onClicked: app.player.play(p.songs, 0, false) }
                }
            }
            Note { width: parent.width; loading: p.loading; error: p.error; onRetry: p.load(); title: !p.loading && !p.songs.length ? tr("Hier ist noch nichts") : "" }
        }
        footer: Item { width: 1; height: 24 }
        delegate: SongRow {
            width: ListView.view.width; song: modelData; showCover: !p.album; number: String(modelData.track || index + 1); list: p.mine ? p.data_ : null; place: modelData.index !== undefined ? modelData.index : index
            onClicked: app.player.play(p.songs, index, false)
        }
    }
    Rectangle { width: parent.width; height: 60; color: app.panel; opacity: list.contentY - list.originY > 240 ? 1 : 0; Behavior on opacity { NumberAnimation { duration: 150 } } }
    Head { title: list.contentY - list.originY > 240 ? p.title : "" }
}
