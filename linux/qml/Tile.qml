import QtQuick 2.15
Item {
    id: t
    property alias art: cover.art
    property alias round: cover.round
    property alias title: name.text
    property alias note: small.text
    signal clicked()
    signal play()
    property bool playable: true
    height: width + 50
    Accessible.role: Accessible.Button; Accessible.name: title; Accessible.onPressAction: clicked()
    Item {
        id: inside
        anchors.fill: parent
        Cover { id: cover; width: parent.width; height: width; glyph: round ? "user" : "music" }
        T { id: name; anchors { top: cover.bottom; topMargin: 8 } width: parent.width; font.pixelSize: 15; horizontalAlignment: t.round ? Text.AlignHCenter : Text.AlignLeft }
        T { id: small; anchors { top: name.bottom; topMargin: 2 } width: parent.width; font.pixelSize: 13; color: app.muted; horizontalAlignment: name.horizontalAlignment }
    }
    Tap { id: touch; anchors.fill: parent; press: inside; hoverEnabled: true; onClicked: t.clicked() }
    PlayButton { visible: t.playable && app.wide && (touch.containsMouse || hovered); size: 44; anchors { right: parent.right; rightMargin: 8 } y: cover.height - height - 8; onClicked: t.play() }
}
