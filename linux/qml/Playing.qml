import QtQuick 2.15
/** Der laufende Song in groß, mit Songtext und Warteschlange */
Rectangle {
    id: p
    property bool opened: false
    property string view: "cover"
    property var lines: []
    property bool synced: false
    property string lyricsOf
    readonly property var song: app.player.song
    width: parent.width; height: parent.height
    y: opened && song ? 0 : height
    visible: y < height
    Behavior on y { NumberAnimation { duration: 260; easing.type: Easing.OutCubic } }
    gradient: Gradient { GradientStop { position: 0; color: "#4a3209" } GradientStop { position: 0.7; color: "#121212" } }
    MouseArea { anchors.fill: parent; onWheel: function (wheel) { wheel.accepted = true } }

    function loadLyrics() {
        if (!song || view !== "lyrics" || lyricsOf === song.id) return
        var id = song.id
        lyricsOf = id
        lines = []
        client.rest("getLyricsBySongId", { id: id }, function (r) {
            if (lyricsOf !== id) return
            var all = r.lyricsList && r.lyricsList.structuredLyrics || []
            var best = all.filter(function (l) { return l.synced })[0] || all[0]
            synced = !!best && best.synced
            lines = best ? best.line : [{ value: tr("Zu diesem Song gibt es keinen Text.") }]
        }, function (message) { lines = [{ value: message }] })
    }
    onSongChanged: loadLyrics()
    onViewChanged: loadLyrics()
    readonly property int line: {
        if (!synced) return -1
        var ms = app.player.time * 1000 + 200, at = -1
        for (var i = 0; i < lines.length && (lines[i].start || 0) <= ms; i++) at = i
        return at
    }

    Item {
        id: head
        x: 8; width: parent.width - 16; height: 60
        IconButton { name: "chevron-down"; size: 28; anchors.verticalCenter: parent.verticalCenter; label: tr("Schließen"); onClicked: p.opened = false }
        T { anchors.centerIn: parent; width: parent.width - 110; horizontalAlignment: Text.AlignHCenter; font.pixelSize: 13; font.bold: true; text: p.view === "queue" ? tr("Warteschlange") : p.view === "lyrics" ? tr("Songtext") : p.song ? p.song.album : "" }
        IconButton { name: "ellipsis-vertical"; anchors { right: parent.right; verticalCenter: parent.verticalCenter } label: tr("Mehr Optionen"); onClicked: app.songMenu(p.song) }
    }
    Item {
        id: stage
        anchors { top: head.bottom; bottom: foot.top; left: parent.left; right: parent.right; margins: 24; topMargin: 8 }
        Cover {
            visible: p.view === "cover"
            width: Math.min(parent.width, parent.height, 520); height: width; anchors.centerIn: parent
            art: p.song ? p.song.coverArt || "" : ""
            scale: app.player.playing ? 1 : 0.94
            Behavior on scale { NumberAnimation { duration: 260; easing.type: Easing.OutBack } }
        }
        ListView {
            id: text
            visible: p.view === "lyrics"
            anchors.horizontalCenter: parent.horizontalCenter; width: Math.min(parent.width, 700); height: parent.height; clip: true; spacing: 14
            model: p.lines; currentIndex: p.line
            preferredHighlightBegin: height * 0.35; preferredHighlightEnd: height * 0.45; highlightRangeMode: p.synced ? ListView.ApplyRange : ListView.NoHighlightRange; highlightMoveDuration: 400
            delegate: T {
                width: ListView.view.width; wrapMode: Text.Wrap; font.pixelSize: 22; font.bold: true; text: modelData.value || "♪"
                color: !p.synced || index <= p.line ? "#fff" : "#8affffff"
                MouseArea { anchors.fill: parent; enabled: p.synced; onClicked: app.player.seek((modelData.start || 0) / 1000) }
            }
        }
        ListView {
            visible: p.view === "queue"
            anchors.horizontalCenter: parent.horizontalCenter; width: Math.min(parent.width, 700); height: parent.height; clip: true
            model: visible ? app.player.queue : []
            onVisibleChanged: if (visible) positionViewAtIndex(Math.max(0, app.player.index), ListView.Beginning)
            delegate: Item {
                width: ListView.view.width; height: 60; opacity: index < app.player.index ? 0.5 : 1
                SongRow { width: parent.width - (drop.visible ? 40 : 0); song: modelData.song; current: index === app.player.index; onClicked: app.player.jump(index) }
                IconButton { id: drop; visible: index > app.player.index; anchors { right: parent.right; verticalCenter: parent.verticalCenter } name: "x"; size: 20; color: app.muted; label: tr("Entfernen"); onClicked: app.player.removeAt(index) }
            }
        }
    }
    Column {
        id: foot
        anchors { bottom: parent.bottom; bottomMargin: 20; horizontalCenter: parent.horizontalCenter }
        width: Math.min(parent.width - 48, 620); spacing: 10
        Item {
            width: parent.width; height: 52
            Column {
                width: parent.width - 52; anchors.verticalCenter: parent.verticalCenter; spacing: 3
                T { width: parent.width; text: p.song ? p.song.title : ""; font.pixelSize: 22; font.bold: true }
                T { width: parent.width; text: p.song ? p.song.artist : ""; font.pixelSize: 16; color: app.muted
                    Tap { anchors.fill: parent; onClicked: {
                        var all = app.people(p.song)
                        if (all.length === 1) app.open("Artist", { id: all[0].id })
                        else if (all.length) app.showSheet(tr("Künstler auswählen"), "", all.map(function (a) { return { icon: "user", text: a.name, run: function () { app.open("Artist", { id: a.id }) } } }))
                    } } }
            }
            IconButton { anchors { right: parent.right; verticalCenter: parent.verticalCenter } name: "heart"; size: 26; full: !!p.song && !!app.liked[p.song.id]; color: full ? app.accent : "#fff"; label: tr("Lieblingssongs"); onClicked: app.like(p.song.id) }
        }
        Slider { id: line; width: parent.width; value: app.player.time; to: app.player.duration; onMoved: function (value) { app.player.seek(value) } }
        Item {
            width: parent.width; height: 14
            T { text: app.clock(line.shown); font.pixelSize: 12; color: app.muted }
            T { anchors.right: parent.right; text: app.clock(app.player.duration); font.pixelSize: 12; color: app.muted }
        }
        Item { width: parent.width; height: 64; Controls { } }
        Item {
            width: parent.width; height: 44
            IconButton { name: "mic-vocal"; size: 22; color: p.view === "lyrics" ? app.accent : app.muted; label: tr("Songtext"); onClicked: p.view = p.view === "lyrics" ? "cover" : "lyrics" }
            IconButton { anchors.right: parent.right; name: "list-music"; size: 22; color: p.view === "queue" ? app.accent : app.muted; label: tr("Warteschlange"); onClicked: p.view = p.view === "queue" ? "cover" : "queue" }
        }
    }
}
