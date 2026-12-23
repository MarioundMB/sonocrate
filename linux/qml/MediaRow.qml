import QtQuick 2.15
/** Zeile für Playlist, Album oder Künstler */
Item {
    id: r
    property alias art: cover.art
    property alias round: cover.round
    property alias liked: cover.liked
    property alias glyph: cover.glyph
    property alias behind: cover.behind
    property alias title: name.text
    property alias note: small.text
    signal clicked()
    height: 64
    Accessible.role: Accessible.ListItem; Accessible.name: title; Accessible.onPressAction: clicked()
    Item {
        id: inside
        anchors.fill: parent
        Cover { id: cover; x: 8; width: 48; height: 48; anchors.verticalCenter: parent.verticalCenter }
        Column {
            anchors { left: cover.right; leftMargin: 12; right: parent.right; rightMargin: 8; verticalCenter: parent.verticalCenter }
            spacing: 3
            T { id: name; width: parent.width; font.pixelSize: 16 }
            T { id: small; width: parent.width; font.pixelSize: 13; color: app.muted; visible: text !== "" }
        }
    }
    Tap { anchors.fill: parent; press: inside; onClicked: r.clicked() }
}
