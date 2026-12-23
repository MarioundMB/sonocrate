import QtQuick 2.15

/** Die ganze App. Rechnet in Punkten wie die Web-App, `scale` in Main.qml macht daraus echte Pixel. */
Rectangle {
    id: app

    readonly property color accent: "#ffb224"
    readonly property color ink: "#17120a"
    readonly property color panel: "#121212"
    readonly property color raise: "#1f1f1f"
    readonly property color muted: "#b3b3b3"
    readonly property bool wide: width >= 760
    readonly property int pad: wide ? 24 : 16
    /** Echte Pixel je Punkt, für scharfe Bilder */
    property real pixels: 1
    property bool qt6: false
    property string version: "1.0.1"
    property alias client: client
    property alias player: player

    property string tab: "Home"
    property var stack: []
    property var liked: ({})
    property var playlists: []
    /** Zählt hoch, wenn sich Playlists oder Favoriten geändert haben. Offene Seiten laden dann neu. */
    property int changed: 0

    color: "#000"
    function tr() { return client.tr.apply(client, arguments) }

    Client { id: client; onFailed: function (message) { toast.show(message) } }
    Player { id: player; qt6: app.qt6; onFailed: function (message) { toast.show(tr("Der Song lässt sich nicht abspielen")); console.warn(message) } }

    Component.onCompleted: client.start()
    Connections {
        target: client
        function onReadyChanged() { if (client.ready) begin(); else { player.clear(); empty(); playing.opened = false } }
    }
    function begin() { player.restore(); refresh(); go("Home") }

    /** Playlists und Herzen, die überall gebraucht werden */
    function refresh() {
        client.rest("getPlaylists", {}, function (r) { playlists = r.playlists.playlist || [] }, function () {})
        client.rest("getStarred2", {}, function (r) {
            var all = {}
            ;["song", "album", "artist"].forEach(function (kind) { (r.starred2[kind] || []).forEach(function (x) { all[x.id] = true }) })
            liked = all
        }, function () {})
    }

    // --- Seiten -----------------------------------------------------------

    function empty() { stack.forEach(function (p) { p.destroy() }); stack = [] }
    function go(name) { tab = name; empty(); open(name) }
    function open(name, args) {
        var c = Qt.createComponent("pages/" + name + ".qml")
        if (c.status === Component.Error) return console.warn(c.errorString())
        var page = c.createObject(pages, { args: args || {} })
        page.anchors.fill = pages
        if (stack.length) stack[stack.length - 1].visible = false
        stack = stack.concat([page])
        playing.opened = false
        arrive.target = page
        arrive.restart()
    }
    function back() {
        if (sheet.opened) return sheet.close()
        if (playing.opened) { playing.opened = false; return }
        if (stack.length < 2) return
        var gone = stack[stack.length - 1]
        stack = stack.slice(0, -1)
        stack[stack.length - 1].visible = true
        gone.destroy()
    }
    NumberAnimation { id: arrive; property: "opacity"; from: 0; to: 1; duration: 160 }

    // --- Aktionen ---------------------------------------------------------

    /** `kind`: "id" für Songs, "albumId" oder "artistId" */
    function like(id, kind) {
        var on = !liked[id]
        var all = {}
        for (var k in liked) all[k] = true
        if (on) all[id] = true; else delete all[id]
        liked = all
        var params = {}
        params[kind || "id"] = id
        client.change(on ? "star" : "unstar", params, function () { changed++ }, function (message) { toast.show(message); refresh() })
    }
    function albumSongs(id, use) { client.rest("getAlbum", { id: id }, function (r) { use(r.album.song || []) }) }
    function playlistSongs(id, use) { client.rest("getPlaylist", { id: id }, function (r) { use(r.playlist.entry || []) }) }
    function addTo(list, song) {
        client.change("updatePlaylist", { playlistId: list.id, songIdToAdd: song.id }, function () { toast.show(tr("Zu „{0}“ hinzugefügt", list.name)); refresh(); changed++ })
    }
    function newPlaylist(song) {
        sheet.ask(tr("Neue Playlist"), tr("Name"), "", tr("Anlegen"), function (name) {
            var params = { name: name }
            if (song) params.songId = song.id
            client.change("createPlaylist", params, function () { toast.show(tr("Playlist angelegt")); refresh(); changed++ })
        })
    }
    function people(song) { return song.artists && song.artists.length ? song.artists : song.artistId ? [{ id: song.artistId, name: song.artist }] : [] }
    /** `list`: Playlist, aus der man den Song entfernen darf */
    function songMenu(song, list, place) {
        var items = [
            { icon: "list-start", text: tr("Als Nächstes abspielen"), run: function () { player.playNext([song]) } },
            { icon: "list-plus", text: tr("Zur Warteschlange hinzufügen"), run: function () { player.append([song]); toast.show(tr("Zur Warteschlange hinzugefügt")) } },
            { icon: "heart", text: liked[song.id] ? tr("Aus Lieblingssongs entfernen") : tr("Zu Lieblingssongs hinzufügen"), run: function () { like(song.id) } },
            { icon: "plus", text: tr("Zu Playlist hinzufügen"), stay: true, run: function () {
                sheet.show(tr("Zu Playlist hinzufügen"), "", [{ icon: "plus", text: tr("Neue Playlist"), stay: true, run: function () { newPlaylist(song) } }].concat(
                    playlists.filter(function (p) { return !client.me || !p.owner || p.owner === client.me.username })
                        .map(function (p) { return { icon: "list-music", text: p.name, run: function () { addTo(p, song) } } })))
            } }
        ]
        if (list) items.push({ icon: "trash-2", text: tr("Aus dieser Playlist entfernen"), run: function () {
            client.change("updatePlaylist", { playlistId: list.id, songIndexToRemove: String(place) }, function () { refresh(); changed++ })
        } })
        if (song.albumId) items.push({ icon: "disc-3", text: tr("Zum Album"), run: function () { open("List", { kind: "album", id: song.albumId }) } })
        people(song).forEach(function (a) { items.push({ icon: "user", text: a.name, run: function () { open("Artist", { id: a.id }) } }) })
        sheet.show(song.title, song.artist, items)
    }
    function clock(seconds) {
        var t = Math.max(0, Math.floor(seconds || 0)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60
        return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (s < 10 ? "0" : "") + s
    }
    function toastText(message) { toast.show(message) }

    // --- Aufbau -----------------------------------------------------------

    Focus { }

    Loader { anchors.fill: parent; active: !client.ready; source: "pages/Login.qml" }

    Item {
        anchors.fill: parent
        visible: client.ready

        Side { id: side; visible: app.wide; width: app.wide ? 240 : 0; anchors { left: parent.left; top: parent.top; bottom: bar.top } }
        Rectangle {
            id: pages
            color: app.panel; clip: true
            anchors { left: side.right; right: parent.right; top: parent.top; bottom: bar.top }
        }
        Bar { id: bar; anchors { left: parent.left; right: parent.right; bottom: tabs.top } }
        Tabs { id: tabs; visible: !app.wide; height: app.wide ? 0 : 60; anchors { left: parent.left; right: parent.right; bottom: parent.bottom } }
        Playing { id: playing }
    }
    Sheet { id: sheet }
    Toast { id: toast }

    function showPlaying() { playing.opened = true }
    function showSheet(title, note, items) { sheet.show(title, note, items) }
    function ask(title, label, value, button, done) { sheet.ask(title, label, value, button, done) }
}
