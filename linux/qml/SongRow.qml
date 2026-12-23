import QtQuick 2.15
Item {
    id: r
    property var song: ({})
    property bool showCover: true
    property string number
    property var list: null
    property int place: -1
    property bool current: !!app.player.song && app.player.song.id === song.id
    signal clicked()
    height: 60
    Accessible.role: Accessible.ListItem; Accessible.name: song.title + ", " + song.artist; Accessible.onPressAction: clicked()
    Item {
        id: inside
        anchors { fill: parent; rightMargin: 44 }
        Cover { id: cover; visible: r.showCover; width: 44; height: 44; art: r.showCover ? r.song.coverArt || "" : ""; anchors.verticalCenter: parent.verticalCenter }
        T { id: num; visible: !r.showCover; width: 30; horizontalAlignment: Text.AlignHCenter; text: r.number; color: r.current ? app.accent : app.muted; anchors.verticalCenter: parent.verticalCenter }
        Column {
            anchors { left: r.showCover ? cover.right : num.right; leftMargin: 12; right: length.left; rightMargin: 12; verticalCenter: parent.verticalCenter }
            spacing: 3
            T { width: parent.width; text: r.song.title || ""; font.pixelSize: 16; color: r.current ? app.accent : "#fff" }
            T { width: parent.width; text: r.song.artist || ""; font.pixelSize: 13; color: app.muted }
        }
        T { id: length; anchors { right: parent.right; verticalCenter: parent.verticalCenter }
            visible: app.wide; width: app.wide ? 48 : 0; horizontalAlignment: Text.AlignRight; text: app.clock(r.song.duration); color: app.muted; font.pixelSize: 13 }
    }
    Tap { anchors.fill: parent; press: inside; acceptedButtons: Qt.LeftButton | Qt.RightButton
        onClicked: function (mouse) { if (mouse.button === Qt.RightButton) app.songMenu(r.song, r.list, r.place); else r.clicked() }
        onPressAndHold: app.songMenu(r.song, r.list, r.place) }
    IconButton { anchors { right: parent.right; verticalCenter: parent.verticalCenter } name: "ellipsis-vertical"; size: 20; color: app.muted; label: tr("Mehr Optionen"); onClicked: app.songMenu(r.song, r.list, r.place) }
}
