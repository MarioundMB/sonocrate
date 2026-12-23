import QtQuick 2.15
import ".."
Flickable {
    id: p
    property var args
    property var recent: []
    property var newest: []
    property var frequent: []
    property var random: []
    property bool loading: true
    property string error
    contentHeight: all.height + 24; clip: true

    function load() {
        loading = true; error = ""
        var get = function (type, use, fail) { client.rest("getAlbumList2", { type: type, size: 20 }, function (r) { use(r.albumList2.album || []) }, fail || function () {}) }
        get("newest", function (a) { newest = a; loading = false }, function (message) { loading = false; error = message })
        get("recent", function (a) { recent = a })
        get("frequent", function (a) { frequent = a })
        get("random", function (a) { random = a })
    }
    Component.onCompleted: load()
    function greeting() {
        var h = new Date().getHours()
        return h < 5 ? tr("Gute Nacht") : h < 11 ? tr("Guten Morgen") : h < 18 ? tr("Guten Tag") : tr("Guten Abend")
    }
    /** Schnellzugriff wie in der Web-App: Lieblingssongs, Playlists, zuletzt Gehörtes */
    readonly property var quick: [{ liked: true, name: tr("Lieblingssongs") }].concat(
        app.playlists.slice(0, 3).map(function (l) { return { kind: "playlist", id: l.id, name: l.name, coverArt: l.coverArt } }),
        recent.map(function (a) { return { kind: "album", id: a.id, name: a.name, coverArt: a.coverArt } })).slice(0, 8)

    Column {
        id: all
        width: parent.width; spacing: 26
        Item {
            width: parent.width; height: 60
            T { x: app.pad; width: parent.width - 80; anchors.verticalCenter: parent.verticalCenter; font.pixelSize: 25; font.bold: true; text: p.greeting() }
            Rectangle {
                anchors { right: parent.right; rightMargin: app.pad; verticalCenter: parent.verticalCenter }
                width: 36; height: 36; radius: 18; color: app.accent; clip: true
                T { anchors.centerIn: parent; font.bold: true; color: app.ink; text: client.me ? (client.me.name || client.me.username).charAt(0).toUpperCase() : "" }
                Cover { visible: !!client.me && !!client.me.picture; anchors.fill: parent; round: true; art: visible ? client.me.picture : "" }
                Accessible.role: Accessible.Button; Accessible.name: tr("Einstellungen")
                Tap { anchors.fill: parent; anchors.margins: -6; press: parent; onClicked: app.open("Settings") }
            }
        }
        Note { width: parent.width - 48; x: 24; loading: p.loading; error: p.error; onRetry: p.load(); title: !p.loading && !p.newest.length ? tr("Noch keine Musik") : ""; text: tr("Der Server hat noch keine Musik eingelesen.") }
        Grid {
            visible: p.newest.length > 0
            x: app.pad; width: parent.width - 2 * app.pad; columns: app.wide ? 4 : 2; spacing: 8
            Repeater {
                model: p.quick
                Rectangle {
                    width: (all.width - 2 * app.pad - (parent.columns - 1) * 8) / parent.columns; height: 56; radius: 4; color: "#2a2a2a"
                    Cover { id: art; width: 56; height: 56; liked: !!modelData.liked; art: modelData.coverArt || "" }
                    T { anchors { left: art.right; right: parent.right; margins: 10; verticalCenter: parent.verticalCenter } text: modelData.name; font.pixelSize: 13; font.bold: true; wrapMode: Text.Wrap; maximumLineCount: 2 }
                    Tap { anchors.fill: parent; press: parent; onClicked: app.open("List", modelData.liked ? { kind: "liked" } : { kind: modelData.kind, id: modelData.id }) }
                }
            }
        }
        Shelf { width: parent.width; title: tr("Zuletzt gehört"); items: p.recent }
        Shelf { width: parent.width; title: tr("Neu in Sonocrate"); items: p.newest }
        Shelf { width: parent.width; title: tr("Das hörst du oft"); items: p.frequent }
        Shelf { width: parent.width; title: tr("Mal wieder reinhören"); items: p.random }
    }
}
